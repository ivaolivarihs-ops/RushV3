package com.rush.flashcards.data.local

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.security.MessageDigest
import kotlin.math.max

data class StoredNoteAttachment(
    val fileName: String,
    val displayName: String,
    val mimeType: String,
    val sizeBytes: Long,
    val sha256: String,
    val imageWidth: Int = 0,
    val imageHeight: Int = 0
)

/**
 * Offline, SHA-256 content-addressed storage for Deck Notes image attachments.
 * Content-addressed filenames eliminate duplicate image copies on repeated imports or re-attachments.
 */
class NoteAttachmentStorage(private val context: Context) {
    private val attachmentDir: File by lazy {
        File(context.filesDir, "note_attachments").apply { mkdirs() }
    }

    fun getFile(fileName: String): File {
        val safeName = File(fileName.trim().replace('\\', '/')).name
        if (safeName.isBlank() || safeName == "." || safeName == "..") {
            return File(attachmentDir, "__invalid_note_attachment__")
        }
        val candidate = File(attachmentDir, safeName)
        val baseCanonical = attachmentDir.canonicalPath
        val candidateCanonical = candidate.canonicalPath
        if (candidateCanonical != baseCanonical &&
            !candidateCanonical.startsWith(baseCanonical + File.separator)
        ) {
            return File(attachmentDir, "__invalid_note_attachment__")
        }
        return candidate
    }

    fun saveImageFromUri(uri: Uri, displayNameHint: String? = null): StoredNoteAttachment {
        val maxImageBytes = 20 * 1024 * 1024
        val rawBytes = context.contentResolver.openInputStream(uri)?.use { input ->
            val out = java.io.ByteArrayOutputStream()
            val buf = ByteArray(16 * 1024)
            var total = 0
            while (true) {
                val read = input.read(buf)
                if (read < 0) break
                if (read == 0) continue
                total += read
                require(total <= maxImageBytes) { "Image must be 20 MB or smaller." }
                out.write(buf, 0, read)
            }
            out.toByteArray()
        } ?: throw IllegalArgumentException("Unable to read selected image")
        val resolvedName = displayNameHint ?: queryDisplayName(uri) ?: "note_image.webp"
        return saveImageBytes(rawBytes, resolvedName)
    }

    fun saveDocumentFromUri(uri: Uri): StoredNoteAttachment {
        val displayName = queryDisplayName(uri) ?: uri.lastPathSegment?.substringAfterLast('/') ?: "document"
        val extension = displayName.substringAfterLast('.', "").lowercase()
        require(extension in SUPPORTED_DOCUMENT_EXTENSIONS) { "Choose a PDF, DOC, or DOCX file." }
        val tempFile = File(attachmentDir, ".tmp_doc_${System.nanoTime()}.$extension")
        val header = ByteArray(8)
        var headerLen = 0
        var total = 0L
        val digest = MessageDigest.getInstance("SHA-256")
        try {
            val inputStream = context.contentResolver.openInputStream(uri)
                ?: throw IllegalArgumentException("Unable to read selected document")
            inputStream.use { input ->
                FileOutputStream(tempFile).use { out ->
                    val buffer = ByteArray(64 * 1024)
                    while (true) {
                        val count = input.read(buffer)
                        if (count < 0) break
                        if (count == 0) continue
                        total += count
                        require(total <= MAX_DOCUMENT_BYTES) { "Documents must be 100 MB or smaller." }
                        if (headerLen < header.size) {
                            val toCopy = minOf(header.size - headerLen, count)
                            System.arraycopy(buffer, 0, header, headerLen, toCopy)
                            headerLen += toCopy
                        }
                        digest.update(buffer, 0, count)
                        out.write(buffer, 0, count)
                    }
                }
            }
            require(total > 0L) { "The selected document is empty." }
            val valid = when (extension) {
                "pdf" -> headerLen >= 5 && String(header, 0, 5, Charsets.US_ASCII) == "%PDF-"
                "doc" -> headerLen >= 8 && header.take(8).map { it.toInt() and 0xff } ==
                    listOf(0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1)
                "docx" -> headerLen >= 4 && header[0] == 'P'.code.toByte() && header[1] == 'K'.code.toByte()
                else -> false
            }
            require(valid) { "The selected file is not a valid $extension document." }
            val mime = when (extension) {
                "pdf" -> "application/pdf"
                "doc" -> "application/msword"
                else -> "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            }
            val sha = digest.digest().joinToString("") { "%02x".format(it) }
            val fileName = "doc_${sha.take(32)}.$extension"
            val destFile = getFile(fileName)
            if (destFile.exists() && destFile.length() == total) {
                tempFile.delete()
            } else {
                if (destFile.exists()) destFile.delete()
                if (!tempFile.renameTo(destFile)) {
                    copyFileStreaming(tempFile, destFile)
                    tempFile.delete()
                }
            }
            return StoredNoteAttachment(fileName, displayName, mime, total, sha)
        } catch (t: Throwable) {
            runCatching { tempFile.delete() }
            throw t
        }
    }

    fun saveBitmap(bitmap: Bitmap, displayNameHint: String = "pasted_image.webp"): StoredNoteAttachment {
        val scaled = scaleDownIfNeeded(bitmap, maxDimension = 2048)
        val out = ByteArrayOutputStream()
        val format = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Bitmap.CompressFormat.WEBP_LOSSY
        } else {
            @Suppress("DEPRECATION")
            Bitmap.CompressFormat.WEBP
        }
        scaled.compress(format, 90, out)
        val encodedBytes = out.toByteArray()
        val w = scaled.width
        val h = scaled.height
        if (scaled !== bitmap) scaled.recycle()

        val sha = sha256Hex(encodedBytes)
        val storedFileName = "img_${sha.take(32)}.webp"
        val destFile = getFile(storedFileName)
        if (!destFile.exists() || destFile.length() == 0L) {
            destFile.writeBytes(encodedBytes)
        }
        return StoredNoteAttachment(
            fileName = storedFileName,
            displayName = displayNameHint,
            mimeType = "image/webp",
            sizeBytes = encodedBytes.size.toLong(),
            sha256 = sha,
            imageWidth = w,
            imageHeight = h
        )
    }

