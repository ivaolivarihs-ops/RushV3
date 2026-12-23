package com.rush.flashcards.data.update

import com.rush.flashcards.domain.util.RushJson
import kotlinx.serialization.Serializable
import java.io.File
import java.security.MessageDigest
import java.util.Locale

@Serializable
data class AppUpdateMetadata(
    val app: String = "RUSH",
    val packageName: String = "",
    val versionName: String = "",
    val versionCode: Long = 0L,
    val releaseDate: String = "",
    val minimumSupportedVersionCode: Long = 0L,
    val downloadUrl: String = "",
    val sha256: String = "",
    val releaseNotes: List<String> = emptyList(),
    val mandatoryUpdate: Boolean = false
)

enum class AppUpdateStatus(val title: String) {
    IDLE_UP_TO_DATE("Up to date"),
    CHECKING("Checking for updates"),
    UPDATE_AVAILABLE("Update available"),
    DOWNLOADING("Downloading update"),
    VERIFYING("Verifying update"),
    READY_TO_INSTALL("Ready to install"),
    INSTALL_INITIATED("Installation started"),
    UPDATE_INSTALLED("Update installed"),
    FAILED("Update failed")
}

enum class AppUpdateErrorKind {
    NONE,
    OFFLINE,
    SERVER_UNAVAILABLE,
    INVALID_METADATA,
    UNSUPPORTED_VERSION,
    DOWNLOAD_INTERRUPTED,
    INSUFFICIENT_STORAGE,
    CHECKSUM_MISMATCH,
    INVALID_APK,
    PACKAGE_MISMATCH,
    SIGNATURE_MISMATCH,
    INSTALL_PERMISSION_REQUIRED,
    INSTALL_CANCELLED,
    INSTALL_FAILED
}

data class AppUpdateUiState(
    val installedVersionName: String = "",
    val installedVersionCode: Long = 0L,
    val status: AppUpdateStatus = AppUpdateStatus.IDLE_UP_TO_DATE,
    val latestMetadata: AppUpdateMetadata? = null,
    val isUpdateAvailable: Boolean = false,
    val hasAvailableUpdateNotification: Boolean = false,
    val lastCheckedAtMs: Long? = null,
    val downloadedBytes: Long = 0L,
    val totalBytes: Long = -1L,
    val downloadedApkPath: String? = null,
    val errorKind: AppUpdateErrorKind = AppUpdateErrorKind.NONE,
    val errorMessage: String? = null,
    val needsUnknownSourcesPermission: Boolean = false
) {
    val downloadProgress: Float?
        get() = if (totalBytes > 0L) {
            (downloadedBytes.toDouble() / totalBytes.toDouble()).toFloat().coerceIn(0f, 1f)
        } else {
            null
        }
}

sealed interface MetadataCheckOutcome {
    data class UpToDate(val metadata: AppUpdateMetadata) : MetadataCheckOutcome
    data class UpdateAvailable(val metadata: AppUpdateMetadata) : MetadataCheckOutcome
    data class Invalid(
        val errorKind: AppUpdateErrorKind,
        val message: String,
        val metadata: AppUpdateMetadata? = null
    ) : MetadataCheckOutcome
}

object AppUpdateValidator {
    const val DEFAULT_CHECK_INTERVAL_MS: Long = 6L * 60L * 60L * 1000L
    const val DEFAULT_PERIODIC_WORKER_HOURS: Long = 12L
    const val STORAGE_BUFFER_BYTES: Long = 16L * 1024L * 1024L

    fun normalizeSha256(raw: String): String = raw.trim().lowercase(Locale.US)

    fun isValidSha256Hex(raw: String): Boolean {
        val clean = normalizeSha256(raw)
        return clean.length == 64 && clean.all { it in '0'..'9' || it in 'a'..'f' }
    }

    fun isValidHttpsUrl(rawUrl: String): Boolean {
        val trimmed = rawUrl.trim()
        if (!trimmed.startsWith("https://", ignoreCase = true)) return false
        val afterScheme = trimmed.substring(8)
        val host = afterScheme.substringBefore('/').substringBefore('?').substringBefore('#')
        return host.isNotBlank() && host.contains('.') && !host.contains(' ')
    }

