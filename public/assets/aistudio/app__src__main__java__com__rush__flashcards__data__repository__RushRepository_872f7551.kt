package com.rush.flashcards.data.repository

import android.net.Uri
import androidx.room.withTransaction
import com.rush.flashcards.data.backup.*
import com.rush.flashcards.data.drive.RushSyncMetadata
import com.rush.flashcards.data.drive.RushSyncPayload
import com.rush.flashcards.data.export.ApkgArchiveInspection
import com.rush.flashcards.data.export.ApkgCategoryDefinition
import com.rush.flashcards.data.export.ApkgExportSummary
import com.rush.flashcards.data.export.ApkgPackageManager
import com.rush.flashcards.data.export.DeckExporter
import com.rush.flashcards.data.export.DetectedPackageType
import com.rush.flashcards.data.export.ExportFormat
import com.rush.flashcards.data.importer.BulkRowPreview
import com.rush.flashcards.data.importer.ImportDuplicateDetector
import com.rush.flashcards.data.importer.ImportedStudySet
import com.rush.flashcards.data.local.CardImageStorage
import com.rush.flashcards.data.local.NoteAttachmentStorage
import com.rush.flashcards.data.local.RushDatabase
import com.rush.flashcards.data.local.dao.CardSearchHit
import com.rush.flashcards.data.local.dao.DeckWithStats
import com.rush.flashcards.data.local.dao.HeatmapReviewStamp
import com.rush.flashcards.data.local.dao.ReviewHistoryItem
import com.rush.flashcards.data.local.entity.*
import com.rush.flashcards.domain.*
import com.rush.flashcards.domain.util.RushJson
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.shareIn
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.io.OutputStream
import java.time.LocalDateTime
import java.util.UUID

enum class ApkgDuplicateStrategy(val label: String, val description: String) {
    KEEP_EXISTING(
        "Keep Existing",
        "Skip duplicate cards and preserve your existing flashcards and study progress."
    ),
    IMPORT_SEPARATE(
        "Import as Separate Card",
        "Import duplicate cards as new separate flashcards alongside existing ones."
    ),
    UPDATE_EXISTING(
        "Update Existing Card",
        "Update existing card content and media while preserving any newer RUSH review history."
    )
}

data class ApkgDuplicatePreview(
    val totalCards: Int,
    val duplicateCount: Int,
    val deckCount: Int,
    val duplicates: List<ApkgDuplicateCard> = emptyList(),
    val hasCategorizationMetadata: Boolean = false,
    val categorizedDeckCount: Int = 0,
    val categorizedCardCount: Int = 0,
    val noteCount: Int = 0,
    val noteAttachmentCount: Int = 0,
    val detectedType: DetectedPackageType = DetectedPackageType.APKG
)

data class ApkgDuplicateCard(
    val key: String,
    val front: String,
    val back: String,
    val matchedFront: String,
    val matchedBack: String,
    val similarityPercent: Int
)

data class ApkgImportSummary(
    val decksAdded: Int,
    val cardsAdded: Int,
    val duplicatesSkipped: Int,
    val reviewsImported: Int,
    val progressNote: String? = null,
    val cardsUpdated: Int = 0,
    val categoriesRestored: Int = 0,
    val notesImported: Int = 0,
    val noteAttachmentsRestored: Int = 0,
    val missingNoteAttachments: Int = 0,
    val detectedType: DetectedPackageType = DetectedPackageType.APKG
)

class RushRepository(
    private val db: RushDatabase,
    private val backupManager: ApkjBackupManager = ApkjBackupManager(),
    private val apkgManager: ApkgPackageManager = ApkgPackageManager(),
    private val deckExporter: DeckExporter = DeckExporter(),
    private val imageStorage: CardImageStorage? = null,
    private val cacheDir: File? = null,
    private val studyHook: StudyEventHook = NoOpStudyEventHook,
    private val noteAttachmentStorage: NoteAttachmentStorage? = null,
    private val apkgIconBytesProvider: (() -> ByteArray?)? = null
) {
    private val categoryDao = db.categoryDao()
    private val deckDao = db.deckDao()
    private val cardDao = db.cardDao()
    private val cardImageDao = db.cardImageDao()
    private val historyDao = db.reviewHistoryDao()
    private val settingsDao = db.settingsDao()
    private val activityLogDao = db.activityLogDao()
    private val diagnosticDao = db.diagnosticDao()
    private val noteDao = db.noteDao()
    private val cramSessionDao = db.cramSessionDao()
    private val fsrsParameterSetDao = db.fsrsParameterSetDao()
    private val deckCategorizationDao = db.deckCategorizationDao()

    suspend fun ensureDefaultFsrsParameterSet(): FsrsParameterSetEntity =
        db.withTransaction {
            ensureSingleActiveFsrsParameterSetInTransaction()
        }

    private suspend fun ensureSingleActiveFsrsParameterSetInTransaction(
        now: Long = System.currentTimeMillis()
    ): FsrsParameterSetEntity {
        val all = fsrsParameterSetDao.getAllOnce()
        val active = all.filter { it.isActive }
        if (active.size == 1) {
            return active.first()
        }
        if (active.size > 1) {
            val winner = active.maxWith(
                compareBy<FsrsParameterSetEntity>({ it.activatedAt ?: 0L }, { it.createdAt })
            )
            fsrsParameterSetDao.deactivateAllExcept(winner.parameterSetId)
            return winner
        }
        val existingDefault = all.firstOrNull {
            it.parameterSetId == FsrsParameterSetEntity.DEFAULT_PARAMETER_SET_ID
        }
        if (existingDefault != null) {
            val activatedAt = existingDefault.activatedAt ?: now
            fsrsParameterSetDao.activateExclusively(existingDefault.parameterSetId, activatedAt)
            return existingDefault.copy(isActive = true, activatedAt = activatedAt)
        }
        val defaultSet = FsrsParameterSetEntity.createDefault(timestamp = now)
        fsrsParameterSetDao.insertIgnore(defaultSet)
        fsrsParameterSetDao.activateExclusively(defaultSet.parameterSetId, now)
        return fsrsParameterSetDao.getByIdOnce(defaultSet.parameterSetId) ?: defaultSet
    }

    private suspend fun mergeFsrsParameterSetsInTransaction(
        incoming: List<FsrsParameterSetEntity>,
        replaceExisting: Boolean = false
    ) {
        if (incoming.isNotEmpty()) {
            val existing = fsrsParameterSetDao.getAllOnce()
            val existingIds = existing.map { it.parameterSetId }.toSet()
            val localActive = existing.firstOrNull { it.isActive }
            val distinctIncoming = incoming.distinctBy { it.parameterSetId }
            val missing = distinctIncoming.filter { it.parameterSetId !in existingIds }
            if (missing.isNotEmpty()) {
                // Insert missing sets as inactive first so single-active invariant holds before activation.
                val sanitized = missing.map { set ->
                    if (set.isActive) set.copy(isActive = false) else set
                }
                fsrsParameterSetDao.insertIgnoreAll(sanitized)
            }
            val incomingActive = distinctIncoming
                .filter { it.isActive }
                .maxWithOrNull(
                    compareBy<FsrsParameterSetEntity>({ it.activatedAt ?: 0L }, { it.createdAt })
                )
            if (incomingActive != null) {
                val incomingActivationTs = incomingActive.activatedAt ?: incomingActive.createdAt
                val localActivationTs = localActive?.let { it.activatedAt ?: it.createdAt } ?: -1L
                val incomingOverridesDefault = localActive != null &&
                    localActive.parameterSetId == FsrsParameterSetEntity.DEFAULT_PARAMETER_SET_ID &&
                    incomingActive.parameterSetId != FsrsParameterSetEntity.DEFAULT_PARAMETER_SET_ID
                val shouldActivateIncoming = replaceExisting ||
                    localActive == null ||
                    incomingOverridesDefault ||
                    incomingActivationTs > localActivationTs
                if (shouldActivateIncoming) {
                    val effectiveActivatedAt = incomingActive.activatedAt
                        ?: incomingActive.createdAt.takeIf { it > 0L }
                        ?: System.currentTimeMillis()
                    fsrsParameterSetDao.activateExclusively(
                        incomingActive.parameterSetId,
                        effectiveActivatedAt
                    )
                }
            }
        }
        ensureSingleActiveFsrsParameterSetInTransaction()
    }

    private suspend fun getParameterSetsForExport(): List<FsrsParameterSetEntity> {
        ensureDefaultFsrsParameterSet()
        return fsrsParameterSetDao.getAllOnce()
    }

    @Volatile
    var onDataMutated: (() -> Unit)? = null

    private fun notifyMutated() {
        onDataMutated?.invoke()
    }

    private val repoScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    private val hierarchicalDeckStatsFlow: Flow<Map<String, DeckWithStats>> = combine(
        deckDao.observeAllNonDeletedRaw(),
        cardDao.observeDeckCardAggregates(),
        categoryDao.observeAll()
    ) { allDecks, aggregates, allCategories ->
        DeckOrganizer.computeHierarchicalDeckStatsFromAggregates(allDecks, aggregates, allCategories)
    }
        .flowOn(Dispatchers.Default)
        .distinctUntilChanged()
        .shareIn(repoScope, SharingStarted.WhileSubscribed(5000), replay = 1)

    fun observeTotalCardCount(): Flow<Int> = cardDao.observeTotalCount()

    fun observeDeckCardCount(deckId: String): Flow<Int> = cardDao.observeCountByDeck(deckId)

    suspend fun getDeckCardCountOnce(deckId: String): Int = withContext(Dispatchers.IO) {
        cardDao.getCountByDeckOnce(deckId)
    }

    suspend fun getDeckCardsPage(deckId: String, limit: Int, offset: Int): List<CardEntity> = withContext(Dispatchers.IO) {
        cardDao.getByDeckPagedOnce(deckId, limit, offset)
    }

    suspend fun getDeckCardIdsOnce(deckId: String): List<String> = withContext(Dispatchers.IO) {
        cardDao.getCardIdsByDeckOnce(deckId)
    }

    suspend fun getCardById(cardId: String): CardEntity? = withContext(Dispatchers.IO) {
        cardDao.getById(cardId)
    }

    suspend fun getCardsByIds(cardIds: List<String>): List<CardEntity> = withContext(Dispatchers.IO) {
        if (cardIds.isEmpty()) return@withContext emptyList()
        cardIds.distinct().chunked(900).flatMap { cardDao.getByIdsIncludingDeleted(it) }
    }

    suspend fun getDeckById(deckId: String): DeckEntity? = withContext(Dispatchers.IO) {
        deckDao.getById(deckId)
    }

    suspend fun getDecksByIds(deckIds: List<String>): List<DeckEntity> = withContext(Dispatchers.IO) {
        if (deckIds.isEmpty()) return@withContext emptyList()
        deckIds.distinct().chunked(900).flatMap { deckDao.getByIds(it) }
    }

    suspend fun getCategoryById(categoryId: String): CategoryEntity? = withContext(Dispatchers.IO) {
        categoryDao.getById(categoryId)
    }

    fun observeDeckModeStats(deckId: String): Flow<DeckModeStats> = combine(
        deckDao.observeAllNonDeletedRaw(),
        cardDao.observeDeckCardAggregates(),
        cardDao.observeLegacyBasicMcqCandidates()
    ) { allDecks, aggregates, legacyCandidates ->
        DeckOrganizer.computeDeckModeStatsFromAggregates(
            rootDeckId = deckId,
            allDecks = allDecks,
            aggregates = aggregates,
            legacyBasicCards = legacyCandidates
        )
    }
        .flowOn(Dispatchers.Default)
        .distinctUntilChanged()

    fun observeImagesByDeck(deckId: String): Flow<Map<String, List<CardImageEntity>>> =
        cardImageDao.observeByDeck(deckId).map { list -> list.groupBy { it.cardId } }

    suspend fun getImagesForCardIds(cardIds: List<String>): Map<String, List<CardImageEntity>> {
        if (cardIds.isEmpty()) return emptyMap()
        val result = mutableListOf<CardImageEntity>()
        cardIds.distinct().chunked(900).forEach { chunk ->
            result.addAll(cardImageDao.getByCardIdsOnce(chunk))
        }
        return result.groupBy { it.cardId }
    }

    /**
     * Reads all normalized deck categorization rows in CursorWindow-safe 500-row pages.
     * Falls back once to chunked 512 KB `SUBSTR` migration if a legacy `app_settings` blob
     * is somehow still present, then deletes the legacy key so no oversized row remains.
     */
    private suspend fun loadStoredCategorizationMetadataPaged(): HierarchicalCategorizationMetadataDto? {
        val pageSize = 500
        val records = LinkedHashMap<String, DeckCategorizationRecordDto>()
        var offset = 0
        var maxSchemaVersion = HierarchyCategorizer.CURRENT_SCHEMA_VERSION
        var maxUpdatedAt = 0L
        while (true) {
            val page = deckCategorizationDao.getPage(pageSize, offset)
            if (page.isEmpty()) break
            page.forEach { entity ->
                records[entity.deckId] = entity.toDto()
                if (entity.schemaVersion > maxSchemaVersion) maxSchemaVersion = entity.schemaVersion
                if (entity.updatedAt > maxUpdatedAt) maxUpdatedAt = entity.updatedAt
            }
            if (page.size < pageSize) break
            offset += page.size
        }
        if (records.isNotEmpty()) {
            return HierarchicalCategorizationMetadataDto(
                schemaVersion = maxSchemaVersion,
                updatedAt = if (maxUpdatedAt > 0L) maxUpdatedAt else System.currentTimeMillis(),
                records = records
            )
        }
        // Fallback safety: if an unmigrated legacy app_settings blob exists, read it in 512 KB slices
        // (never triggering CursorWindow >2 MB crash) and migrate it into deck_categorization.
        val legacyLen = settingsDao.getValueLength(HierarchyCategorizer.SETTINGS_METADATA_KEY) ?: 0
        if (legacyLen > 0) {
            val sb = StringBuilder(legacyLen.coerceAtMost(8 * 1024 * 1024))
            var sliceOffset = 1
            val sliceSize = 512 * 1024
            while (sliceOffset <= legacyLen) {
                val slice = settingsDao.getValueSlice(HierarchyCategorizer.SETTINGS_METADATA_KEY, sliceOffset, sliceSize).orEmpty()
                if (slice.isEmpty()) break
                sb.append(slice)
                sliceOffset += slice.length
            }
            val decoded = runCatching { HierarchyCategorizer.decodeMetadata(sb.toString()) }.getOrNull()
            if (decoded != null) {
                val validDeckIds = deckDao.getAllIdsOnce().toSet()
                val entities = decoded.records.values
                    .filter { it.deckId in validDeckIds }
                    .map { DeckCategorizationEntity.fromDto(it, decoded.schemaVersion) }
                entities.chunked(500).forEach { batch -> deckCategorizationDao.upsertAll(batch) }
            }
            settingsDao.deleteByKey(HierarchyCategorizer.SETTINGS_METADATA_KEY)
            if (decoded != null) return decoded
        }
        return null
    }

    /**
     * Persists only changed/added/removed deck categorization rows in 500-row SQLite batches.
     * Never writes a monolithic JSON blob into `app_settings`.
     */
    private suspend fun persistCategorizationMetadataDiffInTransaction(
        previous: HierarchicalCategorizationMetadataDto?,
        next: HierarchicalCategorizationMetadataDto,
        replaceAll: Boolean = false
    ) {
        val validDeckIds = deckDao.getAllIdsOnce().toSet()
        val prevRecords = if (replaceAll) emptyMap() else previous?.records.orEmpty()
        val toUpsert = ArrayList<DeckCategorizationEntity>()
        for ((deckId, nextRec) in next.records) {
            if (deckId !in validDeckIds) continue
            val prevRec = prevRecords[deckId]
            if (
                replaceAll ||
                prevRec == null ||
                prevRec.assignedLevel != nextRec.assignedLevel ||
                prevRec.source != nextRec.source ||
                prevRec.parentDeckId != nextRec.parentDeckId ||
                prevRec.confidence != nextRec.confidence ||
                prevRec.reason != nextRec.reason ||
                prevRec.confirmedAt != nextRec.confirmedAt ||
                prevRec.hierarchy != nextRec.hierarchy
            ) {
                toUpsert.add(
                    DeckCategorizationEntity.fromDto(
                        dto = nextRec.copy(deckId = deckId),
                        schemaVersion = next.schemaVersion
                    )
                )
            }
        }
        val toDelete = if (replaceAll) {
            emptyList()
        } else {
            prevRecords.keys.filter { it !in next.records || it !in validDeckIds }
        }
        if (replaceAll) {
            deckCategorizationDao.deleteAll()
        } else if (toDelete.isNotEmpty()) {
            toDelete.chunked(500).forEach { chunk -> deckCategorizationDao.deleteByDeckIds(chunk) }
        }
        if (toUpsert.isNotEmpty()) {
            toUpsert.chunked(500).forEach { chunk -> deckCategorizationDao.upsertAll(chunk) }
        }
        settingsDao.deleteByKey(HierarchyCategorizer.SETTINGS_METADATA_KEY)
    }

    private suspend fun persistCategorizationMetadataDiff(
        previous: HierarchicalCategorizationMetadataDto?,
        next: HierarchicalCategorizationMetadataDto,
        replaceAll: Boolean = false
    ) {
        withContext(Dispatchers.IO) {
            db.withTransaction {
                persistCategorizationMetadataDiffInTransaction(previous, next, replaceAll)
            }
        }
    }

    suspend fun loadReconciledCategorizationMetadata(): HierarchicalCategorizationMetadataDto {
        val (decks, categories, stored) = withContext(Dispatchers.IO) {
            Triple(
                deckDao.getAllOnce(),
                categoryDao.getAllOnce(),
                loadStoredCategorizationMetadataPaged()
            )
        }
        val (reconciled, shouldPersist) = withContext(Dispatchers.Default) {
            val next = HierarchyCategorizer.reconcileMetadata(
                decks = decks,
                cards = emptyList(),
                categories = categories,
                existing = stored
            )
            val changed = stored == null ||
                stored.schemaVersion != next.schemaVersion ||
                stored.records.keys != next.records.keys ||
                stored.records.any { (id, prevRec) ->
                    val nextRec = next.records[id]
                    nextRec == null ||
                        prevRec.source != nextRec.source ||
                        prevRec.assignedLevel != nextRec.assignedLevel ||
                        prevRec.parentDeckId != nextRec.parentDeckId ||
                        prevRec.hierarchy != nextRec.hierarchy
                }
            next to changed
        }
        if (shouldPersist) {
            persistCategorizationMetadataDiff(stored, reconciled)
        }
        return reconciled
    }

    suspend fun confirmDeckHierarchy(deckId: String): HierarchicalCategorizationMetadataDto {
        val (decks, categories, stored) = withContext(Dispatchers.IO) {
            Triple(
                deckDao.getAllOnce(),
                categoryDao.getAllOnce(),
                loadStoredCategorizationMetadataPaged()
            )
        }
        val updated = withContext(Dispatchers.Default) {
            HierarchyCategorizer.confirmDeckCategorization(
                existing = stored,
                decks = decks,
                cards = emptyList(),
                categories = categories,
                deckId = deckId
            )
        }
        persistCategorizationMetadataDiff(stored, updated)
        notifyMutated()
        return updated
    }

    suspend fun setManualDeckHierarchy(
        deckId: String,
        assignedLevel: HierarchyLevel,
        customNodeNames: Map<HierarchyLevel, String> = emptyMap()
    ): HierarchicalCategorizationMetadataDto {
        val (decks, categories, stored) = withContext(Dispatchers.IO) {
            Triple(
                deckDao.getAllOnce(),
                categoryDao.getAllOnce(),
                loadStoredCategorizationMetadataPaged()
            )
        }
        val updated = withContext(Dispatchers.Default) {
            HierarchyCategorizer.setManualDeckCategorization(
                existing = stored,
                decks = decks,
                cards = emptyList(),
                categories = categories,
                deckId = deckId,
                assignedLevel = assignedLevel,
                customNodeNames = customNodeNames
            )
        }
        persistCategorizationMetadataDiff(stored, updated)
        notifyMutated()
        return updated
    }

    suspend fun updateDeckCategoryAndHierarchy(
        deckId: String,
        programCategoryId: String?,
        courseCategoryId: String?,
        topicCategoryId: String?,
        manualAssignedLevel: HierarchyLevel? = null,
        customNodeNames: Map<HierarchyLevel, String> = emptyMap(),
        newParentDeckId: String? = null,
        updateParentDeck: Boolean = false
    ): HierarchicalCategorizationMetadataDto {
        val legacyCategoryId = topicCategoryId ?: courseCategoryId ?: programCategoryId
        val (decks, categories, stored) = withContext(Dispatchers.IO) {
            if (updateParentDeck) {
                val currentAll = deckDao.getAllOnce()
                val validMove = !DeckOrganizer.wouldCreateCycle(deckId, newParentDeckId, currentAll) &&
                    (newParentDeckId == null || currentAll.any { it.id == newParentDeckId && it.deletedAt == null })
                if (validMove) {
                    deckDao.setParentDeck(deckId, newParentDeckId, System.currentTimeMillis())
                }
            }
            deckDao.assignAcademicCategorization(
                id = deckId,
                categoryId = legacyCategoryId,
                programCategoryId = programCategoryId,
                courseCategoryId = courseCategoryId,
                topicCategoryId = topicCategoryId
            )
            Triple(
                deckDao.getAllOnce(),
                categoryDao.getAllOnce(),
                loadStoredCategorizationMetadataPaged()
            )
        }
        val updated = withContext(Dispatchers.Default) {
            if (manualAssignedLevel != null) {
                HierarchyCategorizer.setManualDeckCategorization(
                    existing = stored,
                    decks = decks,
                    cards = emptyList(),
                    categories = categories,
                    deckId = deckId,
                    assignedLevel = manualAssignedLevel,
                    customNodeNames = customNodeNames
                )
            } else {
                HierarchyCategorizer.resetDeckCategorizationToAuto(
                    existing = stored,
                    decks = decks,
                    cards = emptyList(),
                    categories = categories,
                    deckId = deckId
                )
            }
        }
        persistCategorizationMetadataDiff(stored, updated)
        syncDetectedCategoriesToDatabase()
        notifyMutated()
        return loadReconciledCategorizationMetadata()
    }

    suspend fun resetDeckHierarchyToAuto(deckId: String): HierarchicalCategorizationMetadataDto {
        val (decks, categories, stored) = withContext(Dispatchers.IO) {
            Triple(
                deckDao.getAllOnce(),
                categoryDao.getAllOnce(),
                loadStoredCategorizationMetadataPaged()
            )
        }
        val updated = withContext(Dispatchers.Default) {
            HierarchyCategorizer.resetDeckCategorizationToAuto(
                existing = stored,
                decks = decks,
                cards = emptyList(),
                categories = categories,
                deckId = deckId
            )
        }
        persistCategorizationMetadataDiff(stored, updated)
        syncDetectedCategoriesToDatabase()
        notifyMutated()
        return loadReconciledCategorizationMetadata()
    }

    suspend fun uncategorizeDeck(deckId: String): HierarchicalCategorizationMetadataDto {
        val (decks, categories, stored) = withContext(Dispatchers.IO) {
            deckDao.assignAcademicCategorization(
                id = deckId,
                categoryId = null,
                programCategoryId = null,
                courseCategoryId = null,
                topicCategoryId = null
            )
            Triple(
                deckDao.getAllOnce(),
                categoryDao.getAllOnce(),
                loadStoredCategorizationMetadataPaged()
            )
        }
        val updated = withContext(Dispatchers.Default) {
            HierarchyCategorizer.uncategorizeDeck(
                existing = stored,
                decks = decks,
                cards = emptyList(),
                categories = categories,
                deckId = deckId
            )
        }
        persistCategorizationMetadataDiff(stored, updated)
        notifyMutated()
        return updated
    }

    suspend fun setDeckAsNormal(deckId: String): HierarchicalCategorizationMetadataDto {
        val (decks, categories, stored) = withContext(Dispatchers.IO) {
            deckDao.assignAcademicCategorization(
                id = deckId,
                categoryId = null,
                programCategoryId = null,
                courseCategoryId = null,
                topicCategoryId = null
            )
            Triple(
                deckDao.getAllOnce(),
                categoryDao.getAllOnce(),
                loadStoredCategorizationMetadataPaged()
            )
        }
        val updated = withContext(Dispatchers.Default) {
            HierarchyCategorizer.setDeckAsNormal(
                existing = stored,
                decks = decks,
                cards = emptyList(),
                categories = categories,
                deckId = deckId
            )
        }
        persistCategorizationMetadataDiff(stored, updated)
        notifyMutated()
        return updated
    }

    suspend fun createCategoryForDeck(
        deckId: String,
        name: String
    ): Pair<CategoryEntity, HierarchicalCategorizationMetadataDto> {
        val cleanName = name.trim()
        require(cleanName.isNotEmpty()) { "Category name cannot be blank" }
        val (decks, categories, stored) = withContext(Dispatchers.IO) {
            Triple(
                deckDao.getAllOnce(),
                categoryDao.getAllOnce(),
                loadStoredCategorizationMetadataPaged()
            )
        }
        val (inferredLevel, inferredParentId) = HierarchyCategorizer.inferCategoryTargetForDeck(
            deckId = deckId,
            decks = decks,
            categories = categories,
            existingMetadata = stored
        )
        val created = createCategory(
            name = cleanName,
            parentCategoryId = inferredParentId,
            level = inferredLevel
        )
        val categoriesById = (categories + created).associateBy { it.id }
        var programId: String? = null
        var courseId: String? = null
        var topicId: String? = null
        when (created.level) {
            CategoryLevel.PROGRAM -> programId = created.id
            CategoryLevel.COURSE -> {
                courseId = created.id
                programId = created.parentCategoryId
            }
            CategoryLevel.TOPIC, CategoryLevel.GENERAL -> {
                topicId = created.id
                courseId = created.parentCategoryId
                programId = courseId?.let { categoriesById[it]?.parentCategoryId }
            }
        }
        val updatedMeta = updateDeckCategoryAndHierarchy(
            deckId = deckId,
            programCategoryId = programId,
            courseCategoryId = courseId,
            topicCategoryId = topicId,
            manualAssignedLevel = null,
            customNodeNames = emptyMap(),
            newParentDeckId = null,
            updateParentDeck = false
        )
        return created to updatedMeta
    }

    private suspend fun markDecksUncategorizedInDb(deckIds: Collection<String>) {
        if (deckIds.isEmpty()) return
        val (decks, stored) = withContext(Dispatchers.IO) {
            deckDao.getAllOnce() to loadStoredCategorizationMetadataPaged()
        }
        val next = withContext(Dispatchers.Default) {
            HierarchyCategorizer.markDecksUncategorized(stored, deckIds, decks)
        }
        persistCategorizationMetadataDiff(stored, next)
    }

    suspend fun redetectUnconfirmedHierarchies(): HierarchicalCategorizationMetadataDto {
        val (decks, categories, stored) = withContext(Dispatchers.IO) {
            Triple(
                deckDao.getAllOnce(),
                categoryDao.getAllOnce(),
                loadStoredCategorizationMetadataPaged()
            )
        }
        val updated = withContext(Dispatchers.Default) {
            HierarchyCategorizer.redetectUnconfirmed(
                existing = stored,
                decks = decks,
                cards = emptyList(),
                categories = categories
            )
        }
        persistCategorizationMetadataDiff(stored, updated)
        notifyMutated()
        return updated
    }

    private suspend fun persistRestoredCategorizationInTransaction(
        incoming: HierarchicalCategorizationMetadataDto?,
        categoryIdRemap: Map<String, String>,
        replaceExisting: Boolean,
        uncategorizedDeckIds: Set<String> = emptySet(),
        deckIdRemap: Map<String, String> = emptyMap()
    ) {
        val currentStored = if (replaceExisting) {
            null
        } else {
            loadStoredCategorizationMetadataPaged()
        }
        val remappedIncoming = HierarchyCategorizer.remapForImport(
            incoming = incoming,
            categoryIdRemap = categoryIdRemap,
            deckIdRemap = deckIdRemap
        )
        val merged = HierarchyCategorizer.mergeForRestore(
            existing = currentStored,
            incoming = remappedIncoming,
            replaceExisting = replaceExisting
        )
        val allDecks = deckDao.getAllOnce()
        val withUncategorized = if (uncategorizedDeckIds.isNotEmpty()) {
            HierarchyCategorizer.markDecksUncategorized(merged, uncategorizedDeckIds, allDecks)
        } else {
            merged
        }
        val reconciled = HierarchyCategorizer.reconcileMetadata(
            decks = allDecks,
            cards = emptyList(),
            categories = categoryDao.getAllOnce(),
            existing = withUncategorized
        )
        persistCategorizationMetadataDiffInTransaction(
            previous = currentStored,
            next = reconciled,
            replaceAll = replaceExisting
        )
    }

    /**
     * Synchronizes automatically detected Programs, Courses, and Major Topics into
     * the Room categories table and deck foreign keys without creating duplicates
     * or overwriting manual user assignments. Heavy classification runs off-main on
     * [Dispatchers.Default], and DB writes execute in controlled 500-row batches.
     */
    suspend fun syncDetectedCategoriesToDatabase(): Boolean {
        val (decks, categories, stored) = withContext(Dispatchers.IO) {
            Triple(
                deckDao.getAllOnce(),
                categoryDao.getAllIncludingDeletedOnce(),
                loadStoredCategorizationMetadataPaged()
            )
        }
        if (decks.none { it.deletedAt == null }) return false

        val plan = withContext(Dispatchers.Default) {
            HierarchyCategorizer.computeAutoCategorySyncPlan(
                decks = decks,
                cards = emptyList(),
                categories = categories,
                existingMetadata = stored
            )
        }

        val hasStructuralChanges = plan.categoriesToInsert.isNotEmpty() || plan.decksToUpdate.isNotEmpty()
        val hasMetaChanges = plan.metadataChanged || hasStructuralChanges
        if (!hasMetaChanges) return false

        withContext(Dispatchers.IO) {
            db.withTransaction {
                if (plan.categoriesToInsert.isNotEmpty()) {
                    plan.categoriesToInsert.chunked(500).forEach { batch ->
                        categoryDao.insertIgnore(batch)
                    }
                }
                if (plan.decksToUpdate.isNotEmpty()) {
                    plan.decksToUpdate.chunked(500).forEach { batch ->
                        deckDao.updateAll(batch)
                    }
                }
                persistCategorizationMetadataDiffInTransaction(
                    previous = stored,
                    next = plan.updatedMetadata,
                    replaceAll = false
                )
            }
        }
        if (hasStructuralChanges) {
            notifyMutated()
        }
        return hasStructuralChanges
    }

    suspend fun loadAnalyticsDashboard(): StudyAnalyticsDashboard {
        val decks: List<DeckEntity>
        val cards: List<CardEntity>
        val history: List<ReviewHistoryEntity>
        val categories: List<CategoryEntity>
        val stored: HierarchicalCategorizationMetadataDto?
        val storedDailyRecRaw: String?
        withContext(Dispatchers.IO) {
            decks = deckDao.getAllOnce()
            stored = loadStoredCategorizationMetadataPaged()
            val categorizedDeckIds = stored?.records?.keys.orEmpty()
            val uncategorizedDeckIds = decks.asSequence()
                .map { it.id }
                .filter { it !in categorizedDeckIds }
                .toSet()
            val sampleTextByCardId = if (uncategorizedDeckIds.isNotEmpty()) {
                val samples = HashMap<String, Pair<String, String>>(uncategorizedDeckIds.size * 12)
                uncategorizedDeckIds.forEach { dId ->
                    cardDao.getByDeckOnce(dId).take(12).forEach { c ->
                        samples[c.id] = c.front to c.back
                    }
                }
                samples
            } else {
                emptyMap()
            }
            cards = cardDao.getAnalyticsProjectionsOnce().map { proj ->
                val sample = sampleTextByCardId[proj.id]
                proj.toAnalyticsCardEntity(
                    front = sample?.first ?: "",
                    back = sample?.second ?: ""
                )
            }
            history = historyDao.getAllOnce()
            categories = categoryDao.getAllOnce()
            storedDailyRecRaw = settingsDao.getValue(AnalyticsEngine.DAILY_RECOMMENDATIONS_SETTINGS_KEY)
        }
        val storedDailyCache = AnalyticsEngine.decodeDailyRecommendationCache(storedDailyRecRaw)
        val (dashboard, shouldPersistMeta, shouldPersistDailyRec) = withContext(Dispatchers.Default) {
            val built = AnalyticsEngine.buildDashboard(
                decks = decks,
                cards = cards,
                history = history,
                categories = categories,
                categorizationMetadata = stored,
                dailyRecommendationCache = storedDailyCache
            )
            val metaChanged = stored == null ||
                stored.records.keys != built.categorizationMetadata.records.keys ||
                stored.records.any { (id, prevRec) ->
                    val nextRec = built.categorizationMetadata.records[id]
                    nextRec == null || prevRec.source != nextRec.source || prevRec.assignedLevel != nextRec.assignedLevel
                }
            val dailyRecChanged = storedDailyCache != built.dailyRecommendationCache &&
                built.dailyRecommendationCache.dateKey.isNotBlank()
            Triple(built, metaChanged, dailyRecChanged)
        }
        if (shouldPersistMeta) {
            persistCategorizationMetadataDiff(stored, dashboard.categorizationMetadata)
        }
        if (shouldPersistDailyRec) {
            withContext(Dispatchers.IO) {
                val encoded = AnalyticsEngine.encodeDailyRecommendationCache(dashboard.dailyRecommendationCache)
                settingsDao.set(AppSettingsEntity(AnalyticsEngine.DAILY_RECOMMENDATIONS_SETTINGS_KEY, encoded))
            }
        }
        return dashboard
    }

    suspend fun loadDeckDetailAnalytics(deckId: String): DeckDetailAnalytics? = withContext(Dispatchers.Default) {
        val decks = deckDao.getAllOnce()
        val scopeIds = DeckOrganizer.collectDescendantDeckIds(deckId, decks, includeArchived = false)
        if (scopeIds.isEmpty()) return@withContext null
        val scopedCards = scopeIds.chunked(900).flatMap { cardDao.getByDeckIdsOnce(it) }
        val scopedHistory = scopeIds.chunked(900).flatMap { historyDao.getByDeckIdsOnce(it) }
        AnalyticsEngine.buildDeckDetailAnalytics(deckId, decks, scopedCards, scopedHistory)
    }

    fun observeDestinationSearchIndex(): Flow<DestinationSearchIndex> =
        deckDao.observeAllNonDeletedRaw()
            .map { decks -> DestinationSearchIndex.buildFromDecks(decks) }
            .flowOn(Dispatchers.Default)
            .distinctUntilChanged()

    fun observeAllDecks(): Flow<List<DeckWithStats>> = hierarchicalDeckStatsFlow.map { statsMap ->
        statsMap.values
            .filter { !it.deck.isArchived }
            .sortedWith(
                compareByDescending<DeckWithStats> { it.deck.isPinned }
                    .thenByDescending { it.deck.isFavorite }
                    .thenByDescending { it.deck.updatedAt }
            )
    }.flowOn(Dispatchers.Default)

    fun observeTopLevelDecks(): Flow<List<DeckWithStats>> = hierarchicalDeckStatsFlow.map { statsMap ->
        statsMap.values
            .filter { !it.deck.isArchived && it.deck.parentDeckId == null }
            .sortedWith(
                compareByDescending<DeckWithStats> { it.deck.isPinned }
                    .thenBy { it.deck.sortOrder }
                    .thenByDescending { it.deck.isMainDeck }
                    .thenByDescending { it.deck.isFavorite }
                    .thenByDescending { it.deck.updatedAt }
            )
    }.flowOn(Dispatchers.Default)

    fun observeSubdecks(parentDeckId: String): Flow<List<DeckWithStats>> = hierarchicalDeckStatsFlow.map { statsMap ->
        statsMap.values
            .filter { !it.deck.isArchived && it.deck.parentDeckId == parentDeckId }
            .sortedWith(
                compareByDescending<DeckWithStats> { it.deck.isPinned }
                    .thenBy { it.deck.sortOrder }
                    .thenByDescending { it.deck.isFavorite }
                    .thenBy { it.deck.title.lowercase() }
            )
    }.flowOn(Dispatchers.Default)

    fun observeFavoriteDecks(): Flow<List<DeckWithStats>> = hierarchicalDeckStatsFlow.map { statsMap ->
        statsMap.values
            .filter { !it.deck.isArchived && it.deck.isFavorite }
            .sortedWith(
                compareByDescending<DeckWithStats> { it.deck.isPinned }
                    .thenByDescending { it.deck.updatedAt }
            )
    }.flowOn(Dispatchers.Default)

    fun observeRecentlyStudied(): Flow<List<DeckWithStats>> = hierarchicalDeckStatsFlow.map { statsMap ->
        statsMap.values
            .filter {
                !it.deck.isArchived &&
                    it.deck.lastStudiedAt != null &&
                    (it.deck.activityClearedAt == null || it.deck.lastStudiedAt > it.deck.activityClearedAt)
            }
            .sortedByDescending { it.deck.lastStudiedAt ?: 0L }
            .take(20)
    }.flowOn(Dispatchers.Default)

    fun observeDecksByCategory(categoryId: String): Flow<List<DeckWithStats>> = hierarchicalDeckStatsFlow.map { statsMap ->
        statsMap.values
            .filter {
                !it.deck.isArchived && (
                    it.deck.categoryId == categoryId ||
                        it.deck.programCategoryId == categoryId ||
                        it.deck.courseCategoryId == categoryId ||
                        it.deck.topicCategoryId == categoryId
                    )
            }
            .sortedWith(
                compareByDescending<DeckWithStats> { it.deck.isPinned }
                    .thenByDescending { it.deck.isFavorite }
                    .thenBy { it.deck.title.lowercase() }
            )
    }.flowOn(Dispatchers.Default)
    fun observeDeletedDecks(): Flow<List<DeckEntity>> = deckDao.observeDeleted()
    fun observeAllDecksIncludingDeleted(): Flow<List<DeckEntity>> = deckDao.observeAllIncludingDeleted()
    fun observeDeletedCards(): Flow<List<CardEntity>> = cardDao.observeDeleted()
    fun observeDeletedCategories(): Flow<List<CategoryEntity>> = categoryDao.observeDeleted()
    fun observeDeck(deckId: String): Flow<DeckEntity?> = deckDao.observeById(deckId)
    fun observeAllCards(): Flow<List<CardEntity>> = cardDao.observeAll()
    suspend fun getAllCardsOnce(): List<CardEntity> = withContext(Dispatchers.IO) { cardDao.getAllOnce() }
    fun observeCards(deckId: String): Flow<List<CardEntity>> = cardDao.observeByDeck(deckId)
    fun observeAllCardImages(): Flow<List<CardImageEntity>> = cardImageDao.observeAll()
    fun observeFavoriteCards(query: String = ""): Flow<List<CardSearchHit>> = cardDao.observeFavoriteHits(query)
    fun observeCategories(): Flow<List<CategoryEntity>> = categoryDao.observeAll()
    fun observeRecentHistory(): Flow<List<ReviewHistoryItem>> = historyDao.observeRecentHistory()
    fun observeAllHistory(): Flow<List<ReviewHistoryEntity>> = historyDao.observeAllHistory()
    fun observeRecentlyAddedCards(limit: Int = 200): Flow<List<CardEntity>> = cardDao.observeRecentlyAdded(limit)
    fun observeHeatmapTimestamps(): Flow<List<Long>> = historyDao.observeAllReviewedTimestamps()
    fun observeHeatmapRecords(): Flow<List<HeatmapReviewStamp>> = historyDao.observeHeatmapRecords()
    fun observeTotalReviews(): Flow<Int> = historyDao.observeTotalReviewsCount()
    fun observeKnownReviews(): Flow<Int> = historyDao.observeKnownReviewsCount()
    fun observeSettings(): Flow<List<AppSettingsEntity>> = settingsDao.observeAll()
    fun observeActivityLogs(limit: Int = 150): Flow<List<ActivityLogEntity>> = activityLogDao.observeRecent(limit)

    fun getImageFile(fileName: String): File? = imageStorage?.getFile(fileName)
    fun detectPackageType(inputStream: InputStream): DetectedPackageType = apkgManager.detectPackageType(inputStream)


    suspend fun logActivity(
        type: ActivityType,
        itemName: String,
        deckId: String? = null,
        deckPath: String? = null,
        details: String = ""
    ) {
        val resolvedPath = deckPath ?: deckId?.let { id ->
            runCatching { DeckOrganizer.buildDeckPathLabel(id, deckDao.getAllOnce()) }.getOrNull()
        }
        activityLogDao.insert(
            ActivityLogEntity(
                type = type,
                itemName = itemName.take(120),
                deckId = deckId,
                deckPath = resolvedPath,
                details = details
            )
        )
    }

    suspend fun getCardsBySubdeckForMainDeck(mainDeckId: String): Map<String, List<CardEntity>> {
        val allDecks = deckDao.getAllOnce()
        val scopeIds = DeckOrganizer.collectDescendantDeckIds(mainDeckId, allDecks, includeArchived = false)
        if (scopeIds.isEmpty()) return emptyMap()
        val allCards = scopeIds.chunked(500).flatMap { cardDao.getByDeckIdsOnce(it) }
        return allCards.groupBy { it.deckId }
    }

    suspend fun getAllCardsInScope(rootDeckId: String): List<CardEntity> {
        val allDecks = deckDao.getAllOnce()
        val scopeIds = DeckOrganizer.collectDescendantDeckIds(rootDeckId, allDecks, includeArchived = false)
        if (scopeIds.isEmpty()) return emptyList()
        return scopeIds.chunked(500).flatMap { cardDao.getByDeckIdsOnce(it) }
    }

    suspend fun createDeck(
        title: String,
        description: String = "",
        categoryId: String? = null,
        parentDeckId: String? = null,
        isMainDeck: Boolean = false,
        sourceType: DeckSourceType = DeckSourceType.LOCAL,
        sourceUrl: String? = null,
        programCategoryId: String? = null,
        courseCategoryId: String? = null,
        topicCategoryId: String? = null
    ): DeckEntity {
        val now = System.currentTimeMillis()
        val effectiveCategoryId = categoryId ?: topicCategoryId ?: courseCategoryId ?: programCategoryId
        val deck = DeckEntity(
            id = UUID.randomUUID().toString(),
            title = title.trim(),
            description = description.trim(),
            categoryId = effectiveCategoryId,
            programCategoryId = programCategoryId,
            courseCategoryId = courseCategoryId,
            topicCategoryId = topicCategoryId,
            parentDeckId = parentDeckId,
            isMainDeck = isMainDeck,
            sourceType = sourceType,
            sourceUrl = sourceUrl,
            createdAt = now,
            updatedAt = now
        )
        deckDao.upsert(deck)
        logActivity(
            type = if (parentDeckId != null && !isMainDeck) ActivityType.SUBDECK_CREATED else ActivityType.DECK_CREATED,
            itemName = deck.title,
            deckId = deck.id
        )
        syncDetectedCategoriesToDatabase()
        notifyMutated()
        return deck
    }

    suspend fun moveSubdeck(deckId: String, newParentDeckId: String?): Boolean {
        val allDecks = deckDao.getAllOnce()
        if (DeckOrganizer.wouldCreateCycle(deckId, newParentDeckId, allDecks)) return false
        deckDao.setParentDeck(deckId, newParentDeckId)
        syncDetectedCategoriesToDatabase()
        notifyMutated()
        return true
    }

    suspend fun moveDecksToParent(deckIds: List<String>, newParentDeckId: String?): Int {
        return moveDecksToParentTracked(deckIds, newParentDeckId)?.beforeDecks?.size ?: 0
    }

    suspend fun moveDecksToParentTracked(
        deckIds: List<String>,
        newParentDeckId: String?
    ): UndoableAction.UpdateDecks? {
        val distinctIds = deckIds.distinct()
        if (distinctIds.isEmpty()) return null
        val allDecks = deckDao.getAllOnce()
        val byId = allDecks.associateBy { it.id }
        if (newParentDeckId != null && !byId.containsKey(newParentDeckId)) return null
        val childrenByParent = allDecks.groupBy { it.parentDeckId }
        val validIds = distinctIds.filter { id ->
            val deck = byId[id] ?: return@filter false
            if (deck.parentDeckId == newParentDeckId) return@filter false
            if (newParentDeckId == null) return@filter true
            if (id == newParentDeckId) return@filter false
            val descendants = DeckOrganizer.collectDescendantDeckIdsIndexed(id, childrenByParent)
            newParentDeckId !in descendants
        }
        if (validIds.isEmpty()) return null
        val beforeDecks = validIds.mapNotNull { byId[it] }
        val now = System.currentTimeMillis()
        db.withTransaction {
            validIds.forEach { id ->
                deckDao.setParentDeck(id, newParentDeckId, now)
            }
        }
        syncDetectedCategoriesToDatabase()
        val afterDecks = beforeDecks.map { it.copy(parentDeckId = newParentDeckId, updatedAt = now) }
        notifyMutated()
        return UndoableAction.UpdateDecks(
            description = if (beforeDecks.size == 1) "Move deck" else "Move ${beforeDecks.size} decks",
            beforeDecks = beforeDecks,
            afterDecks = afterDecks
        )
    }

    suspend fun softDeleteDecks(deckIds: List<String>): Long {
        val tracked = softDeleteDecksTracked(deckIds)
        return tracked?.afterDecks?.firstOrNull()?.deletedAt ?: System.currentTimeMillis()
    }

    suspend fun softDeleteDecksTracked(deckIds: List<String>): UndoableAction.SoftDeleteDecksBatch? {
        val distinctIds = deckIds.distinct()
        if (distinctIds.isEmpty()) return null
        val now = System.currentTimeMillis()
        val action = db.withTransaction {
            val allDecks = deckDao.getAllOnce()
            val allScopeIds = LinkedHashSet<String>()
            distinctIds.forEach { rootId ->
                allScopeIds.addAll(DeckOrganizer.collectDescendantDeckIds(rootId, allDecks))
            }
            if (allScopeIds.isEmpty()) return@withTransaction null
            val scopeList = allScopeIds.toList()
            val beforeDecks = scopeList.chunked(900).flatMap { deckDao.getByIds(it) }
            if (beforeDecks.isEmpty()) return@withTransaction null
            val beforeCards = scopeList.chunked(900).flatMap { cardDao.getByDeckIdsOnce(it) }
            scopeList.forEach { id ->
                deckDao.setDeletedAtIfActive(id, now)
                cardDao.setDeletedAtForDeckIfActive(id, now)
                noteDao.setDeletedAtForDeckIfActive(id, now)
            }
            val afterDecks = beforeDecks.map { it.copy(deletedAt = now) }
            val afterCards = beforeCards.map { it.copy(deletedAt = now) }
            UndoableAction.SoftDeleteDecksBatch(
                beforeDecks = beforeDecks,
                afterDecks = afterDecks,
                beforeCards = beforeCards,
                afterCards = afterCards
            )
        }
        if (action != null) notifyMutated()
        return action
    }

    suspend fun softDeleteCardsBatch(cardIds: List<String>): Long {
        val tracked = softDeleteCardsBatchTracked(cardIds)
        return tracked?.afterCards?.firstOrNull()?.deletedAt ?: System.currentTimeMillis()
    }

    suspend fun softDeleteCardsBatchTracked(cardIds: List<String>): UndoableAction.SoftDeleteCardsBatch? {
        val distinctIds = cardIds.distinct()
        if (distinctIds.isEmpty()) return null
        val now = System.currentTimeMillis()
        val action = db.withTransaction {
            val beforeCards = distinctIds.chunked(900)
                .flatMap { cardDao.getByIdsIncludingDeleted(it) }
                .filter { it.deletedAt == null }
            if (beforeCards.isEmpty()) return@withTransaction null
            val targetIds = beforeCards.map { it.id }
            targetIds.chunked(500).forEach { chunk ->
                cardDao.softDeleteCards(chunk, now)
            }
            val afterCards = beforeCards.map { it.copy(deletedAt = now) }
            UndoableAction.SoftDeleteCardsBatch(
                beforeCards = beforeCards,
                afterCards = afterCards
            )
        }
        if (action != null) notifyMutated()
        return action
    }

    suspend fun saveImportedStudySet(
        studySet: ImportedStudySet,
        customTitle: String? = null,
        categoryId: String? = null,
        parentDeckId: String? = null
    ): DeckEntity {
        val importPairs = studySet.cards
        val downloadedFrontImages = mutableMapOf<Int, String>()
        val downloadedBackImages = mutableMapOf<Int, String>()
        if (imageStorage != null) {
            importPairs.forEachIndexed { idx, pair ->
                val frontUrl = pair.frontImageUrl?.takeIf { it.isNotBlank() }
                val backUrl = pair.backImageUrl?.takeIf { it.isNotBlank() }
                    ?: if (frontUrl == null) pair.imageUrl?.takeIf { it.isNotBlank() } else null
                if (frontUrl != null) {
                    imageStorage.saveFromUrl(frontUrl)?.let { fileName ->
                        downloadedFrontImages[idx] = fileName
                    }
                }
                if (backUrl != null) {
                    val existingFrontFile = if (backUrl == frontUrl) downloadedFrontImages[idx] else null
                    val savedBack = existingFrontFile ?: imageStorage.saveFromUrl(backUrl)
                    savedBack?.let { fileName ->
                        downloadedBackImages[idx] = fileName
                    }
                }
            }
        }
        val saved = db.withTransaction {
            val now = System.currentTimeMillis()
            val deck = DeckEntity(
                id = UUID.randomUUID().toString(),
                title = (customTitle?.trim()?.takeIf { it.isNotBlank() } ?: studySet.title),
                description = if (studySet.sourceUrl != null) "Imported from Quizlet" else "Imported study set",
                categoryId = categoryId,
                parentDeckId = parentDeckId,
                isMainDeck = false,
                sourceType = if (studySet.sourceUrl != null) DeckSourceType.QUIZLET else DeckSourceType.LOCAL,
                sourceUrl = studySet.sourceUrl,
                createdAt = now,
                updatedAt = now
            )
            deckDao.upsert(deck)
            val cards = mutableListOf<CardEntity>()
            val imageEntities = mutableListOf<CardImageEntity>()
            importPairs.forEachIndexed { idx, pair ->
                val cardId = UUID.randomUUID().toString()
                val detectedType = CardTypeDetector.detect(
                    front = pair.front,
                    back = pair.back,
                    notes = pair.notes
                )
                cards.add(
                    CardEntity(
                        id = cardId,
                        deckId = deck.id,
                        front = pair.front,
                        back = pair.back,
                        notes = pair.notes,
                        cardType = detectedType.cardType,
                        typeMetadataJson = detectedType.metadataJson,
                        sortOrder = idx,
                        createdAt = now,
                        updatedAt = now
                    )
                )
                downloadedFrontImages[idx]?.let { fileName ->
                    imageEntities.add(
                        CardImageEntity(
                            id = UUID.randomUUID().toString(),
                            cardId = cardId,
                            side = CardSide.FRONT,
                            fileName = fileName,
                            sortOrder = 0,
                            createdAt = now
                        )
                    )
                }
                downloadedBackImages[idx]?.let { fileName ->
                    imageEntities.add(
                        CardImageEntity(
                            id = UUID.randomUUID().toString(),
                            cardId = cardId,
                            side = CardSide.BACK,
                            fileName = fileName,
                            sortOrder = 0,
                            createdAt = now
                        )
                    )
                }
            }
            cards.chunked(500).forEach { chunk ->
                cardDao.upsertAll(chunk)
            }
            if (imageEntities.isNotEmpty()) {
                imageEntities.chunked(500).forEach { cardImageDao.upsertAll(it) }
            }
            deck
        }
        if (categoryId == null && parentDeckId == null) {
            markDecksUncategorizedInDb(listOf(saved.id))
        }
        notifyMutated()
        if (importPairs.isNotEmpty()) {
            val statusDetail = buildString {
                append(if (studySet.sourceUrl != null) "Quizlet" else "Study set")
                append(" import • ${importPairs.size} cards")
                if (studySet.expectedCardCount != null && importPairs.size < studySet.expectedCardCount) {
                    append(" of ${studySet.expectedCardCount} expected (incomplete)")
                } else if (studySet.isIncomplete) {
                    append(" (incomplete)")
                }
            }
            logActivity(
                type = ActivityType.IMPORTED,
                itemName = saved.title,
                deckId = saved.id,
                details = statusDetail
            )
        }
        return saved
    }

    /**
     * Builds a low-RAM, collision-safe 100% exact duplicate index by streaming only
     * (front, back) columns for non-deleted cards in bounded pages.
     */
    suspend fun buildExactDuplicateIndexFromDb(pageSize: Int = 1000): ImportDuplicateDetector.DuplicateIndex {
        val index = ImportDuplicateDetector.index()
        var offset = 0
        while (true) {
            val page = cardDao.getFrontBackPagedOnce(pageSize, offset)
            if (page.isEmpty()) break
            page.forEach { row -> index.add(row.front, row.back) }
            if (page.size < pageSize) break
            offset += page.size
        }
        return index
    }

    suspend fun saveBulkImport(
        rows: List<BulkRowPreview>,
        targetDeckId: String?,
        newDeckTitle: String,
        categoryId: String?,
        parentDeckId: String? = null,
        skipDuplicates: Boolean,
        sourceLabel: String = "Text/file"
    ): Pair<DeckEntity, Int> {
        val filtered = rows.filter { !skipDuplicates || !it.isDuplicate || it.keepDuplicate }
        val saved = db.withTransaction {
            val now = System.currentTimeMillis()
            val deck = if (targetDeckId != null) {
                deckDao.getById(targetDeckId) ?: createDeck(
                    newDeckTitle.ifBlank { "Imported Deck" },
                    categoryId = categoryId,
                    parentDeckId = parentDeckId
                )
            } else {
                val created = DeckEntity(
                    id = UUID.randomUUID().toString(),
                    title = newDeckTitle.trim().ifBlank { "Imported Deck" },
                    description = "Bulk imported (${filtered.size} cards)",
                    categoryId = categoryId,
                    parentDeckId = parentDeckId,
                    isMainDeck = false,
                    sourceType = DeckSourceType.LOCAL,
                    createdAt = now,
                    updatedAt = now
                )
                deckDao.upsert(created)
                created
            }

            val startOrder = cardDao.getByDeckOnce(deck.id).size
            val entities = filtered.mapIndexed { idx, row ->
                val detectedType = CardTypeDetector.detect(
                    front = row.front,
                    back = row.back,
                    notes = row.notes
                )
                CardEntity(
                    id = UUID.randomUUID().toString(),
                    deckId = deck.id,
                    front = row.front,
                    back = row.back,
                    notes = row.notes,
                    cardType = detectedType.cardType,
                    typeMetadataJson = detectedType.metadataJson,
                    sortOrder = startOrder + idx,
                    createdAt = now,
                    updatedAt = now
                )
            }
            entities.chunked(500).forEach { chunk ->
                cardDao.upsertAll(chunk)
            }
            deck to entities.size
        }
        if (targetDeckId == null && categoryId == null && parentDeckId == null) {
            markDecksUncategorizedInDb(listOf(saved.first.id))
        }
        if (saved.second > 0) {
            logActivity(
                type = ActivityType.IMPORTED,
                itemName = saved.first.title,
                deckId = saved.first.id,
                details = "$sourceLabel import • ${saved.second} cards"
            )
        }
        return saved
    }

    suspend fun previewPackageDuplicates(inputStream: InputStream): ApkgDuplicatePreview {
        val dir = cacheDir ?: error("Cache directory unavailable")
        val tempFile = File.createTempFile("rush_preview_", ".tmp", dir)
        try {
            tempFile.outputStream().use { fos -> inputStream.copyTo(fos) }
            val detectedType = java.io.BufferedInputStream(java.io.FileInputStream(tempFile), 65_536).use {
                apkgManager.detectPackageType(it)
            }
            return java.io.BufferedInputStream(java.io.FileInputStream(tempFile), 65_536).use { bis ->
                when (detectedType) {
                    DetectedPackageType.RUSH, DetectedPackageType.APKJ -> previewRushArchive(bis, detectedType)
                    else -> previewApkgDuplicates(bis)
                }
            }
        } finally {
            tempFile.delete()
        }
    }

    suspend fun importPackage(
        inputStream: InputStream,
        includeProgress: Boolean = true,
        duplicateStrategy: ApkgDuplicateStrategy = ApkgDuplicateStrategy.KEEP_EXISTING,
        duplicateReviewKeys: Set<String>? = null,
        keepDuplicateKeys: Set<String> = emptySet(),
        includeCategorization: Boolean = true,
        totalBytesHint: Long = -1L,
        onProgress: ((TransferPhase, Int, String) -> Unit)? = null
    ): ApkgImportSummary {
        val dir = cacheDir ?: error("Cache directory unavailable")
        val tempFile = File.createTempFile("rush_import_", ".tmp", dir)
        try {
            onProgress?.invoke(TransferPhase.READING, 1, "Reading package file...")
            var copiedBytes = 0L
            var lastReportedPct = 1
            val buffer = ByteArray(65_536)
            tempFile.outputStream().use { fos ->
                while (true) {
                    currentCoroutineContext().ensureActive()
                    val read = inputStream.read(buffer)
                    if (read <= 0) break
                    fos.write(buffer, 0, read)
                    copiedBytes += read
                    if (onProgress != null && totalBytesHint > 0L) {
                        val pct = (1 + ((copiedBytes.toDouble() / totalBytesHint.toDouble()) * 19.0).toInt()).coerceIn(1, 20)
                        if (pct > lastReportedPct) {
                            lastReportedPct = pct
                            onProgress(TransferPhase.READING, pct, "Reading package (${copiedBytes / 1024} KB)")
                        }
                    }
                }
            }
            currentCoroutineContext().ensureActive()
            onProgress?.invoke(TransferPhase.READING, 20, "Inspecting package format...")
            val detectedType = java.io.BufferedInputStream(java.io.FileInputStream(tempFile), 65_536).use {
                apkgManager.detectPackageType(it)
            }
            val scaledProgress: ((TransferPhase, Int, String) -> Unit)? = if (onProgress != null) {
                { phase, innerPct, detail ->
                    val scaled = (20 + (innerPct.coerceIn(0, 100) * 0.80).toInt()).coerceIn(20, 100)
                    onProgress(phase, scaled, detail)
                }
            } else null
            return java.io.BufferedInputStream(java.io.FileInputStream(tempFile), 65_536).use { bis ->
                when (detectedType) {
                    DetectedPackageType.RUSH, DetectedPackageType.APKJ -> importRushArchive(
                        inputStream = bis,
                        includeProgress = includeProgress,
                        duplicateStrategy = duplicateStrategy,
                        duplicateReviewKeys = duplicateReviewKeys,
                        keepDuplicateKeys = keepDuplicateKeys,
                        includeCategorization = includeCategorization,
                        onProgress = scaledProgress
                    )
                    else -> importApkg(
                        inputStream = bis,
                        includeProgress = includeProgress,
                        duplicateStrategy = duplicateStrategy,
                        duplicateReviewKeys = duplicateReviewKeys,
                        keepDuplicateKeys = keepDuplicateKeys,
                        includeCategorization = includeCategorization,
                        onProgress = scaledProgress
                    )
                }
            }
        } finally {
            tempFile.delete()
        }
    }

    suspend fun previewRushArchive(
        inputStream: InputStream,
        detectedType: DetectedPackageType = DetectedPackageType.RUSH
    ): ApkgDuplicatePreview {
        val inspected = backupManager.readArchive(inputStream, imageStorage = null, noteAttachmentStorage = null)
        val payload = inspected.payload
        val activeDecks = payload.decks.filter { it.deletedAt == null }
        val activeDeckIds = activeDecks.map { it.id }.toSet()
        val activeCards = payload.cards.filter { it.deletedAt == null && (activeDeckIds.isEmpty() || it.deckId in activeDeckIds) }
        val activeNotes = payload.deckNotes.filter { it.deletedAt == null && (activeDeckIds.isEmpty() || it.deckId in activeDeckIds) }
        if (activeDecks.isEmpty() && activeNotes.isEmpty()) {
            return ApkgDuplicatePreview(0, 0, 0, detectedType = detectedType)
        }

        val duplicateRows = mutableListOf<ApkgDuplicateCard>()
        val duplicateIndex = buildExactDuplicateIndexFromDb()
        val cardsByDeck = activeCards.groupBy { it.deckId }
        var totalCards = 0
        activeDecks.forEach { deck ->
            val deckCards = cardsByDeck[deck.id].orEmpty()
            totalCards += deckCards.size
            deckCards.forEachIndexed { idx, c ->
                val match = duplicateIndex.findMatch(c.front, c.back)
                if (match != null) {
                    duplicateRows.add(
                        ApkgDuplicateCard(
                            key = "${deck.id}#$idx",
                            front = c.front,
                            back = c.back,
                            matchedFront = match.matchedFront,
                            matchedBack = match.matchedBack,
                            similarityPercent = match.similarityPercent
                        )
                    )
                }
                duplicateIndex.add(c.front, c.back)
            }
        }
        val activeCats = payload.categories.filter { it.deletedAt == null }
        val categorizedDecks = activeDecks.count {
            it.categoryId != null ||
                it.programCategoryId != null ||
                it.courseCategoryId != null ||
                it.topicCategoryId != null
        }
        val categorizedCards = activeCards.count { it.categoryId != null }
        val attachmentRefs = activeNotes
            .flatMap { NoteRichCodec.extractAttachmentFileNames(NoteRichCodec.decode(it.contentJson)) }
            .distinct()
            .size
        return ApkgDuplicatePreview(
            totalCards = totalCards,
            duplicateCount = duplicateRows.size,
            deckCount = activeDecks.size,
            duplicates = duplicateRows,
            hasCategorizationMetadata = activeCats.isNotEmpty() || categorizedDecks > 0 || categorizedCards > 0,
            categorizedDeckCount = categorizedDecks,
            categorizedCardCount = categorizedCards,
            noteCount = activeNotes.size,
            noteAttachmentCount = attachmentRefs,
            detectedType = detectedType
        )
    }

    suspend fun importRushArchive(
        inputStream: InputStream,
        includeProgress: Boolean = true,
        duplicateStrategy: ApkgDuplicateStrategy = ApkgDuplicateStrategy.KEEP_EXISTING,
        duplicateReviewKeys: Set<String>? = null,
        keepDuplicateKeys: Set<String> = emptySet(),
        includeCategorization: Boolean = true,
        onProgress: ((TransferPhase, Int, String) -> Unit)? = null
    ): ApkgImportSummary {
        val ctx = currentCoroutineContext()
        val inspected = backupManager.readArchive(
            inputStream = inputStream,
            imageStorage = imageStorage,
            noteAttachmentStorage = noteAttachmentStorage,
            onProgress = if (onProgress != null) {
                { phase, pct, detail ->
                    onProgress(phase, (pct.coerceIn(0, 100) * 0.45).toInt().coerceIn(0, 45), detail)
                }
            } else null,
            isCancelled = { !ctx.isActive },
            deferMediaCommit = true
        )
        try {
            ctx.ensureActive()
            val payload = inspected.payload
            val activeDecks = payload.decks.filter { it.deletedAt == null }
            val activeDeckIds = activeDecks.map { it.id }.toSet()
            val activeCards = payload.cards.filter { it.deletedAt == null && (activeDeckIds.isEmpty() || it.deckId in activeDeckIds) }
            val activeNotes = payload.deckNotes.filter { it.deletedAt == null && (activeDeckIds.isEmpty() || it.deckId in activeDeckIds) }
            if (activeDecks.isEmpty() && activeNotes.isEmpty()) {
                onProgress?.invoke(TransferPhase.COMPLETED, 100, "No active decks found in archive.")
                return ApkgImportSummary(0, 0, 0, 0, null, 0, 0, 0, detectedType = DetectedPackageType.RUSH)
            }

        val effectiveProgress = includeProgress && inspected.manifest.includeProgress
        var totalDecks = 0
        var totalCards = 0
        var cardsUpdated = 0
        var duplicatesSkipped = 0
        var reviewsImported = 0
        var categoriesRestored = 0
        var notesImported = 0
        var firstDeckId: String? = null
        var firstDeckTitle = "RUSH Archive"

        onProgress?.invoke(TransferPhase.IMPORTING, 46, "Saving categories...")
        db.withTransaction {
            val now = System.currentTimeMillis()
            val categoryIdRemap = mutableMapOf<String, String>()
            if (includeCategorization) {
                val referencedCatIds = collectReferencedCategoryIds(activeDecks, activeCards, payload.categories)
                val catMerge = mergeCategoriesInTransaction(
                    incomingCategories = payload.categories,
                    referencedCategoryIds = referencedCatIds,
                    now = now
                )
                categoryIdRemap.putAll(catMerge.idRemap)
                categoriesRestored = catMerge.categoriesAdded
            }

            onProgress?.invoke(TransferPhase.IMPORTING, 50, "Processing decks (${activeDecks.size})...")
            val allExistingDecksIncludingDeleted = deckDao.getAllIncludingDeletedOnce()
            val usedDeckIds = HashSet<String>(allExistingDecksIncludingDeleted.size + activeDecks.size).apply {
                allExistingDecksIncludingDeleted.forEach { add(it.id) }
            }
            val existingActiveById = HashMap<String, DeckEntity>(allExistingDecksIncludingDeleted.size)
            val existingActiveByParentAndTitle = HashMap<Pair<String?, String>, DeckEntity>(allExistingDecksIncludingDeleted.size)
            allExistingDecksIncludingDeleted.forEach { d ->
                if (d.deletedAt == null) {
                    existingActiveById[d.id] = d
                    existingActiveByParentAndTitle[d.parentDeckId to d.title.trim().lowercase()] = d
                }
            }
            val deckIdRemap = HashMap<String, String>(activeDecks.size)
            val uncategorizedImportedDeckIds = HashSet<String>()
            val incomingCatRecords = payload.categorizationMetadata?.records.orEmpty()

            // Topologically order incoming decks so parents always precede subdecks (O(V) Kahn's pass)
            val orderedDecks = ArrayList<DeckEntity>(activeDecks.size)
            val remaining = LinkedHashMap<String, DeckEntity>(activeDecks.size).apply {
                activeDecks.forEach { put(it.id, it) }
            }
            while (remaining.isNotEmpty()) {
                val ready = remaining.values.filter { d ->
                    d.parentDeckId == null || d.parentDeckId !in remaining
                }
                if (ready.isEmpty()) {
                    orderedDecks.addAll(remaining.values)
                    remaining.clear()
                } else {
                    orderedDecks.addAll(ready)
                    ready.forEach { remaining.remove(it.id) }
                }
            }

            val decksToUpsertBatch = ArrayList<DeckEntity>(orderedDecks.size)
            orderedDecks.forEachIndexed { dIdx, incDeck ->
                if (dIdx % 100 == 0) ctx.ensureActive()
                val resolvedParentId = incDeck.parentDeckId?.let { deckIdRemap[it] }
                val resolvedCatId = if (includeCategorization) incDeck.categoryId?.let { categoryIdRemap[it] } else null
                val resolvedProgramCatId = if (includeCategorization) incDeck.programCategoryId?.let { categoryIdRemap[it] } else null
                val resolvedCourseCatId = if (includeCategorization) incDeck.courseCategoryId?.let { categoryIdRemap[it] } else null
                val resolvedTopicCatId = if (includeCategorization) incDeck.topicCategoryId?.let { categoryIdRemap[it] } else null
                val resolvedEffectiveCatId = resolvedCatId ?: resolvedTopicCatId ?: resolvedCourseCatId ?: resolvedProgramCatId
                val titleKey = resolvedParentId to incDeck.title.trim().lowercase()
                val matchingExisting = existingActiveById[incDeck.id]
                    ?: existingActiveByParentAndTitle[titleKey]
                if (matchingExisting != null) {
                    val nextCatId = matchingExisting.categoryId ?: resolvedEffectiveCatId
                    val nextProgramId = matchingExisting.programCategoryId ?: resolvedProgramCatId
                    val nextCourseId = matchingExisting.courseCategoryId ?: resolvedCourseCatId
                    val nextTopicId = matchingExisting.topicCategoryId ?: resolvedTopicCatId
                    val nextPinned = matchingExisting.isPinned || incDeck.isPinned
                    val nextFavorite = matchingExisting.isFavorite || incDeck.isFavorite
                    val needsCategoryUpdate = includeCategorization &&
                        (
                            nextCatId != matchingExisting.categoryId ||
                                nextProgramId != matchingExisting.programCategoryId ||
                                nextCourseId != matchingExisting.courseCategoryId ||
                                nextTopicId != matchingExisting.topicCategoryId
                            )
                    val updatedDeck = if (needsCategoryUpdate || nextPinned != matchingExisting.isPinned || nextFavorite != matchingExisting.isFavorite) {
                        matchingExisting.copy(
                            categoryId = if (includeCategorization) nextCatId else matchingExisting.categoryId,
                            programCategoryId = if (includeCategorization) nextProgramId else matchingExisting.programCategoryId,
                            courseCategoryId = if (includeCategorization) nextCourseId else matchingExisting.courseCategoryId,
                            topicCategoryId = if (includeCategorization) nextTopicId else matchingExisting.topicCategoryId,
                            isPinned = nextPinned,
                            isFavorite = nextFavorite,
                            updatedAt = now
                        ).also {
                            decksToUpsertBatch.add(it)
                            existingActiveById[it.id] = it
                            existingActiveByParentAndTitle[it.parentDeckId to it.title.trim().lowercase()] = it
                        }
                    } else {
                        matchingExisting
                    }
                    deckIdRemap[incDeck.id] = updatedDeck.id
                    if (firstDeckId == null) {
                        firstDeckId = updatedDeck.id
                        firstDeckTitle = updatedDeck.title
                    }
                } else {
                    val newId = if (usedDeckIds.add(incDeck.id)) incDeck.id else UUID.randomUUID().toString()
                    usedDeckIds.add(newId)
                    val created = incDeck.copy(
                        id = newId,
                        title = incDeck.title.trim().ifBlank { "Imported Deck" },
                        categoryId = resolvedEffectiveCatId,
                        programCategoryId = resolvedProgramCatId,
                        courseCategoryId = resolvedCourseCatId,
                        topicCategoryId = resolvedTopicCatId,
                        parentDeckId = resolvedParentId,
                        isFavorite = incDeck.isFavorite,
                        createdAt = incDeck.createdAt.takeIf { it > 0L } ?: now,
                        updatedAt = incDeck.updatedAt.takeIf { it > 0L } ?: now,
                        lastStudiedAt = if (effectiveProgress) incDeck.lastStudiedAt else null,
                        deletedAt = null
                    )
                    decksToUpsertBatch.add(created)
                    existingActiveById[created.id] = created
                    existingActiveByParentAndTitle[created.parentDeckId to created.title.trim().lowercase()] = created
                    deckIdRemap[incDeck.id] = created.id
                    val incRec = incomingCatRecords[incDeck.id]
                    val hasValidIncomingMeta = includeCategorization &&
                        incRec != null &&
                        !HierarchyCategorizer.isExcludedFromCategorization(incRec)
                    val hasValidIncomingCat = includeCategorization && (
                        resolvedEffectiveCatId != null ||
                            resolvedProgramCatId != null ||
                            resolvedCourseCatId != null ||
                            resolvedTopicCatId != null
                        )
                    if (!hasValidIncomingMeta && !hasValidIncomingCat) {
                        uncategorizedImportedDeckIds.add(created.id)
                    }
                    totalDecks++
                    if (firstDeckId == null) {
                        firstDeckId = created.id
                        firstDeckTitle = created.title
                    }
                }
            }
            if (decksToUpsertBatch.isNotEmpty()) {
                decksToUpsertBatch.chunked(500).forEach { batch ->
                    ctx.ensureActive()
                    deckDao.upsertAll(batch)
                }
            }

            onProgress?.invoke(TransferPhase.IMPORTING, 56, "Processing cards (${activeCards.size})...")
            // Load ONLY existing card IDs (never full card text/rationales) so 100k+ card imports stay low-memory.
            val allExistingCardIds = cardDao.getAllIdsOnce().toMutableSet()
            val usedImageIds = cardImageDao.getAllOnce().mapTo(HashSet()) { it.id }
            val existingHistoryById = historyDao.getAllIncludingDeletedOnce().associateBy { it.id }.toMutableMap()
            val imagesByIncomingCardId = payload.cardImages.groupBy { it.cardId }
            // Include deletedAt tombstones so undo/revert state propagates monotonically across devices
            val historyByIncomingCardId = payload.reviewHistory.groupBy { it.cardId }
            val cardsByIncomingDeckId = activeCards.groupBy { it.deckId }
            val cardIdRemap = HashMap<String, String>(activeCards.size)

            val totalDecksToProcess = activeDecks.size.coerceAtLeast(1)
            activeDecks.forEachIndexed { deckIdx, incDeck ->
                ctx.ensureActive()
                val targetDeckId = deckIdRemap[incDeck.id] ?: return@forEachIndexed
                val existingDeckCards = cardDao.getByDeckOnce(targetDeckId).filter { it.deletedAt == null }
                val existingById = existingDeckCards.associateBy { it.id }.toMutableMap()
                val existingByKey = existingDeckCards
                    .associateBy { ImportDuplicateDetector.exactKey(it.front, it.back) }
                    .toMutableMap()

                val cardsToUpsert = mutableListOf<CardEntity>()
                val imagesToUpsert = mutableListOf<CardImageEntity>()
                val historyToInsert = mutableListOf<ReviewHistoryEntity>()

                cardsByIncomingDeckId[incDeck.id].orEmpty().forEachIndexed { idx, incCard ->
                    val reviewKey = "${incDeck.id}#$idx"
                    if (duplicateStrategy == ApkgDuplicateStrategy.KEEP_EXISTING &&
                        duplicateReviewKeys?.contains(reviewKey) == true &&
                        reviewKey !in keepDuplicateKeys
                    ) {
                        duplicatesSkipped++
                        return@forEachIndexed
                    }
                    val cardCatId = if (includeCategorization) incCard.categoryId?.let { categoryIdRemap[it] } else null
                    val key = ImportDuplicateDetector.exactKey(incCard.front, incCard.back)
                    val existingCard = existingById[incCard.id] ?: existingByKey[key]
                    val incomingImages = imagesByIncomingCardId[incCard.id].orEmpty()
                    val incomingHistory = historyByIncomingCardId[incCard.id].orEmpty()

                    if (existingCard != null) {
                        val effectiveStrategy = if (reviewKey in keepDuplicateKeys) {
                            ApkgDuplicateStrategy.IMPORT_SEPARATE
                        } else duplicateStrategy
                        when (effectiveStrategy) {
                            ApkgDuplicateStrategy.KEEP_EXISTING -> {
                                if (includeCategorization && existingCard.categoryId == null && cardCatId != null) {
                                    cardDao.setCategory(existingCard.id, cardCatId, now)
                                }
                                cardIdRemap[incCard.id] = existingCard.id
                                duplicatesSkipped++
                                return@forEachIndexed
                            }
                            ApkgDuplicateStrategy.UPDATE_EXISTING -> {
                                val importedFsrsTs = effectiveFsrsUpdatedAt(incCard)
                                val existingFsrsTs = effectiveFsrsUpdatedAt(existingCard)
                                val shouldUpdateFsrs = effectiveProgress && (
                                    importedFsrsTs > existingFsrsTs ||
                                        (existingFsrsTs == 0L && existingCard.status == CardStatus.NEW && existingCard.reviewCount == 0 && (incCard.reviewCount > 0 || incCard.status != CardStatus.NEW))
                                    )
                                val importedLastCram = incCard.lastCramStudiedAt ?: 0L
                                val existingLastCram = existingCard.lastCramStudiedAt ?: 0L
                                val shouldUpdateCram = effectiveProgress && (
                                    (existingCard.cramReviewCount == 0 && existingCard.cramDifficulty == CramDifficulty.NONE && (incCard.cramReviewCount > 0 || incCard.cramDifficulty != CramDifficulty.NONE)) ||
                                    importedLastCram > existingLastCram
                                )
                                val importedContentTs = effectiveContentUpdatedAt(incCard)
                                val existingContentTs = effectiveContentUpdatedAt(existingCard)
                                val shouldUpdateContent = importedContentTs >= existingContentTs
                                val updatedCard = existingCard.copy(
                                    front = if (shouldUpdateContent) incCard.front else existingCard.front,
                                    back = if (shouldUpdateContent) incCard.back else existingCard.back,
                                    notes = if (shouldUpdateContent) incCard.notes else existingCard.notes,
                                    categoryId = existingCard.categoryId ?: cardCatId,
                                    cardType = if (shouldUpdateContent) incCard.cardType else existingCard.cardType,
                                    typeMetadataJson = if (shouldUpdateContent) {
                                        CardTypeDetector.mergeStudentEvidencePreservingContent(
                                            contentWinnerJson = incCard.typeMetadataJson ?: existingCard.typeMetadataJson,
                                            otherJson = existingCard.typeMetadataJson
                                        )
                                    } else {
                                        CardTypeDetector.mergeStudentEvidencePreservingContent(
                                            contentWinnerJson = existingCard.typeMetadataJson ?: incCard.typeMetadataJson,
                                            otherJson = incCard.typeMetadataJson
                                        )
                                    },
                                    isFavorite = existingCard.isFavorite || incCard.isFavorite,
                                    cramDifficulty = if (shouldUpdateCram) incCard.cramDifficulty else existingCard.cramDifficulty,
                                    cramReviewCount = if (shouldUpdateCram) incCard.cramReviewCount else existingCard.cramReviewCount,
                                    lastCramStudiedAt = if (shouldUpdateCram) incCard.lastCramStudiedAt else existingCard.lastCramStudiedAt,
                                    status = if (shouldUpdateFsrs) incCard.status else existingCard.status,
                                    difficulty = if (shouldUpdateFsrs) incCard.difficulty else existingCard.difficulty,
                                    stability = if (shouldUpdateFsrs) incCard.stability else existingCard.stability,
                                    intervalDays = if (shouldUpdateFsrs) incCard.intervalDays else existingCard.intervalDays,
                                    previousIntervalDays = if (shouldUpdateFsrs) incCard.previousIntervalDays else existingCard.previousIntervalDays,
                                    learningStepIndex = if (shouldUpdateFsrs) incCard.learningStepIndex else existingCard.learningStepIndex,
                                    reviewCount = if (shouldUpdateFsrs) incCard.reviewCount else existingCard.reviewCount,
                                    correctCount = if (shouldUpdateFsrs) incCard.correctCount else existingCard.correctCount,
                                    lapses = if (shouldUpdateFsrs) incCard.lapses else existingCard.lapses,
                                    lastReviewedAt = if (shouldUpdateFsrs) incCard.lastReviewedAt else existingCard.lastReviewedAt,
                                    dueAt = if (shouldUpdateFsrs) incCard.dueAt else existingCard.dueAt,
                                    contentUpdatedAt = maxOf(existingContentTs, if (shouldUpdateContent) importedContentTs else existingContentTs),
                                    fsrsStateUpdatedAt = maxOf(existingFsrsTs, if (shouldUpdateFsrs) importedFsrsTs else existingFsrsTs),
                                    updatedAt = maxOf(existingCard.updatedAt, incCard.updatedAt, importedFsrsTs, importedLastCram)
                                )
                                cardsToUpsert.add(updatedCard)
                                existingById[existingCard.id] = updatedCard
                                existingByKey[key] = updatedCard
                                cardIdRemap[incCard.id] = existingCard.id
                                cardsUpdated++

                                val existingCardImgs = cardImageDao.getByCardOnce(existingCard.id)
                                if (shouldUpdateContent || (existingCardImgs.isEmpty() && incomingImages.isNotEmpty())) {
                                    val existingImgByKey = existingCardImgs.associateBy { it.side to it.fileName }
                                    val desiredIds = HashSet<String>(incomingImages.size)
                                    incomingImages.forEach { img ->
                                        val matchedExisting = existingImgByKey[img.side to img.fileName]
                                        val stableImgId = when {
                                            matchedExisting != null -> matchedExisting.id
                                            img.id.isNotBlank() && usedImageIds.add(img.id) -> img.id
                                            else -> UUID.randomUUID().toString().also { usedImageIds.add(it) }
                                        }
                                        desiredIds.add(stableImgId)
                                        imagesToUpsert.add(
                                            img.copy(
                                                id = stableImgId,
                                                cardId = existingCard.id
                                            )
                                        )
                                    }
                                    val obsoleteIds = existingCardImgs.map { it.id }.filter { it !in desiredIds }
                                    if (obsoleteIds.isNotEmpty()) {
                                        obsoleteIds.chunked(500).forEach { cardImageDao.deleteByIds(it) }
                                    }
                                }
                                if (effectiveProgress && incomingHistory.isNotEmpty()) {
                                    val existingHistoryKeys = historyDao.getByCardOnce(existingCard.id)
                                        .map { it.reviewedAt to it.rating }
                                        .toSet()
                                    incomingHistory.forEach { rev ->
                                        val stableId = rev.id.takeIf { it.isNotBlank() } ?: UUID.randomUUID().toString()
                                        val curRev = existingHistoryById[stableId]
                                        if (curRev != null) {
                                            val mergedDeletedAt = when {
                                                rev.deletedAt != null && (curRev.deletedAt == null || rev.deletedAt > curRev.deletedAt) -> rev.deletedAt
                                                else -> curRev.deletedAt
                                            }
                                            val mergedLocalDate = curRev.reviewedLocalDate?.takeIf { it.isNotBlank() } ?: rev.reviewedLocalDate
                                            if (mergedDeletedAt != curRev.deletedAt || mergedLocalDate != curRev.reviewedLocalDate) {
                                                val updatedRev = curRev.copy(
                                                    deletedAt = mergedDeletedAt,
                                                    reviewedLocalDate = mergedLocalDate
                                                )
                                                historyToInsert.add(updatedRev)
                                                existingHistoryById[stableId] = updatedRev
                                            }
                                        } else if (rev.deletedAt != null || (rev.reviewedAt to rev.rating) !in existingHistoryKeys) {
                                            val insertedRev = rev.copy(
                                                id = stableId,
                                                cardId = existingCard.id,
                                                deckId = targetDeckId
                                            )
                                            historyToInsert.add(insertedRev)
                                            existingHistoryById[stableId] = insertedRev
                                            if (rev.deletedAt == null) reviewsImported++
                                        }
                                    }
                                }
                                return@forEachIndexed
                            }
                            ApkgDuplicateStrategy.IMPORT_SEPARATE -> Unit
                        }
                    }

                    val targetCardId = if (allExistingCardIds.add(incCard.id)) incCard.id else UUID.randomUUID().toString()
                    allExistingCardIds.add(targetCardId)
                    val newCard = CardEntity(
                        id = targetCardId,
                        deckId = targetDeckId,
                        front = incCard.front,
                        back = incCard.back,
                        notes = incCard.notes,
                        categoryId = cardCatId,
                        cardType = incCard.cardType,
                        typeMetadataJson = incCard.typeMetadataJson,
                        isFavorite = incCard.isFavorite,
                        cramDifficulty = if (effectiveProgress) incCard.cramDifficulty else CramDifficulty.NONE,
                        cramReviewCount = if (effectiveProgress) incCard.cramReviewCount else 0,
                        lastCramStudiedAt = if (effectiveProgress) incCard.lastCramStudiedAt else null,
                        status = if (effectiveProgress) incCard.status else CardStatus.NEW,
                        difficulty = if (effectiveProgress) incCard.difficulty else 5.0,
                        stability = if (effectiveProgress) incCard.stability else 0.0,
                        intervalDays = if (effectiveProgress) incCard.intervalDays else 0.0,
                        previousIntervalDays = if (effectiveProgress) incCard.previousIntervalDays else 0.0,
                        learningStepIndex = if (effectiveProgress) incCard.learningStepIndex else 0,
                        reviewCount = if (effectiveProgress) incCard.reviewCount else 0,
                        correctCount = if (effectiveProgress) incCard.correctCount else 0,
                        lapses = if (effectiveProgress) incCard.lapses else 0,
                        lastReviewedAt = if (effectiveProgress) incCard.lastReviewedAt else null,
                        dueAt = if (effectiveProgress) incCard.dueAt else null,
                        sortOrder = incCard.sortOrder,
                        createdAt = incCard.createdAt.takeIf { it > 0L } ?: now,
                        updatedAt = incCard.updatedAt.takeIf { it > 0L } ?: now,
                        contentUpdatedAt = effectiveContentUpdatedAt(incCard).takeIf { it > 0L } ?: now,
                        fsrsStateUpdatedAt = if (effectiveProgress) effectiveFsrsUpdatedAt(incCard) else 0L,
                        deletedAt = null
                    )
                    cardsToUpsert.add(newCard)
                    if (existingCard == null) {
                        existingById[targetCardId] = newCard
                        existingByKey[key] = newCard
                    }
                    cardIdRemap[incCard.id] = targetCardId
                    totalCards++

                    incomingImages.forEach { img ->
                        val stableImgId = if (img.id.isNotBlank() && usedImageIds.add(img.id)) {
                            img.id
                        } else {
                            UUID.randomUUID().toString().also { usedImageIds.add(it) }
                        }
                        imagesToUpsert.add(
                            img.copy(
                                id = stableImgId,
                                cardId = targetCardId
                            )
                        )
                    }
                    if (effectiveProgress) {
                        incomingHistory.forEach { rev ->
                            val stableId = if (rev.id.isNotBlank() && rev.id !in existingHistoryById) {
                                rev.id
                            } else if (rev.id.isNotBlank() && existingCard == null) {
                                // Already exists (e.g., tombstone or cross-deck import); update tombstone if needed without duplicating
                                val curRev = existingHistoryById[rev.id]!!
                                if (rev.deletedAt != null && (curRev.deletedAt == null || rev.deletedAt > curRev.deletedAt)) {
                                    val updatedRev = curRev.copy(deletedAt = rev.deletedAt)
                                    historyToInsert.add(updatedRev)
                                    existingHistoryById[rev.id] = updatedRev
                                }
                                return@forEach
                            } else {
                                // IMPORT_SEPARATE duplicate card needs a distinct review row ID
                                UUID.randomUUID().toString()
                            }
                            val insertedRev = rev.copy(
                                id = stableId,
                                cardId = targetCardId,
                                deckId = targetDeckId
                            )
                            historyToInsert.add(insertedRev)
                            existingHistoryById[stableId] = insertedRev
                            if (rev.deletedAt == null) reviewsImported++
                        }
                    }
                }

                if (cardsToUpsert.isNotEmpty()) {
                    cardsToUpsert.chunked(500).forEach { cardDao.upsertAll(it) }
                }
                if (imagesToUpsert.isNotEmpty()) {
                    imagesToUpsert.chunked(500).forEach { cardImageDao.upsertAll(it) }
                }
                if (historyToInsert.isNotEmpty()) {
                    historyToInsert.chunked(500).forEach { historyDao.upsertAll(it) }
                }
                val importPct = (56 + (((deckIdx + 1).toDouble() / totalDecksToProcess.toDouble()) * 32.0).toInt()).coerceIn(56, 88)
                if (deckIdx % 5 == 0 || deckIdx == totalDecksToProcess - 1) {
                    onProgress?.invoke(
                        TransferPhase.IMPORTING,
                        importPct,
                        "Processing cards (${deckIdx + 1}/$totalDecksToProcess decks, $totalCards cards)..."
                    )
                }
            }

            onProgress?.invoke(TransferPhase.FINALIZING, 90, "Saving categories & notes...")
            if (effectiveProgress && payload.cramSessions.isNotEmpty()) {
                val existingSessionIds = cramSessionDao.getAllSessionsOnce().map { it.id }.toMutableSet()
                val sessionIdRemap = HashMap<String, String>()
                val remappedSessions = payload.cramSessions.mapNotNull { sess ->
                    val newDeckId = deckIdRemap[sess.deckId] ?: return@mapNotNull null
                    val needsSeparateId = (duplicateStrategy == ApkgDuplicateStrategy.IMPORT_SEPARATE || newDeckId != sess.deckId) &&
                        sess.id in existingSessionIds
                    val targetSessionId = if (needsSeparateId) {
                        UUID.randomUUID().toString()
                    } else {
                        sess.id
                    }
                    existingSessionIds.add(targetSessionId)
                    sessionIdRemap[sess.id] = targetSessionId
                    val decodedOrder = CramSessionEngine.decodeCardIdsOrder(sess.cardIdsOrderJson)
                    val remappedOrder = decodedOrder.mapNotNull { cid -> cardIdRemap[cid] }
                    val nextOrderJson = if (decodedOrder.isNotEmpty()) {
                        CramSessionEngine.encodeCardIdsOrder(remappedOrder)
                    } else {
                        sess.cardIdsOrderJson
                    }
                    sess.copy(
                        id = targetSessionId,
                        deckId = newDeckId,
                        cardIdsOrderJson = nextOrderJson
                    )
                }
                val remappedStates = payload.cramQuestionStates.mapNotNull { st ->
                    val targetSessionId = sessionIdRemap[st.sessionId] ?: return@mapNotNull null
                    val newCardId = cardIdRemap[st.cardId] ?: return@mapNotNull null
                    val targetStateId = if (targetSessionId != st.sessionId || newCardId != st.cardId) {
                        UUID.randomUUID().toString()
                    } else {
                        st.id
                    }
                    st.copy(
                        id = targetStateId,
                        sessionId = targetSessionId,
                        cardId = newCardId
                    )
                }
                if (remappedSessions.isNotEmpty()) {
                    mergeCramSessionsInTransaction(remappedSessions, remappedStates)
                }
            }

            if (activeNotes.isNotEmpty()) {
                val remappedNotes = activeNotes.mapNotNull { note ->
                    val newDeckId = deckIdRemap[note.deckId] ?: return@mapNotNull null
                    note.copy(deckId = newDeckId)
                }
                notesImported = mergeNotesInTransaction(remappedNotes)
            }

            if (effectiveProgress && payload.diagnosticAssessments.isNotEmpty()) {
                val remappedResults = payload.diagnosticQuestionResults.map { res ->
                    res.copy(
                        cardId = cardIdRemap[res.cardId] ?: res.cardId,
                        sourceDeckId = deckIdRemap[res.sourceDeckId] ?: res.sourceDeckId,
                        categoryIdSnapshot = res.categoryIdSnapshot?.let { categoryIdRemap[it] ?: it }
                    )
                }
                mergeDiagnosticBackupInTransaction(
                    incomingAssessments = payload.diagnosticAssessments,
                    incomingResults = remappedResults,
                    incomingSettings = payload.settings
                )
            }
            if (effectiveProgress && payload.activityLogs.isNotEmpty()) {
                val remappedLogs = payload.activityLogs.map { log ->
                    log.copy(deckId = log.deckId?.let { deckIdRemap[it] ?: it })
                }
                remappedLogs.chunked(500).forEach { activityLogDao.insertIgnore(it) }
            }
            mergePortableSettingsInTransaction(
                incomingSettings = payload.settings,
                replaceExisting = false,
                includeProgress = effectiveProgress
            )
            mergeFsrsParameterSetsInTransaction(payload.fsrsParameterSets)
            persistRestoredCategorizationInTransaction(
                incoming = if (includeCategorization) payload.categorizationMetadata else null,
                categoryIdRemap = categoryIdRemap,
                replaceExisting = false,
                uncategorizedDeckIds = uncategorizedImportedDeckIds,
                deckIdRemap = deckIdRemap
            )
        }
            // Promote staged media only after the DB transaction commits cleanly (M-02).
            val committedMediaCount = inspected.stagedMediaSession?.commitToLiveStorage() ?: inspected.restoredAttachmentCount

            onProgress?.invoke(TransferPhase.FINALIZING, 96, "Saving categories...")
            if (includeCategorization) {
                syncDetectedCategoriesToDatabase()
            }
            onProgress?.invoke(TransferPhase.FINALIZING, 99, "Finalizing import...")
            val modeLabel = if (effectiveProgress) "with progress" else "without progress"
            val notesDetail = if (notesImported > 0) " • $notesImported note(s)" else ""
            logActivity(
                type = ActivityType.APKG_IMPORTED,
                itemName = firstDeckTitle,
                deckId = firstDeckId,
                details = "RUSH (.rush) import • $totalCards cards imported$notesDetail • $duplicatesSkipped duplicates skipped • $cardsUpdated updated ($modeLabel)"
            )
            notifyMutated()
            val note = buildString {
                if (!inspected.manifest.includeProgress && includeProgress) {
                    append("This .rush archive was exported without study progress; cards were imported as new.")
                } else if (effectiveProgress && (totalCards > 0 || cardsUpdated > 0)) {
                    append("RUSH native metadata, FSRS scheduling, card types, categories, media, and notes were preserved.")
                }
                if (inspected.missingAttachmentCount > 0) {
                    if (isNotEmpty()) append(" ")
                    append("${inspected.missingAttachmentCount} note attachment(s) were missing in the archive.")
                }
            }.takeIf { it.isNotBlank() }

            return ApkgImportSummary(
                decksAdded = totalDecks,
                cardsAdded = totalCards,
                duplicatesSkipped = duplicatesSkipped,
                reviewsImported = reviewsImported,
                progressNote = note,
                cardsUpdated = cardsUpdated,
                categoriesRestored = categoriesRestored,
                notesImported = notesImported,
                noteAttachmentsRestored = committedMediaCount.coerceAtLeast(inspected.restoredAttachmentCount),
                missingNoteAttachments = inspected.missingAttachmentCount,
                detectedType = DetectedPackageType.RUSH
            )
        } finally {
            inspected.stagedMediaSession?.discard()
        }
    }

    suspend fun previewApkgDuplicates(inputStream: InputStream): ApkgDuplicatePreview {
        val dir = cacheDir ?: error("Cache directory unavailable")
        val packageResult = apkgManager.importApkgPackage(
            inputStream = inputStream,
            imageStorage = null,
            cacheDir = dir,
            includeProgress = false,
            noteAttachmentStorage = null
        )
        val importedDecks = packageResult.decks
        if (importedDecks.isEmpty() && packageResult.notes.isEmpty()) return ApkgDuplicatePreview(0, 0, 0)

        var totalCards = 0
        val duplicateRows = mutableListOf<ApkgDuplicateCard>()
        val duplicateIndex = buildExactDuplicateIndexFromDb()

        importedDecks.forEach { impDeck ->
            totalCards += impDeck.cards.size
            impDeck.cards.forEachIndexed { idx, c ->
                val match = duplicateIndex.findMatch(c.front, c.back)
                if (match != null) {
                    duplicateRows.add(
                        ApkgDuplicateCard(
                            key = "${impDeck.fullPathName}#$idx",
                            front = c.front,
                            back = c.back,
                            matchedFront = match.matchedFront,
                            matchedBack = match.matchedBack,
                            similarityPercent = match.similarityPercent
                        )
                    )
                }
                duplicateIndex.add(c.front, c.back)
            }
        }
        val attachmentRefs = packageResult.notes
            .flatMap { NoteRichCodec.extractAttachmentFileNames(NoteRichCodec.decode(it.contentJson)) }
            .distinct()
            .size
        return ApkgDuplicatePreview(
            totalCards = totalCards,
            duplicateCount = duplicateRows.size,
            deckCount = importedDecks.size,
            duplicates = duplicateRows,
            hasCategorizationMetadata = packageResult.categoryMetadata.hasCategorization,
            categorizedDeckCount = packageResult.categoryMetadata.deckCategories.size,
            categorizedCardCount = packageResult.categoryMetadata.cardCategories.size,
            noteCount = packageResult.notes.size,
            noteAttachmentCount = attachmentRefs
        )
    }

    suspend fun importApkg(
        inputStream: InputStream,
        includeProgress: Boolean = true,
        duplicateStrategy: ApkgDuplicateStrategy = ApkgDuplicateStrategy.KEEP_EXISTING,
        duplicateReviewKeys: Set<String>? = null,
        keepDuplicateKeys: Set<String> = emptySet(),
        includeCategorization: Boolean = true,
        onProgress: ((TransferPhase, Int, String) -> Unit)? = null
    ): ApkgImportSummary {
        val ctx = currentCoroutineContext()
        val dir = cacheDir ?: error("Cache directory unavailable")
        onProgress?.invoke(TransferPhase.PROCESSING, 15, "Extracting Anki (.apkg) database & media...")
        val packageResult = apkgManager.importApkgPackage(
            inputStream = inputStream,
            imageStorage = imageStorage,
            cacheDir = dir,
            includeProgress = includeProgress,
            noteAttachmentStorage = noteAttachmentStorage
        )
        ctx.ensureActive()
        val importedDecks = packageResult.decks
        if (importedDecks.isEmpty() && packageResult.notes.isEmpty()) {
            onProgress?.invoke(TransferPhase.COMPLETED, 100, "No decks found in APKG package.")
            return ApkgImportSummary(0, 0, 0, 0, null, 0, 0, 0)
        }
        onProgress?.invoke(TransferPhase.IMPORTING, 45, "Importing ${importedDecks.size} deck(s)...")

        var totalDecks = 0
        var totalCards = 0
        var cardsUpdated = 0
        var duplicatesSkipped = 0
        var reviewsImported = 0
        var categoriesRestored = 0
        var notesImported = 0
        var firstDeckId: String? = null
        var firstDeckTitle = "Anki Package"

        db.withTransaction {
            val now = System.currentTimeMillis()
            val existingDecks = deckDao.getAllOnce().toMutableList()
            val existingCategories = categoryDao.getAllOnce().toMutableList()
            val createdByPath = mutableMapOf<String, DeckEntity>()
            val uncategorizedApkgDeckIds = mutableSetOf<String>()
            val categoryDefByLowerName = packageResult.categoryMetadata.categories
                .associateBy { it.name.trim().lowercase() }

            fun resolveImportedLevel(rawLevel: String?, parentCategoryId: String?, catNameLower: String): CategoryLevel {
                rawLevel?.trim()?.uppercase()?.let { lvlName ->
                    runCatching { CategoryLevel.valueOf(lvlName) }.getOrNull()?.let { return it }
                }
                val parentCat = parentCategoryId?.let { pid -> existingCategories.firstOrNull { it.id == pid } }
                if (parentCat != null) {
                    return when (parentCat.level) {
                        CategoryLevel.PROGRAM -> CategoryLevel.COURSE
                        CategoryLevel.COURSE, CategoryLevel.TOPIC, CategoryLevel.GENERAL -> CategoryLevel.TOPIC
                    }
                }
                val isReferencedAsParent = packageResult.categoryMetadata.categories.any {
                    it.parentName?.trim()?.lowercase() == catNameLower
                }
                return if (isReferencedAsParent) CategoryLevel.PROGRAM else CategoryLevel.GENERAL
            }

            fun resolveChainCategoryIds(catId: String?): Triple<String?, String?, String?> {
                var progId: String? = null
                var courseId: String? = null
                var topicId: String? = null
                var cursorId = catId
                val visited = HashSet<String>()
                while (cursorId != null && visited.add(cursorId)) {
                    val cat = existingCategories.firstOrNull { it.id == cursorId } ?: break
                    when (cat.level) {
                        CategoryLevel.PROGRAM -> if (progId == null) progId = cat.id
                        CategoryLevel.COURSE -> if (courseId == null) courseId = cat.id
                        CategoryLevel.TOPIC -> if (topicId == null) topicId = cat.id
                        CategoryLevel.GENERAL -> Unit
                    }
                    cursorId = cat.parentCategoryId
                }
                return Triple(progId, courseId, topicId)
            }

            suspend fun resolveOrCreateCategoryId(rawName: String?, visiting: MutableSet<String> = mutableSetOf()): String? {
                if (!includeCategorization) return null
                val cleanName = rawName
                    ?.trim()
                    ?.takeIf { it.isNotBlank() && !it.equals("Uncategorized", ignoreCase = true) }
                    ?: return null
                val lower = cleanName.lowercase()
                val def = categoryDefByLowerName[lower]

                if (!visiting.add(lower)) return null
                val parentId = try {
                    def?.parentName?.let { pName ->
                        if (!pName.equals(cleanName, ignoreCase = true)) resolveOrCreateCategoryId(pName, visiting) else null
                    }
                } finally {
                    visiting.remove(lower)
                }

                val inferredLevel = resolveImportedLevel(def?.level, parentId, lower)
                val exactMatch = existingCategories.firstOrNull {
                    it.parentCategoryId == parentId &&
                        it.level == inferredLevel &&
                        it.name.trim().equals(cleanName, ignoreCase = true)
                }
                if (exactMatch != null) return exactMatch.id

                val fallbackMatch = existingCategories.firstOrNull {
                    it.parentCategoryId == parentId &&
                        it.name.trim().equals(cleanName, ignoreCase = true) &&
                        (it.level == CategoryLevel.GENERAL || inferredLevel == CategoryLevel.GENERAL || def?.level == null)
                } ?: existingCategories.firstOrNull {
                    it.name.trim().equals(cleanName, ignoreCase = true) &&
                        (parentId == null || it.parentCategoryId == null || it.parentCategoryId == parentId)
                }
                if (fallbackMatch != null) {
                    if (fallbackMatch.level == CategoryLevel.GENERAL && inferredLevel != CategoryLevel.GENERAL) {
                        val upgraded = fallbackMatch.copy(
                            level = inferredLevel,
                            parentCategoryId = fallbackMatch.parentCategoryId ?: parentId,
                            updatedAt = now
                        )
                        categoryDao.upsert(upgraded)
                        val idx = existingCategories.indexOfFirst { it.id == fallbackMatch.id }
                        if (idx >= 0) existingCategories[idx] = upgraded
                    }
                    return fallbackMatch.id
                }

                val createdCat = CategoryEntity(
                    id = UUID.randomUUID().toString(),
                    name = cleanName,
                    parentCategoryId = if (inferredLevel == CategoryLevel.PROGRAM) null else parentId,
                    level = inferredLevel,
                    description = def?.description.orEmpty(),
                    colorHex = def?.colorHex?.takeIf { it.isNotBlank() } ?: "#7C4DFF",
                    sortOrder = existingCategories.size,
                    createdAt = now,
                    updatedAt = now
                )
                categoryDao.upsert(createdCat)
                existingCategories.add(createdCat)
                categoriesRestored++
                return createdCat.id
            }

            if (includeCategorization) {
                // Create root categories before children so parent levels resolve deterministically
                val sortedDefs = packageResult.categoryMetadata.categories.sortedBy {
                    if (it.parentName.isNullOrBlank()) 0 else 1
                }
                sortedDefs.forEach { def ->
                    resolveOrCreateCategoryId(def.name)
                }
            }

            val createdByPathLower = mutableMapOf<String, DeckEntity>()
            val cardCategoryByKey = packageResult.categoryMetadata.cardCategories
                .associate { entry ->
                    Triple(
                        entry.deckPath.trim().lowercase(),
                        entry.front.trim().lowercase(),
                        entry.back.trim().lowercase()
                    ) to entry.categoryName
                }

            val totalApkgDecks = importedDecks.size.coerceAtLeast(1)
            importedDecks.forEachIndexed { apkgDeckIdx, impDeck ->
                ctx.ensureActive()
                val resolvedCategoryId = resolveOrCreateCategoryId(impDeck.categoryName)

                val segments = impDeck.pathSegments.ifEmpty {
                    listOfNotNull(impDeck.mainDeckTitle, impDeck.title)
                }
                var currentParentId: String? = null
                var leafDeck: DeckEntity? = null

                segments.forEachIndexed { segIdx, segTitle ->
                    val pathKey = segments.take(segIdx + 1).joinToString("::")
                    val isLeaf = segIdx == segments.lastIndex
                    val cached = createdByPath[pathKey]
                    if (cached != null) {
                        currentParentId = cached.id
                        if (isLeaf) leafDeck = cached
                    } else {
                        val matchingExisting = existingDecks.firstOrNull {
                            it.parentDeckId == currentParentId && it.title.equals(segTitle, ignoreCase = true)
                        }
                        val (resolvedProgId, resolvedCourseId, resolvedTopicId) =
                            if (includeCategorization && isLeaf) resolveChainCategoryIds(resolvedCategoryId) else Triple(null, null, null)
                        if (matchingExisting != null) {
                            val updatedLeaf = if (includeCategorization && isLeaf && matchingExisting.categoryId == null && resolvedCategoryId != null) {
                                matchingExisting.copy(
                                    categoryId = resolvedCategoryId,
                                    programCategoryId = matchingExisting.programCategoryId ?: resolvedProgId,
                                    courseCategoryId = matchingExisting.courseCategoryId ?: resolvedCourseId,
                                    topicCategoryId = matchingExisting.topicCategoryId ?: resolvedTopicId,
                                    updatedAt = now
                                ).also {
                                    deckDao.upsert(it)
                                }
                            } else {
                                matchingExisting
                            }
                            createdByPath[pathKey] = updatedLeaf
                            createdByPathLower[pathKey.lowercase()] = updatedLeaf
                            currentParentId = updatedLeaf.id
                            if (isLeaf) leafDeck = updatedLeaf
                        } else {
                            val created = DeckEntity(
                                id = UUID.randomUUID().toString(),
                                title = segTitle,
                                description = if (isLeaf) "Imported from Anki (.apkg)" else "Imported Anki Deck",
                                categoryId = if (includeCategorization && isLeaf) resolvedCategoryId else null,
                                programCategoryId = resolvedProgId,
                                courseCategoryId = resolvedCourseId,
                                topicCategoryId = resolvedTopicId,
                                parentDeckId = currentParentId,
                                isMainDeck = !isLeaf,
                                sourceType = DeckSourceType.LOCAL,
                                createdAt = now,
                                updatedAt = now
                            )
                            deckDao.upsert(created)
                            existingDecks.add(created)
                            createdByPath[pathKey] = created
                            createdByPathLower[pathKey.lowercase()] = created
                            if (created.categoryId == null) {
                                uncategorizedApkgDeckIds.add(created.id)
                            }
                            totalDecks++
                            currentParentId = created.id
                            if (isLeaf) leafDeck = created
                        }
                    }
                }

                val deck = leafDeck ?: return@forEachIndexed
                if (firstDeckId == null) {
                    firstDeckId = deck.id
                    firstDeckTitle = deck.title
                }

                val existingCardsByKey = cardDao.getByDeckOnce(deck.id)
                    .associateBy { ImportDuplicateDetector.exactKey(it.front, it.back) }
                    .toMutableMap()

                val cardEntities = mutableListOf<CardEntity>()
                val imageEntities = mutableListOf<CardImageEntity>()
                val historyEntities = mutableListOf<ReviewHistoryEntity>()

                impDeck.cards.forEachIndexed { idx, c ->
                    val reviewKey = "${impDeck.fullPathName}#$idx"
                    if (duplicateStrategy == ApkgDuplicateStrategy.KEEP_EXISTING &&
                        duplicateReviewKeys?.contains(reviewKey) == true &&
                        reviewKey !in keepDuplicateKeys
                    ) {
                        duplicatesSkipped++
                        return@forEachIndexed
                    }
                    val key = ImportDuplicateDetector.exactKey(c.front, c.back)
                    val legacyLowerKey = c.front.trim().lowercase() to c.back.trim().lowercase()
                    val cardCatId = if (includeCategorization) {
                        val cardCatName = cardCategoryByKey[Triple(impDeck.fullPathName.trim().lowercase(), legacyLowerKey.first, legacyLowerKey.second)]
                        resolveOrCreateCategoryId(cardCatName)
                    } else null
                    val existingCard = existingCardsByKey[key]

                    if (existingCard != null) {
                        val effectiveDuplicateStrategy = if (reviewKey in keepDuplicateKeys) {
                            ApkgDuplicateStrategy.IMPORT_SEPARATE
                        } else duplicateStrategy
                        when (effectiveDuplicateStrategy) {
                            ApkgDuplicateStrategy.KEEP_EXISTING -> {
                                if (includeCategorization && existingCard.categoryId == null && cardCatId != null) {
                                    cardDao.setCategory(existingCard.id, cardCatId, now)
                                }
                                duplicatesSkipped++
                                return@forEachIndexed
                            }
                            ApkgDuplicateStrategy.UPDATE_EXISTING -> {
                                val importedLastRev = c.lastReviewedAt ?: 0L
                                val existingLastRev = existingCard.lastReviewedAt ?: 0L
                                val shouldUpdateProgress = includeProgress && (
                                    existingCard.status == CardStatus.NEW ||
                                    existingCard.reviewCount == 0 ||
                                    importedLastRev > existingLastRev
                                )
                                val detectedImport = CardTypeDetector.detect(
                                    front = c.front,
                                    back = c.back,
                                    notes = existingCard.notes,
                                    existingMetadataJson = existingCard.typeMetadataJson,
                                    isClozeModel = ClozeParser.hasClozeSyntax(c.front),
                                    currentCardType = existingCard.cardType
                                )
                                val updatedCard = existingCard.copy(
                                    front = c.front,
                                    back = c.back,
                                    categoryId = existingCard.categoryId ?: cardCatId,
                                    cardType = detectedImport.cardType,
                                    typeMetadataJson = detectedImport.metadataJson,
                                    cramDifficulty = if (shouldUpdateProgress) c.cramDifficulty else existingCard.cramDifficulty,
                                    lastCramStudiedAt = if (shouldUpdateProgress && c.cramDifficulty != CramDifficulty.NONE) c.lastReviewedAt else existingCard.lastCramStudiedAt,
                                    status = if (shouldUpdateProgress) c.status else existingCard.status,
                                    intervalDays = if (shouldUpdateProgress) c.intervalDays else existingCard.intervalDays,
                                    stability = if (shouldUpdateProgress) c.stability else existingCard.stability,
                                    difficulty = if (shouldUpdateProgress) c.difficulty else existingCard.difficulty,
                                    dueAt = if (shouldUpdateProgress) c.dueAt else existingCard.dueAt,
                                    reviewCount = if (shouldUpdateProgress) c.reviewCount else existingCard.reviewCount,
                                    correctCount = if (shouldUpdateProgress) c.correctCount else existingCard.correctCount,
                                    lapses = if (shouldUpdateProgress) c.lapses else existingCard.lapses,
                                    lastReviewedAt = if (shouldUpdateProgress) c.lastReviewedAt else existingCard.lastReviewedAt,
                                    updatedAt = now
                                )
                                cardEntities.add(updatedCard)
                                existingCardsByKey[key] = updatedCard
                                cardsUpdated++

                                if (c.frontImageFiles.isNotEmpty() || c.backImageFiles.isNotEmpty()) {
                                    cardImageDao.deleteByCardId(existingCard.id)
                                    c.frontImageFiles.forEachIndexed { imgIdx, fileName ->
                                        imageEntities.add(
                                            CardImageEntity(
                                                id = UUID.randomUUID().toString(),
                                                cardId = existingCard.id,
                                                side = CardSide.FRONT,
                                                fileName = fileName,
                                                sortOrder = imgIdx,
                                                createdAt = now
                                            )
                                        )
                                    }
                                    c.backImageFiles.forEachIndexed { imgIdx, fileName ->
                                        imageEntities.add(
                                            CardImageEntity(
                                                id = UUID.randomUUID().toString(),
                                                cardId = existingCard.id,
                                                side = CardSide.BACK,
                                                fileName = fileName,
                                                sortOrder = imgIdx,
                                                createdAt = now
                                            )
                                        )
                                    }
                                }

                                if (includeProgress && c.revLogs.isNotEmpty()) {
                                    val existingHistoryKeys = historyDao.getByCardOnce(existingCard.id)
                                        .map { it.reviewedAt to it.rating }
                                        .toSet()
                                    c.revLogs.forEach { rl ->
                                        if ((rl.reviewedAtMs to rl.rating) !in existingHistoryKeys) {
                                            historyEntities.add(
                                                ReviewHistoryEntity(
                                                    id = UUID.randomUUID().toString(),
                                                    cardId = existingCard.id,
                                                    deckId = deck.id,
                                                    rating = rl.rating,
                                                    previousIntervalDays = rl.previousIntervalDays,
                                                    newIntervalDays = rl.newIntervalDays,
                                                    dueAt = c.dueAt ?: (rl.reviewedAtMs + (rl.newIntervalDays * 86_400_000.0).toLong()),
                                                    difficultyAfter = rl.difficultyAfter,
                                                    stabilityAfter = rl.stabilityAfter,
                                                    reviewedAt = rl.reviewedAtMs,
                                                    reviewedLocalDate = java.time.Instant.ofEpochMilli(rl.reviewedAtMs).atZone(java.time.ZoneId.systemDefault()).toLocalDate().toString(),
                                                    sessionId = "apkg_import_${deck.id}",
                                                    reviewType = ReviewType.SCHEDULED,
                                                    schedulerVersion = FsrsParameterSetEntity.DEFAULT_SCHEDULER_VERSION,
                                                    parameterSetId = FsrsParameterSetEntity.DEFAULT_PARAMETER_SET_ID
                                                )
                                            )
                                            reviewsImported++
                                        }
                                    }
                                }
                                return@forEachIndexed
                            }
                            ApkgDuplicateStrategy.IMPORT_SEPARATE -> {
                                // Proceed to insert a new separate card below
                            }
                        }
                    }

                    val cardId = UUID.randomUUID().toString()
                    val detectedNew = CardTypeDetector.detect(
                        front = c.front,
                        back = c.back,
                        isClozeModel = ClozeParser.hasClozeSyntax(c.front)
                    )
                    val newCard = CardEntity(
                        id = cardId,
                        deckId = deck.id,
                        front = c.front,
                        back = c.back,
                        categoryId = cardCatId,
                        cardType = detectedNew.cardType,
                        typeMetadataJson = detectedNew.metadataJson,
                        cramDifficulty = if (includeProgress) c.cramDifficulty else CramDifficulty.NONE,
                        lastCramStudiedAt = if (includeProgress && c.cramDifficulty != CramDifficulty.NONE) c.lastReviewedAt else null,
                        status = if (includeProgress) c.status else CardStatus.NEW,
                        intervalDays = if (includeProgress) c.intervalDays else 0.0,
                        stability = if (includeProgress) c.stability else 0.0,
                        difficulty = if (includeProgress) c.difficulty else 5.0,
                        dueAt = if (includeProgress) c.dueAt else null,
                        reviewCount = if (includeProgress) c.reviewCount else 0,
                        correctCount = if (includeProgress) c.correctCount else 0,
                        lapses = if (includeProgress) c.lapses else 0,
                        lastReviewedAt = if (includeProgress) c.lastReviewedAt else null,
                        sortOrder = idx,
                        createdAt = now,
                        updatedAt = now
                    )
                    cardEntities.add(newCard)
                    if (existingCard == null) {
                        existingCardsByKey[key] = newCard
                    }
                    totalCards++

                    c.frontImageFiles.forEachIndexed { imgIdx, fileName ->
                        imageEntities.add(
                            CardImageEntity(
                                id = UUID.randomUUID().toString(),
                                cardId = cardId,
                                side = CardSide.FRONT,
                                fileName = fileName,
                                sortOrder = imgIdx,
                                createdAt = now
                            )
                        )
                    }
                    c.backImageFiles.forEachIndexed { imgIdx, fileName ->
                        imageEntities.add(
                            CardImageEntity(
                                id = UUID.randomUUID().toString(),
                                cardId = cardId,
                                side = CardSide.BACK,
                                fileName = fileName,
                                sortOrder = imgIdx,
                                createdAt = now
                            )
                        )
                    }
                    if (includeProgress) {
                        c.revLogs.forEach { rl ->
                            historyEntities.add(
                                ReviewHistoryEntity(
                                    id = UUID.randomUUID().toString(),
                                    cardId = cardId,
                                    deckId = deck.id,
                                    rating = rl.rating,
                                    previousIntervalDays = rl.previousIntervalDays,
                                    newIntervalDays = rl.newIntervalDays,
                                    dueAt = c.dueAt ?: (rl.reviewedAtMs + (rl.newIntervalDays * 86_400_000.0).toLong()),
                                    difficultyAfter = rl.difficultyAfter,
                                    stabilityAfter = rl.stabilityAfter,
                                    reviewedAt = rl.reviewedAtMs,
                                    reviewedLocalDate = java.time.Instant.ofEpochMilli(rl.reviewedAtMs).atZone(java.time.ZoneId.systemDefault()).toLocalDate().toString(),
                                    sessionId = "apkg_import_${deck.id}",
                                    reviewType = ReviewType.SCHEDULED,
                                    schedulerVersion = FsrsParameterSetEntity.DEFAULT_SCHEDULER_VERSION,
                                    parameterSetId = FsrsParameterSetEntity.DEFAULT_PARAMETER_SET_ID
                                )
                            )
                            reviewsImported++
                        }
                    }
                }
                cardEntities.chunked(500).forEach { cardDao.upsertAll(it) }
                if (imageEntities.isNotEmpty()) {
                    imageEntities.chunked(500).forEach { cardImageDao.upsertAll(it) }
                }
                if (historyEntities.isNotEmpty()) {
                    historyEntities.chunked(500).forEach { historyDao.upsertAll(it) }
                }
                val apkgPct = (48 + (((apkgDeckIdx + 1).toDouble() / totalApkgDecks.toDouble()) * 42.0).toInt()).coerceIn(48, 90)
                onProgress?.invoke(
                    TransferPhase.IMPORTING,
                    apkgPct,
                    "Imported ${apkgDeckIdx + 1} of $totalApkgDecks deck(s)..."
                )
            }

            onProgress?.invoke(TransferPhase.FINALIZING, 93, "Finalizing notes & metadata...")
            if (packageResult.notes.isNotEmpty()) {
                val existingHashesByDeck = mutableMapOf<String, MutableSet<String>>()
                val existingNotesByIdByDeck = mutableMapOf<String, MutableMap<String, DeckNoteEntity>>()
                val existingCountByDeck = mutableMapOf<String, Int>()
                val notesToUpsert = mutableListOf<DeckNoteEntity>()

                val existingPathLookup = existingDecks.associateBy { existingDeck ->
                    DeckOrganizer.buildBreadcrumbs(existingDeck.id, existingDecks)
                        .joinToString("::") { it.title.trim() }
                        .lowercase()
                }.toMutableMap()

                suspend fun ensureNoteTargetDeck(deckPath: String): DeckEntity? {
                    val cleanPath = deckPath.trim()
                    if (cleanPath.isBlank()) return null
                    val normalized = cleanPath.lowercase()
                    val leafTitle = cleanPath.substringAfterLast("::").trim()
                    val direct = createdByPath[cleanPath]
                        ?: createdByPathLower[normalized]
                        ?: existingPathLookup[normalized]
                        ?: existingDecks.firstOrNull { it.title.equals(leafTitle, ignoreCase = true) }
                    if (direct != null) return direct

                    val segments = cleanPath.split("::").map { it.trim() }.filter { it.isNotBlank() }
                    if (segments.isEmpty()) return null
                    var parentId: String? = null
                    var leaf: DeckEntity? = null
                    val resolvedCategoryId = resolveOrCreateCategoryId(
                        packageResult.categoryMetadata.deckCategories[cleanPath]
                    )
                    segments.forEachIndexed { segIdx, segTitle ->
                        val pathKey = segments.take(segIdx + 1).joinToString("::")
                        val isLeaf = segIdx == segments.lastIndex
                        val existing = createdByPath[pathKey]
                            ?: existingDecks.firstOrNull {
                                it.parentDeckId == parentId && it.title.equals(segTitle, ignoreCase = true)
                            }
                        if (existing != null) {
                            createdByPath[pathKey] = existing
                            createdByPathLower[pathKey.lowercase()] = existing
                            parentId = existing.id
                            if (isLeaf) leaf = existing
                        } else {
                            val created = DeckEntity(
                                id = UUID.randomUUID().toString(),
                                title = segTitle,
                                description = if (isLeaf) "Imported from Anki (.apkg)" else "Imported Anki Deck",
                                categoryId = if (includeCategorization && isLeaf) resolvedCategoryId else null,
                                parentDeckId = parentId,
                                isMainDeck = !isLeaf,
                                sourceType = DeckSourceType.LOCAL,
                                createdAt = now,
                                updatedAt = now
                            )
                            deckDao.upsert(created)
                            existingDecks.add(created)
                            createdByPath[pathKey] = created
                            createdByPathLower[pathKey.lowercase()] = created
                            existingPathLookup[pathKey.lowercase()] = created
                            totalDecks++
                            parentId = created.id
                            if (isLeaf) leaf = created
                        }
                    }
                    if (firstDeckId == null && leaf != null) {
                        firstDeckId = leaf?.id
                        firstDeckTitle = leaf?.title ?: firstDeckTitle
                    }
                    return leaf
                }

                packageResult.notes.forEach { impNote ->
                    val targetDeck = ensureNoteTargetDeck(impNote.deckPath) ?: return@forEach

                    val hashSet = existingHashesByDeck.getOrPut(targetDeck.id) {
                        val currentNotes = noteDao.getByDeckOnce(targetDeck.id)
                        existingCountByDeck[targetDeck.id] = currentNotes.size
                        existingNotesByIdByDeck[targetDeck.id] = currentNotes.associateBy { it.id }.toMutableMap()
                        currentNotes.map { n ->
                            n.contentHash.ifBlank { NoteRichCodec.computeContentHash(n.title, NoteRichCodec.decode(n.contentJson)) }
                        }.toMutableSet()
                    }
                    val byIdMap = existingNotesByIdByDeck.getOrPut(targetDeck.id) { mutableMapOf() }

                    val doc = NoteRichCodec.decode(impNote.contentJson)
                    val cleanTitle = impNote.title.trim().ifBlank { "Untitled Note" }
                    val computedHash = impNote.contentHash.ifBlank { NoteRichCodec.computeContentHash(cleanTitle, doc) }
                    val existingSameId = impNote.id.takeIf { it.isNotBlank() }?.let { byIdMap[it] }

                    if (existingSameId != null) {
                        val incomingUpdatedAt = impNote.updatedAt.takeIf { it > 0L } ?: now
                        if (incomingUpdatedAt > existingSameId.updatedAt && existingSameId.contentHash != computedHash) {
                            val updatedNote = existingSameId.copy(
                                title = cleanTitle,
                                contentJson = NoteRichCodec.encode(doc),
                                plainTextPreview = NoteRichCodec.buildPlainTextPreview(doc),
                                contentHash = computedHash,
                                updatedAt = incomingUpdatedAt
                            )
                            notesToUpsert.add(updatedNote)
                            byIdMap[updatedNote.id] = updatedNote
                            hashSet.add(computedHash)
                            notesImported++
                        }
                    } else if (hashSet.add(computedHash)) {
                        val nextOrder = existingCountByDeck[targetDeck.id] ?: 0
                        existingCountByDeck[targetDeck.id] = nextOrder + 1
                        val newNote = DeckNoteEntity(
                            id = impNote.id.takeIf { it.isNotBlank() } ?: UUID.randomUUID().toString(),
                            deckId = targetDeck.id,
                            title = cleanTitle,
                            contentJson = NoteRichCodec.encode(doc),
                            plainTextPreview = NoteRichCodec.buildPlainTextPreview(doc),
                            contentHash = computedHash,
                            sortOrder = nextOrder,
                            createdAt = impNote.createdAt.takeIf { it > 0L } ?: now,
                            updatedAt = impNote.updatedAt.takeIf { it > 0L } ?: now
                        )
                        notesToUpsert.add(newNote)
                        byIdMap[newNote.id] = newNote
                        notesImported++
                    }
                }
                if (notesToUpsert.isNotEmpty()) {
                    notesToUpsert.chunked(200).forEach { noteDao.upsertAll(it) }
                }
            }
            if (uncategorizedApkgDeckIds.isNotEmpty()) {
                val allDecksNow = deckDao.getAllOnce()
                val existingMeta = loadStoredCategorizationMetadataPaged()
                val updatedMeta = HierarchyCategorizer.markDecksUncategorized(
                    existing = existingMeta,
                    deckIds = uncategorizedApkgDeckIds,
                    decks = allDecksNow
                )
                persistCategorizationMetadataDiffInTransaction(
                    previous = existingMeta,
                    next = updatedMeta,
                    replaceAll = false
                )
            }
        }
        syncDetectedCategoriesToDatabase()
        val modeLabel = if (includeProgress) "with progress" else "without progress"
        val notesDetail = if (notesImported > 0) " • $notesImported note(s)" else ""
        logActivity(
            type = ActivityType.APKG_IMPORTED,
            itemName = firstDeckTitle,
            deckId = firstDeckId,
            details = "APKG import • $totalCards cards imported$notesDetail • $duplicatesSkipped duplicates skipped • $cardsUpdated updated ($modeLabel)"
        )
        notifyMutated()
        val note = buildString {
            if (includeProgress && reviewsImported == 0 && (totalCards > 0 || cardsUpdated > 0)) {
                append("Anki scheduling intervals were mapped to FSRS; no revlog entries were present in this .apkg.")
            } else if (includeProgress && (totalCards > 0 || cardsUpdated > 0)) {
                append("Anki SM-2 ease & intervals were converted to FSRS scheduling.")
            }
            if (packageResult.missingAttachmentCount > 0) {
                if (isNotEmpty()) append(" ")
                append("${packageResult.missingAttachmentCount} note attachment(s) could not be restored (missing or corrupted).")
            }
        }.takeIf { it.isNotBlank() }
        return ApkgImportSummary(
            decksAdded = totalDecks,
            cardsAdded = totalCards,
            duplicatesSkipped = duplicatesSkipped,
            reviewsImported = reviewsImported,
            progressNote = note,
            cardsUpdated = cardsUpdated,
            categoriesRestored = categoriesRestored,
            notesImported = notesImported,
            noteAttachmentsRestored = packageResult.restoredAttachmentCount,
            missingNoteAttachments = packageResult.missingAttachmentCount
        )
    }

    suspend fun renameDeck(deckId: String, newTitle: String) {
        if (newTitle.isNotBlank()) {
            deckDao.rename(deckId, newTitle.trim())
            notifyMutated()
        }
    }

    suspend fun toggleDeckFavorite(deckId: String, isFavorite: Boolean) {
        deckDao.setFavorite(deckId, isFavorite)
        notifyMutated()
    }
    suspend fun setDeckPinned(deckId: String, isPinned: Boolean) {
        deckDao.setPinned(deckId, isPinned)
        notifyMutated()
    }
    suspend fun setDeckArchived(deckId: String, isArchived: Boolean) {
        deckDao.setArchived(deckId, isArchived)
        notifyMutated()
    }
    suspend fun assignDeckCategory(deckId: String, categoryId: String?) {
        deckDao.assignCategory(deckId, categoryId)
        notifyMutated()
    }

    suspend fun assignDeckCategorization(
        deckId: String,
        programCategoryId: String?,
        courseCategoryId: String?,
        topicCategoryId: String?
    ) {
        val legacyCategoryId = topicCategoryId ?: courseCategoryId ?: programCategoryId
        deckDao.assignAcademicCategorization(
            id = deckId,
            categoryId = legacyCategoryId,
            programCategoryId = programCategoryId,
            courseCategoryId = courseCategoryId,
            topicCategoryId = topicCategoryId
        )
        notifyMutated()
    }

    suspend fun softDeleteDeck(deckId: String): Long {
        val now = System.currentTimeMillis()
        db.withTransaction {
            val allDecks = deckDao.getAllOnce()
            val scopeIds = DeckOrganizer.collectDescendantDeckIds(deckId, allDecks)
            scopeIds.forEach { id ->
                deckDao.setDeletedAtIfActive(id, now)
                cardDao.setDeletedAtForDeckIfActive(id, now)
                noteDao.setDeletedAtForDeckIfActive(id, now)
            }
        }
        notifyMutated()
        return now
    }

    private suspend fun restoreDeckTreeInTransaction(
        deckId: String,
        allDecksIncludingDeleted: List<DeckEntity>,
        restoredDeckIdsOut: MutableSet<String>,
        pendingDeckIds: Set<String> = emptySet()
    ): RestoreDeckResult {
        val deckById = allDecksIncludingDeleted.associateBy { it.id }
        val root = deckById[deckId] ?: return RestoreDeckResult(restoredDecks = 0, restoredCards = 0, detachedFromParent = false)
        val batchDeletedAt = root.deletedAt
            ?: return RestoreDeckResult(restoredDecks = 0, restoredCards = 0, detachedFromParent = false)

        val scopeIds = DeckOrganizer.collectSameBatchDeletedDeckIds(
            rootDeckId = deckId,
            batchDeletedAt = batchDeletedAt,
            allDecksIncludingDeleted = allDecksIncludingDeleted
        )
        if (scopeIds.isEmpty()) {
            return RestoreDeckResult(restoredDecks = 0, restoredCards = 0, detachedFromParent = false)
        }

        val scopeSet = scopeIds.toSet()
        // If root's parent deck no longer exists or is still in Trash (and not being restored in this batch),
        // detach to top-level so the restored deck is immediately visible and never orphaned.
        val parentId = root.parentDeckId
        val parentDeck = parentId?.let { deckById[it] }
        val shouldDetachParent = parentId != null &&
            parentId !in scopeSet &&
            parentId !in restoredDeckIdsOut &&
            parentId !in pendingDeckIds &&
            (parentDeck == null || parentDeck.deletedAt != null)

        var restoredCardsCount = 0
        scopeIds.chunked(500).forEach { chunk ->
            deckDao.setDeletedAtForMatchingBatch(chunk, batchDeletedAt, null)
            cardDao.setDeletedAtForDecksMatchingBatch(chunk, batchDeletedAt, null)
            noteDao.setDeletedAtForDecksMatchingBatch(chunk, batchDeletedAt, null)
        }
        // Count cards restored in this batch accurately without resurrecting earlier individually deleted cards
        scopeIds.chunked(500).forEach { chunk ->
            restoredCardsCount += cardDao.getByDeckIdsOnce(chunk).size
        }
        if (shouldDetachParent) {
            deckDao.setParentDeck(root.id, null)
        }
        // Keep category references intact if the category still exists; nullify only dangling deleted references if needed
        restoredDeckIdsOut.addAll(scopeIds)
        return RestoreDeckResult(
            restoredDecks = scopeIds.size,
            restoredCards = restoredCardsCount,
            detachedFromParent = shouldDetachParent
        )
    }

    suspend fun restoreDeck(deckId: String): RestoreDeckResult {
        val result = db.withTransaction {
            val allDecks = deckDao.getAllIncludingDeletedOnce()
            restoreDeckTreeInTransaction(
                deckId = deckId,
                allDecksIncludingDeleted = allDecks,
                restoredDeckIdsOut = HashSet()
            )
        }
        if (result.restoredDecks > 0) {
            notifyMutated()
        }
        return result
    }

    suspend fun permanentlyDeleteDeck(deckId: String): EmptyTrashResult {
        return permanentlyDeleteTrashSelection(deckIds = listOf(deckId))
    }

    suspend fun emptyTrash(): EmptyTrashResult {
        val result = db.withTransaction {
            val cardsRemoved = cardDao.permanentlyDeleteAllTrashed()
            noteDao.permanentlyDeleteAllTrashed()
            val decksRemoved = deckDao.permanentlyDeleteAllTrashed()
            val categoriesRemoved = categoryDao.permanentlyDeleteAllTrashed()
            EmptyTrashResult(
                decksDeleted = decksRemoved,
                cardsDeleted = cardsRemoved,
                categoriesDeleted = categoriesRemoved
            )
        }
        val referenced = cardImageDao.getAllOnce().map { it.fileName }.toSet()
        imageStorage?.cleanupUnreferenced(referenced)
        cleanupUnreferencedNoteAttachments()
        notifyMutated()
        return result
    }

    suspend fun addCard(
        deckId: String,
        front: String,
        back: String,
        notes: String = "",
        explicitCardType: CardType? = null,
        manualOverride: Boolean = false,
        mcqMetadata: McqMetadata? = null
    ): CardEntity {
        val now = System.currentTimeMillis()
        val existingCount = cardDao.getByDeckOnce(deckId).size
        val trimmedFront = front.trim()
        val trimmedBack = back.trim()
        val trimmedNotes = notes.trim()
        val detection = CardTypeDetector.detect(
            front = trimmedFront,
            back = trimmedBack,
            notes = trimmedNotes,
            explicitCardType = explicitCardType,
            existingMetadataJson = CardTypeDetector.encodeMetadata(mcqMetadata, manualOverride),
            isClozeModel = explicitCardType == CardType.CLOZE || ClozeParser.hasClozeSyntax(trimmedFront),
            currentCardType = explicitCardType ?: CardType.BASIC,
            manualOverride = manualOverride,
            overrideMcqMetadata = mcqMetadata
        )
        val card = CardEntity(
            id = UUID.randomUUID().toString(),
            deckId = deckId,
            front = trimmedFront,
            back = trimmedBack,
            notes = trimmedNotes,
            cardType = detection.cardType,
            typeMetadataJson = detection.metadataJson,
            sortOrder = existingCount,
            createdAt = now,
            updatedAt = now,
            contentUpdatedAt = now
        )
        cardDao.upsert(card)
        logActivity(ActivityType.CARD_ADDED, card.front, deckId = deckId)
        notifyMutated()
        return card
    }

    /**
     * Atomically creates a new non-favorite top-level deck named with the local device date and
     * 24-hour military time (`M/D/YY HHmm`, with minimal numeric suffix only on collision) and
     * inserts the new flashcard inside it.
     */
    suspend fun addQuickFlashcard(
        front: String,
        back: String,
        notes: String = "",
        explicitCardType: CardType? = null,
        manualOverride: Boolean = false,
        mcqMetadata: McqMetadata? = null,
        nowDateTime: LocalDateTime = LocalDateTime.now()
    ): Pair<DeckEntity, CardEntity> {
        val now = System.currentTimeMillis()
        val trimmedFront = front.trim()
        val trimmedBack = back.trim()
        val trimmedNotes = notes.trim()
        val pair = db.withTransaction {
            val activeDecks = deckDao.getAllOnce().filter { it.deletedAt == null }
            val uniqueTitle = DeckOrganizer.buildUniqueQuickDeckTitle(activeDecks, nowDateTime)
            val deck = DeckEntity(
                id = UUID.randomUUID().toString(),
                title = uniqueTitle,
                description = "",
                isMainDeck = false,
                isFavorite = false,
                sourceType = DeckSourceType.LOCAL,
                createdAt = now,
                updatedAt = now
            )
            deckDao.upsert(deck)
            val detection = CardTypeDetector.detect(
                front = trimmedFront,
                back = trimmedBack,
                notes = trimmedNotes,
                explicitCardType = explicitCardType,
                existingMetadataJson = CardTypeDetector.encodeMetadata(mcqMetadata, manualOverride),
                isClozeModel = explicitCardType == CardType.CLOZE || ClozeParser.hasClozeSyntax(trimmedFront),
                currentCardType = explicitCardType ?: CardType.BASIC,
                manualOverride = manualOverride,
                overrideMcqMetadata = mcqMetadata
            )
            val card = CardEntity(
                id = UUID.randomUUID().toString(),
                deckId = deck.id,
                front = trimmedFront,
                back = trimmedBack,
                notes = trimmedNotes,
                cardType = detection.cardType,
                typeMetadataJson = detection.metadataJson,
                sortOrder = 0,
                createdAt = now,
                updatedAt = now,
                contentUpdatedAt = now
            )
            cardDao.upsert(card)
            deck to card
        }
        markDecksUncategorizedInDb(listOf(pair.first.id))
        logActivity(ActivityType.DECK_CREATED, pair.first.title, deckId = pair.first.id)
        logActivity(ActivityType.CARD_ADDED, pair.second.front, deckId = pair.first.id)
        notifyMutated()
        return pair
    }

    suspend fun updateCardContent(
        card: CardEntity,
        newFront: String,
        newBack: String,
        newNotes: String = card.notes,
        newDeckId: String = card.deckId,
        resetScheduling: Boolean = false,
        explicitCardType: CardType? = null,
        manualOverride: Boolean? = null,
        mcqMetadata: McqMetadata? = null
    ): CardEntity {
        val now = System.currentTimeMillis()
        val trimmedFront = newFront.trim()
        val trimmedBack = newBack.trim()
        val trimmedNotes = newNotes.trim()
        val resolvedManual = manualOverride ?: CardTypeDetector.isManualOverride(card.typeMetadataJson)
        val detection = CardTypeDetector.detect(
            front = trimmedFront,
            back = trimmedBack,
            notes = trimmedNotes,
            explicitCardType = explicitCardType,
            existingMetadataJson = card.typeMetadataJson,
            isClozeModel = (explicitCardType == CardType.CLOZE) || (!resolvedManual && explicitCardType == null && ClozeParser.hasClozeSyntax(trimmedFront)),
            currentCardType = explicitCardType ?: card.cardType,
            manualOverride = resolvedManual,
            overrideMcqMetadata = mcqMetadata
        )
        val updated = if (resetScheduling) {
            card.copy(
                deckId = newDeckId,
                front = trimmedFront,
                back = trimmedBack,
                notes = trimmedNotes,
                cardType = detection.cardType,
                typeMetadataJson = detection.metadataJson,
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
                updatedAt = now,
                contentUpdatedAt = now,
                fsrsStateUpdatedAt = now
            )
        } else {
            card.copy(
                deckId = newDeckId,
                front = trimmedFront,
                back = trimmedBack,
                notes = trimmedNotes,
                cardType = detection.cardType,
                typeMetadataJson = detection.metadataJson,
                updatedAt = now,
                contentUpdatedAt = now
            )
        }
        db.withTransaction {
            cardDao.insertIgnore(listOf(updated))
            cardDao.updateAll(listOf(updated))
        }
        logActivity(ActivityType.CARD_EDITED, updated.front, deckId = newDeckId)
        notifyMutated()
        return updated
    }

    suspend fun duplicateCard(card: CardEntity): CardEntity {
        val created = db.withTransaction {
            val now = System.currentTimeMillis()
            val count = cardDao.getByDeckOnce(card.deckId).size
            val newId = UUID.randomUUID().toString()
            val copy = CardEntity(
                id = newId,
                deckId = card.deckId,
                front = card.front,
                back = card.back,
                notes = card.notes,
                categoryId = card.categoryId,
                cardType = card.cardType,
                typeMetadataJson = card.typeMetadataJson,
                sortOrder = count,
                createdAt = now,
                updatedAt = now,
                contentUpdatedAt = now
            )
            cardDao.upsert(copy)
            val imgs = cardImageDao.getByCardOnce(card.id)
            if (imgs.isNotEmpty()) {
                cardImageDao.upsertAll(
                    imgs.map {
                        it.copy(
                            id = UUID.randomUUID().toString(),
                            cardId = newId,
                            createdAt = now
                        )
                    }
                )
            }
            copy
        }
        notifyMutated()
        return created
    }

    suspend fun attachImageToCard(cardId: String, side: CardSide, uri: Uri): CardImageEntity {
        val storage = imageStorage ?: error("Image storage unavailable")
        val fileName = storage.saveFromUri(uri)
        val now = System.currentTimeMillis()
        val existing = cardImageDao.getByCardOnce(cardId).filter { it.side == side }
        val entity = CardImageEntity(
            id = UUID.randomUUID().toString(),
            cardId = cardId,
            side = side,
            fileName = fileName,
            sortOrder = existing.size,
            createdAt = now
        )
        db.withTransaction {
            cardImageDao.upsert(entity)
            cardDao.touchContentUpdatedAt(cardId, now)
        }
        notifyMutated()
        return entity
    }

    suspend fun removeCardImage(image: CardImageEntity) {
        val now = System.currentTimeMillis()
        db.withTransaction {
            cardImageDao.deleteById(image.id)
            cardDao.touchContentUpdatedAt(image.cardId, now)
        }
        notifyMutated()
    }

    suspend fun toggleCardFavorite(cardId: String, isFavorite: Boolean) {
        cardDao.setFavorite(cardId, isFavorite)
        notifyMutated()
    }
    suspend fun recordCramPractice(cardId: String) {
        cardDao.recordCramPractice(cardId)
        notifyMutated()
    }
    suspend fun moveCardsToDeck(cardIds: List<String>, targetDeckId: String) {
        moveCardsToDeckTracked(cardIds, targetDeckId)
    }

    suspend fun moveCardsToDeckTracked(
        cardIds: List<String>,
        targetDeckId: String
    ): UndoableAction.MoveCards? {
        val distinctIds = cardIds.distinct()
        if (distinctIds.isEmpty() || targetDeckId.isBlank()) return null
        val targetDeck = deckDao.getById(targetDeckId) ?: return null
        if (targetDeck.deletedAt != null) return null
        val now = System.currentTimeMillis()
        val action = db.withTransaction {
            val beforeCards = distinctIds.chunked(900)
                .flatMap { cardDao.getByIdsIncludingDeleted(it) }
                .filter { it.deletedAt == null && it.deckId != targetDeckId }
            if (beforeCards.isEmpty()) return@withTransaction null
            val movingIds = beforeCards.map { it.id }
            val beforeHistory = movingIds.chunked(900)
                .flatMap { historyDao.getByCardIdsIncludingDeleted(it) }
            movingIds.chunked(500).forEach { chunk ->
                cardDao.moveCardsToDeck(chunk, targetDeckId, now)
                historyDao.moveCardsToDeck(chunk, targetDeckId)
            }
            val afterCards = beforeCards.map {
                it.copy(
                    deckId = targetDeckId,
                    updatedAt = now,
                    contentUpdatedAt = maxOf(it.contentUpdatedAt, now)
                )
            }
            val afterHistory = beforeHistory.map { it.copy(deckId = targetDeckId) }
            UndoableAction.MoveCards(
                beforeCards = beforeCards,
                afterCards = afterCards,
                beforeHistory = beforeHistory,
                afterHistory = afterHistory
            )
        }
        if (action != null) notifyMutated()
        return action
    }

    suspend fun softDeleteCards(cardIds: List<String>) {
        softDeleteCardsBatchTracked(cardIds)
    }

    suspend fun softDeleteCard(cardId: String) {
        cardDao.setDeletedAt(cardId, System.currentTimeMillis())
        notifyMutated()
    }
    suspend fun restoreCard(cardId: String) {
        restoreCardWithResult(cardId = cardId, restoreParentDeckIfTrashed = false, useRecoveredDeckIfParentMissing = false)
    }

    private suspend fun getOrCreateRecoveredCardsDeckInTransaction(): DeckEntity {
        val existing = deckDao.getAllOnce()
            .firstOrNull { it.deletedAt == null && it.title.equals("Recovered Cards", ignoreCase = true) }
        if (existing != null) return existing
        val now = System.currentTimeMillis()
        val created = DeckEntity(
            id = UUID.randomUUID().toString(),
            title = "Recovered Cards",
            description = "Cards restored after their original deck was removed.",
            isMainDeck = false,
            isFavorite = false,
            sourceType = DeckSourceType.LOCAL,
            createdAt = now,
            updatedAt = now
        )
        deckDao.upsert(created)
        return created
    }

    suspend fun restoreCardWithResult(
        cardId: String,
        restoreParentDeckIfTrashed: Boolean = false,
        useRecoveredDeckIfParentMissing: Boolean = false
    ): RestoreCardResult {
        var mutated = false
        val result = db.withTransaction {
            val card = cardDao.getById(cardId) ?: return@withTransaction RestoreCardResult.NotFound
            if (card.deletedAt == null) return@withTransaction RestoreCardResult.AlreadyActive

            val parentDeck = deckDao.getById(card.deckId)
            when {
                parentDeck != null && parentDeck.deletedAt == null -> {
                    val count = cardDao.restoreCardsByIds(listOf(card.id))
                    mutated = count > 0
                    if (mutated) {
                        RestoreCardResult.RestoredToOriginal(parentDeck.title)
                    } else {
                        RestoreCardResult.AlreadyActive
                    }
                }
                parentDeck != null && parentDeck.deletedAt != null -> {
                    if (restoreParentDeckIfTrashed) {
                        val allDecks = deckDao.getAllIncludingDeletedOnce()
                        val deckRes = restoreDeckTreeInTransaction(
                            deckId = parentDeck.id,
                            allDecksIncludingDeleted = allDecks,
                            restoredDeckIdsOut = HashSet()
                        )
                        val count = cardDao.restoreCardsByIds(listOf(card.id))
                        mutated = deckRes.restoredDecks > 0 || count > 0
                        RestoreCardResult.RestoredWithParentDeck(
                            deckTitle = parentDeck.title,
                            decksRestored = deckRes.restoredDecks,
                            cardsRestored = count + deckRes.restoredCards
                        )
                    } else if (useRecoveredDeckIfParentMissing) {
                        val recovered = getOrCreateRecoveredCardsDeckInTransaction()
                        val count = cardDao.setDeckAndRestore(card.id, recovered.id)
                        mutated = count > 0
                        RestoreCardResult.RestoredToRecoveredDeck(recovered.title)
                    } else {
                        RestoreCardResult.ParentInTrash(parentDeck.id, parentDeck.title)
                    }
                }
                else -> {
                    if (useRecoveredDeckIfParentMissing) {
                        val recovered = getOrCreateRecoveredCardsDeckInTransaction()
                        val count = cardDao.setDeckAndRestore(card.id, recovered.id)
                        mutated = count > 0
                        RestoreCardResult.RestoredToRecoveredDeck(recovered.title)
                    } else {
                        RestoreCardResult.ParentMissing
                    }
                }
            }
        }
        if (mutated) {
            notifyMutated()
        }
        return result
    }

    suspend fun restoreTrashSelection(
        deckIds: List<String> = emptyList(),
        cardIds: List<String> = emptyList(),
        categoryIds: List<String> = emptyList(),
        moveOrphanCardsToRecoveredDeck: Boolean = false
    ): BulkRestoreResult {
        var restoredCategories = 0
        var restoredDecks = 0
        var restoredCards = 0
        var skippedOrphanCards = 0
        var detachedDecks = 0

        val distinctDecks = deckIds.distinct()
        val distinctCards = cardIds.distinct()
        val distinctCategories = categoryIds.distinct()

        if (distinctDecks.isEmpty() && distinctCards.isEmpty() && distinctCategories.isEmpty()) {
            return BulkRestoreResult()
        }

        db.withTransaction {
            // 1. Restore selected categories first so restored decks keep their category associations
            for (catId in distinctCategories) {
                val cat = categoryDao.getById(catId) ?: continue
                if (cat.deletedAt != null) {
                    categoryDao.setDeletedAt(catId, null)
                    restoredCategories++
                }
            }

            // 2. Restore selected complete decks (transactional, batch-safe)
            val allDecks = deckDao.getAllIncludingDeletedOnce()
            val selectedDeckSet = distinctDecks.toSet()
            val restoredDeckIds = HashSet<String>()
            for (deckId in distinctDecks) {
                if (deckId in restoredDeckIds) continue
                val res = restoreDeckTreeInTransaction(
                    deckId = deckId,
                    allDecksIncludingDeleted = allDecks,
                    restoredDeckIdsOut = restoredDeckIds,
                    pendingDeckIds = selectedDeckSet
                )
                restoredDecks += res.restoredDecks
                restoredCards += res.restoredCards
                if (res.detachedFromParent) detachedDecks++
            }

            // 3. Restore selected individual flashcards
            var recoveredDeck: DeckEntity? = null
            for (cardId in distinctCards) {
                val card = cardDao.getById(cardId) ?: continue
                if (card.deletedAt == null) continue
                val parentDeck = deckDao.getById(card.deckId)
                if (parentDeck != null && parentDeck.deletedAt == null) {
                    restoredCards += cardDao.restoreCardsByIds(listOf(card.id))
                } else if (moveOrphanCardsToRecoveredDeck) {
                    val target = recoveredDeck ?: getOrCreateRecoveredCardsDeckInTransaction().also { recoveredDeck = it }
                    restoredCards += cardDao.setDeckAndRestore(card.id, target.id)
                } else {
                    skippedOrphanCards++
                }
            }
        }

        if (restoredCategories > 0 || restoredDecks > 0 || restoredCards > 0) {
            notifyMutated()
        }
        return BulkRestoreResult(
            restoredDecks = restoredDecks,
            restoredCards = restoredCards,
            restoredCategories = restoredCategories,
            skippedOrphanCards = skippedOrphanCards,
            detachedDecks = detachedDecks
        )
    }

    suspend fun permanentlyDeleteTrashSelection(
        deckIds: List<String> = emptyList(),
        cardIds: List<String> = emptyList(),
        categoryIds: List<String> = emptyList()
    ): EmptyTrashResult {
        val distinctDecks = deckIds.distinct()
        val distinctCards = cardIds.distinct()
        val distinctCategories = categoryIds.distinct()
        if (distinctDecks.isEmpty() && distinctCards.isEmpty() && distinctCategories.isEmpty()) {
            return EmptyTrashResult(0, 0, 0)
        }

        val now = System.currentTimeMillis()
        val result = db.withTransaction {
            val allDecks = deckDao.getAllIncludingDeletedOnce()
            val decksToDelete = LinkedHashSet<String>()
            for (deckId in distinctDecks) {
                val deck = allDecks.firstOrNull { it.id == deckId } ?: continue
                val delAt = deck.deletedAt ?: continue
                val sameBatchIds = DeckOrganizer.collectSameBatchDeletedDeckIds(
                    rootDeckId = deckId,
                    batchDeletedAt = delAt,
                    allDecksIncludingDeleted = allDecks
                )
                decksToDelete.addAll(sameBatchIds)
            }

            if (decksToDelete.isNotEmpty()) {
                val delList = decksToDelete.toList()
                // Detach any surviving child decks deleted in a different batch or still active
                delList.chunked(500).forEach { chunk ->
                    deckDao.clearParentDeckForChildren(chunk, now)
                }
                delList.chunked(500).forEach { chunk ->
                    deckDao.deleteByIds(chunk)
                }
            }

            val cardsRemoved = if (distinctCards.isNotEmpty()) {
                val existingCards = distinctCards.chunked(500)
                    .flatMap { cardDao.getByIdsIncludingDeleted(it) }
                    .filter { it.deletedAt != null && it.deckId !in decksToDelete }
                val targetCardIds = existingCards.map { it.id }
                targetCardIds.chunked(500).forEach { chunk ->
                    cardDao.deleteByIds(chunk)
                }
                targetCardIds.size
            } else 0

            var categoriesRemoved = 0
            for (catId in distinctCategories) {
                val cat = categoryDao.getById(catId) ?: continue
                if (cat.deletedAt != null) {
                    deckDao.clearCategoryFromDecks(catId, now)
                    deckDao.clearProgramCategoryFromDecks(catId, now)
                    deckDao.clearCourseCategoryFromDecks(catId, now)
                    deckDao.clearTopicCategoryFromDecks(catId, now)
                    categoryDao.permanentlyDelete(catId)
                    categoriesRemoved++
                }
            }

            EmptyTrashResult(
                decksDeleted = decksToDelete.size,
                cardsDeleted = cardsRemoved,
                categoriesDeleted = categoriesRemoved
            )
        }

        val referenced = cardImageDao.getAllOnce().map { it.fileName }.toSet()
        imageStorage?.cleanupUnreferenced(referenced)
        cleanupUnreferencedNoteAttachments()
        notifyMutated()
        return result
    }

    suspend fun permanentlyDeleteCard(cardId: String) {
        permanentlyDeleteTrashSelection(cardIds = listOf(cardId))
    }

    suspend fun getTrashRetentionDays(): Int {
        val raw = settingsDao.getValue(KEY_TRASH_RETENTION_DAYS)?.toIntOrNull() ?: 0
        return DeckOrganizer.normalizeTrashRetentionDays(raw)
    }

    suspend fun setTrashRetentionDays(days: Int): Int {
        val normalized = DeckOrganizer.normalizeTrashRetentionDays(days)
        settingsDao.set(AppSettingsEntity(KEY_TRASH_RETENTION_DAYS, normalized.toString()))
        notifyMutated()
        return normalized
    }

    suspend fun purgeExpiredTrashItems(nowMs: Long = System.currentTimeMillis()): EmptyTrashResult {
        val retentionDays = getTrashRetentionDays()
        if (retentionDays <= 0) return EmptyTrashResult(0, 0, 0)
        val allDecks = deckDao.getAllIncludingDeletedOnce()
        val deletedCards = cardDao.getDeletedOnce()
        val deletedCategories = categoryDao.getDeletedOnce()
        val records = DeckOrganizer.buildUnifiedTrashRecords(allDecks, deletedCards, deletedCategories)
        val expired = DeckOrganizer.findExpiredTrashRecords(records, retentionDays, nowMs)
        if (expired.isEmpty()) return EmptyTrashResult(0, 0, 0)

        val deckIds = expired.filterIsInstance<DeckOrganizer.TrashRecord.DeckRecord>().map { it.deck.id }
        val cardIds = expired.filterIsInstance<DeckOrganizer.TrashRecord.CardRecord>().map { it.card.id }
        val categoryIds = expired.filterIsInstance<DeckOrganizer.TrashRecord.CategoryRecord>().map { it.category.id }
        return permanentlyDeleteTrashSelection(
            deckIds = deckIds,
            cardIds = cardIds,
            categoryIds = categoryIds
        )
    }

    suspend fun loadTrashDeckPreview(deckId: String): TrashDeckPreview? {
        val allDecks = deckDao.getAllIncludingDeletedOnce()
        val root = allDecks.firstOrNull { it.id == deckId && it.deletedAt != null } ?: return null
        val batchAt = root.deletedAt ?: return null
        val batchDeckIds = DeckOrganizer.collectSameBatchDeletedDeckIds(deckId, batchAt, allDecks)
        val deckById = allDecks.associateBy { it.id }
        val subdeckTitles = batchDeckIds
            .drop(1)
            .mapNotNull { deckById[it]?.title }

        val deletedCards = batchDeckIds.chunked(500).flatMap { chunk ->
            cardDao.getDeletedByDeckIdsOnce(chunk)
        }.filter { it.deletedAt == batchAt }

        val batchNotes = batchDeckIds.chunked(500).flatMap { chunk ->
            noteDao.getAllByDeckIdsIncludingDeletedOnce(chunk)
        }.filter { it.deletedAt == batchAt }

        val cardIds = deletedCards.map { it.id }
        val imageCount = cardIds.chunked(500).sumOf { chunk ->
            cardImageDao.getByCardIdsOnce(chunk).size
        }
        val reviewHistoryCount = cardIds.chunked(500).sumOf { chunk ->
            historyDao.getByCardIdsIncludingDeleted(chunk).size
        }

        return TrashDeckPreview(
            deck = root,
            deletedAt = batchAt,
            subdeckTitles = subdeckTitles,
            totalCardCount = deletedCards.size,
            sampleCards = deletedCards.take(12),
            noteCount = batchNotes.size,
            noteTitles = batchNotes.take(8).map { it.title.ifBlank { "Untitled Note" } },
            imageCount = imageCount,
            reviewHistoryCount = reviewHistoryCount
        )
    }

    suspend fun loadTrashCardPreview(cardId: String): TrashCardPreview? {
        val card = cardDao.getById(cardId) ?: return null
        val deletedAt = card.deletedAt ?: return null
        val deck = deckDao.getById(card.deckId)
        val imageCount = cardImageDao.getByCardOnce(cardId).size
        val reviewHistoryCount = historyDao.getByCardIdsIncludingDeleted(listOf(cardId)).size
        return TrashCardPreview(
            card = card,
            deckTitle = deck?.title?.takeIf { it.isNotBlank() } ?: "Deleted Deck",
            parentDeckExists = deck != null,
            parentDeckIsDeleted = deck?.deletedAt != null,
            deletedAt = deletedAt,
            imageCount = imageCount,
            reviewHistoryCount = reviewHistoryCount
        )
    }

    suspend fun loadTrashImpactSummary(
        deckIds: List<String> = emptyList(),
        cardIds: List<String> = emptyList(),
        categoryIds: List<String> = emptyList()
    ): TrashImpactSummary {
        val allDecks = deckDao.getAllIncludingDeletedOnce()
        val deckById = allDecks.associateBy { it.id }
        val rootDeckIds = deckIds.distinct()
        val allDeckIdsToDelete = LinkedHashSet<String>()
        var subdeckCount = 0

        for (id in rootDeckIds) {
            val deck = deckById[id] ?: continue
            val batchAt = deck.deletedAt ?: continue
            val batchIds = DeckOrganizer.collectSameBatchDeletedDeckIds(id, batchAt, allDecks)
            for (bid in batchIds) {
                if (allDeckIdsToDelete.add(bid) && bid != id) {
                    subdeckCount++
                }
            }
        }

        val deckList = allDeckIdsToDelete.toList()
        val cardsInDecks = if (deckList.isNotEmpty()) {
            deckList.chunked(500).flatMap { chunk -> cardDao.getDeletedByDeckIdsOnce(chunk) }
        } else emptyList()

        val notesInDecks = if (deckList.isNotEmpty()) {
            deckList.chunked(500).flatMap { chunk -> noteDao.getAllByDeckIdsIncludingDeletedOnce(chunk) }
                .filter { it.deletedAt != null }
        } else emptyList()

        val allAffectedCardIds = LinkedHashSet<String>()
        cardsInDecks.forEach { allAffectedCardIds.add(it.id) }
        cardIds.distinct().forEach { cid ->
            val card = cardDao.getById(cid)
            if (card != null && card.deletedAt != null) {
                allAffectedCardIds.add(card.id)
            }
        }

        val cardIdList = allAffectedCardIds.toList()
        val imageCount = if (cardIdList.isNotEmpty()) {
            cardIdList.chunked(500).sumOf { chunk -> cardImageDao.getByCardIdsOnce(chunk).size }
        } else 0
        val reviewHistoryCount = if (cardIdList.isNotEmpty()) {
            cardIdList.chunked(500).sumOf { chunk -> historyDao.getByCardIdsIncludingDeleted(chunk).size }
        } else 0

        return TrashImpactSummary(
            deckCount = rootDeckIds.size,
            subdeckCount = subdeckCount,
            cardCount = allAffectedCardIds.size,
            noteCount = notesInDecks.size,
            imageCount = imageCount,
            reviewHistoryCount = reviewHistoryCount,
            categoryCount = categoryIds.distinct().size
        )
    }

    suspend fun getSchedulingSettings(): SchedulingSettings {
        val raw = settingsDao.getValue(KEY_SCHEDULING_SETTINGS) ?: return SchedulingSettings()
        return runCatching {
            sanitizeSchedulingSettings(RushJson.coerced.decodeFromString<SchedulingSettings>(raw))
        }.getOrDefault(SchedulingSettings())
    }

    suspend fun setSchedulingSettings(settings: SchedulingSettings): SchedulingSettings {
        val sanitized = sanitizeSchedulingSettings(settings)
        val now = System.currentTimeMillis()
        settingsDao.upsertAll(
            listOf(
                AppSettingsEntity(
                    KEY_SCHEDULING_SETTINGS,
                    RushJson.coerced.encodeToString(sanitized)
                ),
                AppSettingsEntity(
                    PortableSettingsPolicy.KEY_SCHEDULING_SETTINGS_UPDATED_AT,
                    now.toString()
                )
            )
        )
        notifyMutated()
        return sanitized
    }

    suspend fun getTodayScheduledStudyCounts(
        deckIds: Collection<String>,
        zoneId: java.time.ZoneId = java.time.ZoneId.systemDefault()
    ): Pair<Int, Int> {
        if (deckIds.isEmpty()) return 0 to 0
        val startOfDayMs = java.time.LocalDate.now(zoneId)
            .atStartOfDay(zoneId)
            .toInstant()
            .toEpochMilli()
        val earliestByCard = HashMap<String, Long>()
        val reviewedToday = HashSet<String>()
        val newToday = HashSet<String>()
        val allHistory = ArrayList<ReviewHistoryEntity>()
        deckIds.distinct().chunked(500).forEach { chunk ->
            allHistory.addAll(historyDao.getByDeckIdsOnce(chunk))
        }
        allHistory.forEach { h ->
            if (h.deletedAt != null || h.reviewType != ReviewType.SCHEDULED) return@forEach
            val prev = earliestByCard[h.cardId]
            if (prev == null || h.reviewedAt < prev) {
                earliestByCard[h.cardId] = h.reviewedAt
            }
        }
        allHistory.forEach { h ->
            if (h.deletedAt != null || h.reviewType != ReviewType.SCHEDULED) return@forEach
            if (h.reviewedAt < startOfDayMs) return@forEach
            val firstAt = earliestByCard[h.cardId] ?: h.reviewedAt
            if (firstAt >= startOfDayMs) {
                newToday.add(h.cardId)
            } else {
                reviewedToday.add(h.cardId)
            }
        }
        return newToday.size to reviewedToday.size
    }

    suspend fun getEffectiveActiveFsrsWeights(): DoubleArray {
        val activeParameterSet = ensureDefaultFsrsParameterSet()
        val canUseActiveSet = activeParameterSet.source == FsrsParameterSetSource.DEFAULT &&
            activeParameterSet.parameters.size == 21 &&
            activeParameterSet.parameters.all { it.isFinite() }
        return if (canUseActiveSet) {
            FsrsScheduler.resolveEffectiveWeights(activeParameterSet.parameters)
        } else {
            FsrsScheduler.resolveEffectiveWeights(null)
        }
    }

    private fun sanitizeSchedulingSettings(raw: SchedulingSettings): SchedulingSettings {
        val cleanLearning = raw.learningStepsMinutes.map { it.coerceIn(1, 1440) }.ifEmpty { listOf(1, 10) }
        val cleanRelearning = raw.relearningStepsMinutes.map { it.coerceIn(1, 1440) }.ifEmpty { listOf(10) }
        return raw.copy(
            desiredRetention = raw.desiredRetention.takeIf { it.isFinite() }?.coerceIn(0.70, 0.99) ?: 0.90,
            learningStepsMinutes = cleanLearning,
            relearningStepsMinutes = cleanRelearning,
            maxIntervalDays = raw.maxIntervalDays.coerceIn(1, 36500),
            newCardsPerDay = raw.newCardsPerDay.coerceIn(0, 9999),
            maxReviewsPerDay = raw.maxReviewsPerDay.coerceIn(0, 9999),
            learnAheadMinutes = raw.learnAheadMinutes.coerceIn(0, 120)
        )
    }

    companion object {
        const val KEY_TRASH_RETENTION_DAYS = "trash_retention_days"
        const val KEY_SCHEDULING_SETTINGS = "rush_scheduling_settings_v1"
        const val KEY_UNDO_REDO_STATE = "rush_undo_redo_state_v1"
    }

    suspend fun saveUndoRedoState(rawJson: String) = withContext(Dispatchers.IO) {
        runCatching { settingsDao.set(AppSettingsEntity(KEY_UNDO_REDO_STATE, rawJson)) }
    }

    suspend fun loadUndoRedoState(): String? = withContext(Dispatchers.IO) {
        runCatching { settingsDao.getValue(KEY_UNDO_REDO_STATE) }.getOrNull()
    }

    suspend fun updateCardAdaptiveMetadata(
        cardId: String,
        metadataJson: String,
        nowMs: Long = System.currentTimeMillis()
    ): CardEntity? = withContext(Dispatchers.IO) {
        val updated = db.withTransaction {
            val existing = cardDao.getById(cardId) ?: return@withTransaction null
            // Preserve contentUpdatedAt so answering an MCQ never overwrites newer text edits from another device on sync.
            val preservedContentTs = effectiveContentUpdatedAt(existing)
            val next = existing.copy(
                typeMetadataJson = metadataJson,
                updatedAt = maxOf(nowMs, existing.updatedAt + 1L),
                contentUpdatedAt = preservedContentTs
            )
            cardDao.upsert(next)
            next
        }
        if (updated != null) notifyMutated()
        updated
    }

    suspend fun recordReview(
        card: CardEntity,
        rating: ReviewRating,
        settings: SchedulingSettings,
        sessionId: String,
        durationMs: Long = 0L,
        reviewType: ReviewType = ReviewType.SCHEDULED,
        previousHistoryIdToReplace: String? = null,
        previousCardSnapshotOverride: CardEntity? = null,
        previousSelectedChoiceLabel: String? = null,
        previousJudgment: String? = null,
        cardIndex: Int = 0
    ): UndoableAction.ReviewAction {
        val now = System.currentTimeMillis()
        val deck = deckDao.getById(card.deckId)
        val parentDeck = deck?.parentDeckId?.let { deckDao.getById(it) }
        val activeParameterSet = ensureDefaultFsrsParameterSet()
        // Keep personalized parameter sets inactive/unapplied for now; only use active
        // DEFAULT weights and never record a personalized ID when default weights ran.
        val canUseActiveSet = activeParameterSet.source == FsrsParameterSetSource.DEFAULT &&
            activeParameterSet.parameters.size == 21 &&
            activeParameterSet.parameters.all { it.isFinite() }
        val effectiveWeights = if (canUseActiveSet) {
            FsrsScheduler.resolveEffectiveWeights(activeParameterSet.parameters)
        } else {
            FsrsScheduler.resolveEffectiveWeights(null)
        }
        val usedDefault = FsrsScheduler.isDefaultWeights(effectiveWeights)
        val loggedSchedulerVersion = when {
            !settings.fsrsEnabled -> FsrsScheduler.SM2_FALLBACK_SCHEDULER_VERSION
            canUseActiveSet && !usedDefault -> activeParameterSet.schedulerVersion
            else -> FsrsParameterSetEntity.DEFAULT_SCHEDULER_VERSION
        }
        val loggedParameterSetId = when {
            !settings.fsrsEnabled -> FsrsScheduler.SM2_FALLBACK_PARAMETER_SET_ID
            canUseActiveSet && !usedDefault -> activeParameterSet.parameterSetId
            else -> FsrsParameterSetEntity.DEFAULT_PARAMETER_SET_ID
        }
        val outcome = FsrsScheduler.schedule(card, rating, settings, now, weights = effectiveWeights)
        val historyEntry = ReviewHistoryEntity(
            id = UUID.randomUUID().toString(),
            cardId = card.id,
            deckId = card.deckId,
            rating = rating,
            previousIntervalDays = card.intervalDays,
            newIntervalDays = outcome.intervalDays,
            dueAt = outcome.nextDueAt,
            difficultyAfter = outcome.updatedCard.difficulty,
            stabilityAfter = outcome.updatedCard.stability,
            reviewedAt = now,
            reviewedLocalDate = java.time.LocalDate.now().toString(),
            sessionId = sessionId,
            durationMs = durationMs,
            reviewType = reviewType,
            schedulerVersion = loggedSchedulerVersion,
            parameterSetId = loggedParameterSetId
        )
        db.withTransaction {
            if (!previousHistoryIdToReplace.isNullOrBlank()) {
                historyDao.setDeletedAt(previousHistoryIdToReplace, now)
            }
            cardDao.upsert(outcome.updatedCard)
            deckDao.updateLastStudied(card.deckId, now)
            deck?.parentDeckId?.let { parentId -> deckDao.updateLastStudied(parentId, now) }
            historyDao.insert(historyEntry)
        }
        studyHook.onCardReviewed(outcome.updatedCard, rating)
        notifyMutated()
        return UndoableAction.ReviewAction(
            previousCardState = previousCardSnapshotOverride ?: card,
            updatedCardState = outcome.updatedCard,
            previousDeckLastStudied = deck?.lastStudiedAt,
            newDeckLastStudied = now,
            historyEntry = historyEntry,
            parentDeckId = parentDeck?.id,
            previousParentDeckLastStudied = parentDeck?.lastStudiedAt,
            txId = historyEntry.id,
            replacedHistoryEntryId = previousHistoryIdToReplace,
            previousSelectedChoiceLabel = previousSelectedChoiceLabel,
            previousJudgment = previousJudgment,
            cardIndex = cardIndex
        )
    }

    suspend fun applyUndo(action: UndoableAction) {
        val now = System.currentTimeMillis()
        db.withTransaction {
            when (action) {
                is UndoableAction.ReviewAction -> {
                    if (deckDao.getById(action.previousCardState.deckId) != null) {
                        val liveCard = cardDao.getById(action.previousCardState.id)
                        val nextFsrsTs = maxOf(
                            now,
                            (liveCard?.fsrsStateUpdatedAt ?: 0L) + 1L,
                            action.updatedCardState.fsrsStateUpdatedAt + 1L
                        )
                        val prev = action.previousCardState
                        val baseCard = liveCard ?: prev
                        val frozenContentTs = if (baseCard.contentUpdatedAt > 0L) {
                            baseCard.contentUpdatedAt
                        } else if (baseCard.updatedAt > 0L) {
                            baseCard.updatedAt
                        } else {
                            baseCard.createdAt
                        }
                        val revertedCard = baseCard.copy(
                            status = prev.status,
                            difficulty = prev.difficulty,
                            stability = prev.stability,
                            intervalDays = prev.intervalDays,
                            previousIntervalDays = prev.previousIntervalDays,
                            learningStepIndex = prev.learningStepIndex,
                            reviewCount = prev.reviewCount,
                            correctCount = prev.correctCount,
                            lapses = prev.lapses,
                            lastReviewedAt = prev.lastReviewedAt,
                            dueAt = prev.dueAt,
                            cramDifficulty = prev.cramDifficulty,
                            contentUpdatedAt = frozenContentTs,
                            fsrsStateUpdatedAt = nextFsrsTs,
                            updatedAt = maxOf(now, (liveCard?.updatedAt ?: 0L) + 1L, prev.updatedAt)
                        )
                        cardDao.insertIgnore(listOf(revertedCard))
                        cardDao.updateAll(listOf(revertedCard))
                    }
                    deckDao.updateLastStudied(action.previousCardState.deckId, action.previousDeckLastStudied, now)
                    action.parentDeckId?.let { parentId ->
                        deckDao.updateLastStudied(parentId, action.previousParentDeckLastStudied, now)
                    }
                    // Compensating soft-delete tombstone for created history entry
                    historyDao.setDeletedAt(action.historyEntry.id, now)
                    // Restore any history entry that was replaced by this review
                    action.replacedHistoryEntryId?.takeIf { it.isNotBlank() }?.let { replacedId ->
                        historyDao.setDeletedAt(replacedId, null)
                    }
                }
                is UndoableAction.CramEvaluationAction -> {
                    if (deckDao.getById(action.previousCardState.deckId) != null) {
                        val liveCard = cardDao.getById(action.previousCardState.id)
                        val prev = action.previousCardState
                        val baseCard = liveCard ?: prev
                        val frozenContentTs = if (baseCard.contentUpdatedAt > 0L) {
                            baseCard.contentUpdatedAt
                        } else if (baseCard.updatedAt > 0L) {
                            baseCard.updatedAt
                        } else {
                            baseCard.createdAt
                        }
                        val preserveLiveContent = liveCard != null &&
                            liveCard.contentUpdatedAt > maxOf(prev.contentUpdatedAt, action.updatedCardState.contentUpdatedAt)
                        val revertedCramCard = baseCard.copy(
                            cramDifficulty = prev.cramDifficulty,
                            cramReviewCount = prev.cramReviewCount,
                            lastCramStudiedAt = maxOf(now, (liveCard?.lastCramStudiedAt ?: 0L) + 1L),
                            typeMetadataJson = if (preserveLiveContent) liveCard.typeMetadataJson else prev.typeMetadataJson,
                            contentUpdatedAt = frozenContentTs,
                            updatedAt = maxOf(now, (liveCard?.updatedAt ?: 0L) + 1L, prev.updatedAt)
                        )
                        cardDao.insertIgnore(listOf(revertedCramCard))
                        cardDao.updateAll(listOf(revertedCramCard))
                    }
                    val existingState = cramSessionDao.getQuestionState(action.sessionId, action.previousCardState.id)
                    if (existingState != null) {
                        val restoredEval = action.previousEvaluationName?.let { name ->
                            runCatching { CramEvaluation.valueOf(name) }.getOrNull()
                        }
                        cramSessionDao.upsertQuestionState(
                            existingState.copy(
                                selectedChoiceLabel = action.previousSelectedChoiceLabel,
                                evaluation = restoredEval,
                                isSkipped = action.previousIsSkipped,
                                evaluatedAt = if (restoredEval != null) existingState.evaluatedAt ?: now else null,
                                isRationaleRevealed = action.previousIsRationaleRevealed,
                                updatedAt = now
                            )
                        )
                        val session = cramSessionDao.getSessionById(action.sessionId)
                        if (session != null) {
                            val states = cramSessionDao.getQuestionStatesForSessionOnce(action.sessionId)
                            val summary = CramSessionEngine.computeScoreSummary(session.totalQuestions, states)
                            val maxIdx = (session.totalQuestions - 1).coerceAtLeast(0)
                            cramSessionDao.upsertSession(
                                session.copy(
                                    status = CramSessionStatus.IN_PROGRESS,
                                    completedAt = null,
                                    currentIndex = action.cardIndex.coerceIn(0, maxIdx),
                                    evaluatedCount = summary.evaluatedCount,
                                    correctCount = summary.correctCount,
                                    wrongCount = summary.wrongCount,
                                    scoreOutOf100 = summary.scoreOutOf100,
                                    accuracyPercent = summary.accuracyPercent,
                                    updatedAt = now
                                )
                            )
                        }
                    }
                }
                is UndoableAction.ToggleDeckFavorite -> deckDao.setFavorite(action.deckId, action.previousFavorite)
                is UndoableAction.ToggleCardFavorite -> cardDao.setFavorite(action.cardId, action.previousFavorite)
                is UndoableAction.SoftDeleteDeck -> restoreDeck(action.deckId)
                is UndoableAction.SoftDeleteCard -> cardDao.setDeletedAt(action.cardId, null)
                is UndoableAction.CreateCard -> {
                    cardImageDao.deleteByCardId(action.card.id)
                    cardDao.deleteById(action.card.id)
                }
                is UndoableAction.UpdateCards -> {
                    restoreCardsSnapshot(
                        targetCards = action.beforeCards,
                        targetImages = action.beforeImages,
                        otherCardIds = action.afterCards.map { it.id },
                        includeImages = action.includeImages
                    )
                }
                is UndoableAction.MoveCards -> {
                    restoreMovedCardsSnapshot(
                        targetCards = action.beforeCards,
                        targetHistory = action.beforeHistory
                    )
                }
                is UndoableAction.CreateDeck -> {
                    val allDecks = deckDao.getAllOnce()
                    val scopeIds = DeckOrganizer.collectDescendantDeckIds(action.deck.id, allDecks)
                    scopeIds.forEach { dId ->
                        val cIds = cardDao.getByDeckOnce(dId).map { it.id }
                        if (cIds.isNotEmpty()) {
                            cIds.chunked(500).forEach { chunk ->
                                cardImageDao.deleteByCardIds(chunk)
                                cardDao.deleteByIds(chunk)
                            }
                        }
                    }
                    scopeIds.chunked(500).forEach { deckDao.deleteByIds(it) }
                }
                is UndoableAction.UpdateDecks -> {
                    restoreDecksSnapshot(action.beforeDecks)
                }
                is UndoableAction.SoftDeleteDecksBatch -> {
                    restoreSoftDeletedDecksBatch(
                        targetDecks = action.beforeDecks,
                        targetCards = action.beforeCards
                    )
                }
                is UndoableAction.SoftDeleteCardsBatch -> {
                    restoreCardsSnapshot(
                        targetCards = action.beforeCards,
                        targetImages = emptyList(),
                        otherCardIds = emptyList(),
                        includeImages = false
                    )
                }
                is UndoableAction.CategoryMutation -> {
                    applyCategoryMutationState(
                        targetCategory = action.beforeCategory,
                        removeCategoryId = action.afterCategory?.id,
                        affectedDecks = action.beforeAffectedDecks,
                        childCategories = action.beforeChildCategories,
                        categorizationRecords = action.beforeCategorizationRecords
                    )
                }
                is UndoableAction.CategoryMutationBatch -> {
                    applyCategoryMutationBatchState(
                        targetCategories = action.beforeCategories,
                        affectedDecks = action.beforeAffectedDecks,
                        childCategories = action.beforeChildCategories,
                        categorizationRecords = action.beforeCategorizationRecords
                    )
                }
            }
        }
        notifyMutated()
    }

    suspend fun applyRedo(action: UndoableAction): UndoableAction {
        val now = System.currentTimeMillis()
        var resultingAction: UndoableAction = action
        db.withTransaction {
            when (action) {
                is UndoableAction.ReviewAction -> {
                    val liveCard = cardDao.getById(action.updatedCardState.id)
                    val nextFsrsTs = maxOf(
                        now,
                        (liveCard?.fsrsStateUpdatedAt ?: 0L) + 1L,
                        action.updatedCardState.fsrsStateUpdatedAt + 1L
                    )
                    val upd = action.updatedCardState
                    val baseCard = liveCard ?: upd
                    val frozenContentTs = if (baseCard.contentUpdatedAt > 0L) {
                        baseCard.contentUpdatedAt
                    } else if (baseCard.updatedAt > 0L) {
                        baseCard.updatedAt
                    } else {
                        baseCard.createdAt
                    }
                    val redoneCard = baseCard.copy(
                        status = upd.status,
                        difficulty = upd.difficulty,
                        stability = upd.stability,
                        intervalDays = upd.intervalDays,
                        previousIntervalDays = upd.previousIntervalDays,
                        learningStepIndex = upd.learningStepIndex,
                        reviewCount = upd.reviewCount,
                        correctCount = upd.correctCount,
                        lapses = upd.lapses,
                        lastReviewedAt = upd.lastReviewedAt,
                        dueAt = upd.dueAt,
                        cramDifficulty = upd.cramDifficulty,
                        contentUpdatedAt = frozenContentTs,
                        fsrsStateUpdatedAt = nextFsrsTs,
                        updatedAt = maxOf(now, (liveCard?.updatedAt ?: 0L) + 1L, upd.updatedAt)
                    )
                    if (deckDao.getById(redoneCard.deckId) != null) {
                        cardDao.insertIgnore(listOf(redoneCard))
                        cardDao.updateAll(listOf(redoneCard))
                    }
                    deckDao.updateLastStudied(redoneCard.deckId, action.newDeckLastStudied)
                    action.parentDeckId?.let { parentId ->
                        deckDao.updateLastStudied(parentId, action.newDeckLastStudied)
                    }
                    // Keep the previously tombstoned history row deleted so tombstone-wins sync
                    // convergence never strips the redone review; mint a fresh active review row ID.
                    val redoneEntry = action.historyEntry.copy(
                        id = UUID.randomUUID().toString(),
                        deletedAt = null
                    )
                    historyDao.insert(redoneEntry)
                    action.replacedHistoryEntryId?.takeIf { it.isNotBlank() }?.let { replacedId ->
                        historyDao.setDeletedAt(replacedId, now)
                    }
                    resultingAction = action.copy(
                        updatedCardState = redoneCard,
                        historyEntry = redoneEntry,
                        txId = redoneEntry.id
                    )
                }
                is UndoableAction.CramEvaluationAction -> {
                    val liveCard = cardDao.getById(action.updatedCardState.id)
                    val upd = action.updatedCardState
                    val baseCard = liveCard ?: upd
                    val frozenContentTs = if (baseCard.contentUpdatedAt > 0L) {
                        baseCard.contentUpdatedAt
                    } else if (baseCard.updatedAt > 0L) {
                        baseCard.updatedAt
                    } else {
                        baseCard.createdAt
                    }
                    val preserveLiveContent = liveCard != null &&
                        liveCard.contentUpdatedAt > maxOf(action.previousCardState.contentUpdatedAt, upd.contentUpdatedAt)
                    val redoneCramCard = baseCard.copy(
                        cramDifficulty = upd.cramDifficulty,
                        cramReviewCount = upd.cramReviewCount,
                        lastCramStudiedAt = maxOf(now, (liveCard?.lastCramStudiedAt ?: 0L) + 1L),
                        typeMetadataJson = if (preserveLiveContent) liveCard.typeMetadataJson else upd.typeMetadataJson,
                        contentUpdatedAt = frozenContentTs,
                        updatedAt = maxOf(now, (liveCard?.updatedAt ?: 0L) + 1L, upd.updatedAt)
                    )
                    if (deckDao.getById(redoneCramCard.deckId) != null) {
                        cardDao.insertIgnore(listOf(redoneCramCard))
                        cardDao.updateAll(listOf(redoneCramCard))
                    }
                    val existingState = cramSessionDao.getQuestionState(action.sessionId, action.updatedCardState.id)
                    if (existingState != null) {
                        val nextEval = action.newEvaluationName?.let { name ->
                            runCatching { CramEvaluation.valueOf(name) }.getOrNull()
                        }
                        cramSessionDao.upsertQuestionState(
                            existingState.copy(
                                selectedChoiceLabel = action.newSelectedChoiceLabel,
                                evaluation = nextEval,
                                isSkipped = nextEval == null,
                                evaluatedAt = if (nextEval != null) now else null,
                                isRationaleRevealed = if (nextEval != null) true else action.previousIsRationaleRevealed,
                                updatedAt = now
                            )
                        )
                        val session = cramSessionDao.getSessionById(action.sessionId)
                        if (session != null) {
                            val states = cramSessionDao.getQuestionStatesForSessionOnce(action.sessionId)
                            val summary = CramSessionEngine.computeScoreSummary(session.totalQuestions, states)
                            val maxIdx = (session.totalQuestions - 1).coerceAtLeast(0)
                            val resolvedCount = states.count { it.evaluation != null || it.isSkipped }
                            val allResolved = session.totalQuestions > 0 && resolvedCount >= session.totalQuestions
                            cramSessionDao.upsertSession(
                                session.copy(
                                    status = if (allResolved) CramSessionStatus.COMPLETED else CramSessionStatus.IN_PROGRESS,
                                    completedAt = if (allResolved) (session.completedAt ?: now) else null,
                                    currentIndex = action.cardIndex.coerceIn(0, maxIdx),
                                    evaluatedCount = summary.evaluatedCount,
                                    correctCount = summary.correctCount,
                                    wrongCount = summary.wrongCount,
                                    scoreOutOf100 = summary.scoreOutOf100,
                                    accuracyPercent = summary.accuracyPercent,
                                    updatedAt = now
                                )
                            )
                        }
                    }
                    resultingAction = action.copy(updatedCardState = redoneCramCard)
                }
                is UndoableAction.ToggleDeckFavorite -> deckDao.setFavorite(action.deckId, !action.previousFavorite)
                is UndoableAction.ToggleCardFavorite -> cardDao.setFavorite(action.cardId, !action.previousFavorite)
                is UndoableAction.SoftDeleteDeck -> softDeleteDeck(action.deckId)
                is UndoableAction.SoftDeleteCard -> cardDao.setDeletedAt(action.cardId, action.deletedAt)
                is UndoableAction.CreateCard -> {
                    if (deckDao.getById(action.card.deckId) != null) {
                        val validCategoryId = action.card.categoryId?.takeIf { categoryDao.getById(it) != null }
                        val cardToRestore = action.card.copy(categoryId = validCategoryId)
                        cardDao.insertIgnore(listOf(cardToRestore))
                        cardDao.updateAll(listOf(cardToRestore))
                        cardImageDao.deleteByCardId(cardToRestore.id)
                        if (action.images.isNotEmpty()) {
                            cardImageDao.insertIgnore(action.images)
                            cardImageDao.updateAll(action.images)
                        }
                    }
                }
                is UndoableAction.UpdateCards -> {
                    restoreCardsSnapshot(
                        targetCards = action.afterCards,
                        targetImages = action.afterImages,
                        otherCardIds = action.beforeCards.map { it.id },
                        includeImages = action.includeImages
                    )
                }
                is UndoableAction.MoveCards -> {
                    restoreMovedCardsSnapshot(
                        targetCards = action.afterCards,
                        targetHistory = action.afterHistory
                    )
                }
                is UndoableAction.CreateDeck -> {
                    val validParentId = action.deck.parentDeckId?.takeIf { deckDao.getById(it) != null }
                    val validCategoryId = action.deck.categoryId?.takeIf { categoryDao.getById(it) != null }
                    val validProgramId = action.deck.programCategoryId?.takeIf { categoryDao.getById(it) != null }
                    val validCourseId = action.deck.courseCategoryId?.takeIf { categoryDao.getById(it) != null }
                    val validTopicId = action.deck.topicCategoryId?.takeIf { categoryDao.getById(it) != null }
                    val deckToRestore = action.deck.copy(
                        parentDeckId = validParentId,
                        categoryId = validCategoryId,
                        programCategoryId = validProgramId,
                        courseCategoryId = validCourseId,
                        topicCategoryId = validTopicId
                    )
                    deckDao.insertIgnore(listOf(deckToRestore))
                    deckDao.updateAll(listOf(deckToRestore))
                }
                is UndoableAction.UpdateDecks -> {
                    restoreDecksSnapshot(action.afterDecks)
                }
                is UndoableAction.SoftDeleteDecksBatch -> {
                    restoreSoftDeletedDecksBatch(
                        targetDecks = action.afterDecks,
                        targetCards = action.afterCards
                    )
                }
                is UndoableAction.SoftDeleteCardsBatch -> {
                    restoreCardsSnapshot(
                        targetCards = action.afterCards,
                        targetImages = emptyList(),
                        otherCardIds = emptyList(),
                        includeImages = false
                    )
                }
                is UndoableAction.CategoryMutation -> {
                    applyCategoryMutationState(
                        targetCategory = action.afterCategory,
                        removeCategoryId = action.beforeCategory?.id,
                        affectedDecks = action.afterAffectedDecks,
                        childCategories = action.afterChildCategories,
                        categorizationRecords = action.afterCategorizationRecords
                    )
                }
                is UndoableAction.CategoryMutationBatch -> {
                    applyCategoryMutationBatchState(
                        targetCategories = action.afterCategories,
                        affectedDecks = action.afterAffectedDecks,
                        childCategories = action.afterChildCategories,
                        categorizationRecords = action.afterCategorizationRecords
                    )
                }
            }
        }
        notifyMutated()
        return resultingAction
    }

    private suspend fun restoreCardsSnapshot(
        targetCards: List<CardEntity>,
        targetImages: List<CardImageEntity>,
        otherCardIds: List<String>,
        includeImages: Boolean
    ) {
        if (targetCards.isNotEmpty()) {
            val validDeckIds = targetCards.map { it.deckId }.distinct()
                .chunked(500)
                .flatMap { deckDao.getByIds(it) }
                .map { it.id }
                .toSet()
            val existingCategoryIds = targetCards.mapNotNull { it.categoryId }
                .distinct()
                .filter { categoryDao.getById(it) != null }
                .toSet()
            val sanitizedCards = targetCards
                .filter { it.deckId in validDeckIds }
                .map { c ->
                    if (c.categoryId != null && c.categoryId !in existingCategoryIds) {
                        c.copy(categoryId = null)
                    } else {
                        c
                    }
                }
            if (sanitizedCards.isNotEmpty()) {
                sanitizedCards.chunked(500).forEach {
                    cardDao.insertIgnore(it)
                    cardDao.updateAll(it)
                }
            }
        }
        if (includeImages) {
            val allAffectedCardIds = (targetCards.map { it.id } + otherCardIds).distinct()
            if (allAffectedCardIds.isNotEmpty()) {
                allAffectedCardIds.chunked(500).forEach { chunk ->
                    cardImageDao.deleteByCardIds(chunk)
                }
                val existingCardIds = allAffectedCardIds.chunked(500)
                    .flatMap { cardDao.getByIdsIncludingDeleted(it) }
                    .map { it.id }
                    .toSet()
                val validImages = targetImages.filter { it.cardId in existingCardIds }
                if (validImages.isNotEmpty()) {
                    validImages.chunked(500).forEach {
                        cardImageDao.insertIgnore(it)
                        cardImageDao.updateAll(it)
                    }
                }
            }
        }
    }

    private suspend fun restoreMovedCardsSnapshot(
        targetCards: List<CardEntity>,
        targetHistory: List<ReviewHistoryEntity>
    ) {
        if (targetCards.isNotEmpty()) {
            val validDeckIds = targetCards.map { it.deckId }.distinct()
                .chunked(500)
                .flatMap { deckDao.getByIds(it) }
                .map { it.id }
                .toSet()
            val existingCategoryIds = targetCards.mapNotNull { it.categoryId }
                .distinct()
                .filter { categoryDao.getById(it) != null }
                .toSet()
            val sanitizedCards = targetCards
                .filter { it.deckId in validDeckIds }
                .map { c ->
                    if (c.categoryId != null && c.categoryId !in existingCategoryIds) {
                        c.copy(categoryId = null)
                    } else {
                        c
                    }
                }
            if (sanitizedCards.isNotEmpty()) {
                sanitizedCards.chunked(500).forEach {
                    cardDao.insertIgnore(it)
                    cardDao.updateAll(it)
                }
            }
        }
        if (targetHistory.isNotEmpty()) {
            val validCardIds = targetHistory.map { it.cardId }
                .distinct()
                .chunked(500)
                .flatMap { cardDao.getByIdsIncludingDeleted(it) }
                .map { it.id }
                .toSet()
            val validHistDeckIds = targetHistory.map { it.deckId }.distinct()
                .chunked(500)
                .flatMap { deckDao.getByIds(it) }
                .map { it.id }
                .toSet()
            val sanitizedHistory = targetHistory.filter {
                it.cardId in validCardIds && it.deckId in validHistDeckIds
            }
            if (sanitizedHistory.isNotEmpty()) {
                sanitizedHistory.chunked(500).forEach {
                    historyDao.insertIgnore(it)
                    historyDao.updateAll(it)
                }
            }
        }
    }

    private suspend fun restoreDecksSnapshot(targetDecks: List<DeckEntity>) {
        if (targetDecks.isEmpty()) return
        val batchIds = targetDecks.map { it.id }.toSet()
        val externalParentIds = targetDecks.mapNotNull { it.parentDeckId }
            .filter { it !in batchIds }
            .distinct()
        val existingExternalParents = if (externalParentIds.isEmpty()) {
            emptySet()
        } else {
            externalParentIds.chunked(500).flatMap { deckDao.getByIds(it) }.map { it.id }.toSet()
        }
        val existingCategoryIds = targetDecks
            .flatMap { listOfNotNull(it.categoryId, it.programCategoryId, it.courseCategoryId, it.topicCategoryId) }
            .distinct()
            .filter { categoryDao.getById(it) != null }
            .toSet()
        val sanitizedDecks = targetDecks.map { d ->
            val validParent = when {
                d.parentDeckId == null -> null
                d.parentDeckId in batchIds -> d.parentDeckId
                d.parentDeckId in existingExternalParents -> d.parentDeckId
                else -> null
            }
            val validCat = d.categoryId?.takeIf { it in existingCategoryIds }
            val validProg = d.programCategoryId?.takeIf { it in existingCategoryIds }
            val validCourse = d.courseCategoryId?.takeIf { it in existingCategoryIds }
            val validTopic = d.topicCategoryId?.takeIf { it in existingCategoryIds }
            d.copy(
                parentDeckId = validParent,
                categoryId = validCat,
                programCategoryId = validProg,
                courseCategoryId = validCourse,
                topicCategoryId = validTopic
            )
        }
        deckDao.insertIgnore(sanitizedDecks)
        deckDao.updateAll(sanitizedDecks)
    }

    private suspend fun restoreSoftDeletedDecksBatch(
        targetDecks: List<DeckEntity>,
        targetCards: List<CardEntity>
    ) {
        restoreDecksSnapshot(targetDecks)
        restoreCardsSnapshot(
            targetCards = targetCards,
            targetImages = emptyList(),
            otherCardIds = emptyList(),
            includeImages = false
        )
    }

    private suspend fun applyCategoryMutationState(
        targetCategory: CategoryEntity?,
        removeCategoryId: String?,
        affectedDecks: List<DeckEntity>,
        childCategories: List<CategoryEntity> = emptyList(),
        categorizationRecords: List<DeckCategorizationEntity> = emptyList()
    ) {
        val now = System.currentTimeMillis()
        if (targetCategory != null) {
            val validParentCat = targetCategory.parentCategoryId?.takeIf { categoryDao.getById(it) != null }
            val sanitizedCat = targetCategory.copy(parentCategoryId = validParentCat)
            categoryDao.insertIgnore(listOf(sanitizedCat))
            categoryDao.updateAll(listOf(sanitizedCat))
        } else if (removeCategoryId != null) {
            val removed = categoryDao.getById(removeCategoryId)
            categoryDao.reparentChildren(removeCategoryId, removed?.parentCategoryId, now)
            deckDao.clearCategoryFromDecks(removeCategoryId, now)
            deckDao.clearProgramCategoryFromDecks(removeCategoryId, now)
            deckDao.clearCourseCategoryFromDecks(removeCategoryId, now)
            deckDao.clearTopicCategoryFromDecks(removeCategoryId, now)
            cardDao.clearCategoryFromCards(removeCategoryId, now)
            categoryDao.permanentlyDelete(removeCategoryId)
        }
        if (childCategories.isNotEmpty()) {
            val existingCatIds = categoryDao.getAllIncludingDeletedOnce().map { it.id }.toSet()
            val sanitizedChildren = childCategories
                .filter { it.id in existingCatIds }
                .map { child ->
                    val validParent = child.parentCategoryId?.takeIf { it in existingCatIds && it != child.id }
                    child.copy(parentCategoryId = validParent)
                }
            if (sanitizedChildren.isNotEmpty()) {
                sanitizedChildren.chunked(500).forEach { categoryDao.updateAll(it) }
            }
        }
        if (affectedDecks.isNotEmpty()) {
            val existingDeckIds = affectedDecks.map { it.id }.distinct()
                .chunked(500)
                .flatMap { deckDao.getByIds(it) }
                .map { it.id }
                .toSet()
            val decksToUpdate = affectedDecks.filter { it.id in existingDeckIds }
            if (decksToUpdate.isNotEmpty()) {
                restoreDecksSnapshot(decksToUpdate)
            }
        }
        if (categorizationRecords.isNotEmpty()) {
            val validDeckIds = deckDao.getAllIdsOnce().toSet()
            val toRestore = categorizationRecords.filter { it.deckId in validDeckIds }
            if (toRestore.isNotEmpty()) {
                toRestore.chunked(500).forEach { deckCategorizationDao.upsertAll(it) }
            }
        }
    }

    private suspend fun applyCategoryMutationBatchState(
        targetCategories: List<CategoryEntity>,
        affectedDecks: List<DeckEntity>,
        childCategories: List<CategoryEntity>,
        categorizationRecords: List<DeckCategorizationEntity>
    ) {
        // Restore/apply categories topologically (parents before children) so hierarchy links stay valid.
        val ordered = mutableListOf<CategoryEntity>()
        val remaining = LinkedHashMap<String, CategoryEntity>().apply {
            targetCategories.forEach { put(it.id, it) }
        }
        while (remaining.isNotEmpty()) {
            val ready = remaining.values.filter { cat ->
                cat.parentCategoryId == null || cat.parentCategoryId !in remaining
            }
            if (ready.isEmpty()) {
                ordered.addAll(remaining.values)
                remaining.clear()
            } else {
                ordered.addAll(ready)
                ready.forEach { remaining.remove(it.id) }
            }
        }

        val knownCatIds = categoryDao.getAllIncludingDeletedOnce().map { it.id }.toMutableSet()
        ordered.forEach { knownCatIds.add(it.id) }
        val sanitizedTargets = ordered.map { cat ->
            val validParent = cat.parentCategoryId?.takeIf { it in knownCatIds && it != cat.id }
            cat.copy(parentCategoryId = validParent)
        }
        if (sanitizedTargets.isNotEmpty()) {
            sanitizedTargets.chunked(500).forEach { batch ->
                categoryDao.insertIgnore(batch)
                categoryDao.updateAll(batch)
            }
        }

        if (childCategories.isNotEmpty()) {
            val existingCatIds = categoryDao.getAllIncludingDeletedOnce().map { it.id }.toSet()
            val sanitizedChildren = childCategories
                .filter { it.id in existingCatIds }
                .map { child ->
                    val validParent = child.parentCategoryId?.takeIf { it in existingCatIds && it != child.id }
                    child.copy(parentCategoryId = validParent)
                }
            if (sanitizedChildren.isNotEmpty()) {
                sanitizedChildren.chunked(500).forEach { categoryDao.updateAll(it) }
            }
        }

        if (affectedDecks.isNotEmpty()) {
            val existingDeckIds = affectedDecks.map { it.id }.distinct()
                .chunked(500)
                .flatMap { deckDao.getByIds(it) }
                .map { it.id }
                .toSet()
            val decksToUpdate = affectedDecks.filter { it.id in existingDeckIds }
            if (decksToUpdate.isNotEmpty()) {
                restoreDecksSnapshot(decksToUpdate)
            }
        }

        if (categorizationRecords.isNotEmpty()) {
            val validDeckIds = deckDao.getAllIdsOnce().toSet()
            val toRestore = categorizationRecords.filter { it.deckId in validDeckIds }
            if (toRestore.isNotEmpty()) {
                toRestore.chunked(500).forEach { deckCategorizationDao.upsertAll(it) }
            }
        }
    }

    suspend fun clearReviewHistory(retainScheduling: Boolean) {
        val now = System.currentTimeMillis()
        db.withTransaction {
            historyDao.softDeleteAll(now)
            if (!retainScheduling) {
                val allCards = cardDao.getAllOnce()
                val reset = allCards.map {
                    val frozenContentTs = if (it.contentUpdatedAt > 0L) {
                        it.contentUpdatedAt
                    } else if (it.updatedAt > 0L) {
                        it.updatedAt
                    } else {
                        it.createdAt
                    }
                    it.copy(
                        cramDifficulty = CramDifficulty.NONE,
                        cramReviewCount = 0,
                        lastCramStudiedAt = maxOf(now, (it.lastCramStudiedAt ?: 0L) + 1L),
                        typeMetadataJson = CardTypeDetector.stripStudentEvidence(it.typeMetadataJson),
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
                        contentUpdatedAt = frozenContentTs,
                        fsrsStateUpdatedAt = maxOf(now, effectiveFsrsUpdatedAt(it) + 1L),
                        updatedAt = maxOf(now, it.updatedAt + 1L)
                    )
                }
                reset.chunked(500).forEach { cardDao.upsertAll(it) }
                deckDao.clearStudyActivityDisplay(now)
                cramSessionDao.deleteAllQuestionStates()
                cramSessionDao.deleteAllSessions()
            }
        }
        notifyMutated()
    }

    suspend fun createCategory(
        name: String,
        parentCategoryId: String? = null,
        level: CategoryLevel = CategoryLevel.GENERAL
    ): CategoryEntity {
        val cleanName = name.trim()
        require(cleanName.isNotEmpty()) { "Category name cannot be blank" }
        val existingMatch = categoryDao.getAllOnce().firstOrNull {
            it.deletedAt == null &&
                it.parentCategoryId == parentCategoryId &&
                it.level == level &&
                it.name.trim().equals(cleanName, ignoreCase = true)
        }
        if (existingMatch != null) return existingMatch
        val now = System.currentTimeMillis()
        val category = CategoryEntity(
            id = UUID.randomUUID().toString(),
            name = cleanName,
            parentCategoryId = parentCategoryId,
            level = level,
            createdAt = now,
            updatedAt = now
        )
        categoryDao.upsert(category)
        notifyMutated()
        return category
    }

    suspend fun renameCategory(categoryId: String, newName: String) {
        val cleanName = newName.trim()
        if (cleanName.isBlank()) return
        val existing = categoryDao.getById(categoryId) ?: return
        val duplicate = categoryDao.getAllOnce().any {
            it.deletedAt == null &&
                it.id != categoryId &&
                it.parentCategoryId == existing.parentCategoryId &&
                it.level == existing.level &&
                it.name.trim().equals(cleanName, ignoreCase = true)
        }
        if (duplicate) return
        categoryDao.rename(categoryId, cleanName)
        notifyMutated()
    }

    suspend fun toggleCategoryPin(categoryId: String, isPinned: Boolean) {
        categoryDao.setPinned(categoryId, isPinned)
        notifyMutated()
    }

    suspend fun softDeleteCategory(categoryId: String) {
        softDeleteCategoryTracked(categoryId)
    }

    suspend fun softDeleteCategoryTracked(categoryId: String): UndoableAction.CategoryMutation? {
        val now = System.currentTimeMillis()
        val action = db.withTransaction {
            val beforeCategory = categoryDao.getById(categoryId) ?: return@withTransaction null
            if (beforeCategory.deletedAt != null) return@withTransaction null
            val beforeAffectedDecks = deckDao.getActiveByCategoryIdsOnce(listOf(categoryId))
            val beforeChildCategories = categoryDao.getChildrenOnce(categoryId)
            val promotedParentId = beforeCategory.parentCategoryId
                ?.takeIf { it != categoryId && categoryDao.getById(it)?.deletedAt == null }
            val afterChildCategories = beforeChildCategories.map {
                it.copy(parentCategoryId = promotedParentId, updatedAt = now)
            }
            val affectedDeckIds = beforeAffectedDecks.map { it.id }
            val beforeCatRecords = affectedDeckIds.chunked(500).flatMap { deckCategorizationDao.getByDeckIds(it) }

            // Reparent direct children first so no child category is orphaned or silently deleted.
            if (beforeChildCategories.isNotEmpty()) {
                categoryDao.reparentChildren(categoryId, promotedParentId, now)
            }
            deckDao.clearCategoryFromDecks(categoryId, now)
            deckDao.clearProgramCategoryFromDecks(categoryId, now)
            deckDao.clearCourseCategoryFromDecks(categoryId, now)
            deckDao.clearTopicCategoryFromDecks(categoryId, now)
            cardDao.clearCategoryFromCards(categoryId, now)
            categoryDao.setDeletedAt(categoryId, now)

            val afterCategory = beforeCategory.copy(deletedAt = now, updatedAt = now)
            val afterAffectedDecks = beforeAffectedDecks.map { d ->
                val nextProg = d.programCategoryId?.takeIf { it != categoryId }
                val nextCourse = d.courseCategoryId?.takeIf { it != categoryId }
                val nextTopic = d.topicCategoryId?.takeIf { it != categoryId }
                val nextCat = d.categoryId?.takeIf { it != categoryId }
                    ?: nextTopic ?: nextCourse ?: nextProg
                d.copy(
                    categoryId = nextCat,
                    programCategoryId = nextProg,
                    courseCategoryId = nextCourse,
                    topicCategoryId = nextTopic,
                    updatedAt = now
                )
            }

            // Prevent auto-sync from resurrecting the deleted category for decks left without any category.
            val clearedDeckIds = afterAffectedDecks
                .filter {
                    it.categoryId == null &&
                        it.programCategoryId == null &&
                        it.courseCategoryId == null &&
                        it.topicCategoryId == null
                }
                .map { it.id }
                .toSet()
            val storedMeta = loadStoredCategorizationMetadataPaged()
            val allActiveDecks = deckDao.getAllOnce()
            val metaAfterUncat = if (clearedDeckIds.isNotEmpty()) {
                HierarchyCategorizer.markDecksUncategorized(storedMeta, clearedDeckIds, allActiveDecks, now)
            } else {
                storedMeta
            }
            val reconciledMeta = HierarchyCategorizer.reconcileMetadata(
                decks = allActiveDecks,
                cards = emptyList(),
                categories = categoryDao.getAllOnce(),
                existing = metaAfterUncat,
                now = now
            )
            persistCategorizationMetadataDiffInTransaction(
                previous = storedMeta,
                next = reconciledMeta,
                replaceAll = false
            )
            val afterCatRecords = affectedDeckIds.chunked(500).flatMap { deckCategorizationDao.getByDeckIds(it) }

            UndoableAction.CategoryMutation(
                description = "Delete category '${beforeCategory.name}'",
                beforeCategory = beforeCategory,
                afterCategory = afterCategory,
                beforeAffectedDecks = beforeAffectedDecks,
                afterAffectedDecks = afterAffectedDecks,
                beforeChildCategories = beforeChildCategories,
                afterChildCategories = afterChildCategories,
                beforeCategorizationRecords = beforeCatRecords,
                afterCategorizationRecords = afterCatRecords
            )
        }
        if (action != null) notifyMutated()
        return action
    }

    /**
     * Transactionally soft-deletes a batch of selected categories (supporting individual,
     * multi-select, and Select All deletion without deleting any flashcards or decks).
     * Surviving child categories are safely promoted to their nearest surviving ancestor,
     * and full before/after snapshots (including deck categorization rows) are returned
     * so the top-bar Restore/Undo arrow can restore every deleted category cleanly.
     */
    suspend fun softDeleteCategoriesBatchTracked(categoryIds: List<String>): UndoableAction.CategoryMutationBatch? {
        val distinctIds = categoryIds.distinct()
        if (distinctIds.isEmpty()) return null
        val now = System.currentTimeMillis()
        val action = db.withTransaction {
            val allActiveCategories = categoryDao.getAllOnce()
            val activeCatById = allActiveCategories.associateBy { it.id }
            val targetCategories = distinctIds.mapNotNull { activeCatById[it] }
            if (targetCategories.isEmpty()) return@withTransaction null
            val targetIdSet = targetCategories.map { it.id }.toSet()

            fun findSurvivingAncestor(startParentId: String?): String? {
                var cur = startParentId
                val visited = HashSet<String>()
                while (cur != null && visited.add(cur)) {
                    if (cur !in targetIdSet) {
                        val ancestor = activeCatById[cur]
                        return if (ancestor != null && ancestor.deletedAt == null) ancestor.id else null
                    }
                    cur = activeCatById[cur]?.parentCategoryId
                }
                return null
            }

            // Identify surviving children whose immediate parent is in targetIdSet and promote them safely.
            val beforeChildCategories = allActiveCategories.filter { cat ->
                cat.id !in targetIdSet && cat.parentCategoryId != null && cat.parentCategoryId in targetIdSet
            }
            val afterChildCategories = beforeChildCategories.map { child ->
                child.copy(
                    parentCategoryId = findSurvivingAncestor(child.parentCategoryId),
                    updatedAt = now
                )
            }

            val beforeAffectedDecks = targetCategories.map { it.id }
                .chunked(500)
                .flatMap { deckDao.getActiveByCategoryIdsOnce(it) }
                .distinctBy { it.id }
            val affectedDeckIds = beforeAffectedDecks.map { it.id }
            val beforeCatRecords = affectedDeckIds.chunked(500).flatMap { deckCategorizationDao.getByDeckIds(it) }

            if (afterChildCategories.isNotEmpty()) {
                afterChildCategories.chunked(500).forEach { categoryDao.updateAll(it) }
            }

            val targetIdsList = targetCategories.map { it.id }
            targetIdsList.chunked(500).forEach { chunk ->
                deckDao.clearCategoryFromDecksBatch(chunk, now)
                deckDao.clearProgramCategoryFromDecksBatch(chunk, now)
                deckDao.clearCourseCategoryFromDecksBatch(chunk, now)
                deckDao.clearTopicCategoryFromDecksBatch(chunk, now)
                cardDao.clearCategoryFromCardsBatch(chunk, now)
                categoryDao.setDeletedAtBatch(chunk, now, now)
            }

            val afterCategories = targetCategories.map { it.copy(deletedAt = now, updatedAt = now) }
            val afterAffectedDecks = beforeAffectedDecks.map { d ->
                val nextProg = d.programCategoryId?.takeIf { it !in targetIdSet }
                val nextCourse = d.courseCategoryId?.takeIf { it !in targetIdSet }
                val nextTopic = d.topicCategoryId?.takeIf { it !in targetIdSet }
                val nextCat = d.categoryId?.takeIf { it !in targetIdSet }
                    ?: nextTopic ?: nextCourse ?: nextProg
                d.copy(
                    categoryId = nextCat,
                    programCategoryId = nextProg,
                    courseCategoryId = nextCourse,
                    topicCategoryId = nextTopic,
                    updatedAt = now
                )
            }
            if (afterAffectedDecks.isNotEmpty()) {
                afterAffectedDecks.chunked(500).forEach { deckDao.updateAll(it) }
            }

            val clearedDeckIds = afterAffectedDecks
                .filter {
                    it.categoryId == null &&
                        it.programCategoryId == null &&
                        it.courseCategoryId == null &&
                        it.topicCategoryId == null
                }
                .map { it.id }
                .toSet()

            val storedMeta = loadStoredCategorizationMetadataPaged()
            val allActiveDecks = deckDao.getAllOnce()
            val metaAfterUncat = if (clearedDeckIds.isNotEmpty()) {
                HierarchyCategorizer.markDecksUncategorized(storedMeta, clearedDeckIds, allActiveDecks, now)
            } else {
                storedMeta
            }
            val reconciledMeta = HierarchyCategorizer.reconcileMetadata(
                decks = allActiveDecks,
                cards = emptyList(),
                categories = categoryDao.getAllOnce(),
                existing = metaAfterUncat,
                now = now
            )
            persistCategorizationMetadataDiffInTransaction(
                previous = storedMeta,
                next = reconciledMeta,
                replaceAll = false
            )
            val afterCatRecords = affectedDeckIds.chunked(500).flatMap { deckCategorizationDao.getByDeckIds(it) }

            val label = if (targetCategories.size == 1) {
                "Delete category '${targetCategories.first().name}'"
            } else {
                "Delete ${targetCategories.size} categories"
            }
            UndoableAction.CategoryMutationBatch(
                description = label,
                beforeCategories = targetCategories,
                afterCategories = afterCategories,
                beforeAffectedDecks = beforeAffectedDecks,
                afterAffectedDecks = afterAffectedDecks,
                beforeChildCategories = beforeChildCategories,
                afterChildCategories = afterChildCategories,
                beforeCategorizationRecords = beforeCatRecords,
                afterCategorizationRecords = afterCatRecords
            )
        }
        if (action != null) notifyMutated()
        return action
    }

    /**
     * Restores the most recently soft-deleted category (or batch sharing the same deletion
     * timestamp) directly from the database in parent-first order. Used by the Categories
     * Restore arrow when the in-memory undo stack is empty (e.g. after app restart).
     */
    suspend fun restoreLatestDeletedCategoriesBatch(): Int {
        val restoredCount = db.withTransaction {
            val latestTs = categoryDao.getLatestDeletedTimestamp() ?: return@withTransaction 0
            val batch = categoryDao.getDeletedByTimestampOnce(latestTs)
            if (batch.isEmpty()) return@withTransaction 0
            val now = System.currentTimeMillis()
            val batchIds = batch.map { it.id }
            batchIds.chunked(500).forEach { chunk ->
                categoryDao.setDeletedAtBatch(chunk, null, now)
            }
            batch.size
        }
        if (restoredCount > 0) notifyMutated()
        return restoredCount
    }

    suspend fun restoreCategory(categoryId: String) {
        categoryDao.setDeletedAt(categoryId, null)
        notifyMutated()
    }

    suspend fun permanentlyDeleteCategory(categoryId: String) {
        val now = System.currentTimeMillis()
        db.withTransaction {
            val target = categoryDao.getById(categoryId)
            val promotedParentId = target?.parentCategoryId
                ?.takeIf { it != categoryId && categoryDao.getById(it)?.deletedAt == null }
            categoryDao.reparentChildren(categoryId, promotedParentId, now)
            val affectedDecks = deckDao.getActiveByCategoryIdsOnce(listOf(categoryId))
            val clearedDeckIds = affectedDecks
                .filter { d ->
                    val nextProg = d.programCategoryId?.takeIf { it != categoryId }
                    val nextCourse = d.courseCategoryId?.takeIf { it != categoryId }
                    val nextTopic = d.topicCategoryId?.takeIf { it != categoryId }
                    val nextCat = d.categoryId?.takeIf { it != categoryId }
                    nextProg == null && nextCourse == null && nextTopic == null && nextCat == null
                }
                .map { it.id }
                .toSet()
            deckDao.clearCategoryFromDecks(categoryId, now)
            deckDao.clearProgramCategoryFromDecks(categoryId, now)
            deckDao.clearCourseCategoryFromDecks(categoryId, now)
            deckDao.clearTopicCategoryFromDecks(categoryId, now)
            cardDao.clearCategoryFromCards(categoryId, now)
            categoryDao.permanentlyDelete(categoryId)
            if (clearedDeckIds.isNotEmpty()) {
                val decksNow = deckDao.getAllOnce()
                val storedMeta = loadStoredCategorizationMetadataPaged()
                val updatedMeta = HierarchyCategorizer.markDecksUncategorized(storedMeta, clearedDeckIds, decksNow, now)
                persistCategorizationMetadataDiffInTransaction(
                    previous = storedMeta,
                    next = updatedMeta,
                    replaceAll = false
                )
            }
        }
        notifyMutated()
    }

    suspend fun searchAll(query: String): GlobalSearchResults = withContext(Dispatchers.Default) {
        val q = query.trim()
        if (q.isBlank()) return@withContext GlobalSearchResults()
        val statsMap = DeckOrganizer.computeHierarchicalDeckStatsFromAggregates(
            allDecks = deckDao.getAllOnce(),
            aggregates = cardDao.getDeckCardAggregatesOnce(),
            allCategories = categoryDao.getAllOnce()
        )
        val matchedDecks = statsMap.values
            .filter { d ->
                d.deck.title.contains(q, ignoreCase = true) ||
                    d.deck.description.contains(q, ignoreCase = true) ||
                    (d.deck.sourceUrl?.contains(q, ignoreCase = true) == true) ||
                    (d.categoryName?.contains(q, ignoreCase = true) == true) ||
                    (d.programName?.contains(q, ignoreCase = true) == true) ||
                    (d.courseName?.contains(q, ignoreCase = true) == true) ||
                    (d.topicName?.contains(q, ignoreCase = true) == true)
            }
            .sortedWith(compareByDescending<DeckWithStats> { it.deck.isFavorite }.thenBy { it.deck.title.lowercase() })
        GlobalSearchResults(
            decks = matchedDecks,
            cards = cardDao.searchCards(q),
            categories = categoryDao.search(q)
        )
    }

    suspend fun exportDecks(
        format: ExportFormat,
        deckIds: Set<String>?,
        outputStream: OutputStream,
        includeProgress: Boolean = true,
        onProgress: ((TransferPhase, Int, String) -> Unit)? = null
    ): String {
        val ctx = currentCoroutineContext()
        onProgress?.invoke(TransferPhase.READING, 5, "Collecting selected decks...")
        val expandedIds = if (deckIds == null) {
            null
        } else {
            val allDecks = deckDao.getAllOnce()
            val set = LinkedHashSet<String>()
            deckIds.forEach { id ->
                set.addAll(DeckOrganizer.collectDescendantDeckIds(id, allDecks))
            }
            set
        }
        ctx.ensureActive()

        val targetDecks = if (expandedIds == null) {
            if (format == ExportFormat.RUSH) deckDao.getAllIncludingDeletedOnce() else deckDao.getAllOnce()
        } else {
            expandedIds.toList().chunked(500).flatMap { deckDao.getByIds(it) }
        }
        val targetIds = targetDecks.map { it.id }
        val cards = when {
            expandedIds == null && format == ExportFormat.RUSH -> cardDao.getAllIncludingDeletedOnce()
            targetIds.isEmpty() -> emptyList()
            else -> targetIds.chunked(500).flatMap { cardDao.getByDeckIdsOnce(it) }
        }
        val cardsByDeck = cards.groupBy { it.deckId }
        onProgress?.invoke(TransferPhase.READING, 12, "Loaded ${targetDecks.size} deck(s) and ${cards.size} card(s)")
        ctx.ensureActive()

        if (format == ExportFormat.RUSH) {
            val isFullExport = deckIds == null
            val cardIds = cards.map { it.id }.toSet()
            val allCats = if (isFullExport) categoryDao.getAllIncludingDeletedOnce() else categoryDao.getAllOnce()
            val catsById = allCats.associateBy { it.id }
            val catIds = (
                targetDecks.flatMap {
                    listOfNotNull(it.categoryId, it.programCategoryId, it.courseCategoryId, it.topicCategoryId)
                } + cards.mapNotNull { it.categoryId }
                ).toMutableSet()
            val catQueue = ArrayDeque(catIds)
            while (catQueue.isNotEmpty()) {
                val cid = catQueue.removeFirst()
                val parentId = catsById[cid]?.parentCategoryId
                if (parentId != null && catIds.add(parentId)) {
                    catQueue.add(parentId)
                }
            }
            val scopedCategories = if (isFullExport) allCats else allCats.filter { it.id in catIds && it.deletedAt == null }
            val scopedImages = if (cardIds.isEmpty()) emptyList() else {
                cardIds.toList().chunked(500).flatMap { cardImageDao.getByCardIdsOnce(it) }
            }
            val scopedHistory = if (includeProgress && targetIds.isNotEmpty()) {
                // Include soft-deleted tombstones so undo/revert state syncs across devices
                if (isFullExport) {
                    historyDao.getAllIncludingDeletedOnce()
                } else {
                    targetIds.chunked(500)
                        .flatMap { historyDao.getByDeckIdsIncludingDeletedOnce(it) }
                        .filter { it.cardId in cardIds }
                }
            } else emptyList()
            val scopedNotes = if (targetIds.isEmpty()) emptyList() else {
                val rawNotes = if (isFullExport) {
                    noteDao.getAllIncludingDeletedOnce()
                } else {
                    targetIds.chunked(500).flatMap { noteDao.getByDeckIdsOnce(it) }
                }
                rawNotes.map { apkgManager.sanitizeNoteEntityForPortableExport(it) }
            }
            val targetIdSet = targetIds.toSet()
            val scopedCramSessions = if (includeProgress && targetIds.isNotEmpty()) {
                cramSessionDao.getAllSessionsOnce().filter { it.deckId in targetIdSet }
            } else emptyList()
            val scopedCramSessionIds = scopedCramSessions.map { it.id }.toSet()
            val scopedCramStates = if (includeProgress && scopedCramSessionIds.isNotEmpty()) {
                cramSessionDao.getAllQuestionStatesOnce().filter { it.sessionId in scopedCramSessionIds }
            } else emptyList()
            val portableSettings = PortableSettingsPolicy.filterPortable(
                settingsDao.getAllOnce(),
                includeProgress = includeProgress
            )
            val scopedDiagnostics = if (includeProgress && isFullExport) {
                diagnosticDao.getAllAssessmentsOnce()
            } else emptyList()
            val scopedDiagnosticResults = if (includeProgress && isFullExport) {
                diagnosticDao.getAllQuestionResultsOnce()
            } else emptyList()
            val scopedActivityLogs = if (includeProgress && isFullExport) {
                activityLogDao.getAllOnce()
            } else emptyList()
            ctx.ensureActive()

            val scopedCategorization = HierarchyCategorizer.filterForDecks(
                loadReconciledCategorizationMetadata(),
                targetDecks.map { it.id }.toSet()
            )
            val payload = sanitizeApkjPayloadReferentialIntegrity(
                ApkjPayload(
                    categories = scopedCategories,
                    decks = targetDecks,
                    cards = cards,
                    cardImages = scopedImages,
                    reviewHistory = scopedHistory,
                    settings = portableSettings,
                    diagnosticAssessments = scopedDiagnostics,
                    diagnosticQuestionResults = scopedDiagnosticResults,
                    deckNotes = scopedNotes,
                    cramSessions = scopedCramSessions,
                    cramQuestionStates = scopedCramStates,
                    activityLogs = scopedActivityLogs,
                    fsrsParameterSets = getParameterSetsForExport(),
                    categorizationMetadata = scopedCategorization
                )
            )
            val manifest = backupManager.writeArchive(
                payload = payload,
                scope = if (deckIds == null) ExportScope.FULL else ExportScope.SELECTED_DECKS,
                outputStream = outputStream,
                imageStorage = imageStorage,
                noteAttachmentStorage = noteAttachmentStorage,
                includeProgress = includeProgress,
                onProgress = if (onProgress != null) {
                    { phase, pct, detail ->
                        val scaled = (12 + (pct.coerceIn(0, 100) * 0.86).toInt()).coerceIn(12, 98)
                        onProgress(phase, scaled, detail)
                    }
                } else null,
                isCancelled = { !ctx.isActive }
            )
            onProgress?.invoke(TransferPhase.FINALIZING, 99, "Finalizing .rush export...")
            val modeText = if (includeProgress) "with progress" else "without progress"
            val notesSummaryText = buildString {
                if (manifest.noteCount > 0) {
                    append(", ${manifest.noteCount} note(s)")
                    if (manifest.attachmentCount > 0) {
                        append(" (${manifest.attachmentCount} attachment(s))")
                    }
                }
            }
            logActivity(
                type = ActivityType.APKG_EXPORTED,
                itemName = targetDecks.firstOrNull()?.title ?: "Collection",
                deckId = targetDecks.firstOrNull()?.id,
                details = "RUSH (.rush) export • ${manifest.cardCount} card(s)$notesSummaryText ($modeText)"
            )
            onProgress?.invoke(TransferPhase.COMPLETED, 100, "Exported ${manifest.deckCount} deck(s)")
            return "Exported ${manifest.deckCount} deck(s), ${manifest.cardCount} card(s)$notesSummaryText ($modeText) to .rush"
        }

        if (format == ExportFormat.APKG) {
            val dir = cacheDir ?: error("Cache directory unavailable")
            onProgress?.invoke(TransferPhase.PROCESSING, 25, "Gathering media, history & categories...")
            val cardIds = cards.map { it.id }
            val cardIdSet = cardIds.toSet()
            val imagesByCard = if (cardIds.isEmpty()) emptyMap() else {
                cardIds.chunked(500).flatMap { cardImageDao.getByCardIdsOnce(it) }.groupBy { it.cardId }
            }
            val historyByCard = if (includeProgress && cardIds.isNotEmpty()) {
                historyDao.getAllOnce().filter { it.cardId in cardIdSet }.groupBy { it.cardId }
            } else emptyMap()
            val allCategories = categoryDao.getAllOnce()
            val catById = allCategories.associate { it.id to it.name }
            val categoryNamesByDeckId = targetDecks.mapNotNull { d ->
                d.categoryId?.let { cid -> catById[cid]?.let { name -> d.id to name } }
            }.toMap()
            val cardsCategoryNamesByCardId = cards.mapNotNull { c ->
                c.categoryId?.let { cid -> catById[cid]?.let { name -> c.id to name } }
            }.toMap()
            val scopedNotes = if (targetIds.isEmpty()) emptyList() else {
                targetIds.chunked(500).flatMap { noteDao.getByDeckIdsOnce(it) }
            }
            ctx.ensureActive()
            onProgress?.invoke(TransferPhase.EXPORTING, 55, "Writing Anki (.apkg) package...")
            val summary = apkgManager.exportToApkg(
                decks = targetDecks,
                cardsByDeck = cardsByDeck,
                imagesByCard = imagesByCard,
                imageStorage = imageStorage,
                cacheDir = dir,
                outputStream = outputStream,
                includeProgress = includeProgress,
                historyByCard = historyByCard,
                categoryNamesByDeckId = categoryNamesByDeckId,
                categoryDefinitions = allCategories,
                cardsCategoryNamesByCardId = cardsCategoryNamesByCardId,
                deckNotes = scopedNotes,
                noteAttachmentStorage = noteAttachmentStorage,
                apkgIconBytes = apkgIconBytesProvider?.invoke()
            )
            onProgress?.invoke(TransferPhase.FINALIZING, 96, "Recording export activity...")
            val modeText = if (includeProgress) "with progress" else "without progress"
            val notesSummaryText = buildString {
                if (summary.noteCount > 0) {
                    append(", ${summary.noteCount} note(s)")
                    if (summary.noteAttachmentCount > 0) {
                        append(" (${summary.noteAttachmentCount} attachment(s))")
                    }
                }
            }
            logActivity(
                type = ActivityType.APKG_EXPORTED,
                itemName = targetDecks.firstOrNull()?.title ?: "Collection",
                deckId = targetDecks.firstOrNull()?.id,
                details = "${summary.cardCount} card(s)$notesSummaryText ($modeText)"
            )
            onProgress?.invoke(TransferPhase.COMPLETED, 100, "Exported ${summary.deckCount} deck(s)")
            return "Exported ${summary.deckCount} deck(s), ${summary.cardCount} card(s)$notesSummaryText ($modeText) to .apkg"
        }

        onProgress?.invoke(TransferPhase.EXPORTING, 55, "Formatting ${format.label} output...")
        val count = deckExporter.exportTextFormat(format, targetDecks, cardsByDeck, outputStream)
        onProgress?.invoke(TransferPhase.COMPLETED, 100, "Exported $count card(s)")
        return "Exported ${targetDecks.size} deck(s), $count card(s) to ${format.label}"
    }

    suspend fun exportAllToApkj(outputStream: OutputStream): ApkjManifest {
        val fullCategorization = loadReconciledCategorizationMetadata()
        val payload = sanitizeApkjPayloadReferentialIntegrity(
            ApkjPayload(
                categories = categoryDao.getAllIncludingDeletedOnce(),
                decks = deckDao.getAllIncludingDeletedOnce(),
                cards = cardDao.getAllIncludingDeletedOnce(),
                cardImages = cardImageDao.getAllOnce(),
                reviewHistory = historyDao.getAllIncludingDeletedOnce(),
                settings = PortableSettingsPolicy.filterPortable(settingsDao.getAllOnce(), includeProgress = true),
                diagnosticAssessments = diagnosticDao.getAllAssessmentsOnce(),
                diagnosticQuestionResults = diagnosticDao.getAllQuestionResultsOnce(),
                deckNotes = noteDao.getAllIncludingDeletedOnce().map { apkgManager.sanitizeNoteEntityForPortableExport(it) },
                cramSessions = cramSessionDao.getAllSessionsOnce(),
                cramQuestionStates = cramSessionDao.getAllQuestionStatesOnce(),
                activityLogs = activityLogDao.getAllOnce(),
                fsrsParameterSets = getParameterSetsForExport(),
                categorizationMetadata = fullCategorization
            )
        )
        return backupManager.writeArchive(payload, ExportScope.FULL, outputStream, imageStorage, noteAttachmentStorage)
    }

    suspend fun exportDecksToApkj(deckIds: Set<String>, outputStream: OutputStream): ApkjManifest {
        val idList = deckIds.toList()
        val decks = if (idList.isEmpty()) emptyList() else idList.chunked(500).flatMap { deckDao.getByIds(it) }
        val cards = if (idList.isEmpty()) emptyList() else idList.chunked(500).flatMap { cardDao.getByDeckIdsOnce(it) }
        val allCats = categoryDao.getAllOnce()
        val catsById = allCats.associateBy { it.id }
        val catIds = (
            decks.flatMap {
                listOfNotNull(it.categoryId, it.programCategoryId, it.courseCategoryId, it.topicCategoryId)
            } + cards.mapNotNull { it.categoryId }
            ).toMutableSet()
        val catQueue = ArrayDeque(catIds)
        while (catQueue.isNotEmpty()) {
            val cid = catQueue.removeFirst()
            val parentId = catsById[cid]?.parentCategoryId
            if (parentId != null && catIds.add(parentId)) {
                catQueue.add(parentId)
            }
        }
        val categories = allCats.filter { it.id in catIds }
        val cardIds = cards.map { it.id }.toSet()
        val scopedDeckIdSet = decks.map { it.id }.toSet()
        val scopedCategorization = HierarchyCategorizer.filterForDecks(
            loadReconciledCategorizationMetadata(),
            scopedDeckIdSet
        )
        val scopedCramSessions = cramSessionDao.getAllSessionsOnce().filter { it.deckId in scopedDeckIdSet }
        val scopedCramSessionIds = scopedCramSessions.map { it.id }.toSet()
        val scopedCramQuestionStates = if (scopedCramSessionIds.isEmpty() || cardIds.isEmpty()) {
            emptyList()
        } else {
            cramSessionDao.getAllQuestionStatesOnce().filter {
                it.sessionId in scopedCramSessionIds && it.cardId in cardIds
            }
        }
        val payload = sanitizeApkjPayloadReferentialIntegrity(
            ApkjPayload(
                categories = categories,
                decks = decks,
                cards = cards,
                cardImages = if (cardIds.isEmpty()) emptyList() else cardIds.toList().chunked(500).flatMap { cardImageDao.getByCardIdsOnce(it) },
                reviewHistory = if (idList.isEmpty() || cardIds.isEmpty()) {
                    emptyList()
                } else {
                    idList.chunked(500)
                        .flatMap { historyDao.getByDeckIdsIncludingDeletedOnce(it) }
                        .filter { it.cardId in cardIds }
                },
                settings = PortableSettingsPolicy.filterPortable(settingsDao.getAllOnce(), includeProgress = true),
                deckNotes = if (idList.isEmpty()) emptyList() else idList.chunked(500).flatMap { noteDao.getByDeckIdsOnce(it) }.map { apkgManager.sanitizeNoteEntityForPortableExport(it) },
                cramSessions = scopedCramSessions,
                cramQuestionStates = scopedCramQuestionStates,
                fsrsParameterSets = getParameterSetsForExport(),
                categorizationMetadata = scopedCategorization
            )
        )
        return backupManager.writeArchive(payload, ExportScope.SELECTED_DECKS, outputStream, imageStorage, noteAttachmentStorage)
    }

    /**
     * Read-only archive inspection: never extracts media files to live app storage (M-02).
     */
    fun inspectApkj(inputStream: InputStream): ApkjInspectResult =
        backupManager.readArchive(inputStream, imageStorage = null, noteAttachmentStorage = null)

    fun validateRushArchiveFile(rushFile: File): ApkjInspectResult {
        require(rushFile.exists() && rushFile.length() > 0L) {
            "Sync archive file is missing or empty."
        }
        return java.io.BufferedInputStream(java.io.FileInputStream(rushFile), 65_536).use { bis ->
            backupManager.readArchive(bis, imageStorage = null, noteAttachmentStorage = null)
        }
    }

    suspend fun restoreFromPayload(
        payload: ApkjPayload,
        selectedDeckIds: Set<String>? = null,
        restoreSettings: Boolean = true
    ): ApkjRestoreSummary {
        val scoped = sanitizeApkjPayloadReferentialIntegrity(
            if (selectedDeckIds != null) {
                backupManager.filterPayloadForDecks(payload, selectedDeckIds)
            } else {
                payload
            }
        )

        return db.withTransaction {
            val now = System.currentTimeMillis()
            val referencedCatIds = collectReferencedCategoryIds(scoped.decks, scoped.cards, scoped.categories)
            val catMerge = mergeCategoriesInTransaction(scoped.categories, referencedCatIds, now)
            val remapCat = { id: String? -> id?.let { catMerge.idRemap[it] ?: it } }

            val existingDecksById = deckDao.getAllIncludingDeletedOnce().associateBy { it.id }
            val newDecks = scoped.decks
                .filter { it.id !in existingDecksById }
                .map {
                    val prog = remapCat(it.programCategoryId)
                    val crs = remapCat(it.courseCategoryId)
                    val top = remapCat(it.topicCategoryId)
                    val cat = remapCat(it.categoryId) ?: top ?: crs ?: prog
                    it.copy(
                        categoryId = cat,
                        programCategoryId = prog,
                        courseCategoryId = crs,
                        topicCategoryId = top
                    )
                }
            val skippedDecks = scoped.decks.size - newDecks.size
            if (newDecks.isNotEmpty()) {
                newDecks.chunked(500).forEach { deckDao.insertIgnore(it) }
            }

            // Backfill missing category/tier assignment on existing active decks
            val decksToBackfillCategory = scoped.decks.mapNotNull { incoming ->
                val cur = existingDecksById[incoming.id] ?: return@mapNotNull null
                if (cur.deletedAt != null) return@mapNotNull null
                val resolvedProg = remapCat(incoming.programCategoryId)
                val resolvedCrs = remapCat(incoming.courseCategoryId)
                val resolvedTop = remapCat(incoming.topicCategoryId)
                val resolvedCatId = remapCat(incoming.categoryId) ?: resolvedTop ?: resolvedCrs ?: resolvedProg
                val nextProg = cur.programCategoryId ?: resolvedProg
                val nextCrs = cur.courseCategoryId ?: resolvedCrs
                val nextTop = cur.topicCategoryId ?: resolvedTop
                val nextCat = cur.categoryId ?: resolvedCatId
                if (
                    nextCat != cur.categoryId ||
                    nextProg != cur.programCategoryId ||
                    nextCrs != cur.courseCategoryId ||
                    nextTop != cur.topicCategoryId
                ) {
                    cur.copy(
                        categoryId = nextCat,
                        programCategoryId = nextProg,
                        courseCategoryId = nextCrs,
                        topicCategoryId = nextTop
                    )
                } else null
            }
            if (decksToBackfillCategory.isNotEmpty()) {
                decksToBackfillCategory.chunked(500).forEach { deckDao.updateAll(it) }
            }

            val newDeckIds = newDecks.map { it.id }.toSet()
            val cardsToInsert = scoped.cards
                .filter { it.deckId in newDeckIds }
                .map { it.copy(categoryId = remapCat(it.categoryId)) }
            cardsToInsert.chunked(500).forEach { cardDao.insertIgnore(it) }

            val cardIds = cardsToInsert.map { it.id }.toSet()
            val imgs = scoped.cardImages.filter { it.cardId in cardIds }
            imgs.chunked(500).forEach { cardImageDao.insertIgnore(it) }

            val historyToInsert = scoped.reviewHistory.filter { it.deckId in newDeckIds }
            val historyRestoredCount = mergeReviewHistoryWithTombstonesInTransaction(historyToInsert)

            val notesRestored = mergeNotesInTransaction(scoped.deckNotes)

            if (restoreSettings) {
                mergePortableSettingsInTransaction(
                    incomingSettings = scoped.settings,
                    replaceExisting = false,
                    includeProgress = true
                )
            }

            if (selectedDeckIds == null && scoped.diagnosticAssessments.isNotEmpty()) {
                mergeDiagnosticBackupInTransaction(
                    incomingAssessments = scoped.diagnosticAssessments,
                    incomingResults = scoped.diagnosticQuestionResults,
                    incomingSettings = scoped.settings
                )
            }
            if (scoped.cramSessions.isNotEmpty()) {
                mergeCramSessionsInTransaction(scoped.cramSessions, scoped.cramQuestionStates)
            }
            mergeFsrsParameterSetsInTransaction(scoped.fsrsParameterSets)
            persistRestoredCategorizationInTransaction(
                incoming = scoped.categorizationMetadata,
                categoryIdRemap = catMerge.idRemap,
                replaceExisting = false
            )

            ApkjRestoreSummary(
                decksAdded = newDecks.size,
                decksSkippedDuplicate = skippedDecks,
                cardsAdded = cardsToInsert.size,
                historyEntriesRestored = historyRestoredCount,
                categoriesAdded = catMerge.categoriesAdded,
                notesRestored = notesRestored
            )
        }.also {
            syncDetectedCategoriesToDatabase()
        }
    }

    private data class CategoryMergeResult(
        val idRemap: Map<String, String>,
        val categoriesAdded: Int
    )

    private fun collectReferencedCategoryIds(
        decks: List<DeckEntity>,
        cards: List<CardEntity>,
        incomingCats: List<CategoryEntity>
    ): Set<String> {
        val catsById = incomingCats.associateBy { it.id }
        val referenced = mutableSetOf<String>()
        fun addWithAncestors(catId: String?) {
            var cur = catId
            val visited = mutableSetOf<String>()
            while (!cur.isNullOrBlank() && visited.add(cur)) {
                referenced.add(cur)
                cur = catsById[cur]?.parentCategoryId
            }
        }
        decks.filter { it.deletedAt == null }.forEach {
            addWithAncestors(it.categoryId)
            addWithAncestors(it.programCategoryId)
            addWithAncestors(it.courseCategoryId)
            addWithAncestors(it.topicCategoryId)
        }
        cards.filter { it.deletedAt == null }.forEach { addWithAncestors(it.categoryId) }
        return referenced
    }

    private suspend fun mergeCategoriesInTransaction(
        incomingCategories: List<CategoryEntity>,
        referencedCategoryIds: Set<String> = emptySet(),
        now: Long = System.currentTimeMillis()
    ): CategoryMergeResult {
        val activeIncoming = incomingCategories.filter { it.deletedAt == null }
        if (activeIncoming.isEmpty()) return CategoryMergeResult(emptyMap(), 0)

        val allExisting = categoryDao.getAllIncludingDeletedOnce()
        val allById = allExisting.associateBy { it.id }.toMutableMap()
        val activeById = allExisting.filter { it.deletedAt == null }.associateBy { it.id }.toMutableMap()
        val activeByParentLevelAndName = mutableMapOf<Triple<String?, CategoryLevel, String>, CategoryEntity>()
        activeById.values.forEach { cat ->
            activeByParentLevelAndName[Triple(cat.parentCategoryId, cat.level, cat.name.trim().lowercase())] = cat
        }

        // Topologically sort incoming categories so parents are always resolved before children (cycle-safe).
        val ordered = mutableListOf<CategoryEntity>()
        val remaining = LinkedHashMap<String, CategoryEntity>().apply {
            activeIncoming.forEach { put(it.id, it) }
        }
        while (remaining.isNotEmpty()) {
            val ready = remaining.values.filter { cat ->
                cat.parentCategoryId == null || cat.parentCategoryId !in remaining
            }
            if (ready.isEmpty()) {
                ordered.addAll(remaining.values)
                remaining.clear()
            } else {
                ordered.addAll(ready)
                ready.forEach { remaining.remove(it.id) }
            }
        }

        val idRemap = mutableMapOf<String, String>()
        var categoriesAdded = 0

        for (cat in ordered) {
            val cleanName = cat.name.trim()
            if (cleanName.isEmpty()) continue
            val resolvedParentId = cat.parentCategoryId?.let { pid ->
                val mapped = idRemap[pid]
                when {
                    mapped != null -> mapped
                    pid in activeById -> pid
                    else -> null
                }
            }
            val key = Triple(resolvedParentId, cat.level, cleanName.lowercase())

            val activeMatchById = activeById[cat.id]
            if (activeMatchById != null) {
                idRemap[cat.id] = activeMatchById.id
                if (cat.updatedAt > activeMatchById.updatedAt || (cat.isPinned && !activeMatchById.isPinned)) {
                    val updated = activeMatchById.copy(
                        name = if (cat.updatedAt > activeMatchById.updatedAt) cleanName else activeMatchById.name,
                        parentCategoryId = if (cat.updatedAt > activeMatchById.updatedAt) resolvedParentId else activeMatchById.parentCategoryId,
                        level = if (cat.updatedAt > activeMatchById.updatedAt) cat.level else activeMatchById.level,
                        description = cat.description.ifBlank { activeMatchById.description },
                        colorHex = cat.colorHex.ifBlank { activeMatchById.colorHex },
                        sortOrder = if (cat.updatedAt > activeMatchById.updatedAt) cat.sortOrder else activeMatchById.sortOrder,
                        isPinned = if (cat.updatedAt > activeMatchById.updatedAt) cat.isPinned else (activeMatchById.isPinned || cat.isPinned),
                        updatedAt = maxOf(cat.updatedAt, activeMatchById.updatedAt)
                    )
                    categoryDao.upsert(updated)
                    activeByParentLevelAndName.remove(
                        Triple(
                            activeMatchById.parentCategoryId,
                            activeMatchById.level,
                            activeMatchById.name.trim().lowercase()
                        )
                    )
                    activeById[updated.id] = updated
                    allById[updated.id] = updated
                    activeByParentLevelAndName[
                        Triple(updated.parentCategoryId, updated.level, updated.name.trim().lowercase())
                    ] = updated
                }
                continue
            }

            val activeMatchByName = activeByParentLevelAndName[key]
                ?: activeById.values.firstOrNull { candidate ->
                    candidate.parentCategoryId == resolvedParentId &&
                        candidate.name.trim().equals(cleanName, ignoreCase = true) &&
                        (candidate.level == CategoryLevel.GENERAL || cat.level == CategoryLevel.GENERAL)
                }
            if (activeMatchByName != null) {
                idRemap[cat.id] = activeMatchByName.id
                val shouldUpgradeLevel = activeMatchByName.level == CategoryLevel.GENERAL && cat.level != CategoryLevel.GENERAL
                val shouldPin = cat.isPinned && !activeMatchByName.isPinned
                if (shouldUpgradeLevel || shouldPin) {
                    val upgraded = activeMatchByName.copy(
                        level = if (shouldUpgradeLevel) cat.level else activeMatchByName.level,
                        isPinned = activeMatchByName.isPinned || cat.isPinned,
                        updatedAt = maxOf(cat.updatedAt, now)
                    )
                    categoryDao.upsert(upgraded)
                    activeById[upgraded.id] = upgraded
                    allById[upgraded.id] = upgraded
                    activeByParentLevelAndName[
                        Triple(upgraded.parentCategoryId, upgraded.level, upgraded.name.trim().lowercase())
                    ] = upgraded
                }
                continue
            }

            val existingDeleted = allById[cat.id]
            if (existingDeleted != null) {
                if (cat.id in referencedCategoryIds || cat.updatedAt > existingDeleted.updatedAt) {
                    val restored = existingDeleted.copy(
                        name = cleanName,
                        parentCategoryId = resolvedParentId,
                        level = cat.level,
                        description = cat.description.ifBlank { existingDeleted.description },
                        colorHex = cat.colorHex.ifBlank { existingDeleted.colorHex },
                        sortOrder = cat.sortOrder,
                        isPinned = cat.isPinned,
                        updatedAt = maxOf(cat.updatedAt, now),
                        deletedAt = null
                    )
                    categoryDao.upsert(restored)
                    allById[restored.id] = restored
                    activeById[restored.id] = restored
                    activeByParentLevelAndName[
                        Triple(restored.parentCategoryId, restored.level, restored.name.trim().lowercase())
                    ] = restored
                    idRemap[cat.id] = restored.id
                    categoriesAdded++
                } else {
                    idRemap[cat.id] = existingDeleted.id
                }
                continue
            }

            val created = cat.copy(
                name = cleanName,
                parentCategoryId = resolvedParentId,
                sortOrder = cat.sortOrder.coerceAtLeast(0),
                createdAt = cat.createdAt.takeIf { it > 0L } ?: now,
                updatedAt = cat.updatedAt.takeIf { it > 0L } ?: now,
                deletedAt = null
            )
            categoryDao.upsert(created)
            allById[created.id] = created
            activeById[created.id] = created
            activeByParentLevelAndName[key] = created
            idRemap[cat.id] = created.id
            categoriesAdded++
        }

        return CategoryMergeResult(idRemap = idRemap, categoriesAdded = categoriesAdded)
    }

    suspend fun getSettingValue(key: String): String? = settingsDao.getValue(key)

    suspend fun setSetting(key: String, value: String) {
        settingsDao.set(AppSettingsEntity(key, value))
        if (!key.startsWith("gdrive_")) {
            notifyMutated()
        }
    }

    suspend fun getLocalDataSummary(): LocalDataSummary {
        val decks = deckDao.getAllOnce()
        val cards = cardDao.getAllOnce()
        val history = historyDao.getAllOnce()
        val latestDeck = deckDao.getLatestUpdatedAt() ?: 0L
        val latestCard = cardDao.getLatestUpdatedAt() ?: 0L
        val latestReview = historyDao.getLatestReviewedAt() ?: 0L
        val latestNote = noteDao.getAllOnce().maxOfOrNull { it.updatedAt } ?: 0L
        return LocalDataSummary(
            deckCount = decks.size,
            cardCount = cards.size,
            reviewCount = history.size,
            latestActivityAt = maxOf(latestDeck, latestCard, latestReview, latestNote)
        )
    }


    /**
     * Exports the entire RUSH collection (including deck categories, hierarchy, cards, FSRS state,
     * parameter sets, review history, notes, and media) into a single self-contained `.rush` file
     * with no separate `.rushmeta.json` sidecar.
     */
    suspend fun exportAllToRush(targetRushFile: File): RushSyncMetadata {
        val dir = cacheDir ?: error("Cache directory unavailable")
        val now = System.currentTimeMillis()
        val rawPayload = ApkjPayload(
            categories = categoryDao.getAllIncludingDeletedOnce(),
            decks = deckDao.getAllIncludingDeletedOnce(),
            cards = cardDao.getAllIncludingDeletedOnce(),
            cardImages = cardImageDao.getAllOnce(),
            reviewHistory = historyDao.getAllIncludingDeletedOnce(),
            settings = PortableSettingsPolicy.filterPortable(settingsDao.getAllOnce(), includeProgress = true),
            diagnosticAssessments = diagnosticDao.getAllAssessmentsOnce(),
            diagnosticQuestionResults = diagnosticDao.getAllQuestionResultsOnce(),
            deckNotes = noteDao.getAllIncludingDeletedOnce().map { apkgManager.sanitizeNoteEntityForPortableExport(it) },
            cramSessions = cramSessionDao.getAllSessionsOnce(),
            cramQuestionStates = cramSessionDao.getAllQuestionStatesOnce(),
            activityLogs = activityLogDao.getAllOnce(),
            fsrsParameterSets = getParameterSetsForExport(),
            categorizationMetadata = loadReconciledCategorizationMetadata()
        )
        val apkjPayload = sanitizeApkjPayloadReferentialIntegrity(rawPayload)
        val activeDeckNotes = apkjPayload.deckNotes.filter { it.deletedAt == null }
        val noteAttachmentCount = activeDeckNotes
            .flatMap { NoteRichCodec.extractAttachmentFileNames(NoteRichCodec.decode(it.contentJson)) }
            .distinct()
            .size
        val tempRush = File(targetRushFile.parentFile ?: dir, "${targetRushFile.name}.tmp")
        val manifest = java.io.BufferedOutputStream(FileOutputStream(tempRush), 65_536).use { fos ->
            backupManager.writeArchive(
                payload = apkjPayload,
                scope = ExportScope.FULL,
                outputStream = fos,
                imageStorage = imageStorage,
                noteAttachmentStorage = noteAttachmentStorage,
                includeProgress = true
            )
        }
        val archiveSha = RushSyncMetadata.sha256Hex(tempRush)
        if (targetRushFile.exists()) targetRushFile.delete()
        if (!tempRush.renameTo(targetRushFile)) {
            tempRush.copyTo(targetRushFile, overwrite = true)
            tempRush.delete()
        }

        // Reuse manifest.payloadSha256 from the single streaming archive write (avoids double JSON serialization, P-04).
        val syncPayload = apkjPayload.toRushSyncPayload()
        val payloadSha = manifest.payloadSha256.ifBlank { RushSyncMetadata.computePayloadSha256(syncPayload) }
        return RushSyncMetadata(
            exportedAt = now,
            deckCount = apkjPayload.decks.count { it.deletedAt == null },
            cardCount = apkjPayload.cards.count { it.deletedAt == null },
            historyCount = apkjPayload.reviewHistory.size,
            payloadSha256 = payloadSha,
            apkgSha256 = archiveSha,
            archiveSha256 = archiveSha,
            payload = syncPayload,
            noteCount = activeDeckNotes.size,
            noteAttachmentCount = manifest.attachmentCount.coerceAtLeast(noteAttachmentCount),
            parameterSetCount = apkjPayload.fsrsParameterSets.size,
            categoryCount = apkjPayload.categories.count { it.deletedAt == null },
            categorizedDeckCount = apkjPayload.decks.count {
                it.deletedAt == null && (
                    it.categoryId != null ||
                        it.programCategoryId != null ||
                        it.courseCategoryId != null ||
                        it.topicCategoryId != null
                    )
            }
        )
    }

    suspend fun exportAllToRushWithMetadata(
        targetRushFile: File,
        targetMetaFile: File
    ): RushSyncMetadata {
        val dir = cacheDir ?: error("Cache directory unavailable")
        val finalMeta = exportAllToRush(targetRushFile)
        val tempMeta = File(targetMetaFile.parentFile ?: dir, "${targetMetaFile.name}.tmp")
        tempMeta.writeText(RushSyncMetadata.encode(finalMeta), Charsets.UTF_8)
        if (targetMetaFile.exists()) targetMetaFile.delete()
        if (!tempMeta.renameTo(targetMetaFile)) {
            tempMeta.copyTo(targetMetaFile, overwrite = true)
            tempMeta.delete()
        }
        return finalMeta
    }

    suspend fun exportAllToApkgWithMetadata(
        targetApkgFile: File,
        targetMetaFile: File
    ): RushSyncMetadata {
        val dir = cacheDir ?: error("Cache directory unavailable")
        val now = System.currentTimeMillis()
        val sanitizedFull = sanitizeApkjPayloadReferentialIntegrity(
            ApkjPayload(
                categories = categoryDao.getAllIncludingDeletedOnce(),
                decks = deckDao.getAllIncludingDeletedOnce(),
                cards = cardDao.getAllIncludingDeletedOnce(),
                cardImages = cardImageDao.getAllOnce(),
                reviewHistory = historyDao.getAllIncludingDeletedOnce(),
                settings = PortableSettingsPolicy.filterPortable(settingsDao.getAllOnce(), includeProgress = true),
                activityLogs = activityLogDao.getAllOnce(),
                diagnosticAssessments = diagnosticDao.getAllAssessmentsOnce(),
                diagnosticQuestionResults = diagnosticDao.getAllQuestionResultsOnce(),
                deckNotes = noteDao.getAllIncludingDeletedOnce().map { apkgManager.sanitizeNoteEntityForPortableExport(it) },
                cramSessions = cramSessionDao.getAllSessionsOnce(),
                cramQuestionStates = cramSessionDao.getAllQuestionStatesOnce(),
                fsrsParameterSets = getParameterSetsForExport(),
                categorizationMetadata = loadReconciledCategorizationMetadata()
            )
        )
        val payload = sanitizedFull.toRushSyncPayload()
        val activeCategories = sanitizedFull.categories.filter { it.deletedAt == null }
        val activeDecks = sanitizedFull.decks.filter { it.deletedAt == null }
        val activeDeckIds = activeDecks.map { it.id }.toSet()
        val activeCards = sanitizedFull.cards.filter { it.deletedAt == null && it.deckId in activeDeckIds }
        val activeCardIds = activeCards.map { it.id }.toSet()
        val activeCardImages = sanitizedFull.cardImages.filter { it.cardId in activeCardIds }
        val activeHistory = sanitizedFull.reviewHistory.filter { it.deletedAt == null && it.cardId in activeCardIds && it.deckId in activeDeckIds }
        val activeDeckNotes = sanitizedFull.deckNotes.filter { it.deletedAt == null && it.deckId in activeDeckIds }
        val noteAttachmentCount = activeDeckNotes
            .flatMap { NoteRichCodec.extractAttachmentFileNames(NoteRichCodec.decode(it.contentJson)) }
            .distinct()
            .size

        val payloadSha = RushSyncMetadata.computePayloadSha256(payload)
        val embeddedMeta = RushSyncMetadata(
            exportedAt = now,
            deckCount = activeDecks.size,
            cardCount = activeCards.size,
            historyCount = sanitizedFull.reviewHistory.size,
            payloadSha256 = payloadSha,
            apkgSha256 = "",
            payload = payload,
            noteCount = activeDeckNotes.size,
            noteAttachmentCount = noteAttachmentCount,
            parameterSetCount = sanitizedFull.fsrsParameterSets.size,
            categoryCount = activeCategories.size,
            categorizedDeckCount = activeDecks.count {
                it.categoryId != null ||
                    it.programCategoryId != null ||
                    it.courseCategoryId != null ||
                    it.topicCategoryId != null
            }
        )
        val embeddedJson = RushSyncMetadata.encode(embeddedMeta)

        val cardsByDeck = activeCards.groupBy { it.deckId }
        val imagesByCard = activeCardImages.groupBy { it.cardId }
        val historyByCard = activeHistory.groupBy { it.cardId }

        val tempApkg = File(targetApkgFile.parentFile ?: dir, "${targetApkgFile.name}.tmp")
        java.io.BufferedOutputStream(FileOutputStream(tempApkg), 65_536).use { fos ->
            val catById = activeCategories.associate { it.id to it.name }
            val categoryNamesByDeckId = activeDecks.mapNotNull { d ->
                d.categoryId?.let { cid -> catById[cid]?.let { name -> d.id to name } }
            }.toMap()
            val cardsCategoryNamesByCardId = activeCards.mapNotNull { c ->
                c.categoryId?.let { cid -> catById[cid]?.let { name -> c.id to name } }
            }.toMap()
            apkgManager.exportToApkg(
                decks = activeDecks,
                cardsByDeck = cardsByDeck,
                imagesByCard = imagesByCard,
                imageStorage = imageStorage,
                cacheDir = dir,
                outputStream = fos,
                includeProgress = true,
                historyByCard = historyByCard,
                embeddedRushMetaJson = embeddedJson,
                categoryNamesByDeckId = categoryNamesByDeckId,
                categoryDefinitions = activeCategories,
                cardsCategoryNamesByCardId = cardsCategoryNamesByCardId,
                deckNotes = activeDeckNotes,
                noteAttachmentStorage = noteAttachmentStorage,
                apkgIconBytes = apkgIconBytesProvider?.invoke()
            )
        }
        val apkgSha = RushSyncMetadata.sha256Hex(tempApkg)
        if (targetApkgFile.exists()) targetApkgFile.delete()
        if (!tempApkg.renameTo(targetApkgFile)) {
            tempApkg.copyTo(targetApkgFile, overwrite = true)
            tempApkg.delete()
        }

        val finalMeta = embeddedMeta.copy(apkgSha256 = apkgSha, archiveSha256 = apkgSha)
        val tempMeta = File(targetMetaFile.parentFile ?: dir, "${targetMetaFile.name}.tmp")
        tempMeta.writeText(RushSyncMetadata.encode(finalMeta), Charsets.UTF_8)
        if (targetMetaFile.exists()) targetMetaFile.delete()
        if (!tempMeta.renameTo(targetMetaFile)) {
            tempMeta.copyTo(targetMetaFile, overwrite = true)
            tempMeta.delete()
        }
        return finalMeta
    }

    fun validateAndInspectApkgBackup(
        apkgFile: File,
        companionMetaFile: File?
    ): ValidatedApkgBackup {
        val dir = cacheDir ?: error("Cache directory unavailable")
        val detectedType = java.io.BufferedInputStream(java.io.FileInputStream(apkgFile), 65_536).use {
            apkgManager.detectPackageType(it)
        }
        val actualSha = RushSyncMetadata.sha256Hex(apkgFile)
        if (detectedType == DetectedPackageType.RUSH || detectedType == DetectedPackageType.APKJ) {
            val inspected = java.io.BufferedInputStream(java.io.FileInputStream(apkgFile), 65_536).use {
                backupManager.readArchive(it, imageStorage = null, noteAttachmentStorage = null)
            }
            val payload = inspected.payload
            if (companionMetaFile != null && companionMetaFile.exists()) {
                val decoded = RushSyncMetadata.decode(companionMetaFile.readText(Charsets.UTF_8))
                val expectedSha = decoded.effectiveArchiveSha256()
                if (expectedSha.isNotBlank()) {
                    require(expectedSha == actualSha) {
                        "RUSH backup checksum mismatch against companion metadata."
                    }
                }
            }
            val syncPayload = RushSyncPayload(
                categories = payload.categories,
                decks = payload.decks,
                cards = payload.cards,
                cardImages = payload.cardImages,
                reviewHistory = payload.reviewHistory,
                settings = payload.settings,
                activityLogs = payload.activityLogs,
                diagnosticAssessments = payload.diagnosticAssessments,
                diagnosticQuestionResults = payload.diagnosticQuestionResults,
                deckNotes = payload.deckNotes,
                cramSessions = payload.cramSessions,
                cramQuestionStates = payload.cramQuestionStates,
                fsrsParameterSets = payload.fsrsParameterSets,
                categorizationMetadata = payload.categorizationMetadata
            )
            val rushMeta = RushSyncMetadata(
                exportedAt = inspected.manifest.exportedAt,
                deckCount = payload.decks.size,
                cardCount = payload.cards.size,
                historyCount = payload.reviewHistory.size,
                payloadSha256 = RushSyncMetadata.computePayloadSha256(syncPayload),
                apkgSha256 = actualSha,
                archiveSha256 = actualSha,
                payload = syncPayload,
                noteCount = payload.deckNotes.count { it.deletedAt == null },
                noteAttachmentCount = inspected.manifest.attachmentCount,
                parameterSetCount = payload.fsrsParameterSets.size,
                categoryCount = payload.categories.count { it.deletedAt == null },
                categorizedDeckCount = payload.decks.count {
                    it.deletedAt == null && (
                        it.categoryId != null ||
                            it.programCategoryId != null ||
                            it.courseCategoryId != null ||
                            it.topicCategoryId != null
                        )
                }
            )
            val inspection = ApkgArchiveInspection(
                deckCount = inspected.manifest.deckCount,
                cardCount = inspected.manifest.cardCount,
                reviewLogCount = inspected.manifest.historyCount,
                collectionCreatedAtMs = inspected.manifest.exportedAt,
                hasCategorizationMetadata = payload.categories.isNotEmpty() || payload.decks.any {
                    it.categoryId != null ||
                        it.programCategoryId != null ||
                        it.courseCategoryId != null ||
                        it.topicCategoryId != null
                },
                categorizedDeckCount = payload.decks.count {
                    it.categoryId != null ||
                        it.programCategoryId != null ||
                        it.courseCategoryId != null ||
                        it.topicCategoryId != null
                },
                categorizedCardCount = payload.cards.count { it.categoryId != null },
                noteCount = payload.deckNotes.count { it.deletedAt == null },
                noteAttachmentCount = inspected.manifest.attachmentCount
            )
            return ValidatedApkgBackup(
                inspection = inspection,
                rushMetadata = rushMeta,
                apkgSha256 = actualSha
            )
        }

        val inspection = java.io.BufferedInputStream(java.io.FileInputStream(apkgFile), 65_536).use {
            apkgManager.inspectApkgArchive(it, dir)
        }
        val rushMeta = when {
            companionMetaFile != null && companionMetaFile.exists() -> {
                val decoded = RushSyncMetadata.decode(companionMetaFile.readText(Charsets.UTF_8))
                val expectedSha = decoded.effectiveArchiveSha256()
                if (expectedSha.isNotBlank()) {
                    require(expectedSha == actualSha) {
                        "APKG checksum mismatch against companion metadata."
                    }
                }
                decoded
            }
            !inspection.embeddedRushMetaJson.isNullOrBlank() -> {
                RushSyncMetadata.decode(inspection.embeddedRushMetaJson)
            }
            else -> null
        }
        return ValidatedApkgBackup(
            inspection = inspection,
            rushMetadata = rushMeta,
            apkgSha256 = actualSha
        )
    }

    suspend fun restoreFromApkgSyncBackup(
        apkgFile: File,
        rushMetadata: RushSyncMetadata?,
        replaceExisting: Boolean = true
    ): ApkjRestoreSummary {
        val dir = cacheDir ?: error("Cache directory unavailable")
        val detectedType = java.io.BufferedInputStream(java.io.FileInputStream(apkgFile), 65_536).use {
            apkgManager.detectPackageType(it)
        }
        if (detectedType == DetectedPackageType.RUSH || detectedType == DetectedPackageType.APKJ) {
            val inspected = java.io.BufferedInputStream(java.io.FileInputStream(apkgFile), 65_536).use {
                backupManager.readArchive(
                    inputStream = it,
                    imageStorage = imageStorage,
                    noteAttachmentStorage = noteAttachmentStorage,
                    deferMediaCommit = true
                )
            }
            return try {
                val payloadToRestore = inspected.payload.copy(
                    deckNotes = inspected.payload.deckNotes.map {
                        apkgManager.sanitizeNoteEntityForPortableExport(it)
                    }
                ).toRushSyncPayload()
                val summary = restoreFromRushSyncPayload(payloadToRestore, replaceExisting = replaceExisting)
                inspected.stagedMediaSession?.commitToLiveStorage()
                summary
            } finally {
                inspected.stagedMediaSession?.discard()
            }
        }
        if (rushMetadata != null) {
            if (imageStorage != null || noteAttachmentStorage != null) {
                java.io.BufferedInputStream(java.io.FileInputStream(apkgFile), 65_536).use {
                    apkgManager.extractNamedMediaToStorage(it, imageStorage, dir, noteAttachmentStorage)
                }
            }
            val sanitizedPayload = rushMetadata.payload.copy(
                deckNotes = rushMetadata.payload.deckNotes.map {
                    apkgManager.sanitizeNoteEntityForPortableExport(it)
                }
            )
            return restoreFromRushSyncPayload(sanitizedPayload, replaceExisting = replaceExisting)
        } else {
            val summary = java.io.BufferedInputStream(java.io.FileInputStream(apkgFile), 65_536).use {
                importApkg(it, includeProgress = true)
            }
            return ApkjRestoreSummary(
                decksAdded = summary.decksAdded,
                cardsAdded = summary.cardsAdded,
                decksSkippedDuplicate = summary.duplicatesSkipped,
                historyEntriesRestored = summary.reviewsImported,
                categoriesAdded = summary.categoriesRestored,
                notesRestored = summary.notesImported
            )
        }
    }

    suspend fun restoreFromRushSyncPayload(
        payload: RushSyncPayload,
        replaceExisting: Boolean = true
    ): ApkjRestoreSummary {
        val sanitized = sanitizeRushSyncPayloadReferentialIntegrity(payload)
        val summary = db.withTransaction {
            val portableSettings = PortableSettingsPolicy.filterPortable(sanitized.settings, includeProgress = true)
            if (replaceExisting) {
                noteDao.deleteAll()
                historyDao.deleteAll()
                cardImageDao.deleteAll()
                cardDao.deleteAll()
                deckCategorizationDao.deleteAll()
                deckDao.deleteAll()
                categoryDao.deleteAll()
                activityLogDao.clearAll()

                sanitized.categories.chunked(500).forEach { categoryDao.upsertAll(it) }
                sanitized.decks.chunked(500).forEach { deckDao.upsertAll(it) }
                sanitized.cards.chunked(500).forEach { cardDao.upsertAll(it) }
                sanitized.cardImages.chunked(500).forEach { cardImageDao.upsertAll(it) }
                sanitized.reviewHistory.chunked(500).forEach { historyDao.upsertAll(it) }
                sanitized.deckNotes.chunked(200).forEach { noteDao.upsertAll(it) }
                mergePortableSettingsInTransaction(
                    incomingSettings = portableSettings,
                    replaceExisting = true,
                    includeProgress = true
                )
                if (sanitized.activityLogs.isNotEmpty()) {
                    sanitized.activityLogs.chunked(500).forEach { activityLogDao.upsertAll(it) }
                }
                diagnosticDao.deleteAllQuestionResults()
                diagnosticDao.deleteAllAssessments()
                if (sanitized.diagnosticAssessments.isNotEmpty()) {
                    sanitized.diagnosticAssessments.chunked(500).forEach { diagnosticDao.upsertAssessments(it) }
                }
                if (sanitized.diagnosticQuestionResults.isNotEmpty()) {
                    sanitized.diagnosticQuestionResults.chunked(500).forEach { diagnosticDao.upsertQuestionResults(it) }
                }
                reconcileDiagnosticLastCompletedAtSetting(portableSettings)
                cramSessionDao.deleteAllQuestionStates()
                cramSessionDao.deleteAllSessions()
                if (sanitized.cramSessions.isNotEmpty()) {
                    sanitized.cramSessions.chunked(500).forEach { cramSessionDao.upsertSessions(it) }
                }
                if (sanitized.cramQuestionStates.isNotEmpty()) {
                    sanitized.cramQuestionStates.chunked(500).forEach { cramSessionDao.upsertQuestionStates(it) }
                }
                mergeFsrsParameterSetsInTransaction(
                    sanitized.fsrsParameterSets,
                    replaceExisting = true
                )
                persistRestoredCategorizationInTransaction(
                    incoming = sanitized.categorizationMetadata,
                    categoryIdRemap = emptyMap(),
                    replaceExisting = true
                )

                ApkjRestoreSummary(
                    decksAdded = sanitized.decks.count { it.deletedAt == null },
                    decksSkippedDuplicate = 0,
                    cardsAdded = sanitized.cards.count { it.deletedAt == null },
                    historyEntriesRestored = sanitized.reviewHistory.size,
                    categoriesAdded = sanitized.categories.count { it.deletedAt == null },
                    notesRestored = sanitized.deckNotes.count { it.deletedAt == null }
                )
            } else {
                val now = System.currentTimeMillis()
                val referencedCatIds = collectReferencedCategoryIds(sanitized.decks, sanitized.cards, sanitized.categories)
                val catMerge = mergeCategoriesInTransaction(sanitized.categories, referencedCatIds, now)
                val remapCat = { id: String? -> id?.let { catMerge.idRemap[it] ?: it } }

                // Load ALL rows including tombstones so trashed decks/cards never collide on PK or silently drop updates (M-03).
                val existingDecks = deckDao.getAllIncludingDeletedOnce().associateBy { it.id }
                val existingCards = cardDao.getAllIncludingDeletedOnce().associateBy { it.id }

                val decksToInsert = sanitized.decks
                    .filter { it.id !in existingDecks }
                    .map {
                        val prog = remapCat(it.programCategoryId)
                        val crs = remapCat(it.courseCategoryId)
                        val top = remapCat(it.topicCategoryId)
                        val cat = remapCat(it.categoryId) ?: top ?: crs ?: prog
                        it.copy(
                            categoryId = cat,
                            programCategoryId = prog,
                            courseCategoryId = crs,
                            topicCategoryId = top
                        )
                    }
                val decksToUpdate = sanitized.decks.mapNotNull { incoming ->
                    val cur = existingDecks[incoming.id] ?: return@mapNotNull null
                    val resolvedProg = remapCat(incoming.programCategoryId)
                    val resolvedCrs = remapCat(incoming.courseCategoryId)
                    val resolvedTop = remapCat(incoming.topicCategoryId)
                    val resolvedCatId = remapCat(incoming.categoryId) ?: resolvedTop ?: resolvedCrs ?: resolvedProg
                    mergeDeckForSync(
                        existing = cur,
                        incoming = incoming,
                        resolvedCatId = resolvedCatId,
                        resolvedProg = resolvedProg,
                        resolvedCrs = resolvedCrs,
                        resolvedTop = resolvedTop
                    )
                }
                if (decksToInsert.isNotEmpty()) decksToInsert.chunked(500).forEach { deckDao.insertIgnore(it) }
                if (decksToUpdate.isNotEmpty()) decksToUpdate.chunked(500).forEach { deckDao.updateAll(it) }

                val validDeckIdsAfterMerge = (existingDecks.keys + decksToInsert.map { it.id }).toSet()
                val cardsToInsert = sanitized.cards
                    .filter { it.id !in existingCards && it.deckId in validDeckIdsAfterMerge }
                    .map { it.copy(categoryId = remapCat(it.categoryId)) }
                val contentWinningCardIds = HashSet<String>()
                val cardsToUpdate = sanitized.cards.mapNotNull { incoming ->
                    val cur = existingCards[incoming.id] ?: return@mapNotNull null
                    if (incoming.deckId !in validDeckIdsAfterMerge) return@mapNotNull null
                    if (effectiveContentUpdatedAt(incoming) > effectiveContentUpdatedAt(cur)) {
                        contentWinningCardIds.add(incoming.id)
                    }
                    mergeCardForSync(cur, incoming, remapCat(incoming.categoryId))
                }
                cardsToInsert.chunked(500).forEach { cardDao.insertIgnore(it) }
                cardsToUpdate.chunked(500).forEach { cardDao.upsertAll(it) }

                val validCardIdsAfterMerge = (existingCards.keys + cardsToInsert.map { it.id }).toSet()
                val validImages = sanitized.cardImages.filter { it.cardId in validCardIdsAfterMerge }
                val incomingImagesByCardId = validImages.groupBy { it.cardId }
                val insertedCardIdSet = cardsToInsert.map { it.id }.toSet()
                val imagesToInsertOnly = validImages.filter { it.cardId in insertedCardIdSet }
                if (imagesToInsertOnly.isNotEmpty()) {
                    imagesToInsertOnly.chunked(500).forEach { cardImageDao.insertIgnore(it) }
                }
                if (contentWinningCardIds.isNotEmpty()) {
                    val existingImgsByCard = contentWinningCardIds.toList()
                        .chunked(500)
                        .flatMap { cardImageDao.getByCardIdsOnce(it) }
                        .groupBy { it.cardId }
                    val imagesToUpsertForWinners = mutableListOf<CardImageEntity>()
                    val obsoleteImageIds = mutableListOf<String>()
                    contentWinningCardIds.forEach { cid ->
                        val existingImgs = existingImgsByCard[cid].orEmpty()
                        val incomingImgs = incomingImagesByCardId[cid].orEmpty()
                        val existingByKey = existingImgs.associateBy { it.side to it.fileName }
                        val desiredIds = HashSet<String>(incomingImgs.size)
                        incomingImgs.forEach { img ->
                            val matched = existingByKey[img.side to img.fileName]
                            val stableId = matched?.id ?: img.id.ifBlank { UUID.randomUUID().toString() }
                            desiredIds.add(stableId)
                            imagesToUpsertForWinners.add(img.copy(id = stableId, cardId = cid))
                        }
                        existingImgs.forEach { curImg ->
                            if (curImg.id !in desiredIds) obsoleteImageIds.add(curImg.id)
                        }
                    }
                    if (imagesToUpsertForWinners.isNotEmpty()) {
                        imagesToUpsertForWinners.chunked(500).forEach { cardImageDao.upsertAll(it) }
                    }
                    if (obsoleteImageIds.isNotEmpty()) {
                        obsoleteImageIds.chunked(500).forEach { cardImageDao.deleteByIds(it) }
                    }
                }
                val otherCardImages = validImages.filter {
                    it.cardId !in insertedCardIdSet && it.cardId !in contentWinningCardIds
                }
                if (otherCardImages.isNotEmpty()) {
                    val otherCardIds = otherCardImages.map { it.cardId }.distinct()
                    val cardsWithExistingImages = otherCardIds
                        .chunked(500)
                        .flatMap { cardImageDao.getByCardIdsOnce(it) }
                        .map { it.cardId }
                        .toSet()
                    val backfillImages = otherCardImages.filter { it.cardId !in cardsWithExistingImages }
                    if (backfillImages.isNotEmpty()) {
                        backfillImages.chunked(500).forEach { cardImageDao.insertIgnore(it) }
                    }
                }

                val validHistory = sanitized.reviewHistory.filter {
                    it.cardId in validCardIdsAfterMerge && it.deckId in validDeckIdsAfterMerge
                }
                val newHistoryCount = mergeReviewHistoryWithTombstonesInTransaction(validHistory)

                val validNotes = sanitized.deckNotes.filter { it.deckId in validDeckIdsAfterMerge }
                val notesRestored = mergeNotesInTransaction(validNotes)

                mergePortableSettingsInTransaction(
                    incomingSettings = portableSettings,
                    replaceExisting = false,
                    includeProgress = true
                )
                if (sanitized.activityLogs.isNotEmpty()) {
                    sanitized.activityLogs.chunked(500).forEach { activityLogDao.insertIgnore(it) }
                }
                mergeDiagnosticBackupInTransaction(
                    incomingAssessments = sanitized.diagnosticAssessments,
                    incomingResults = sanitized.diagnosticQuestionResults,
                    incomingSettings = portableSettings
                )
                val validCramSessions = sanitized.cramSessions.filter { it.deckId in validDeckIdsAfterMerge }
                val validCramSessionIds = validCramSessions.map { it.id }.toSet()
                val validCramStates = sanitized.cramQuestionStates.filter {
                    it.sessionId in validCramSessionIds && it.cardId in validCardIdsAfterMerge
                }
                mergeCramSessionsInTransaction(validCramSessions, validCramStates)
                mergeFsrsParameterSetsInTransaction(sanitized.fsrsParameterSets)
                persistRestoredCategorizationInTransaction(
                    incoming = sanitized.categorizationMetadata,
                    categoryIdRemap = catMerge.idRemap,
                    replaceExisting = false
                )

                ApkjRestoreSummary(
                    decksAdded = decksToInsert.size,
                    decksSkippedDuplicate = sanitized.decks.size - decksToInsert.size,
                    cardsAdded = cardsToInsert.size,
                    historyEntriesRestored = newHistoryCount,
                    categoriesAdded = catMerge.categoriesAdded,
                    notesRestored = notesRestored
                )
            }
        }
        syncDetectedCategoriesToDatabase()
        return summary
    }

    private fun existingCatIds(ids: Set<String>): Set<String> = ids

    suspend fun exportAllToApkjFile(targetFile: File): ApkjManifest {
        val tempFile = File(targetFile.parentFile ?: cacheDir, "${targetFile.name}.tmp")
        val categorizationMetadata = loadReconciledCategorizationMetadata()
        val payload = sanitizeApkjPayloadReferentialIntegrity(
            ApkjPayload(
                categories = categoryDao.getAllIncludingDeletedOnce(),
                decks = deckDao.getAllIncludingDeletedOnce(),
                cards = cardDao.getAllIncludingDeletedOnce(),
                cardImages = cardImageDao.getAllOnce(),
                reviewHistory = historyDao.getAllIncludingDeletedOnce(),
                settings = PortableSettingsPolicy.filterPortable(settingsDao.getAllOnce(), includeProgress = true),
                diagnosticAssessments = diagnosticDao.getAllAssessmentsOnce(),
                diagnosticQuestionResults = diagnosticDao.getAllQuestionResultsOnce(),
                deckNotes = noteDao.getAllIncludingDeletedOnce().map { apkgManager.sanitizeNoteEntityForPortableExport(it) },
                cramSessions = cramSessionDao.getAllSessionsOnce(),
                cramQuestionStates = cramSessionDao.getAllQuestionStatesOnce(),
                activityLogs = activityLogDao.getAllOnce(),
                fsrsParameterSets = getParameterSetsForExport(),
                categorizationMetadata = categorizationMetadata
            )
        )
        val manifest = FileOutputStream(tempFile).use { fos ->
            backupManager.writeArchive(payload, ExportScope.FULL, fos, imageStorage, noteAttachmentStorage)
        }
        if (targetFile.exists()) targetFile.delete()
        if (!tempFile.renameTo(targetFile)) {
            tempFile.copyTo(targetFile, overwrite = true)
            tempFile.delete()
        }
        return manifest
    }

    suspend fun clearStudyActivityDisplay() {
        deckDao.clearStudyActivityDisplay(System.currentTimeMillis())
        activityLogDao.clearAll()
    }

    suspend fun updateDeckOrders(orderedDeckIds: List<String>) {
        if (orderedDeckIds.isEmpty()) return
        val now = System.currentTimeMillis()
        db.withTransaction {
            orderedDeckIds.forEachIndexed { idx, id ->
                deckDao.updateSortOrder(id, idx, now)
            }
        }
        onDataMutated?.invoke()
    }

    suspend fun swapCardImagesSide(cardId: String) {
        val imgs = cardImageDao.getByCardOnce(cardId)
        if (imgs.isEmpty()) return
        val now = System.currentTimeMillis()
        db.withTransaction {
            imgs.forEach { img ->
                cardImageDao.upsert(
                    img.copy(side = if (img.side == CardSide.FRONT) CardSide.BACK else CardSide.FRONT)
                )
            }
            val existingCard = cardDao.getById(cardId)
            if (existingCard != null) {
                cardDao.upsert(
                    existingCard.copy(
                        contentUpdatedAt = maxOf(now, effectiveContentUpdatedAt(existingCard) + 1L),
                        updatedAt = maxOf(now, existingCard.updatedAt + 1L)
                    )
                )
            }
        }
        onDataMutated?.invoke()
    }

    data class SwapCardsResult(
        val swappedCount: Int,
        val skippedMcqCount: Int
    )

    suspend fun swapCardsFrontAndBack(cardIds: List<String>): Int =
        swapCardsFrontAndBackWithReport(cardIds).swappedCount

    suspend fun swapCardsFrontAndBackWithReport(cardIds: List<String>): SwapCardsResult {
        if (cardIds.isEmpty()) return SwapCardsResult(0, 0)
        val now = System.currentTimeMillis()
        var swappedCount = 0
        var skippedMcqCount = 0
        db.withTransaction {
            val activeCards = cardIds.distinct()
                .chunked(500)
                .flatMap { cardDao.getByIdsIncludingDeleted(it) }
                .filter { it.deletedAt == null }
            if (activeCards.isEmpty()) return@withTransaction
            val swappable = ArrayList<CardEntity>(activeCards.size)
            activeCards.forEach { card ->
                if (card.cardType == CardType.MULTIPLE_CHOICE) {
                    skippedMcqCount++
                } else {
                    swappable.add(card)
                }
            }
            if (swappable.isEmpty()) return@withTransaction
            val updatedCards = swappable.map { card ->
                val newFront = card.back
                val newBack = card.front
                val nextCardType = if (card.cardType == CardType.CLOZE) {
                    if (ClozeParser.hasClozeSyntax(newFront)) CardType.CLOZE else CardType.BASIC
                } else {
                    card.cardType
                }
                card.copy(
                    front = newFront,
                    back = newBack,
                    cardType = nextCardType,
                    updatedAt = now,
                    contentUpdatedAt = now
                )
            }
            updatedCards.chunked(500).forEach { chunk ->
                cardDao.insertIgnore(chunk)
                cardDao.updateAll(chunk)
            }
            val imgs = swappable.map { it.id }
                .chunked(500)
                .flatMap { cardImageDao.getByCardIdsOnce(it) }
            if (imgs.isNotEmpty()) {
                val flippedImgs = imgs.map { img ->
                    img.copy(side = if (img.side == CardSide.FRONT) CardSide.BACK else CardSide.FRONT)
                }
                flippedImgs.chunked(500).forEach { chunk ->
                    cardImageDao.insertIgnore(chunk)
                    cardImageDao.updateAll(chunk)
                }
            }
            swappedCount = updatedCards.size
        }
        if (swappedCount > 0) onDataMutated?.invoke()
        return SwapCardsResult(swappedCount = swappedCount, skippedMcqCount = skippedMcqCount)
    }

    suspend fun swapDeckTreeFrontAndBack(rootDeckId: String): Int {
        val cards = getAllCardsInScope(rootDeckId)
        return swapCardsFrontAndBack(cards.map { it.id })
    }

    suspend fun swapDeckTreeFrontAndBackWithReport(rootDeckId: String): SwapCardsResult {
        val cards = getAllCardsInScope(rootDeckId)
        return swapCardsFrontAndBackWithReport(cards.map { it.id })
    }

    suspend fun restoreFullBackup(
        payload: ApkjPayload,
        replaceExisting: Boolean = true
    ): ApkjRestoreSummary = restoreFromRushSyncPayload(
        payload = payload.toRushSyncPayload(),
        replaceExisting = replaceExisting
    )

    private fun ApkjPayload.toRushSyncPayload(): RushSyncPayload = RushSyncPayload(
        categories = categories,
        decks = decks,
        cards = cards,
        cardImages = cardImages,
        reviewHistory = reviewHistory,
        settings = settings,
        activityLogs = activityLogs,
        diagnosticAssessments = diagnosticAssessments,
        diagnosticQuestionResults = diagnosticQuestionResults,
        deckNotes = deckNotes,
        cramSessions = cramSessions,
        cramQuestionStates = cramQuestionStates,
        fsrsParameterSets = fsrsParameterSets,
        categorizationMetadata = categorizationMetadata
    )

    private fun sanitizeApkjPayloadReferentialIntegrity(payload: ApkjPayload): ApkjPayload {
        val categoryIds = payload.categories.map { it.id }.toSet()
        val sanitizedCategories = payload.categories.map { cat ->
            val parent = cat.parentCategoryId?.takeIf { it != cat.id && it in categoryIds }
            if (parent != cat.parentCategoryId) cat.copy(parentCategoryId = parent) else cat
        }
        val deckIds = payload.decks.map { it.id }.toSet()
        val sanitizedDecks = payload.decks.map { deck ->
            val parent = deck.parentDeckId?.takeIf { it != deck.id && it in deckIds }
            val cat = deck.categoryId?.takeIf { it in categoryIds }
            val prog = deck.programCategoryId?.takeIf { it in categoryIds }
            val crs = deck.courseCategoryId?.takeIf { it in categoryIds }
            val top = deck.topicCategoryId?.takeIf { it in categoryIds }
            if (parent != deck.parentDeckId || cat != deck.categoryId || prog != deck.programCategoryId ||
                crs != deck.courseCategoryId || top != deck.topicCategoryId
            ) {
                deck.copy(
                    parentDeckId = parent,
                    categoryId = cat,
                    programCategoryId = prog,
                    courseCategoryId = crs,
                    topicCategoryId = top
                )
            } else deck
        }
        val sanitizedCards = payload.cards
            .filter { it.deckId in deckIds }
            .map { card ->
                val cat = card.categoryId?.takeIf { it in categoryIds }
                if (cat != card.categoryId) card.copy(categoryId = cat) else card
            }
        val cardIds = sanitizedCards.map { it.id }.toSet()
        val sanitizedImages = payload.cardImages.filter { it.cardId in cardIds }
        val sanitizedHistory = payload.reviewHistory.filter { it.cardId in cardIds && it.deckId in deckIds }
        val sanitizedNotes = payload.deckNotes.filter { it.deckId in deckIds }
        val sanitizedCramSessions = payload.cramSessions.filter { it.deckId in deckIds }
        val cramSessionIds = sanitizedCramSessions.map { it.id }.toSet()
        val sanitizedCramStates = payload.cramQuestionStates.filter {
            it.sessionId in cramSessionIds && it.cardId in cardIds
        }
        val assessmentIds = payload.diagnosticAssessments.map { it.id }.toSet()
        val sanitizedDiagResults = payload.diagnosticQuestionResults.filter { it.assessmentId in assessmentIds }
        return payload.copy(
            categories = sanitizedCategories,
            decks = sanitizedDecks,
            cards = sanitizedCards,
            cardImages = sanitizedImages,
            reviewHistory = sanitizedHistory,
            deckNotes = sanitizedNotes,
            cramSessions = sanitizedCramSessions,
            cramQuestionStates = sanitizedCramStates,
            diagnosticQuestionResults = sanitizedDiagResults
        )
    }

    private fun sanitizeRushSyncPayloadReferentialIntegrity(payload: RushSyncPayload): RushSyncPayload {
        val asApkj = ApkjPayload(
            categories = payload.categories,
            decks = payload.decks,
            cards = payload.cards,
            cardImages = payload.cardImages,
            reviewHistory = payload.reviewHistory,
            settings = payload.settings,
            diagnosticAssessments = payload.diagnosticAssessments,
            diagnosticQuestionResults = payload.diagnosticQuestionResults,
            deckNotes = payload.deckNotes,
            cramSessions = payload.cramSessions,
            cramQuestionStates = payload.cramQuestionStates,
            activityLogs = payload.activityLogs,
            fsrsParameterSets = payload.fsrsParameterSets,
            categorizationMetadata = payload.categorizationMetadata
        )
        return sanitizeApkjPayloadReferentialIntegrity(asApkj).toRushSyncPayload()
    }

    private fun mergeDeckForSync(
        existing: DeckEntity,
        incoming: DeckEntity,
        resolvedCatId: String?,
        resolvedProg: String?,
        resolvedCrs: String?,
        resolvedTop: String?
    ): DeckEntity? {
        val incomingNewer = incoming.updatedAt > existing.updatedAt
        val mergedLastStudied = when {
            existing.lastStudiedAt == null -> incoming.lastStudiedAt
            incoming.lastStudiedAt == null -> existing.lastStudiedAt
            else -> maxOf(existing.lastStudiedAt, incoming.lastStudiedAt)
        }
        val mergedActivityCleared = when {
            existing.activityClearedAt == null -> incoming.activityClearedAt
            incoming.activityClearedAt == null -> existing.activityClearedAt
            else -> maxOf(existing.activityClearedAt, incoming.activityClearedAt)
        }
        val mergedDeletedAt = when {
            incoming.deletedAt != null && existing.deletedAt == null ->
                if (incoming.deletedAt >= existing.updatedAt || incomingNewer) incoming.deletedAt else null
            existing.deletedAt != null && incoming.deletedAt == null ->
                if (incoming.updatedAt > existing.deletedAt && incomingNewer) null else existing.deletedAt
            incoming.deletedAt != null && existing.deletedAt != null ->
                maxOf(existing.deletedAt, incoming.deletedAt)
            else -> null
        }
        val mergedCat = if (incomingNewer) (if (incoming.categoryId == null) null else (resolvedCatId ?: existing.categoryId)) else (existing.categoryId ?: resolvedCatId)
        val mergedProg = if (incomingNewer) (if (incoming.programCategoryId == null) null else (resolvedProg ?: existing.programCategoryId)) else (existing.programCategoryId ?: resolvedProg)
        val mergedCrs = if (incomingNewer) (if (incoming.courseCategoryId == null) null else (resolvedCrs ?: existing.courseCategoryId)) else (existing.courseCategoryId ?: resolvedCrs)
        val mergedTop = if (incomingNewer) (if (incoming.topicCategoryId == null) null else (resolvedTop ?: existing.topicCategoryId)) else (existing.topicCategoryId ?: resolvedTop)

        val candidate = (if (incomingNewer) incoming else existing).copy(
            categoryId = mergedCat,
            programCategoryId = mergedProg,
            courseCategoryId = mergedCrs,
            topicCategoryId = mergedTop,
            lastStudiedAt = mergedLastStudied,
            activityClearedAt = mergedActivityCleared,
            isFavorite = if (incomingNewer) incoming.isFavorite else existing.isFavorite,
            isPinned = if (incomingNewer) incoming.isPinned else existing.isPinned,
            deletedAt = mergedDeletedAt,
            updatedAt = maxOf(existing.updatedAt, incoming.updatedAt, mergedLastStudied ?: 0L, mergedDeletedAt ?: 0L)
        )
        return if (candidate == existing) null else candidate
    }

    private fun effectiveContentUpdatedAt(card: CardEntity): Long =
        if (card.contentUpdatedAt > 0L) card.contentUpdatedAt else card.updatedAt

    private fun effectiveFsrsUpdatedAt(card: CardEntity): Long =
        if (card.fsrsStateUpdatedAt > 0L) card.fsrsStateUpdatedAt else (card.lastReviewedAt ?: 0L)

    /**
     * Merges a card non-destructively across sync/restore by comparing content (`contentUpdatedAt`),
     * FSRS progress (`fsrsStateUpdatedAt`, including review undo/revert), Cram progress (`lastCramStudiedAt`),
     * and deletion tombstones (`deletedAt`) independently (M-05, S-01, M-03).
     */
    private fun mergeCardForSync(
        existing: CardEntity,
        incoming: CardEntity,
        resolvedCatId: String?
    ): CardEntity? {
        val existingContentTs = effectiveContentUpdatedAt(existing)
        val incomingContentTs = effectiveContentUpdatedAt(incoming)
        val incomingContentNewer = incomingContentTs > existingContentTs

        val existingFsrsTs = effectiveFsrsUpdatedAt(existing)
        val incomingFsrsTs = effectiveFsrsUpdatedAt(incoming)
        val incomingFsrsNewer = incomingFsrsTs > existingFsrsTs ||
            (existingFsrsTs == 0L && existing.status == CardStatus.NEW && existing.reviewCount == 0 && (incoming.reviewCount > 0 || incoming.status != CardStatus.NEW))

        val incomingLastCram = incoming.lastCramStudiedAt ?: 0L
        val existingLastCram = existing.lastCramStudiedAt ?: 0L
        val incomingCramNewer = incomingLastCram > existingLastCram ||
            (existingLastCram == 0L && existing.cramReviewCount == 0 && existing.cramDifficulty == CramDifficulty.NONE && (incoming.cramReviewCount > 0 || incoming.cramDifficulty != CramDifficulty.NONE))

        val mergedDeletedAt = when {
            incoming.deletedAt != null && existing.deletedAt == null ->
                if (incoming.deletedAt >= existingContentTs || incoming.updatedAt > existing.updatedAt) incoming.deletedAt else null
            existing.deletedAt != null && incoming.deletedAt == null ->
                if (incomingContentTs > existing.deletedAt || incoming.updatedAt > existing.deletedAt) null else existing.deletedAt
            incoming.deletedAt != null && existing.deletedAt != null ->
                maxOf(existing.deletedAt, incoming.deletedAt)
            else -> null
        }

        val mergedTypeMetadataJson = if (incomingContentNewer) {
            CardTypeDetector.mergeStudentEvidencePreservingContent(
                contentWinnerJson = incoming.typeMetadataJson ?: existing.typeMetadataJson,
                otherJson = existing.typeMetadataJson
            )
        } else {
            CardTypeDetector.mergeStudentEvidencePreservingContent(
                contentWinnerJson = existing.typeMetadataJson ?: incoming.typeMetadataJson,
                otherJson = incoming.typeMetadataJson
            )
        }

        val backfillCategory = mergedDeletedAt == null && existing.categoryId == null && resolvedCatId != null
        val deletionChanged = mergedDeletedAt != existing.deletedAt
        val metadataChanged = mergedTypeMetadataJson != existing.typeMetadataJson

        if (!incomingContentNewer && !incomingFsrsNewer && !incomingCramNewer && !backfillCategory && !deletionChanged && !metadataChanged) {
            return null
        }
        return existing.copy(
            deckId = if (incomingContentNewer) incoming.deckId else existing.deckId,
            front = if (incomingContentNewer) incoming.front else existing.front,
            back = if (incomingContentNewer) incoming.back else existing.back,
            notes = if (incomingContentNewer) incoming.notes else existing.notes,
            categoryId = if (incomingContentNewer) (if (incoming.categoryId == null) null else (resolvedCatId ?: existing.categoryId)) else (existing.categoryId ?: resolvedCatId),
            cardType = if (incomingContentNewer) incoming.cardType else existing.cardType,
            typeMetadataJson = mergedTypeMetadataJson,
            isFavorite = if (incomingContentNewer) incoming.isFavorite else existing.isFavorite,
            cramDifficulty = if (incomingCramNewer) incoming.cramDifficulty else existing.cramDifficulty,
            cramReviewCount = if (incomingCramNewer) incoming.cramReviewCount else existing.cramReviewCount,
            lastCramStudiedAt = if (incomingCramNewer) incoming.lastCramStudiedAt else existing.lastCramStudiedAt,
            status = if (incomingFsrsNewer) incoming.status else existing.status,
            difficulty = if (incomingFsrsNewer) incoming.difficulty else existing.difficulty,
            stability = if (incomingFsrsNewer) incoming.stability else existing.stability,
            intervalDays = if (incomingFsrsNewer) incoming.intervalDays else existing.intervalDays,
            previousIntervalDays = if (incomingFsrsNewer) incoming.previousIntervalDays else existing.previousIntervalDays,
            learningStepIndex = if (incomingFsrsNewer) incoming.learningStepIndex else existing.learningStepIndex,
            reviewCount = if (incomingFsrsNewer) incoming.reviewCount else existing.reviewCount,
            correctCount = if (incomingFsrsNewer) incoming.correctCount else existing.correctCount,
            lapses = if (incomingFsrsNewer) incoming.lapses else existing.lapses,
            lastReviewedAt = if (incomingFsrsNewer) incoming.lastReviewedAt else existing.lastReviewedAt,
            dueAt = if (incomingFsrsNewer) incoming.dueAt else existing.dueAt,
            sortOrder = if (incomingContentNewer) incoming.sortOrder else existing.sortOrder,
            deletedAt = mergedDeletedAt,
            contentUpdatedAt = maxOf(existingContentTs, if (incomingContentNewer) incomingContentTs else existingContentTs),
            fsrsStateUpdatedAt = maxOf(existingFsrsTs, if (incomingFsrsNewer) incomingFsrsTs else existingFsrsTs),
            updatedAt = maxOf(existing.updatedAt, incoming.updatedAt, incomingFsrsTs, incomingLastCram, mergedDeletedAt ?: 0L)
        )
    }

    /**
     * Merges immutable review history rows idempotently while propagating `deletedAt` tombstones
     * monotonically (tombstone-wins) so reverted reviews stay reverted across devices.
     */
    private suspend fun mergeReviewHistoryWithTombstonesInTransaction(
        incomingHistory: List<ReviewHistoryEntity>
    ): Int {
        if (incomingHistory.isEmpty()) return 0
        val existingById = historyDao.getAllIncludingDeletedOnce().associateBy { it.id }.toMutableMap()
        val toInsert = ArrayList<ReviewHistoryEntity>()
        val toUpdate = ArrayList<ReviewHistoryEntity>()
        incomingHistory.forEach { incoming ->
            val cur = existingById[incoming.id]
            if (cur == null) {
                toInsert.add(incoming)
                existingById[incoming.id] = incoming
            } else {
                val mergedDeletedAt = when {
                    incoming.deletedAt != null && (cur.deletedAt == null || incoming.deletedAt > cur.deletedAt) -> incoming.deletedAt
                    else -> cur.deletedAt
                }
                val mergedLocalDate = cur.reviewedLocalDate?.takeIf { it.isNotBlank() } ?: incoming.reviewedLocalDate
                if (mergedDeletedAt != cur.deletedAt || mergedLocalDate != cur.reviewedLocalDate) {
                    val updated = cur.copy(
                        deletedAt = mergedDeletedAt,
                        reviewedLocalDate = mergedLocalDate
                    )
                    toUpdate.add(updated)
                    existingById[incoming.id] = updated
                }
            }
        }
        if (toInsert.isNotEmpty()) {
            toInsert.chunked(500).forEach { historyDao.insertIgnore(it) }
        }
        if (toUpdate.isNotEmpty()) {
            toUpdate.chunked(500).forEach { historyDao.upsertAll(it) }
        }
        return toInsert.count { it.deletedAt == null }
    }

    /**
     * Merges ONLY allowlisted portable settings (`PortableSettingsPolicy`).
     * Device-local settings (theme, font scale, timers, OAuth tokens, undo/recommendation caches)
     * are strictly ignored and never overwritten.
     */
    private suspend fun mergePortableSettingsInTransaction(
        incomingSettings: List<AppSettingsEntity>,
        replaceExisting: Boolean,
        includeProgress: Boolean = true
    ) {
        val portable = PortableSettingsPolicy.filterPortable(incomingSettings, includeProgress = includeProgress)
        if (portable.isEmpty()) return
        val byKey = portable.associateBy { it.key }

        val rawSched = byKey[PortableSettingsPolicy.KEY_SCHEDULING_SETTINGS]?.value
        if (!rawSched.isNullOrBlank()) {
            val parsed = runCatching {
                sanitizeSchedulingSettings(RushJson.coerced.decodeFromString<SchedulingSettings>(rawSched))
            }.getOrNull()
            if (parsed != null) {
                val localRaw = settingsDao.getValue(KEY_SCHEDULING_SETTINGS)
                val localUpdatedAt = settingsDao.getValue(PortableSettingsPolicy.KEY_SCHEDULING_SETTINGS_UPDATED_AT)
                    ?.toLongOrNull() ?: 0L
                val incomingUpdatedAt = byKey[PortableSettingsPolicy.KEY_SCHEDULING_SETTINGS_UPDATED_AT]
                    ?.value?.toLongOrNull() ?: 0L
                val shouldApply = replaceExisting ||
                    localRaw.isNullOrBlank() ||
                    (incomingUpdatedAt > 0L && incomingUpdatedAt >= localUpdatedAt) ||
                    (localUpdatedAt == 0L && incomingUpdatedAt == 0L)
                if (shouldApply) {
                    val effectiveUpdatedAt = maxOf(localUpdatedAt, incomingUpdatedAt)
                    val entries = mutableListOf(
                        AppSettingsEntity(KEY_SCHEDULING_SETTINGS, RushJson.coerced.encodeToString(parsed))
                    )
                    if (effectiveUpdatedAt > 0L) {
                        entries.add(
                            AppSettingsEntity(
                                PortableSettingsPolicy.KEY_SCHEDULING_SETTINGS_UPDATED_AT,
                                effectiveUpdatedAt.toString()
                            )
                        )
                    }
                    settingsDao.upsertAll(entries)
                }
            }
        }

        if (includeProgress && PortableSettingsPolicy.KEY_DIAGNOSTIC_LAST_COMPLETED_AT in byKey) {
            reconcileDiagnosticLastCompletedAtSetting(portable)
        }
    }

    // --- Smart Weekly Diagnostic Assessment ---

    fun observeHomeDiagnosticState(): Flow<HomeDiagnosticState> = combine(
        diagnosticDao.observeCompletedAssessments(),
        diagnosticDao.observeInProgressAssessment(),
        settingsDao.observeAll(),
        cardDao.observeStatProjections(),
        deckDao.observeAllNonDeletedRaw()
    ) { completed, inProgress, settings, projections, activeDecks ->
        val inProgressResults = if (inProgress != null) {
            diagnosticDao.getQuestionResultsForAssessmentOnce(inProgress.id)
        } else {
            emptyList()
        }
        val persistedLastCompletedAt = settings
            .firstOrNull { it.key == DiagnosticEngine.SETTINGS_LAST_COMPLETED_KEY }
            ?.value
            ?.toLongOrNull()
        val nowMs = System.currentTimeMillis()
        val activeDeckIds = activeDecks.asSequence()
            .filter { it.deletedAt == null && !it.isArchived }
            .map { it.id }
            .toHashSet()
        val eligibleMcqApprox = projections.count {
            it.deckId in activeDeckIds &&
                it.cardType == CardType.MULTIPLE_CHOICE &&
                it.cramDifficulty != CramDifficulty.EASY
        }
        DiagnosticEngine.buildHomeDiagnosticState(
            completedAssessments = completed,
            inProgressAssessment = inProgress,
            inProgressResults = inProgressResults,
            persistedLastCompletedAt = persistedLastCompletedAt,
            eligibleMcqCount = eligibleMcqApprox,
            nowMs = nowMs
        )
    }.flowOn(Dispatchers.IO)

    fun observeCompletedDiagnostics(): Flow<List<DiagnosticAssessmentEntity>> =
        diagnosticDao.observeCompletedAssessments()

    fun observeInProgressDiagnostic(): Flow<DiagnosticAssessmentEntity?> =
        diagnosticDao.observeInProgressAssessment()

    fun observeDiagnosticQuestionResults(assessmentId: String): Flow<List<DiagnosticQuestionResultEntity>> =
        diagnosticDao.observeQuestionResultsForAssessment(assessmentId)

    suspend fun getDiagnosticPoolPreview(): DiagnosticPoolPreview = withContext(Dispatchers.Default) {
        val cards = cardDao.getAllOnce()
        val decks = deckDao.getAllOnce()
        val categories = categoryDao.getAllOnce()
        val pastAssessments = diagnosticDao.getCompletedAssessmentsOnce()
        val pastResults = diagnosticDao.getCompletedQuestionResultsOnce()
        DiagnosticEngine.buildPoolPreview(
            cards = cards,
            decks = decks,
            categories = categories,
            pastCompletedAssessments = pastAssessments,
            pastCompletedResults = pastResults
        )
    }

    suspend fun startOrResumeDiagnosticAssessment(
        nowMs: Long = System.currentTimeMillis()
    ): Pair<DiagnosticAssessmentEntity, List<DiagnosticQuestionResultEntity>>? = withContext(Dispatchers.IO) {
        val existing = diagnosticDao.getInProgressAssessmentOnce()
        if (existing != null) {
            val existingResults = diagnosticDao.getQuestionResultsForAssessmentOnce(existing.id)
            if (existingResults.isNotEmpty()) {
                val synced = DiagnosticEngine.syncSessionClock(existing, existingResults, nowMs)
                db.withTransaction {
                    diagnosticDao.upsertAssessment(synced.updatedAssessment)
                    diagnosticDao.upsertQuestionResults(synced.updatedResults)
                    if (synced.newlyCompleted) {
                        persistDiagnosticCompletedTimestamp(synced.updatedAssessment.completedAt ?: nowMs)
                    }
                }
                if (!synced.newlyCompleted) {
                    return@withContext synced.updatedAssessment to synced.updatedResults
                }
            } else {
                diagnosticDao.upsertAssessment(
                    existing.copy(status = DiagnosticAssessmentStatus.ABANDONED, updatedAt = nowMs)
                )
            }
        }

        val cards = cardDao.getAllOnce()
        val decks = deckDao.getAllOnce()
        val categories = categoryDao.getAllOnce()
        val pastAssessments = diagnosticDao.getCompletedAssessmentsOnce()
        val pastResults = diagnosticDao.getCompletedQuestionResultsOnce()

        val (candidates, _) = DiagnosticEngine.buildEligibleCandidates(
            cards = cards,
            decks = decks,
            categories = categories,
            pastCompletedAssessments = pastAssessments,
            pastCompletedResults = pastResults
        )
        val selected = DiagnosticEngine.selectDiagnosticQuestions(
            candidates = candidates,
            pastCompletedAssessments = pastAssessments,
            pastCompletedResults = pastResults,
            targetTotal = DiagnosticEngine.TARGET_TOTAL_QUESTIONS
        )
        if (selected.isEmpty()) return@withContext null

        val assessmentId = UUID.randomUUID().toString()
        val (assessment, results) = DiagnosticEngine.createAssessmentAndResults(
            assessmentId = assessmentId,
            selected = selected,
            nowMs = nowMs
        ) { UUID.randomUUID().toString() }

        db.withTransaction {
            diagnosticDao.upsertAssessment(assessment)
            diagnosticDao.upsertQuestionResults(results)
        }
        assessment to results
    }

    suspend fun syncDiagnosticSessionClock(
        assessmentId: String,
        nowMs: Long = System.currentTimeMillis()
    ): DiagnosticClockSyncResult? = withContext(Dispatchers.IO) {
        val assessment = diagnosticDao.getAssessmentById(assessmentId) ?: return@withContext null
        val results = diagnosticDao.getQuestionResultsForAssessmentOnce(assessmentId)
        val synced = DiagnosticEngine.syncSessionClock(assessment, results, nowMs)
        if (synced.updatedAssessment != assessment || synced.updatedResults != results) {
            db.withTransaction {
                diagnosticDao.upsertAssessment(synced.updatedAssessment)
                diagnosticDao.upsertQuestionResults(synced.updatedResults)
                if (synced.newlyCompleted) {
                    persistDiagnosticCompletedTimestamp(synced.updatedAssessment.completedAt ?: nowMs)
                }
            }
            if (synced.newlyCompleted) {
                notifyMutated()
            }
        }
        synced
    }

    suspend fun submitDiagnosticAnswer(
        assessmentId: String,
        questionResultId: String,
        selectedChoiceLabel: String,
        nowMs: Long = System.currentTimeMillis()
    ): DiagnosticClockSyncResult? = withContext(Dispatchers.IO) {
        var didComplete = false
        val syncResult = db.withTransaction {
            val assessment = diagnosticDao.getAssessmentById(assessmentId) ?: return@withTransaction null
            val results = diagnosticDao.getQuestionResultsForAssessmentOnce(assessmentId)
            val preSynced = DiagnosticEngine.syncSessionClock(assessment, results, nowMs)
            val currentList = preSynced.updatedResults.toMutableList()
            val targetIdx = currentList.indexOfFirst { it.id == questionResultId }
            if (targetIdx >= 0) {
                val target = currentList[targetIdx]
                // Duplicate submission and expired-question late-input guard
                if (target.selectedAnswer == null && !target.isUnanswered) {
                    val deadline = target.questionDeadlineAt
                    if (deadline == null || nowMs < deadline) {
                        val choices = DiagnosticEngine.decodeChoices(target.choicesJsonSnapshot)
                        val correct = DiagnosticEngine.isChoiceCorrect(
                            selectedLabel = selectedChoiceLabel,
                            correctAnswerSnapshot = target.correctAnswerSnapshot,
                            choices = choices
                        )
                        val startedAt = target.questionStartedAt ?: nowMs
                        val elapsed = (nowMs - startedAt).coerceIn(0L, DiagnosticEngine.QUESTION_DURATION_MS)
                        currentList[targetIdx] = target.copy(
                            selectedAnswer = selectedChoiceLabel.trim().uppercase(),
                            isCorrect = correct,
                            isUnanswered = false,
                            responseTimeMs = elapsed,
                            answeredAt = nowMs
                        )
                    } else {
                        val startedAt = target.questionStartedAt ?: (deadline - DiagnosticEngine.QUESTION_DURATION_MS)
                        currentList[targetIdx] = target.copy(
                            selectedAnswer = null,
                            isCorrect = false,
                            isUnanswered = true,
                            responseTimeMs = (deadline - startedAt).coerceIn(0L, DiagnosticEngine.QUESTION_DURATION_MS),
                            answeredAt = deadline
                        )
                    }
                }
            }

            val postSync = DiagnosticEngine.syncSessionClock(
                preSynced.updatedAssessment,
                currentList,
                nowMs
            )
            diagnosticDao.upsertAssessment(postSync.updatedAssessment)
            diagnosticDao.upsertQuestionResults(postSync.updatedResults)
            if (postSync.newlyCompleted ||
                (postSync.updatedAssessment.status == DiagnosticAssessmentStatus.COMPLETED && preSynced.updatedAssessment.status != DiagnosticAssessmentStatus.COMPLETED)
            ) {
                persistDiagnosticCompletedTimestamp(postSync.updatedAssessment.completedAt ?: nowMs)
                didComplete = true
            }
            postSync
        }
        if (didComplete) {
            notifyMutated()
        }
        syncResult
    }

    suspend fun expireDiagnosticQuestion(
        assessmentId: String,
        questionResultId: String,
        nowMs: Long = System.currentTimeMillis()
    ): DiagnosticClockSyncResult? = withContext(Dispatchers.IO) {
        var didComplete = false
        val syncResult = db.withTransaction {
            val assessment = diagnosticDao.getAssessmentById(assessmentId) ?: return@withTransaction null
            val results = diagnosticDao.getQuestionResultsForAssessmentOnce(assessmentId).toMutableList()
            val targetIdx = results.indexOfFirst { it.id == questionResultId }
            if (targetIdx >= 0) {
                val target = results[targetIdx]
                if (target.selectedAnswer == null && !target.isUnanswered) {
                    val effectiveDeadline = target.questionDeadlineAt ?: nowMs
                    val startedAt = target.questionStartedAt ?: (effectiveDeadline - DiagnosticEngine.QUESTION_DURATION_MS)
                    results[targetIdx] = target.copy(
                        selectedAnswer = null,
                        isCorrect = false,
                        isUnanswered = true,
                        responseTimeMs = (effectiveDeadline - startedAt).coerceIn(0L, DiagnosticEngine.QUESTION_DURATION_MS),
                        answeredAt = effectiveDeadline
                    )
                }
            }
            val postSync = DiagnosticEngine.syncSessionClock(assessment, results, nowMs)
            diagnosticDao.upsertAssessment(postSync.updatedAssessment)
            diagnosticDao.upsertQuestionResults(postSync.updatedResults)
            if (postSync.newlyCompleted) {
                persistDiagnosticCompletedTimestamp(postSync.updatedAssessment.completedAt ?: nowMs)
                didComplete = true
            }
            postSync
        }
        if (didComplete) {
            notifyMutated()
        }
        syncResult
    }

    suspend fun loadDiagnosticResultsReport(assessmentId: String? = null): DiagnosticResultsReport? = withContext(Dispatchers.Default) {
        val completed = diagnosticDao.getCompletedAssessmentsOnce()
        val targetAssessment = if (!assessmentId.isNullOrBlank()) {
            diagnosticDao.getAssessmentById(assessmentId)
        } else {
            completed.firstOrNull()
        } ?: return@withContext null

        val targetResults = diagnosticDao.getQuestionResultsForAssessmentOnce(targetAssessment.id)
        val allCompletedResults = diagnosticDao.getCompletedQuestionResultsOnce()
        DiagnosticEngine.buildResultsReport(
            assessment = targetAssessment,
            results = targetResults,
            allCompletedAssessments = completed,
            allCompletedResults = allCompletedResults
        )
    }

    suspend fun assignCategoryFromDiagnostic(
        assessmentId: String,
        cardId: String,
        categoryId: String
    ): DiagnosticResultsReport? = withContext(Dispatchers.IO) {
        val category = categoryDao.getById(categoryId) ?: return@withContext loadDiagnosticResultsReport(assessmentId)
        val now = System.currentTimeMillis()
        db.withTransaction {
            cardDao.setCategory(cardId, category.id, now)
            diagnosticDao.updateQuestionResultCategoryForCard(
                assessmentId = assessmentId,
                cardId = cardId,
                categoryId = category.id,
                categoryName = category.name
            )
            val assessment = diagnosticDao.getAssessmentById(assessmentId)
            val results = diagnosticDao.getQuestionResultsForAssessmentOnce(assessmentId)
            if (assessment != null && assessment.status == DiagnosticAssessmentStatus.COMPLETED) {
                val recomputed = DiagnosticEngine.computeFinalizedAssessment(
                    assessment = assessment,
                    results = results,
                    completedAt = assessment.completedAt ?: now
                ).copy(updatedAt = now)
                diagnosticDao.upsertAssessment(recomputed)
            }
        }
        notifyMutated()
        loadDiagnosticResultsReport(assessmentId)
    }

    suspend fun abandonInProgressDiagnostic(assessmentId: String) = withContext(Dispatchers.IO) {
        val existing = diagnosticDao.getAssessmentById(assessmentId) ?: return@withContext
        if (existing.status == DiagnosticAssessmentStatus.IN_PROGRESS) {
            diagnosticDao.upsertAssessment(
                existing.copy(
                    status = DiagnosticAssessmentStatus.ABANDONED,
                    updatedAt = System.currentTimeMillis()
                )
            )
            notifyMutated()
        }
    }

    private suspend fun persistDiagnosticCompletedTimestamp(completedAt: Long) {
        val existing = settingsDao.getValue(DiagnosticEngine.SETTINGS_LAST_COMPLETED_KEY)?.toLongOrNull() ?: 0L
        if (completedAt >= existing) {
            settingsDao.set(AppSettingsEntity(DiagnosticEngine.SETTINGS_LAST_COMPLETED_KEY, completedAt.toString()))
        }
    }

    private suspend fun mergeDiagnosticBackupInTransaction(
        incomingAssessments: List<DiagnosticAssessmentEntity>,
        incomingResults: List<DiagnosticQuestionResultEntity>,
        incomingSettings: List<AppSettingsEntity>
    ) {
        if (incomingAssessments.isNotEmpty()) {
            val existingById = diagnosticDao.getAllAssessmentsOnce().associateBy { it.id }
            val toInsert = incomingAssessments.filter { it.id !in existingById }
            val toUpdate = incomingAssessments.filter { incoming ->
                val cur = existingById[incoming.id]
                cur != null && incoming.updatedAt > cur.updatedAt
            }
            if (toInsert.isNotEmpty()) toInsert.chunked(500).forEach { diagnosticDao.insertIgnoreAssessments(it) }
            if (toUpdate.isNotEmpty()) toUpdate.chunked(500).forEach { diagnosticDao.upsertAssessments(it) }
        }
        if (incomingResults.isNotEmpty()) {
            val validAssessmentIds = diagnosticDao.getAllAssessmentsOnce().map { it.id }.toSet()
            val existingResultsById = diagnosticDao.getAllQuestionResultsOnce().associateBy { it.id }
            val scopedIncoming = incomingResults.filter { it.assessmentId in validAssessmentIds }
            val toInsert = scopedIncoming.filter { it.id !in existingResultsById }
            val toUpdate = scopedIncoming.filter { incoming ->
                val cur = existingResultsById[incoming.id] ?: return@filter false
                val localResolved = cur.selectedAnswer != null || cur.isUnanswered
                val incomingResolved = incoming.selectedAnswer != null || incoming.isUnanswered
                (!localResolved && incomingResolved) ||
                    ((incoming.answeredAt ?: 0L) > (cur.answeredAt ?: 0L))
            }
            if (toInsert.isNotEmpty()) toInsert.chunked(500).forEach { diagnosticDao.insertIgnoreQuestionResults(it) }
            if (toUpdate.isNotEmpty()) toUpdate.chunked(500).forEach { diagnosticDao.upsertQuestionResults(it) }
        }
        reconcileDiagnosticLastCompletedAtSetting(incomingSettings)
    }

    private suspend fun reconcileDiagnosticLastCompletedAtSetting(incomingSettings: List<AppSettingsEntity>) {
        val localCompleted = diagnosticDao.getLatestCompletedAtOnce() ?: 0L
        val localSetting = settingsDao.getValue(DiagnosticEngine.SETTINGS_LAST_COMPLETED_KEY)?.toLongOrNull() ?: 0L
        val incomingSetting = incomingSettings
            .firstOrNull { it.key == DiagnosticEngine.SETTINGS_LAST_COMPLETED_KEY }
            ?.value?.toLongOrNull() ?: 0L
        val newest = maxOf(localCompleted, localSetting, incomingSetting)
        if (newest > 0L) {
            settingsDao.set(AppSettingsEntity(DiagnosticEngine.SETTINGS_LAST_COMPLETED_KEY, newest.toString()))
        }
    }

    // --- Persistent Cram Sessions (Flashcards + Multiple Choice) ---

    suspend fun getUnfinishedCramSession(
        deckId: String,
        filterDifficulties: Set<CramDifficulty>,
        cardFilter: StudyCardFilter? = StudyCardFilter.MCQ
    ): CramSessionEntity? = withContext(Dispatchers.IO) {
        val difficultyKey = CramSessionEngine.canonicalDifficultyFilterKey(filterDifficulties)
        val filterKey = CramSessionEngine.canonicalCardFilterKey(cardFilter)
        val existing = cramSessionDao.getLatestInProgressSessionOnce(
            deckId = deckId,
            difficultyFilterKey = difficultyKey,
            cardFilterKey = filterKey
        ) ?: return@withContext null

        val availableCards = DeckOrganizer.buildCramQueue(
            cards = getAllCardsInScope(deckId),
            filterDifficulties = filterDifficulties,
            cardFilter = cardFilter
        )
        val orderedIds = CramSessionEngine.decodeCardIdsOrder(existing.cardIdsOrderJson)
        val resolvedCards = CramSessionEngine.resolveOrderedQueueCards(orderedIds, availableCards)
        if (resolvedCards.isEmpty()) {
            cramSessionDao.abandonSessionById(existing.id, System.currentTimeMillis())
            return@withContext null
        }
        existing
    }

    suspend fun getUnfinishedMcqCramSession(
        deckId: String,
        filterDifficulties: Set<CramDifficulty>
    ): CramSessionEntity? = getUnfinishedCramSession(
        deckId = deckId,
        filterDifficulties = filterDifficulties,
        cardFilter = StudyCardFilter.MCQ
    )

    suspend fun abandonUnfinishedCramSessions(
        deckId: String,
        filterDifficulties: Set<CramDifficulty>,
        cardFilter: StudyCardFilter? = StudyCardFilter.MCQ
    ) = withContext(Dispatchers.IO) {
        val difficultyKey = CramSessionEngine.canonicalDifficultyFilterKey(filterDifficulties)
        val filterKey = CramSessionEngine.canonicalCardFilterKey(cardFilter)
        cramSessionDao.abandonInProgressSessionsForScope(
            deckId = deckId,
            difficultyFilterKey = difficultyKey,
            cardFilterKey = filterKey,
            updatedAt = System.currentTimeMillis()
        )
    }

    suspend fun abandonUnfinishedMcqCramSessions(
        deckId: String,
        filterDifficulties: Set<CramDifficulty>
    ) = abandonUnfinishedCramSessions(
        deckId = deckId,
        filterDifficulties = filterDifficulties,
        cardFilter = StudyCardFilter.MCQ
    )

    suspend fun startOrResumeCramSession(
        deckId: String,
        filterDifficulties: Set<CramDifficulty>,
        cardFilter: StudyCardFilter? = StudyCardFilter.MCQ,
        resetExisting: Boolean
    ): LoadedMcqCramSession = withContext(Dispatchers.IO) {
        val difficultyKey = CramSessionEngine.canonicalDifficultyFilterKey(filterDifficulties)
        val filterKey = CramSessionEngine.canonicalCardFilterKey(cardFilter)
        val availableCards = DeckOrganizer.buildCramQueue(
            cards = getAllCardsInScope(deckId),
            filterDifficulties = filterDifficulties,
            cardFilter = cardFilter
        )

        if (!resetExisting) {
            val existing = cramSessionDao.getLatestInProgressSessionOnce(
                deckId = deckId,
                difficultyFilterKey = difficultyKey,
                cardFilterKey = filterKey
            )
            if (existing != null) {
                val orderedIds = CramSessionEngine.decodeCardIdsOrder(existing.cardIdsOrderJson)
                val resolvedCards = CramSessionEngine.resolveOrderedQueueCards(orderedIds, availableCards)
                if (resolvedCards.isNotEmpty()) {
                    val states = cramSessionDao.getQuestionStatesForSessionOnce(existing.id)
                    val summary = CramSessionEngine.computeScoreSummary(resolvedCards.size, states)
                    val clampedIndex = existing.currentIndex.coerceIn(0, resolvedCards.lastIndex)
                    val syncedSession = existing.copy(
                        currentIndex = clampedIndex,
                        totalQuestions = resolvedCards.size,
                        evaluatedCount = summary.evaluatedCount,
                        correctCount = summary.correctCount,
                        wrongCount = summary.wrongCount,
                        scoreOutOf100 = summary.scoreOutOf100,
                        accuracyPercent = summary.accuracyPercent
                    )
                    if (syncedSession != existing) {
                        cramSessionDao.upsertSession(syncedSession)
                    }
                    val images = getImagesForCardIds(resolvedCards.map { it.id })
                    return@withContext LoadedMcqCramSession(
                        session = syncedSession,
                        orderedCards = resolvedCards,
                        questionStatesByCardId = states.associateBy { it.cardId },
                        imagesByCard = images
                    )
                } else {
                    cramSessionDao.abandonSessionById(existing.id, System.currentTimeMillis())
                }
            }
        } else {
            cramSessionDao.abandonInProgressSessionsForScope(
                deckId = deckId,
                difficultyFilterKey = difficultyKey,
                cardFilterKey = filterKey,
                updatedAt = System.currentTimeMillis()
            )
        }

        val now = System.currentTimeMillis()
        val orderedIds = availableCards.map { it.id }
        val freshSession = CramSessionEntity(
            id = UUID.randomUUID().toString(),
            deckId = deckId,
            difficultyFilterKey = difficultyKey,
            cardFilterKey = filterKey,
            status = CramSessionStatus.IN_PROGRESS,
            currentIndex = 0,
            totalQuestions = availableCards.size,
            evaluatedCount = 0,
            correctCount = 0,
            wrongCount = 0,
            scoreOutOf100 = 0,
            accuracyPercent = 0,
            cardIdsOrderJson = CramSessionEngine.encodeCardIdsOrder(orderedIds),
            startedAt = now,
            completedAt = null,
            updatedAt = now
        )
        if (availableCards.isNotEmpty()) {
            cramSessionDao.upsertSession(freshSession)
        }
        val images = getImagesForCardIds(orderedIds)
        LoadedMcqCramSession(
            session = freshSession,
            orderedCards = availableCards,
            questionStatesByCardId = emptyMap(),
            imagesByCard = images
        )
    }

    suspend fun startOrResumeMcqCramSession(
        deckId: String,
        filterDifficulties: Set<CramDifficulty>,
        resetExisting: Boolean
    ): LoadedMcqCramSession = startOrResumeCramSession(
        deckId = deckId,
        filterDifficulties = filterDifficulties,
        cardFilter = StudyCardFilter.MCQ,
        resetExisting = resetExisting
    )

    suspend fun saveCramSelectedChoice(
        sessionId: String,
        cardId: String,
        orderIndex: Int,
        selectedChoiceLabel: String?
    ): CramQuestionStateEntity? = withContext(Dispatchers.IO) {
        val now = System.currentTimeMillis()
        db.withTransaction {
            val session = cramSessionDao.getSessionById(sessionId) ?: return@withTransaction null
            val existing = cramSessionDao.getQuestionState(sessionId, cardId)
            val updated = if (existing != null) {
                existing.copy(
                    orderIndex = orderIndex.coerceAtLeast(0),
                    selectedChoiceLabel = selectedChoiceLabel,
                    updatedAt = now
                )
            } else {
                CramQuestionStateEntity(
                    id = UUID.randomUUID().toString(),
                    sessionId = sessionId,
                    cardId = cardId,
                    orderIndex = orderIndex.coerceAtLeast(0),
                    selectedChoiceLabel = selectedChoiceLabel,
                    isRationaleRevealed = false,
                    evaluation = null,
                    isSkipped = false,
                    evaluatedAt = null,
                    updatedAt = now
                )
            }
            cramSessionDao.upsertQuestionState(updated)
            cramSessionDao.upsertSession(session.copy(updatedAt = now))
            updated
        }
    }

    suspend fun saveCramChoiceAndScore(
        sessionId: String,
        cardId: String,
        orderIndex: Int,
        selectedChoiceLabel: String?,
        autoEvaluation: CramEvaluation?
    ): Pair<CramSessionEntity, List<CramQuestionStateEntity>>? = withContext(Dispatchers.IO) {
        val now = System.currentTimeMillis()
        val result = db.withTransaction {
            val session = cramSessionDao.getSessionById(sessionId) ?: return@withTransaction null
            val states = cramSessionDao.getQuestionStatesForSessionOnce(sessionId)
            val (updatedSession, updatedStates) = CramSessionEngine.applyChoiceSelection(
                session = session,
                existingStates = states,
                cardId = cardId,
                orderIndex = orderIndex,
                selectedChoiceLabel = selectedChoiceLabel,
                autoEvaluation = autoEvaluation,
                nowMs = now
            ) { UUID.randomUUID().toString() }
            val targetState = updatedStates.first { it.cardId == cardId }
            cramSessionDao.upsertQuestionState(targetState)
            cramSessionDao.upsertSession(updatedSession)
            updatedSession to updatedStates
        }
        result
    }

    suspend fun markCramQuestionSkippedIfUnevaluated(
        sessionId: String,
        cardId: String,
        orderIndex: Int
    ): Pair<CramSessionEntity, List<CramQuestionStateEntity>>? = withContext(Dispatchers.IO) {
        val now = System.currentTimeMillis()
        db.withTransaction {
            val session = cramSessionDao.getSessionById(sessionId) ?: return@withTransaction null
            val states = cramSessionDao.getQuestionStatesForSessionOnce(sessionId)
            val (updatedSession, updatedStates) = CramSessionEngine.markQuestionSkippedIfUnevaluated(
                session = session,
                existingStates = states,
                cardId = cardId,
                orderIndex = orderIndex,
                nowMs = now
            ) { UUID.randomUUID().toString() }
            val targetState = updatedStates.firstOrNull { it.cardId == cardId }
            if (targetState != null) {
                cramSessionDao.upsertQuestionState(targetState)
            }
            cramSessionDao.upsertSession(updatedSession)
            updatedSession to updatedStates
        }
    }

    suspend fun saveCramRationaleRevealed(
        sessionId: String,
        cardId: String,
        orderIndex: Int
    ): CramQuestionStateEntity? = withContext(Dispatchers.IO) {
        val now = System.currentTimeMillis()
        db.withTransaction {
            val session = cramSessionDao.getSessionById(sessionId) ?: return@withTransaction null
            val existing = cramSessionDao.getQuestionState(sessionId, cardId)
            val updated = if (existing != null) {
                existing.copy(
                    orderIndex = orderIndex.coerceAtLeast(0),
                    isRationaleRevealed = true,
                    updatedAt = now
                )
            } else {
                CramQuestionStateEntity(
                    id = UUID.randomUUID().toString(),
                    sessionId = sessionId,
                    cardId = cardId,
                    orderIndex = orderIndex.coerceAtLeast(0),
                    selectedChoiceLabel = null,
                    isRationaleRevealed = true,
                    evaluation = null,
                    isSkipped = false,
                    evaluatedAt = null,
                    updatedAt = now
                )
            }
            cramSessionDao.upsertQuestionState(updated)
            cramSessionDao.upsertSession(session.copy(updatedAt = now))
            updated
        }
    }

    suspend fun saveCramManualEvaluation(
        sessionId: String,
        cardId: String,
        orderIndex: Int,
        evaluation: CramEvaluation
    ): Pair<CramSessionEntity, List<CramQuestionStateEntity>>? = withContext(Dispatchers.IO) {
        val now = System.currentTimeMillis()
        val result = db.withTransaction {
            val session = cramSessionDao.getSessionById(sessionId) ?: return@withTransaction null
            val states = cramSessionDao.getQuestionStatesForSessionOnce(sessionId)
            val (updatedSession, updatedStates) = CramSessionEngine.applyManualEvaluation(
                session = session,
                existingStates = states,
                cardId = cardId,
                orderIndex = orderIndex,
                evaluation = evaluation,
                nowMs = now
            ) { UUID.randomUUID().toString() }
            val targetState = updatedStates.first { it.cardId == cardId }
            cramSessionDao.upsertQuestionState(targetState)
            cramSessionDao.upsertSession(updatedSession)
            updatedSession to updatedStates
        }
        if (result != null && result.first.status == CramSessionStatus.COMPLETED) {
            notifyMutated()
        }
        result
    }

    suspend fun updateCramSessionProgress(
        sessionId: String,
        currentIndex: Int,
        orderedCardIds: List<String>? = null
    ) = withContext(Dispatchers.IO) {
        val now = System.currentTimeMillis()
        db.withTransaction {
            val session = cramSessionDao.getSessionById(sessionId) ?: return@withTransaction
            val nextOrderJson = if (orderedCardIds != null) {
                CramSessionEngine.encodeCardIdsOrder(orderedCardIds)
            } else {
                session.cardIdsOrderJson
            }
            cramSessionDao.upsertSession(
                session.copy(
                    currentIndex = currentIndex.coerceAtLeast(0),
                    cardIdsOrderJson = nextOrderJson,
                    updatedAt = now
                )
            )
        }
    }

    suspend fun completeCramSession(
        sessionId: String
    ): Pair<CramSessionEntity, List<CramQuestionStateEntity>>? = withContext(Dispatchers.IO) {
        val now = System.currentTimeMillis()
        val result = db.withTransaction {
            val session = cramSessionDao.getSessionById(sessionId) ?: return@withTransaction null
            val states = cramSessionDao.getQuestionStatesForSessionOnce(sessionId)
            val finalized = CramSessionEngine.finalizeSession(session, states, now)
            cramSessionDao.upsertSession(finalized)
            finalized to states
        }
        if (result != null) {
            notifyMutated()
        }
        result
    }

    suspend fun completeMcqCramSession(
        sessionId: String
    ): Pair<CramSessionEntity, List<CramQuestionStateEntity>>? = completeCramSession(sessionId)

    suspend fun getCompletedCramSessions(limit: Int = 50): List<CramSessionEntity> = withContext(Dispatchers.IO) {
        cramSessionDao.getCompletedSessionsOnce(limit)
    }

    private suspend fun mergeCramSessionsInTransaction(
        incomingSessions: List<CramSessionEntity>,
        incomingStates: List<CramQuestionStateEntity>
    ) {
        if (incomingSessions.isEmpty()) return
        val validDeckIds = deckDao.getAllOnce().map { it.id }.toSet()
        val scopedSessions = incomingSessions.filter { it.deckId in validDeckIds }
        if (scopedSessions.isEmpty()) return

        val existingSessions = cramSessionDao.getAllSessionsOnce().associateBy { it.id }
        val toInsert = scopedSessions.filter { it.id !in existingSessions }
        val toUpdate = scopedSessions.filter { incoming ->
            val cur = existingSessions[incoming.id]
            cur != null && incoming.updatedAt > cur.updatedAt
        }
        if (toInsert.isNotEmpty()) toInsert.chunked(500).forEach { cramSessionDao.insertIgnoreSessions(it) }
        if (toUpdate.isNotEmpty()) toUpdate.chunked(500).forEach { cramSessionDao.upsertSessions(it) }

        val validSessionIds = cramSessionDao.getAllSessionsOnce().map { it.id }.toSet()
        val existingStatesByKey = cramSessionDao.getAllQuestionStatesOnce().associateBy { it.sessionId to it.cardId }
        val dedupedIncomingStates = LinkedHashMap<Pair<String, String>, CramQuestionStateEntity>()
        incomingStates.forEach { st ->
            if (st.sessionId !in validSessionIds) return@forEach
            val key = st.sessionId to st.cardId
            val prev = dedupedIncomingStates[key]
            if (prev == null || st.updatedAt > prev.updatedAt) {
                dedupedIncomingStates[key] = st
            }
        }
        val statesToUpsert = dedupedIncomingStates.values.mapNotNull { incoming ->
            val cur = existingStatesByKey[incoming.sessionId to incoming.cardId]
            when {
                cur == null -> incoming
                incoming.updatedAt > cur.updatedAt -> incoming.copy(id = cur.id)
                else -> null
            }
        }
        if (statesToUpsert.isNotEmpty()) {
            statesToUpsert.chunked(500).forEach { cramSessionDao.upsertQuestionStates(it) }
        }
    }

    // --- Offline Deck Notes ---

    fun observeDeckNoteCount(deckId: String): Flow<Int> = noteDao.observeCountByDeck(deckId)

    fun observeDeckNotes(deckId: String): Flow<List<DeckNoteEntity>> = noteDao.observeByDeck(deckId)

    suspend fun getDeckNoteById(noteId: String): DeckNoteEntity? = withContext(Dispatchers.IO) {
        noteDao.getById(noteId)
    }

    suspend fun createDeckNote(
        deckId: String,
        title: String,
        document: NoteRichDocument = NoteRichCodec.emptyDocument()
    ): DeckNoteEntity = withContext(Dispatchers.IO) {
        val parentDeck = deckDao.getById(deckId)
        require(parentDeck != null && parentDeck.deletedAt == null) {
            "Deck no longer exists"
        }
        val now = System.currentTimeMillis()
        val existingCount = noteDao.getByDeckOnce(deckId).size
        val cleanTitle = title.trim().ifBlank { "Untitled Note" }
        val normalizedDoc = NoteRichCodec.sanitizeDocument(document)
        val entity = DeckNoteEntity(
            id = UUID.randomUUID().toString(),
            deckId = deckId,
            title = cleanTitle,
            contentJson = NoteRichCodec.encode(normalizedDoc),
            plainTextPreview = NoteRichCodec.buildPlainTextPreview(normalizedDoc),
            contentHash = NoteRichCodec.computeContentHash(cleanTitle, normalizedDoc),
            sortOrder = existingCount,
            createdAt = now,
            updatedAt = now
        )
        noteDao.upsert(entity)
        notifyMutated()
        entity
    }

    suspend fun updateDeckNote(
        noteId: String,
        title: String,
        document: NoteRichDocument
    ): DeckNoteEntity? = withContext(Dispatchers.IO) {
        val existing = noteDao.getById(noteId) ?: return@withContext null
        val cleanTitle = title.trim().ifBlank { "Untitled Note" }
        val normalizedDoc = NoteRichCodec.sanitizeDocument(document)
        val updated = existing.copy(
            title = cleanTitle,
            contentJson = NoteRichCodec.encode(normalizedDoc),
            plainTextPreview = NoteRichCodec.buildPlainTextPreview(normalizedDoc),
            contentHash = NoteRichCodec.computeContentHash(cleanTitle, normalizedDoc),
            updatedAt = System.currentTimeMillis()
        )
        noteDao.upsert(updated)
        notifyMutated()
        updated
    }

    suspend fun renameDeckNote(noteId: String, newTitle: String): DeckNoteEntity? = withContext(Dispatchers.IO) {
        val existing = noteDao.getById(noteId) ?: return@withContext null
        val cleanTitle = newTitle.trim().ifBlank { return@withContext existing }
        val doc = NoteRichCodec.decode(existing.contentJson)
        val updated = existing.copy(
            title = cleanTitle,
            contentHash = NoteRichCodec.computeContentHash(cleanTitle, doc),
            updatedAt = System.currentTimeMillis()
        )
        noteDao.upsert(updated)
        notifyMutated()
        updated
    }

    suspend fun softDeleteDeckNote(noteId: String) = withContext(Dispatchers.IO) {
        noteDao.setDeletedAt(noteId, System.currentTimeMillis())
        notifyMutated()
    }

    suspend fun permanentlyDeleteDeckNote(noteId: String) = withContext(Dispatchers.IO) {
        noteDao.deleteById(noteId)
        cleanupUnreferencedNoteAttachments()
        notifyMutated()
    }

    suspend fun saveNoteImageFromUri(uri: Uri): NoteBlock = withContext(Dispatchers.IO) {
        val storage = noteAttachmentStorage ?: error("Note attachment storage unavailable")
        val stored = storage.saveImageFromUri(uri)
        NoteBlock(
            type = NoteBlockType.IMAGE,
            attachmentFileName = stored.fileName,
            attachmentDisplayName = stored.displayName,
            attachmentMimeType = stored.mimeType,
            attachmentSizeBytes = stored.sizeBytes,
            attachmentSha256 = stored.sha256,
            imageWidth = stored.imageWidth,
            imageHeight = stored.imageHeight
        )
    }

    suspend fun saveNoteDocumentFromUri(uri: Uri): NoteBlock = withContext(Dispatchers.IO) {
        val storage = noteAttachmentStorage ?: error("Note attachment storage unavailable")
        val stored = storage.saveDocumentFromUri(uri)
        NoteBlock(
            type = NoteBlockType.DOCUMENT,
            attachmentFileName = stored.fileName,
            attachmentDisplayName = stored.displayName,
            attachmentMimeType = stored.mimeType,
            attachmentSizeBytes = stored.sizeBytes,
            attachmentSha256 = stored.sha256
        )
    }

    suspend fun saveNoteBitmap(
        bitmap: android.graphics.Bitmap,
        displayName: String = "pasted_image.webp"
    ): NoteBlock = withContext(Dispatchers.IO) {
        val storage = noteAttachmentStorage ?: error("Note attachment storage unavailable")
        val stored = storage.saveBitmap(bitmap, displayName)
        NoteBlock(
            type = NoteBlockType.IMAGE,
            attachmentFileName = stored.fileName,
            attachmentDisplayName = stored.displayName,
            attachmentMimeType = stored.mimeType,
            attachmentSizeBytes = stored.sizeBytes,
            attachmentSha256 = stored.sha256,
            imageWidth = stored.imageWidth,
            imageHeight = stored.imageHeight
        )
    }

    fun getNoteAttachmentFile(fileName: String): File? = noteAttachmentStorage?.getFile(fileName)

    private suspend fun cleanupUnreferencedNoteAttachments() {
        val storage = noteAttachmentStorage ?: return
        val referenced = noteDao.getAllIncludingDeletedOnce()
            .flatMap { note ->
                NoteRichCodec.extractAttachmentFileNames(NoteRichCodec.decode(note.contentJson))
            }
            .toSet()
        storage.cleanupUnreferenced(referenced)
    }

    private suspend fun mergeNotesInTransaction(incomingNotes: List<DeckNoteEntity>): Int {
        if (incomingNotes.isEmpty()) return 0
        val validDeckIds = deckDao.getAllIncludingDeletedOnce().map { it.id }.toSet()
        val existingActive = noteDao.getAllOnce()
        val existingByDeck = existingActive.groupBy { it.deckId }
        val existingById = noteDao.getAllIncludingDeletedOnce().associateBy { it.id }
        val hashSetsByDeck = existingByDeck.mapValues { (_, list) ->
            list.map { n ->
                n.contentHash.ifBlank { NoteRichCodec.computeContentHash(n.title, NoteRichCodec.decode(n.contentJson)) }
            }.toMutableSet()
        }.toMutableMap()

        val toInsert = mutableListOf<DeckNoteEntity>()
        val toUpdate = mutableListOf<DeckNoteEntity>()
        incomingNotes.forEach { rawIncoming ->
            if (rawIncoming.deckId !in validDeckIds) return@forEach
            val incoming = apkgManager.sanitizeNoteEntityForPortableExport(rawIncoming)
            val doc = NoteRichCodec.decode(incoming.contentJson)
            val hash = incoming.contentHash.ifBlank { NoteRichCodec.computeContentHash(incoming.title, doc) }
            val normalized = incoming.copy(
                plainTextPreview = incoming.plainTextPreview.ifBlank { NoteRichCodec.buildPlainTextPreview(doc) },
                contentHash = hash
            )
            val deckHashes = hashSetsByDeck.getOrPut(incoming.deckId) { mutableSetOf() }
            val existingSameId = existingById[incoming.id]
            if (existingSameId != null) {
                val mergedDeletedAt = when {
                    incoming.deletedAt != null && existingSameId.deletedAt == null ->
                        if (incoming.deletedAt >= existingSameId.updatedAt || incoming.updatedAt > existingSameId.updatedAt) {
                            incoming.deletedAt
                        } else {
                            null
                        }
                    existingSameId.deletedAt != null && incoming.deletedAt == null ->
                        if (incoming.updatedAt > existingSameId.deletedAt) null else existingSameId.deletedAt
                    incoming.deletedAt != null && existingSameId.deletedAt != null ->
                        maxOf(existingSameId.deletedAt, incoming.deletedAt)
                    else -> null
                }
                val contentUpdated = mergedDeletedAt == null &&
                    incoming.updatedAt > existingSameId.updatedAt &&
                    existingSameId.contentHash != hash
                val deletionChanged = mergedDeletedAt != existingSameId.deletedAt
                if (contentUpdated || deletionChanged) {
                    val merged = if (contentUpdated) {
                        normalized.copy(
                            deletedAt = mergedDeletedAt,
                            updatedAt = maxOf(existingSameId.updatedAt, incoming.updatedAt, mergedDeletedAt ?: 0L)
                        )
                    } else {
                        existingSameId.copy(
                            deletedAt = mergedDeletedAt,
                            updatedAt = maxOf(existingSameId.updatedAt, incoming.updatedAt, mergedDeletedAt ?: 0L)
                        )
                    }
                    toUpdate.add(merged)
                    if (mergedDeletedAt == null) deckHashes.add(merged.contentHash)
                }
                return@forEach
            }
            if (normalized.deletedAt != null) {
                toInsert.add(normalized)
                return@forEach
            }
            if (!deckHashes.add(hash)) return@forEach
            toInsert.add(normalized)
        }
        if (toInsert.isNotEmpty()) {
            toInsert.chunked(200).forEach { noteDao.insertIgnore(it) }
        }
        if (toUpdate.isNotEmpty()) {
            toUpdate.chunked(200).forEach { noteDao.upsertAll(it) }
        }
        return toInsert.count { it.deletedAt == null } + toUpdate.count { it.deletedAt == null }
    }
}

data class EmptyTrashResult(
    val decksDeleted: Int,
    val cardsDeleted: Int,
    val categoriesDeleted: Int
)

data class RestoreDeckResult(
    val restoredDecks: Int,
    val restoredCards: Int,
    val detachedFromParent: Boolean
)

data class BulkRestoreResult(
    val restoredDecks: Int = 0,
    val restoredCards: Int = 0,
    val restoredCategories: Int = 0,
    val skippedOrphanCards: Int = 0,
    val detachedDecks: Int = 0
)

sealed interface RestoreCardResult {
    data class RestoredToOriginal(val deckTitle: String) : RestoreCardResult
    data class RestoredWithParentDeck(val deckTitle: String, val decksRestored: Int, val cardsRestored: Int) : RestoreCardResult
    data class RestoredToRecoveredDeck(val deckTitle: String) : RestoreCardResult
    data class ParentInTrash(val parentDeckId: String, val parentDeckTitle: String) : RestoreCardResult
    data object ParentMissing : RestoreCardResult
    data object AlreadyActive : RestoreCardResult
    data object NotFound : RestoreCardResult
}

data class TrashDeckPreview(
    val deck: DeckEntity,
    val deletedAt: Long,
    val subdeckTitles: List<String>,
    val totalCardCount: Int,
    val sampleCards: List<CardEntity>,
    val noteCount: Int,
    val noteTitles: List<String>,
    val imageCount: Int,
    val reviewHistoryCount: Int
)

data class TrashCardPreview(
    val card: CardEntity,
    val deckTitle: String,
    val parentDeckExists: Boolean,
    val parentDeckIsDeleted: Boolean,
    val deletedAt: Long,
    val imageCount: Int,
    val reviewHistoryCount: Int
)

data class TrashImpactSummary(
    val deckCount: Int = 0,
    val subdeckCount: Int = 0,
    val cardCount: Int = 0,
    val noteCount: Int = 0,
    val imageCount: Int = 0,
    val reviewHistoryCount: Int = 0,
    val categoryCount: Int = 0
)

data class LocalDataSummary(
    val deckCount: Int,
    val cardCount: Int,
    val reviewCount: Int,
    val latestActivityAt: Long
)

data class GlobalSearchResults(
    val decks: List<DeckWithStats> = emptyList(),
    val cards: List<CardSearchHit> = emptyList(),
    val categories: List<CategoryEntity> = emptyList()
)

data class LoadedMcqCramSession(
    val session: CramSessionEntity,
    val orderedCards: List<CardEntity>,
    val questionStatesByCardId: Map<String, CramQuestionStateEntity>,
    val imagesByCard: Map<String, List<CardImageEntity>>
)

data class ValidatedApkgBackup(
    val inspection: ApkgArchiveInspection,
    val rushMetadata: RushSyncMetadata?,
    val apkgSha256: String
)
