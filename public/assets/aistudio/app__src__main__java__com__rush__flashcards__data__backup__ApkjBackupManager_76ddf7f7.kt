package com.rush.flashcards.data.backup

import com.rush.flashcards.data.local.CardImageStorage
import com.rush.flashcards.data.local.NoteAttachmentStorage
import com.rush.flashcards.data.local.entity.CardStatus
import com.rush.flashcards.data.local.entity.CardType
import com.rush.flashcards.data.local.entity.CategoryLevel
import com.rush.flashcards.data.local.entity.CramDifficulty
import com.rush.flashcards.data.local.entity.NoteBlockType
import com.rush.flashcards.data.local.entity.NoteRichCodec
import com.rush.flashcards.data.local.entity.NoteRichDocument
import com.rush.flashcards.domain.CardTypeDetector
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.decodeFromStream
import kotlinx.serialization.json.encodeToStream
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.InputStream
import java.io.OutputStream
import java.security.DigestOutputStream
import java.security.MessageDigest
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream
import com.rush.flashcards.domain.util.RushJson
import kotlinx.coroutines.CancellationException

@OptIn(ExperimentalSerializationApi::class)
class ApkjBackupManager(
    private val json: Json = RushJson.coerced,
    private val scratchDir: File? = null
) {
    private fun checkCancelled(isCancelled: (() -> Boolean)?) {
        if (isCancelled?.invoke() == true) {
            throw CancellationException("Transfer cancelled")
        }
    }

    private fun copyWithProgress(
        input: InputStream,
        output: OutputStream,
        isCancelled: (() -> Boolean)?,
        onBytes: (Long) -> Unit
    ) {
        val buf = ByteArray(65_536)
        var written = 0L
        while (true) {
            checkCancelled(isCancelled)
            val n = input.read(buf)
            if (n <= 0) break
            output.write(buf, 0, n)
            written += n
            onBytes(written)
        }
    }
    fun writeArchive(
        payload: ApkjPayload,
        scope: ExportScope,
        outputStream: OutputStream,
        imageStorage: CardImageStorage? = null,
        noteAttachmentStorage: NoteAttachmentStorage? = null,
        includeProgress: Boolean = true,
        formatId: String = ApkjManifest.FORMAT_ID,
        onProgress: ((TransferPhase, Int, String) -> Unit)? = null,
        isCancelled: (() -> Boolean)? = null
    ): ApkjManifest {
        checkCancelled(isCancelled)
        onProgress?.invoke(TransferPhase.PROCESSING, 12, "Streaming payload to disk...")
        val sanitizedSettingsPayload = payload.copy(
            settings = PortableSettingsPolicy.filterPortable(payload.settings, includeProgress)
        )
        val normalizedPayload = normalizePayload(
            if (includeProgress) sanitizedSettingsPayload else stripProgress(sanitizedSettingsPayload)
        )
        val tempPayloadFile = File.createTempFile("rush_export_payload_", ".json", scratchDir)
        try {
            val payloadDigest = MessageDigest.getInstance("SHA-256")
            DigestOutputStream(BufferedOutputStream(FileOutputStream(tempPayloadFile), 65_536), payloadDigest).use { dos ->
                json.encodeToStream(normalizedPayload, dos)
                dos.flush()
            }
            val checksum = payloadDigest.digest().joinToString("") { "%02x".format(it) }
            val payloadLength = tempPayloadFile.length()

        val stagedImages = mutableListOf<Pair<String, File>>()
        val attachmentDigests = mutableListOf<RushAttachmentDigest>()
        if (imageStorage != null) {
            val exportedNames = mutableSetOf<String>()
            val totalImgs = normalizedPayload.cardImages.size.coerceAtLeast(1)
            normalizedPayload.cardImages.forEachIndexed { idx, img ->
                checkCancelled(isCancelled)
                val cleanName = sanitizePortableName(img.fileName) ?: return@forEachIndexed
                if (exportedNames.add(cleanName)) {
                    val file = imageStorage.getFile(cleanName)
                    if (file.exists() && file.isFile) {
                        val archivePath = "images/$cleanName"
                        stagedImages.add(archivePath to file)
                        attachmentDigests.add(
                            RushAttachmentDigest(
                                archivePath = archivePath,
                                fileName = cleanName,
                                sha256 = sha256Hex(file),
                                sizeBytes = file.length()
                            )
                        )
                    }
                }
                if (idx % 10 == 0 || idx == totalImgs - 1) {
                    val pct = 15 + ((idx + 1) * 15 / totalImgs)
                    onProgress?.invoke(TransferPhase.PROCESSING, pct, "Hashing card media (${idx + 1}/$totalImgs)...")
                }
            }
        }

        val stagedNoteAttachments = mutableListOf<Pair<String, File>>()
        if (noteAttachmentStorage != null && normalizedPayload.deckNotes.isNotEmpty()) {
            val exportedNoteFiles = mutableSetOf<String>()
            val totalNotes = normalizedPayload.deckNotes.size.coerceAtLeast(1)
            normalizedPayload.deckNotes.forEachIndexed { nIdx, note ->
                checkCancelled(isCancelled)
                val doc = NoteRichCodec.decode(note.contentJson)
                NoteRichCodec.extractAttachmentFileNames(doc).forEach { rawName ->
                    checkCancelled(isCancelled)
                    val cleanName = sanitizePortableName(rawName) ?: return@forEach
                    if (exportedNoteFiles.add(cleanName)) {
                        val file = noteAttachmentStorage.getFile(cleanName)
                        if (file.exists() && file.isFile) {
                            val archivePath = "note_attachments/$cleanName"
                            stagedNoteAttachments.add(archivePath to file)
                            attachmentDigests.add(
                                RushAttachmentDigest(
                                    archivePath = archivePath,
                                    fileName = cleanName,
                                    sha256 = sha256Hex(file),
                                    sizeBytes = file.length()
                                )
                            )
                        }
                    }
                }
                val pct = 30 + ((nIdx + 1) * 15 / totalNotes)
                onProgress?.invoke(TransferPhase.PROCESSING, pct, "Preparing note attachments (${nIdx + 1}/$totalNotes)...")
            }
        }

        checkCancelled(isCancelled)
        onProgress?.invoke(TransferPhase.EXPORTING, 48, "Building manifest...")
        val activeCategories = normalizedPayload.categories.filter { it.deletedAt == null }
        val metaRecords = normalizedPayload.categorizationMetadata?.records.orEmpty()
        val breakdown = CardTypeBreakdownDto(
            basic = normalizedPayload.cards.count { it.cardType == CardType.BASIC },
            cloze = normalizedPayload.cards.count { it.cardType == CardType.CLOZE },
            multipleChoice = normalizedPayload.cards.count { it.cardType == CardType.MULTIPLE_CHOICE }
        )
        val manifest = ApkjManifest(
            format = formatId,
            formatVersion = ApkjManifest.CURRENT_VERSION,
            minReaderVersion = ApkjManifest.MIN_SUPPORTED_VERSION,
            scope = scope,
            deckCount = normalizedPayload.decks.size,
            cardCount = normalizedPayload.cards.size,
            cardTypeBreakdown = breakdown,
            historyCount = normalizedPayload.reviewHistory.size,
            reviewHistoryCount = normalizedPayload.reviewHistory.size,
            noteCount = normalizedPayload.deckNotes.count { it.deletedAt == null },
            attachmentCount = attachmentDigests.size,
            includeProgress = includeProgress,
            payloadSha256 = checksum,
            attachments = attachmentDigests,
            parameterSetCount = normalizedPayload.fsrsParameterSets.size,
            cramSessionCount = normalizedPayload.cramSessions.size,
            cramQuestionStateCount = normalizedPayload.cramQuestionStates.size,
            diagnosticAssessmentCount = normalizedPayload.diagnosticAssessments.size,
            diagnosticQuestionResultCount = normalizedPayload.diagnosticQuestionResults.size,
            categoryCount = activeCategories.size,
            categorizedDeckCount = normalizedPayload.decks.count {
                it.deletedAt == null && (
                    it.categoryId != null ||
                        it.programCategoryId != null ||
                        it.courseCategoryId != null ||
                        it.topicCategoryId != null
                    )
            },
            programCount = activeCategories.count { it.level == CategoryLevel.PROGRAM },
            courseCount = activeCategories.count { it.level == CategoryLevel.COURSE },
            topicCount = activeCategories.count { it.level == CategoryLevel.TOPIC },
            categorizationSchemaVersion = normalizedPayload.categorizationMetadata?.schemaVersion ?: 1,
            classifiedDeckCount = metaRecords.size,
            manualOverrideCount = metaRecords.values.count { it.source == "MANUAL" || it.source == "CONFIRMED" }
        )
        val manifestBytes = json.encodeToString(manifest).toByteArray(Charsets.UTF_8)

        val totalWriteBytes = (
            manifestBytes.size.toLong() +
                payloadLength +
                stagedImages.sumOf { it.second.length() } +
                stagedNoteAttachments.sumOf { it.second.length() }
            ).coerceAtLeast(1L)
        var writtenBytes = 0L

        fun reportWriteProgress(detail: String) {
            val pct = (50 + ((writtenBytes.toDouble() / totalWriteBytes.toDouble()) * 46.0).toInt()).coerceIn(50, 96)
            onProgress?.invoke(TransferPhase.EXPORTING, pct, detail)
        }

        ZipOutputStream(BufferedOutputStream(outputStream, 65_536)).use { zos ->
            checkCancelled(isCancelled)
            zos.putNextEntry(ZipEntry(ApkjManifest.MANIFEST_ENTRY))
            zos.write(manifestBytes)
            zos.closeEntry()
            writtenBytes += manifestBytes.size
            reportWriteProgress("Writing manifest.json...")

            checkCancelled(isCancelled)
            zos.putNextEntry(ZipEntry(ApkjManifest.PAYLOAD_ENTRY))
            BufferedInputStream(FileInputStream(tempPayloadFile), 65_536).use { bis ->
                val base = writtenBytes
                copyWithProgress(bis, zos, isCancelled) { delta ->
                    writtenBytes = base + delta
                    reportWriteProgress("Writing payload.json...")
                }
            }
            zos.closeEntry()

            stagedImages.forEachIndexed { idx, (archivePath, file) ->
                checkCancelled(isCancelled)
                zos.putNextEntry(ZipEntry(archivePath))
                val base = writtenBytes
                BufferedInputStream(file.inputStream(), 65_536).use { fis ->
                    copyWithProgress(fis, zos, isCancelled) { delta ->
                        writtenBytes = base + delta
                        reportWriteProgress("Packing image ${idx + 1}/${stagedImages.size}...")
                    }
                }
                zos.closeEntry()
            }

            stagedNoteAttachments.forEachIndexed { idx, (archivePath, file) ->
                checkCancelled(isCancelled)
                zos.putNextEntry(ZipEntry(archivePath))
                val base = writtenBytes
                BufferedInputStream(file.inputStream(), 65_536).use { fis ->
                    copyWithProgress(fis, zos, isCancelled) { delta ->
                        writtenBytes = base + delta
                        reportWriteProgress("Packing attachment ${idx + 1}/${stagedNoteAttachments.size}...")
                    }
                }
                zos.closeEntry()
            }
        }
        onProgress?.invoke(TransferPhase.FINALIZING, 98, "Finalizing .rush archive...")
        return manifest
        } finally {
            runCatching { tempPayloadFile.delete() }
        }
    }

    fun readManifest(inputStream: InputStream): ApkjManifest? {
        ZipInputStream(inputStream).use { zis ->
            var entry = zis.nextEntry
            while (entry != null) {
                if (entry.name == ApkjManifest.MANIFEST_ENTRY) {
                    val bytes = zis.readBytes()
                    return runCatching {
                        json.decodeFromString<ApkjManifest>(bytes.toString(Charsets.UTF_8))
                    }.getOrNull()
                }
                zis.closeEntry()
                entry = zis.nextEntry
            }
        }
        return null
    }

    private fun streamEntryToFileAndHash(
        input: InputStream,
        targetFile: File?,
        isCancelled: (() -> Boolean)?
    ): String {
        val digest = MessageDigest.getInstance("SHA-256")
        val buf = ByteArray(65_536)
        if (targetFile == null) {
            while (true) {
                checkCancelled(isCancelled)
                val n = input.read(buf)
                if (n <= 0) break
                digest.update(buf, 0, n)
            }
            return digest.digest().joinToString("") { "%02x".format(it) }
        }
        targetFile.parentFile?.mkdirs()
        val tempFile = File(targetFile.parentFile ?: scratchDir, "${targetFile.name}.part_${System.nanoTime()}")
        var committed = false
        try {
            BufferedOutputStream(FileOutputStream(tempFile), 65_536).use { bos ->
                while (true) {
                    checkCancelled(isCancelled)
                    val n = input.read(buf)
                    if (n <= 0) break
                    digest.update(buf, 0, n)
                    bos.write(buf, 0, n)
                }
                bos.flush()
            }
            if (targetFile.exists()) {
                runCatching { targetFile.delete() }
            }
            if (!tempFile.renameTo(targetFile)) {
                tempFile.copyTo(targetFile, overwrite = true)
                tempFile.delete()
            }
            committed = true
        } finally {
            if (!committed) {
                runCatching { tempFile.delete() }
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    private fun promoteStagedFile(stagedFile: File, liveTarget: File, expectedSha256: String?): Boolean {
        if (!stagedFile.exists() || !stagedFile.isFile) return false
        liveTarget.parentFile?.mkdirs()
        val shouldOverwrite = when {
            !liveTarget.exists() || liveTarget.length() <= 0L -> true
            liveTarget.length() != stagedFile.length() -> true
            !expectedSha256.isNullOrBlank() -> runCatching { sha256Hex(liveTarget) != expectedSha256 }.getOrDefault(true)
            else -> false
        }
        if (!shouldOverwrite) return false
        val tempTarget = File(liveTarget.parentFile, "${liveTarget.name}.promote_${System.nanoTime()}")
        var replaced = false
        try {
            stagedFile.copyTo(tempTarget, overwrite = true)
            if (liveTarget.exists()) {
                runCatching { liveTarget.delete() }
            }
            if (!tempTarget.renameTo(liveTarget)) {
                tempTarget.copyTo(liveTarget, overwrite = true)
                tempTarget.delete()
            }
            replaced = true
        } finally {
            if (!replaced) {
                runCatching { tempTarget.delete() }
            }
        }
        return true
    }

    fun readArchive(
        inputStream: InputStream,
        imageStorage: CardImageStorage? = null,
        noteAttachmentStorage: NoteAttachmentStorage? = null,
        onProgress: ((TransferPhase, Int, String) -> Unit)? = null,
        isCancelled: (() -> Boolean)? = null,
        deferMediaCommit: Boolean = false
    ): ApkjInspectResult {
        var manifestBytes: ByteArray? = null
        var payloadSha256Actual: String? = null
        var hasPayloadFile = false
        val tempPayloadFile = File.createTempFile("rush_import_payload_", ".json", scratchDir)
        val needsStaging = imageStorage != null || noteAttachmentStorage != null
        val stageRoot: File? = if (needsStaging) {
            val base = scratchDir ?: File(System.getProperty("java.io.tmpdir") ?: ".")
            File(base, "rush_media_stage_${System.nanoTime()}").apply { mkdirs() }
        } else null
        val stagedImages = linkedMapOf<String, Pair<File, String>>()
        val stagedNotes = linkedMapOf<String, Pair<File, String>>()
        val actualAttachmentDigests = mutableMapOf<String, String>()
        var entriesProcessed = 0
        var handedOffStagingSession = false

        try {
            onProgress?.invoke(TransferPhase.READING, 8, "Reading file...")
            ZipInputStream(BufferedInputStream(inputStream, 65_536)).use { zis ->
                var entry = zis.nextEntry
                while (entry != null) {
                    checkCancelled(isCancelled)
                    entriesProcessed++
                    when {
                        entry.name == ApkjManifest.MANIFEST_ENTRY -> {
                            manifestBytes = zis.readBytes()
                            onProgress?.invoke(TransferPhase.READING, 20, "Reading file (manifest.json)...")
                        }
                        entry.name == ApkjManifest.PAYLOAD_ENTRY -> {
                            // Stream payload.json directly to disk and hash on the fly to avoid 2x-3x RAM spikes.
                            val digest = MessageDigest.getInstance("SHA-256")
                            val buf = ByteArray(65_536)
                            var bytesRead = 0L
                            BufferedOutputStream(FileOutputStream(tempPayloadFile), 65_536).use { bos ->
                                while (true) {
                                    checkCancelled(isCancelled)
                                    val n = zis.read(buf)
                                    if (n <= 0) break
                                    digest.update(buf, 0, n)
                                    bos.write(buf, 0, n)
                                    bytesRead += n
                                    if (bytesRead % (2 * 1024 * 1024L) < 65_536L) {
                                        val mb = bytesRead / (1024L * 1024L)
                                        onProgress?.invoke(
                                            TransferPhase.READING,
                                            (24 + (mb.toInt().coerceAtMost(24))),
                                            "Reading file (${mb} MB read)..."
                                        )
                                    }
                                }
                                bos.flush()
                            }
                            payloadSha256Actual = digest.digest().joinToString("") { "%02x".format(it) }
                            hasPayloadFile = true
                            onProgress?.invoke(TransferPhase.PROCESSING, 50, "Validating data...")
                        }
                        entry.name.startsWith("images/") || entry.name.startsWith("media/card_images/") -> {
                            val rawSubPath = if (entry.name.startsWith("images/")) {
                                entry.name.removePrefix("images/")
                            } else {
                                entry.name.removePrefix("media/card_images/")
                            }
                            val fileName = sanitizePortableName(rawSubPath)
                            if (fileName != null) {
                                val stagedTarget = if (imageStorage != null && stageRoot != null) {
                                    File(File(stageRoot, "images"), fileName)
                                } else null
                                val hash = streamEntryToFileAndHash(
                                    input = zis,
                                    targetFile = stagedTarget,
                                    isCancelled = isCancelled
                                )
                                actualAttachmentDigests[entry.name] = hash
                                actualAttachmentDigests["images/$fileName"] = hash
                                if (stagedTarget != null) {
                                    stagedImages[fileName] = stagedTarget to hash
                                }
                            }
                            val pct = (52 + (entriesProcessed * 2).coerceAtMost(24))
                            onProgress?.invoke(TransferPhase.PROCESSING, pct, "Reading file (media $entriesProcessed)...")
                        }
                        entry.name.startsWith("note_attachments/") || entry.name.startsWith("media/note_attachments/") -> {
                            val rawSubPath = if (entry.name.startsWith("note_attachments/")) {
                                entry.name.removePrefix("note_attachments/")
                            } else {
                                entry.name.removePrefix("media/note_attachments/")
                            }
                            val fileName = sanitizePortableName(rawSubPath)
                            if (fileName != null) {
                                val stagedTarget = if (noteAttachmentStorage != null && stageRoot != null) {
                                    File(File(stageRoot, "note_attachments"), fileName)
                                } else null
                                val hash = streamEntryToFileAndHash(
                                    input = zis,
                                    targetFile = stagedTarget,
                                    isCancelled = isCancelled
                                )
                                actualAttachmentDigests[entry.name] = hash
                                actualAttachmentDigests["note_attachments/$fileName"] = hash
                                if (stagedTarget != null) {
                                    stagedNotes[fileName] = stagedTarget to hash
                                }
                            }
                            val pct = (52 + (entriesProcessed * 2).coerceAtMost(24))
                            onProgress?.invoke(TransferPhase.PROCESSING, pct, "Reading file (attachments $entriesProcessed)...")
                        }
                    }
                    zis.closeEntry()
                    entry = zis.nextEntry
                }
            }

            checkCancelled(isCancelled)
            onProgress?.invoke(TransferPhase.PROCESSING, 78, "Validating data (verifying checksums)...")
            val mBytes = manifestBytes ?: throw IllegalArgumentException("Invalid RUSH archive: missing manifest.json")
            if (!hasPayloadFile) throw IllegalArgumentException("Invalid RUSH archive: missing payload.json")

            val manifest = json.decodeFromString<ApkjManifest>(mBytes.toString(Charsets.UTF_8))
            require(manifest.format in ApkjManifest.SUPPORTED_FORMATS) {
                "Unsupported archive format: ${manifest.format}"
            }
            require(manifest.minReaderVersion <= ApkjManifest.CURRENT_VERSION && manifest.formatVersion <= ApkjManifest.CURRENT_VERSION) {
                "Incompatible RUSH archive version (${manifest.formatVersion}). Please update RUSH."
            }
            if (manifest.payloadSha256.isNotBlank()) {
                val actualHash = payloadSha256Actual.orEmpty()
                require(actualHash == manifest.payloadSha256) {
                    "Archive integrity check failed (checksum mismatch)."
                }
            }

            var missingAttachments = 0
            manifest.attachments.forEach { declared ->
                checkCancelled(isCancelled)
                val cleanDeclaredName = sanitizePortableName(declared.fileName)
                val actualHash = actualAttachmentDigests[declared.archivePath]
                    ?: cleanDeclaredName?.let { actualAttachmentDigests["images/$it"] ?: actualAttachmentDigests["note_attachments/$it"] }
                if (actualHash == null) {
                    missingAttachments++
                } else if (declared.sha256.isNotBlank()) {
                    require(actualHash == declared.sha256) {
                        "Attachment integrity check failed for ${declared.fileName} (checksum mismatch)."
                    }
                }
            }

            checkCancelled(isCancelled)
            onProgress?.invoke(TransferPhase.PROCESSING, 90, "Validating data (decoding payload)...")
            val rawPayload = BufferedInputStream(FileInputStream(tempPayloadFile), 65_536).use { bis ->
                json.decodeFromStream<ApkjPayload>(bis)
            }
            val payload = normalizePayload(rawPayload)

            val session: StagedMediaSession? = if (needsStaging && stageRoot != null) {
                val stagedImageSnapshot = stagedImages.toMap()
                val stagedNoteSnapshot = stagedNotes.toMap()
                object : StagedMediaSession {
                    private var finished = false
                    override fun commitToLiveStorage(): Int {
                        if (finished) return 0
                        var promoted = 0
                        try {
                            if (imageStorage != null) {
                                stagedImageSnapshot.forEach { (fileName, pair) ->
                                    val (stagedFile, expectedHash) = pair
                                    promoteStagedFile(stagedFile, imageStorage.getFile(fileName), expectedHash)
                                    promoted++
                                }
                            }
                            if (noteAttachmentStorage != null) {
                                stagedNoteSnapshot.forEach { (fileName, pair) ->
                                    val (stagedFile, expectedHash) = pair
                                    promoteStagedFile(stagedFile, noteAttachmentStorage.getFile(fileName), expectedHash)
                                    promoted++
                                }
                            }
                        } finally {
                            discard()
                        }
                        return promoted
                    }

                    override fun discard() {
                        if (finished) return
                        finished = true
                        runCatching { stageRoot.deleteRecursively() }
                    }
                }
            } else null

            val restoredCount = if (session != null && !deferMediaCommit) {
                session.commitToLiveStorage()
            } else {
                handedOffStagingSession = (session != null)
                stagedImages.size + stagedNotes.size
            }

            onProgress?.invoke(TransferPhase.FINALIZING, 100, "Data validated.")
            return ApkjInspectResult(
                manifest = manifest,
                payload = payload,
                restoredAttachmentCount = restoredCount,
                missingAttachmentCount = missingAttachments,
                stagedMediaSession = if (deferMediaCommit) session else null
            )
        } finally {
            runCatching { tempPayloadFile.delete() }
            if (!handedOffStagingSession && stageRoot != null) {
                runCatching { stageRoot.deleteRecursively() }
            }
        }
    }

    fun stripProgress(payload: ApkjPayload): ApkjPayload {
        return payload.copy(
            decks = payload.decks.map { d -> d.copy(lastStudiedAt = null) },
            cards = payload.cards.map { c ->
                c.copy(
                    typeMetadataJson = CardTypeDetector.stripStudentEvidence(c.typeMetadataJson),
                    cramDifficulty = CramDifficulty.NONE,
                    cramReviewCount = 0,
                    lastCramStudiedAt = null,
                    status = CardStatus.NEW,
                    difficulty = 5.0,
                    stability = 0.0,
                    intervalDays = 0.0,
                    previousIntervalDays = 0.0,
                    learningStepIndex = 0,
                    reviewCount = 0,
                    correctCount = 0,
                    lapses = 0,
                    lastReviewedAt = null,
                    dueAt = null,
                    fsrsStateUpdatedAt = 0L
                )
            },
            reviewHistory = emptyList(),
            settings = PortableSettingsPolicy.filterPortable(payload.settings, includeProgress = false),
            diagnosticAssessments = emptyList(),
            diagnosticQuestionResults = emptyList(),
            cramSessions = emptyList(),
            cramQuestionStates = emptyList(),
            activityLogs = emptyList()
        )
    }

    fun filterPayloadForDecks(fullPayload: ApkjPayload, selectedDeckIds: Set<String>): ApkjPayload {
        val selectedDecks = fullPayload.decks.filter { it.id in selectedDeckIds }
        val deckIdSet = selectedDecks.map { it.id }.toSet()
        val scopedCards = fullPayload.cards.filter { it.deckId in deckIdSet }
        val scopedCardIds = scopedCards.map { it.id }.toSet()
        val catById = fullPayload.categories.associateBy { it.id }
        val categoryIds = (
            selectedDecks.flatMap { deck ->
                listOfNotNull(
                    deck.categoryId,
                    deck.programCategoryId,
                    deck.courseCategoryId,
                    deck.topicCategoryId
                )
            } + scopedCards.mapNotNull { it.categoryId }
            ).toMutableSet()
        val catQueue = ArrayDeque(categoryIds)
        while (catQueue.isNotEmpty()) {
            val cid = catQueue.removeFirst()
            val parentId = catById[cid]?.parentCategoryId
            if (parentId != null && categoryIds.add(parentId)) {
                catQueue.add(parentId)
            }
        }
        val scopedSessions = fullPayload.cramSessions.filter { it.deckId in deckIdSet }
        val scopedSessionIds = scopedSessions.map { it.id }.toSet()
        val scopedCategorization = fullPayload.categorizationMetadata?.let { meta ->
            val filtered = meta.records.filterKeys { it in deckIdSet }
            if (filtered.isNotEmpty()) meta.copy(records = filtered) else null
        }
        return ApkjPayload(
            categories = fullPayload.categories.filter { it.id in categoryIds },
            decks = selectedDecks,
            cards = scopedCards,
            cardImages = fullPayload.cardImages.filter { it.cardId in scopedCardIds },
            reviewHistory = fullPayload.reviewHistory.filter { it.deckId in deckIdSet && it.cardId in scopedCardIds },
            settings = emptyList(),
            diagnosticAssessments = emptyList(),
            diagnosticQuestionResults = emptyList(),
            deckNotes = fullPayload.deckNotes.filter { it.deckId in deckIdSet },
            cramSessions = scopedSessions,
            cramQuestionStates = fullPayload.cramQuestionStates.filter {
                it.sessionId in scopedSessionIds && it.cardId in scopedCardIds
            },
            activityLogs = emptyList(),
            fsrsParameterSets = fullPayload.fsrsParameterSets,
            categorizationMetadata = scopedCategorization
        )
    }

    fun writeToByteArray(
        payload: ApkjPayload,
        scope: ExportScope,
        includeProgress: Boolean = true,
        formatId: String = ApkjManifest.FORMAT_ID
    ): ByteArray {
        val baos = ByteArrayOutputStream()
        writeArchive(payload, scope, baos, includeProgress = includeProgress, formatId = formatId)
        return baos.toByteArray()
    }

    fun readFromByteArray(bytes: ByteArray): ApkjInspectResult =
        readArchive(ByteArrayInputStream(bytes))

    private fun normalizeCategorizationMetadata(
        meta: HierarchicalCategorizationMetadataDto?
    ): HierarchicalCategorizationMetadataDto? {
        if (meta == null) return null
        val normalizedRecords = LinkedHashMap<String, DeckCategorizationRecordDto>(meta.records.size)
        for ((keyDeckId, raw) in meta.records) {
            val deckId = raw.deckId.ifBlank { keyDeckId }
            val mergedHierarchy = LinkedHashMap<String, HierarchyNodeRefDto>()
            // 1. Copy existing Android hierarchy map entries (normalizing label -> name)
            raw.hierarchy.forEach { (levelKey, node) ->
                val resolvedName = node.effectiveName()
                if (resolvedName.isNotBlank()) {
                    mergedHierarchy[levelKey] = node.copy(name = resolvedName, label = resolvedName)
                }
            }
            // 2. Merge Web flat tier fields if hierarchy map did not already populate them
            fun addWebNode(levelKey: String, node: HierarchyNodeRefDto?, fallbackCatId: String?) {
                if (node == null || mergedHierarchy.containsKey(levelKey)) return
                val resolvedName = node.effectiveName()
                if (resolvedName.isBlank()) return
                mergedHierarchy[levelKey] = node.copy(
                    id = node.id.ifBlank { "${levelKey.lowercase()}:${resolvedName.lowercase()}" },
                    level = node.level.ifBlank { levelKey },
                    name = resolvedName,
                    label = resolvedName,
                    categoryId = node.categoryId ?: fallbackCatId
                )
            }
            addWebNode("PROGRAM", raw.program, raw.categoryIds?.programCategoryId)
            addWebNode("COURSE", raw.course, raw.categoryIds?.courseCategoryId)
            addWebNode("MAJOR_TOPIC", raw.majorTopic, raw.categoryIds?.topicCategoryId)
            addWebNode("SUBTOPIC", raw.subtopic, raw.categoryIds?.topicCategoryId)
            addWebNode("SPECIFIC_LEARNING_AREA", raw.specificLearningArea, raw.categoryIds?.topicCategoryId)

            val resolvedSource = when {
                raw.source.equals("MANUAL", ignoreCase = true) || raw.isManualOverride == true -> "MANUAL"
                raw.source.equals("CONFIRMED", ignoreCase = true) -> "CONFIRMED"
                raw.source.equals("UNCATEGORIZED", ignoreCase = true) -> "UNCATEGORIZED"
                raw.source.equals("NORMAL", ignoreCase = true) -> "NORMAL"
                else -> "AUTO"
            }

            normalizedRecords[deckId] = raw.copy(
                deckId = deckId,
                source = resolvedSource,
                hierarchy = mergedHierarchy,
                updatedAt = if (raw.updatedAt > 0L) raw.updatedAt else (meta.generatedAt ?: meta.updatedAt)
            )
        }
        return meta.copy(
            updatedAt = meta.generatedAt ?: meta.updatedAt,
            records = normalizedRecords
        )
    }

    private fun normalizePayload(payload: ApkjPayload): ApkjPayload {
        val normalizedNotes = if (payload.deckNotes.isEmpty()) {
            payload.deckNotes
        } else {
            payload.deckNotes.map { note ->
                val doc = NoteRichCodec.decode(note.contentJson)
                val sanitizedDoc = sanitizeNoteDocument(doc)
                note.copy(
                    contentJson = NoteRichCodec.encode(sanitizedDoc),
                    contentHash = note.contentHash.ifBlank {
                        NoteRichCodec.computeContentHash(note.title, sanitizedDoc)
                    }
                )
            }
        }
        val normalizedCards = payload.cards.map { card ->
            if (card.typeMetadataJson.isNullOrBlank()) card
            else card.copy(typeMetadataJson = CardTypeDetector.canonicalizeMetadataJson(card.typeMetadataJson))
        }
        return payload.copy(
            cards = normalizedCards,
            deckNotes = normalizedNotes,
            categorizationMetadata = normalizeCategorizationMetadata(payload.categorizationMetadata)
        )
    }

    private fun sanitizeNoteDocument(doc: NoteRichDocument): NoteRichDocument {
        val updated = doc.blocks.map { block ->
            var current = block
            if (current.type == NoteBlockType.DOCUMENT && current.text.trim().let {
                    it.startsWith("{") && it.contains("\"blocks\"")
                }
            ) {
                val embedded = runCatching { NoteRichCodec.decode(current.text) }.getOrNull()
                if (embedded != null) {
                    current = current.copy(text = NoteRichCodec.encode(sanitizeNoteDocument(embedded)))
                }
            }
            val rawName = current.attachmentFileName?.trim()?.takeIf { it.isNotBlank() } ?: return@map current
            val bare = sanitizePortableName(rawName)
            current.copy(attachmentFileName = bare)
        }
        return doc.copy(blocks = updated.ifEmpty { NoteRichCodec.emptyDocument().blocks })
    }

    private fun sanitizePortableName(raw: String): String? {
        val normalized = raw.trim().replace('\\', '/')
        if (normalized.isBlank()) return null
        if (normalized.split('/').any { it == ".." }) return null
        val bare = normalized.substringAfterLast('/').trim()
        if (bare.isBlank() || bare == "." || bare == "..") return null
        return bare
    }

    private fun sha256Hex(bytes: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
        return digest.joinToString("") { "%02x".format(it) }
    }

    private fun sha256Hex(file: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        val buf = ByteArray(65_536)
        file.inputStream().use { fis ->
            while (true) {
                val read = fis.read(buf)
                if (read <= 0) break
                md.update(buf, 0, read)
            }
        }
        return md.digest().joinToString("") { "%02x".format(it) }
    }
}