    fun saveImageBytes(rawBytes: ByteArray, displayNameHint: String = "image.webp"): StoredNoteAttachment {
        val decoded = BitmapFactory.decodeByteArray(rawBytes, 0, rawBytes.size)
            ?: throw IllegalArgumentException("Unsupported image format")
        return try {
            saveBitmap(decoded, displayNameHint)
        } finally {
            decoded.recycle()
        }
    }

    fun getImageDimensions(fileName: String): Pair<Int, Int> {
        val file = getFile(fileName)
        if (!file.exists()) return 0 to 0
        val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.absolutePath, opts)
        return opts.outWidth.coerceAtLeast(0) to opts.outHeight.coerceAtLeast(0)
    }

    fun findExistingFileBySha256(sha256: String, preferredExtension: String? = null): File? {
        val normalizedSha = sha256.trim().lowercase()
        if (normalizedSha.length < 16) return null
        val shortHash = normalizedSha.take(32)
        val ext = preferredExtension?.trim()?.lowercase()?.filter { it.isLetterOrDigit() }.orEmpty()
        if (ext.isNotBlank()) {
            val fastCandidates = listOf(
                getFile("doc_$shortHash.$ext"),
                getFile("img_$shortHash.$ext")
            )
            for (candidate in fastCandidates) {
                if (candidate.exists() && candidate.length() > 0L) {
                    val actual = runCatching { sha256Hex(candidate) }.getOrNull()
                    if (actual.equals(normalizedSha, ignoreCase = true)) {
                        return candidate
                    }
                }
            }
        }
        val matchingByName = attachmentDir.listFiles()?.firstOrNull { file ->
            file.isFile && file.length() > 0L && file.name.contains(shortHash, ignoreCase = true)
        }
        if (matchingByName != null) {
            val actual = runCatching { sha256Hex(matchingByName) }.getOrNull()
            if (actual.equals(normalizedSha, ignoreCase = true)) {
                return matchingByName
            }
        }
        return null
    }

    /**
     * Validates attachment integrity against [expectedSha256] (if provided) and deduplicates against
     * existing content-addressed files on disk so repeated APKG imports or Drive syncs never create
     * duplicate attachment copies. Returns `null` if bytes are empty or fail checksum validation.
     */
    fun saveValidatedAttachmentBytes(
        bytes: ByteArray,
        preferredFileName: String,
        displayName: String = preferredFileName,
        mimeType: String = "",
        expectedSha256: String? = null
    ): StoredNoteAttachment? {
        if (bytes.isEmpty()) return null
        val actualSha = sha256Hex(bytes)
        if (!expectedSha256.isNullOrBlank() && !actualSha.equals(expectedSha256.trim(), ignoreCase = true)) {
            return null
        }

        val safePreferred = File(preferredFileName).name
        val resolvedMime = mimeType.ifBlank { inferMimeTypeFromName(displayName.ifBlank { safePreferred }) }
        val ext = safePreferred.substringAfterLast('.', inferExtension(displayName, resolvedMime))
            .lowercase()
            .filter { it.isLetterOrDigit() }
            .ifBlank { inferExtension(displayName, resolvedMime) }

        val existing = findExistingFileBySha256(actualSha, ext)
        val resolvedName = if (existing != null) {
            existing.name
        } else {
            val prefix = if (resolvedMime.startsWith("image/", ignoreCase = true)) "img" else "doc"
            val candidateName = if (safePreferred.isNotBlank() && !safePreferred.contains("/")) {
                safePreferred
            } else {
                "${prefix}_${actualSha.take(32)}.$ext"
            }
            val candidateFile = getFile(candidateName)
            if (candidateFile.exists() && candidateFile.length() > 0L) {
                val existingHash = runCatching { sha256Hex(candidateFile) }.getOrNull()
                if (existingHash.equals(actualSha, ignoreCase = true)) {
                    candidateName
                } else {
                    "${prefix}_${actualSha.take(32)}.$ext"
                }
            } else {
                candidateName
            }
        }

        val destFile = getFile(resolvedName)
        if (!destFile.exists() || destFile.length() == 0L) {
            destFile.writeBytes(bytes)
        }
        val (w, h) = if (resolvedMime.startsWith("image/", ignoreCase = true)) {
            getImageDimensions(resolvedName)
        } else {
            0 to 0
        }
        return StoredNoteAttachment(
            fileName = resolvedName,
            displayName = displayName.ifBlank { resolvedName },
            mimeType = resolvedMime,
            sizeBytes = bytes.size.toLong(),
            sha256 = actualSha,
            imageWidth = w,
            imageHeight = h
        )
    }

    /**
     * Streaming counterpart to [saveValidatedAttachmentBytes] that validates SHA-256 and persists
     * large attachments (up to [MAX_DOCUMENT_BYTES]) without buffering the entire file in RAM.
     */
    fun saveValidatedAttachmentFile(
        sourceFile: File,
        preferredFileName: String,
        displayName: String = preferredFileName,
        mimeType: String = "",
        expectedSha256: String? = null
    ): StoredNoteAttachment? {
        if (!sourceFile.exists() || sourceFile.length() <= 0L || sourceFile.length() > MAX_DOCUMENT_BYTES) {
            return null
        }
        val actualSha = runCatching { sha256Hex(sourceFile) }.getOrNull() ?: return null
        if (!expectedSha256.isNullOrBlank() && !actualSha.equals(expectedSha256.trim(), ignoreCase = true)) {
            return null
        }

        val safePreferred = File(preferredFileName.trim().replace('\\', '/')).name
        val resolvedMime = mimeType.ifBlank { inferMimeTypeFromName(displayName.ifBlank { safePreferred }) }
        val ext = safePreferred.substringAfterLast('.', inferExtension(displayName, resolvedMime))
            .lowercase()
            .filter { it.isLetterOrDigit() }
            .ifBlank { inferExtension(displayName, resolvedMime) }

        val existing = findExistingFileBySha256(actualSha, ext)
        val resolvedName = if (existing != null) {
            existing.name
        } else {
            val prefix = if (resolvedMime.startsWith("image/", ignoreCase = true)) "img" else "doc"
            val candidateName = if (safePreferred.isNotBlank() && !safePreferred.contains("/")) {
                safePreferred
            } else {
                "${prefix}_${actualSha.take(32)}.$ext"
            }
            val candidateFile = getFile(candidateName)
            if (candidateFile.exists() && candidateFile.length() > 0L) {
                val existingHash = runCatching { sha256Hex(candidateFile) }.getOrNull()
                if (existingHash.equals(actualSha, ignoreCase = true)) {
                    candidateName
                } else {
                    "${prefix}_${actualSha.take(32)}.$ext"
                }
            } else {
                candidateName
            }
        }

        val destFile = getFile(resolvedName)
        if (!destFile.exists() || destFile.length() == 0L) {
            copyFileStreaming(sourceFile, destFile)
        }
        val (w, h) = if (resolvedMime.startsWith("image/", ignoreCase = true)) {
            getImageDimensions(resolvedName)
        } else {
            0 to 0
        }
        return StoredNoteAttachment(
            fileName = resolvedName,
            displayName = displayName.ifBlank { resolvedName },
            mimeType = resolvedMime,
            sizeBytes = sourceFile.length(),
            sha256 = actualSha,
            imageWidth = w,
            imageHeight = h
        )
    }

    fun saveRawBytes(
        bytes: ByteArray,
        preferredFileName: String,
        displayName: String,
        mimeType: String
    ): StoredNoteAttachment {
        val sha = sha256Hex(bytes)
        val safePreferred = File(preferredFileName.trim().replace('\\', '/')).name
        val ext = safePreferred.substringAfterLast('.', inferExtension(displayName, mimeType))
            .lowercase()
            .ifBlank { "bin" }
        val resolvedName = if (safePreferred.isNotBlank() && !safePreferred.contains("/")) {
            safePreferred
        } else {
            val prefix = if (mimeType.startsWith("image/")) "img" else "doc"
            "${prefix}_${sha.take(32)}.$ext"
        }
        val destFile = getFile(resolvedName)
        if (!destFile.exists() || destFile.length() == 0L) {
            destFile.writeBytes(bytes)
        }
        val (w, h) = if (mimeType.startsWith("image/")) getImageDimensions(resolvedName) else (0 to 0)
        return StoredNoteAttachment(
            fileName = resolvedName,
            displayName = displayName,
            mimeType = mimeType,
            sizeBytes = bytes.size.toLong(),
            sha256 = sha,
            imageWidth = w,
            imageHeight = h
        )
    }

    fun cleanupUnreferenced(referencedFileNames: Set<String>) {
        runCatching {
            attachmentDir.listFiles()?.forEach { file ->
                if (file.isFile && !file.name.startsWith(".tmp_doc_") && file.name !in referencedFileNames) {
                    file.delete()
                }
            }
        }
    }

    private fun queryDisplayName(uri: Uri): String? {
        return runCatching {
            context.contentResolver.query(uri, null, null, null, null)?.use { cursor ->
                val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                if (idx >= 0 && cursor.moveToFirst()) cursor.getString(idx) else null
            }
        }.getOrNull() ?: uri.lastPathSegment?.substringAfterLast('/')
    }

    private fun scaleDownIfNeeded(bitmap: Bitmap, maxDimension: Int): Bitmap {
        val w = bitmap.width
        val h = bitmap.height
        val longest = max(w, h)
        if (longest <= maxDimension) return bitmap
        val ratio = maxDimension.toFloat() / longest.toFloat()
        val newW = (w * ratio).toInt().coerceAtLeast(1)
        val newH = (h * ratio).toInt().coerceAtLeast(1)
        return Bitmap.createScaledBitmap(bitmap, newW, newH, true)
    }

    companion object {
        const val MAX_DOCUMENT_BYTES = 100L * 1024L * 1024L
        private val SUPPORTED_DOCUMENT_EXTENSIONS = setOf("pdf", "doc", "docx")

        fun sha256Hex(bytes: ByteArray): String {
            val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
            return digest.joinToString("") { "%02x".format(it) }
        }

        fun sha256Hex(file: File): String {
            val digest = MessageDigest.getInstance("SHA-256")
            FileInputStream(file).use { fis ->
                val buffer = ByteArray(64 * 1024)
                while (true) {
                    val read = fis.read(buffer)
                    if (read < 0) break
                    if (read > 0) digest.update(buffer, 0, read)
                }
            }
            return digest.digest().joinToString("") { "%02x".format(it) }
        }

        private fun copyFileStreaming(src: File, dst: File) {
            FileInputStream(src).use { input ->
                FileOutputStream(dst).use { output ->
                    val buffer = ByteArray(64 * 1024)
                    while (true) {
                        val read = input.read(buffer)
                        if (read < 0) break
                        if (read > 0) output.write(buffer, 0, read)
                    }
                }
            }
        }

        fun inferMimeTypeFromName(name: String): String {
            return when (name.substringAfterLast('.', "").lowercase()) {
                "pdf" -> "application/pdf"
                "docx" -> "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                "doc" -> "application/msword"
                "txt" -> "text/plain"
                "md", "markdown" -> "text/markdown"
                "csv" -> "text/csv"
                "rtf" -> "application/rtf"
                "webp" -> "image/webp"
                "png" -> "image/png"
                "jpg", "jpeg" -> "image/jpeg"
                else -> "application/octet-stream"
            }
        }

        fun inferExtension(displayName: String, mimeType: String): String {
            val fromName = displayName.substringAfterLast('.', "").lowercase().filter { it.isLetterOrDigit() }
            if (fromName.isNotBlank()) return fromName
            return when (mimeType.lowercase()) {
                "application/pdf" -> "pdf"
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document" -> "docx"
                "application/msword", "application/vnd.ms-word" -> "doc"
                "text/plain" -> "txt"
                "text/markdown", "text/x-markdown" -> "md"
                "text/csv", "text/comma-separated-values" -> "csv"
                "application/rtf", "text/rtf" -> "rtf"
                "image/webp" -> "webp"
                "image/png" -> "png"
                "image/jpeg" -> "jpg"
                else -> "bin"
            }
        }
    }
}