    fun parseAndValidateMetadata(
        rawJson: String,
        expectedPackageName: String,
        installedVersionCode: Long
    ): MetadataCheckOutcome {
        if (rawJson.isBlank()) {
            return MetadataCheckOutcome.Invalid(
                errorKind = AppUpdateErrorKind.INVALID_METADATA,
                message = "Update metadata response was empty."
            )
        }
        val parsed = runCatching {
            RushJson.ignoreUnknown.decodeFromString<AppUpdateMetadata>(rawJson)
        }.getOrElse {
            return MetadataCheckOutcome.Invalid(
                errorKind = AppUpdateErrorKind.INVALID_METADATA,
                message = "Update metadata JSON is malformed."
            )
        }

        if (parsed.packageName.isBlank() || parsed.packageName != expectedPackageName) {
            return MetadataCheckOutcome.Invalid(
                errorKind = AppUpdateErrorKind.PACKAGE_MISMATCH,
                message = "Update metadata package (${parsed.packageName.ifBlank { "missing" }}) does not match $expectedPackageName.",
                metadata = parsed
            )
        }

        if (parsed.versionName.isBlank() || parsed.versionCode <= 0L) {
            return MetadataCheckOutcome.Invalid(
                errorKind = AppUpdateErrorKind.INVALID_METADATA,
                message = "Update metadata is missing a valid version name or version code.",
                metadata = parsed
            )
        }

        if (!isValidHttpsUrl(parsed.downloadUrl)) {
            return MetadataCheckOutcome.Invalid(
                errorKind = AppUpdateErrorKind.INVALID_METADATA,
                message = "Update download URL must be a valid HTTPS link.",
                metadata = parsed
            )
        }

        val cleanSha = normalizeSha256(parsed.sha256)
        if (!isValidSha256Hex(cleanSha)) {
            return MetadataCheckOutcome.Invalid(
                errorKind = AppUpdateErrorKind.INVALID_METADATA,
                message = "Update metadata is missing a valid SHA-256 checksum.",
                metadata = parsed
            )
        }

        val normalized = parsed.copy(
            downloadUrl = parsed.downloadUrl.trim(),
            sha256 = cleanSha,
            releaseNotes = parsed.releaseNotes.map { it.trim() }.filter { it.isNotEmpty() }
        )

        if (normalized.versionCode <= installedVersionCode) {
            return MetadataCheckOutcome.UpToDate(normalized)
        }

        if (
            normalized.minimumSupportedVersionCode > 0L &&
            installedVersionCode < normalized.minimumSupportedVersionCode
        ) {
            return MetadataCheckOutcome.Invalid(
                errorKind = AppUpdateErrorKind.UNSUPPORTED_VERSION,
                message = "Version ${normalized.versionName} requires build ${normalized.minimumSupportedVersionCode} or newer. Back up your decks via Google Drive or .rush export before upgrading.",
                metadata = normalized
            )
        }

        return MetadataCheckOutcome.UpdateAvailable(normalized)
    }

    fun sha256Hex(bytes: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
        return digest.joinToString("") { "%02x".format(Locale.US, it) }
    }

    fun computeFileSha256(file: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
        file.inputStream().use { input ->
            while (true) {
                val read = input.read(buffer)
                if (read <= 0) break
                md.update(buffer, 0, read)
            }
        }
        return md.digest().joinToString("") { "%02x".format(Locale.US, it) }
    }

    fun verifyFileSha256(file: File, expectedSha256: String): Boolean {
        if (!file.exists() || !file.isFile || file.length() <= 0L) return false
        val cleanExpected = normalizeSha256(expectedSha256)
        if (!isValidSha256Hex(cleanExpected)) return false
        val actual = runCatching { computeFileSha256(file) }.getOrNull() ?: return false
        return actual.equals(cleanExpected, ignoreCase = true)
    }

    fun doSigningCertificatesMatch(
        installedCertDigests: Set<String>,
        candidateCertDigests: Set<String>
    ): Boolean {
        if (installedCertDigests.isEmpty() || candidateCertDigests.isEmpty()) return false
        val normInstalled = installedCertDigests.map { normalizeSha256(it) }.toSet()
        val normCandidate = candidateCertDigests.map { normalizeSha256(it) }.toSet()
        return normInstalled == normCandidate
    }

    fun isAutoCheckCooldownElapsed(
        lastCheckedAtMs: Long?,
        nowMs: Long,
        cooldownMs: Long = DEFAULT_CHECK_INTERVAL_MS
    ): Boolean {
        if (lastCheckedAtMs == null || lastCheckedAtMs <= 0L) return true
        return (nowMs - lastCheckedAtMs) >= cooldownMs
    }

    fun evaluatePostInstallCompleted(
        installedVersionCode: Long,
        pendingTargetVersionCode: Long?
    ): Boolean {
        return pendingTargetVersionCode != null &&
            pendingTargetVersionCode > 0L &&
            installedVersionCode >= pendingTargetVersionCode
    }
}
