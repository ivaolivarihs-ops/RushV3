package com.rush.flashcards.data.update

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.StatFs
import android.provider.Settings
import androidx.core.content.FileProvider
import androidx.core.content.pm.PackageInfoCompat
import com.rush.flashcards.BuildConfig
import com.rush.flashcards.domain.util.RushJson
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okhttp3.CacheControl
import okhttp3.Dns
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.Inet4Address
import java.net.InetAddress
import java.util.concurrent.TimeUnit

sealed interface AppUpdateInstallLaunch {
    data class Ready(val intent: Intent) : AppUpdateInstallLaunch
    data class NeedsPermission(val settingsIntent: Intent, val message: String) : AppUpdateInstallLaunch
    data class Failed(val message: String) : AppUpdateInstallLaunch
}

class AppUpdateManager(
    private val context: Context,
    private val metadataUrl: String = BuildConfig.UPDATE_METADATA_URL,
    private val expectedPackageName: String = context.packageName,
    private val installedVersionName: String = BuildConfig.VERSION_NAME,
    private val installedVersionCode: Long = BuildConfig.VERSION_CODE.toLong(),
    private val client: OkHttpClient = defaultOkHttpClient()
) {
    companion object {
        private const val PREFS_NAME = "rush_app_updater"
        private const val KEY_LAST_CHECKED_AT = "last_checked_at_ms"
        private const val KEY_CACHED_METADATA_JSON = "cached_metadata_json"
        private const val KEY_PENDING_INSTALL_VERSION_CODE = "pending_install_version_code"
        private const val KEY_DOWNLOADED_APK_PATH = "downloaded_apk_path"
        private const val KEY_DOWNLOADED_APK_VERSION_CODE = "downloaded_apk_version_code"
        private const val KEY_DOWNLOADED_APK_SHA256 = "downloaded_apk_sha256"
        private const val UPDATES_SUBDIR = "updates"

        private fun defaultOkHttpClient(): OkHttpClient = OkHttpClient.Builder()
            .dns(object : Dns {
                override fun lookup(hostname: String): List<InetAddress> =
                    Dns.SYSTEM.lookup(hostname).sortedBy { if (it is Inet4Address) 0 else 1 }
            })
            .connectTimeout(20, TimeUnit.SECONDS)
            .readTimeout(45, TimeUnit.SECONDS)
            .callTimeout(10, TimeUnit.MINUTES)
            .retryOnConnectionFailure(true)
            .followRedirects(true)
            .followSslRedirects(true)
            .build()
    }

    private val prefs: SharedPreferences =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    private val updatesDir: File = File(context.filesDir, UPDATES_SUBDIR).apply { mkdirs() }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val operationMutex = Mutex()

    private val _state = MutableStateFlow(buildInitialState())
    val state: StateFlow<AppUpdateUiState> = _state.asStateFlow()

    private fun buildInitialState(): AppUpdateUiState {
        val lastChecked = prefs.getLong(KEY_LAST_CHECKED_AT, 0L).takeIf { it > 0L }
        val pendingTarget = prefs.getLong(KEY_PENDING_INSTALL_VERSION_CODE, 0L).takeIf { it > 0L }
        val needsPerm = !canInstallUnknownApps()

        if (AppUpdateValidator.evaluatePostInstallCompleted(installedVersionCode, pendingTarget)) {
            clearCachedDownloadsAndPending()
            return AppUpdateUiState(
                installedVersionName = installedVersionName,
                installedVersionCode = installedVersionCode,
                status = AppUpdateStatus.UPDATE_INSTALLED,
                isUpdateAvailable = false,
                hasAvailableUpdateNotification = false,
                lastCheckedAtMs = lastChecked,
                needsUnknownSourcesPermission = needsPerm
            )
        }

        val cachedJson = prefs.getString(KEY_CACHED_METADATA_JSON, null)
        if (!cachedJson.isNullOrBlank()) {
            val outcome = AppUpdateValidator.parseAndValidateMetadata(
                rawJson = cachedJson,
                expectedPackageName = expectedPackageName,
                installedVersionCode = installedVersionCode
            )
            if (outcome is MetadataCheckOutcome.UpdateAvailable) {
                val meta = outcome.metadata
                val cachedApk = findCachedVerifiedApk(meta)
                if (cachedApk != null) {
                    return AppUpdateUiState(
                        installedVersionName = installedVersionName,
                        installedVersionCode = installedVersionCode,
                        status = AppUpdateStatus.READY_TO_INSTALL,
                        latestMetadata = meta,
                        isUpdateAvailable = true,
                        hasAvailableUpdateNotification = true,
                        lastCheckedAtMs = lastChecked,
                        downloadedBytes = cachedApk.length(),
                        totalBytes = cachedApk.length(),
                        downloadedApkPath = cachedApk.absolutePath,
                        needsUnknownSourcesPermission = needsPerm
                    )
                }
                return AppUpdateUiState(
                    installedVersionName = installedVersionName,
                    installedVersionCode = installedVersionCode,
                    status = AppUpdateStatus.UPDATE_AVAILABLE,
                    latestMetadata = meta,
                    isUpdateAvailable = true,
                    hasAvailableUpdateNotification = true,
                    lastCheckedAtMs = lastChecked,
                    needsUnknownSourcesPermission = needsPerm
                )
            }
        }

        return AppUpdateUiState(
            installedVersionName = installedVersionName,
            installedVersionCode = installedVersionCode,
            status = AppUpdateStatus.IDLE_UP_TO_DATE,
            isUpdateAvailable = false,
            hasAvailableUpdateNotification = false,
            lastCheckedAtMs = lastChecked,
            needsUnknownSourcesPermission = needsPerm
        )
    }

    suspend fun checkForUpdates(force: Boolean = false): AppUpdateUiState {
        return withContext(Dispatchers.IO) {
            val currentStatus = _state.value.status
            if (currentStatus == AppUpdateStatus.DOWNLOADING || currentStatus == AppUpdateStatus.VERIFYING) {
                return@withContext _state.value
            }

            operationMutex.withLock {
                val now = System.currentTimeMillis()
                val lastChecked = prefs.getLong(KEY_LAST_CHECKED_AT, 0L).takeIf { it > 0L }
                if (!force && !AppUpdateValidator.isAutoCheckCooldownElapsed(lastChecked, now)) {
                    return@withLock _state.value
                }

                if (!AppUpdateValidator.isValidHttpsUrl(metadataUrl)) {
                    if (force) {
                        _state.update {
                            it.copy(
                                status = AppUpdateStatus.FAILED,
                                errorKind = AppUpdateErrorKind.INVALID_METADATA,
                                errorMessage = "Configured update URL is invalid (HTTPS required)."
                            )
                        }
                    }
                    return@withLock _state.value
                }

                if (!isOnline()) {
                    if (force) {
                        _state.update {
                            it.copy(
                                status = AppUpdateStatus.FAILED,
                                errorKind = AppUpdateErrorKind.OFFLINE,
                                errorMessage = "You're offline. Connect to the internet and try checking again."
                            )
                        }
                    }
                    return@withLock _state.value
                }

                val previousState = _state.value
                if (force) {
                    _state.update {
                        it.copy(
                            status = AppUpdateStatus.CHECKING,
                            errorKind = AppUpdateErrorKind.NONE,
                            errorMessage = null,
                            needsUnknownSourcesPermission = !canInstallUnknownApps()
                        )
                    }
                }

                val metadataClient = client.newBuilder()
                    .connectTimeout(12, TimeUnit.SECONDS)
                    .readTimeout(15, TimeUnit.SECONDS)
                    .callTimeout(25, TimeUnit.SECONDS)
                    .build()

                val endpoints = buildList {
                    add(metadataUrl to "application/json")
                    val repoSlug = BuildConfig.UPDATES_REPO_SLUG.trim('/')
                    if (repoSlug.isNotEmpty() && metadataUrl == BuildConfig.UPDATE_METADATA_URL) {
                        add("https://github.com/$repoSlug/releases/latest/download/update.json" to "application/json")
                        add("https://api.github.com/repos/$repoSlug/contents/update.json" to "application/vnd.github.raw+json")
                    }
                }

                var fetchedBody: String? = null
                var lastHttpCode: Int? = null
                var lastIoError: IOException? = null

                for ((endpointUrl, acceptHeader) in endpoints) {
                    val request = Request.Builder()
                        .url(endpointUrl)
                        .cacheControl(CacheControl.FORCE_NETWORK)
                        .header("Accept", acceptHeader)
                        .header("User-Agent", "RUSH-Android/$installedVersionName ($installedVersionCode)")
                        .get()
                        .build()
                    try {
                        metadataClient.newCall(request).execute().use { response ->
                            if (response.isSuccessful) {
                                val candidate = response.body?.string().orEmpty()
                                if (candidate.isNotBlank()) {
                                    fetchedBody = candidate
                                }
                            } else {
                                lastHttpCode = response.code
                            }
                        }
                    } catch (e: IOException) {
                        lastIoError = e
                    }
                    if (fetchedBody != null) break
                }

                if (fetchedBody == null) {
                    if (force) {
                        val msg = when {
                            lastHttpCode == 404 ->
                                "No published RUSH release found yet (HTTP 404). Create ${BuildConfig.UPDATES_REPO_SLUG} and run the release workflow to publish update.json."
                            lastHttpCode != null ->
                                "Update server returned HTTP $lastHttpCode. Please try again later."
                            else ->
                                "Could not reach GitHub update server: ${lastIoError?.localizedMessage ?: "connection timed out"}."
                        }
                        _state.update {
                            it.copy(
                                status = if (it.isUpdateAvailable) AppUpdateStatus.UPDATE_AVAILABLE else AppUpdateStatus.FAILED,
                                errorKind = AppUpdateErrorKind.SERVER_UNAVAILABLE,
                                errorMessage = msg
                            )
                        }
                    } else {
                        _state.update { previousState }
                    }
                    return@withLock _state.value
                }

                val responseBody = fetchedBody.orEmpty()

                when (
                    val outcome = AppUpdateValidator.parseAndValidateMetadata(
                        rawJson = responseBody,
                        expectedPackageName = expectedPackageName,
                        installedVersionCode = installedVersionCode
                    )
                ) {
                    is MetadataCheckOutcome.Invalid -> {
                        _state.update {
                            it.copy(
                                status = AppUpdateStatus.FAILED,
                                latestMetadata = outcome.metadata ?: it.latestMetadata,
                                errorKind = outcome.errorKind,
                                errorMessage = outcome.message
                            )
                        }
                    }

                    is MetadataCheckOutcome.UpToDate -> {
                        prefs.edit()
                            .putLong(KEY_LAST_CHECKED_AT, now)
                            .remove(KEY_CACHED_METADATA_JSON)
                            .remove(KEY_PENDING_INSTALL_VERSION_CODE)
                            .apply()
                        clearAllApkFiles()
                        _state.update {
                            it.copy(
                                status = if (it.status == AppUpdateStatus.UPDATE_INSTALLED) {
                                    AppUpdateStatus.UPDATE_INSTALLED
                                } else {
                                    AppUpdateStatus.IDLE_UP_TO_DATE
                                },
                                latestMetadata = outcome.metadata,
                                isUpdateAvailable = false,
                                hasAvailableUpdateNotification = false,
                                lastCheckedAtMs = now,
                                downloadedBytes = 0L,
                                totalBytes = -1L,
                                downloadedApkPath = null,
                                errorKind = AppUpdateErrorKind.NONE,
                                errorMessage = null,
                                needsUnknownSourcesPermission = !canInstallUnknownApps()
                            )
                        }
                    }

                    is MetadataCheckOutcome.UpdateAvailable -> {
                        val meta = outcome.metadata
                        prefs.edit()
                            .putLong(KEY_LAST_CHECKED_AT, now)
                            .putString(KEY_CACHED_METADATA_JSON, RushJson.defaults.encodeToString(AppUpdateMetadata.serializer(), meta))
                            .apply()

                        val cachedApk = findCachedVerifiedApk(meta)
                        if (cachedApk != null) {
                            _state.update {
                                it.copy(
                                    status = AppUpdateStatus.READY_TO_INSTALL,
                                    latestMetadata = meta,
                                    isUpdateAvailable = true,
                                    hasAvailableUpdateNotification = true,
                                    lastCheckedAtMs = now,
                                    downloadedBytes = cachedApk.length(),
                                    totalBytes = cachedApk.length(),
                                    downloadedApkPath = cachedApk.absolutePath,
                                    errorKind = AppUpdateErrorKind.NONE,
                                    errorMessage = null,
                                    needsUnknownSourcesPermission = !canInstallUnknownApps()
                                )
                            }
                        } else {
                            clearStaleApkFilesExcept(targetApkFileFor(meta).name)
                            _state.update {
                                it.copy(
                                    status = AppUpdateStatus.UPDATE_AVAILABLE,
                                    latestMetadata = meta,
                                    isUpdateAvailable = true,
                                    hasAvailableUpdateNotification = true,
                                    lastCheckedAtMs = now,
                                    downloadedBytes = 0L,
                                    totalBytes = -1L,
                                    downloadedApkPath = null,
                                    errorKind = AppUpdateErrorKind.NONE,
                                    errorMessage = null,
                                    needsUnknownSourcesPermission = !canInstallUnknownApps()
                                )
                            }
                        }
                    }
                }
                _state.value
            }
        }
    }

    fun startDownloadUpdate() {
        val current = _state.value
        if (current.status == AppUpdateStatus.DOWNLOADING || current.status == AppUpdateStatus.VERIFYING) {
            return
        }
        val metadata = current.latestMetadata ?: return
        if (metadata.versionCode <= installedVersionCode) {
            _state.update {
                it.copy(
                    status = AppUpdateStatus.IDLE_UP_TO_DATE,
                    isUpdateAvailable = false,
                    hasAvailableUpdateNotification = false
                )
            }
            return
        }

        scope.launch {
            operationMutex.withLock {
                downloadAndVerifyInternal(metadata)
            }
        }
    }

    private fun downloadAndVerifyInternal(metadata: AppUpdateMetadata) {
        if (!AppUpdateValidator.isValidHttpsUrl(metadata.downloadUrl) ||
            !AppUpdateValidator.isValidSha256Hex(metadata.sha256) ||
            metadata.packageName != expectedPackageName
        ) {
            _state.update {
                it.copy(
                    status = AppUpdateStatus.FAILED,
                    errorKind = AppUpdateErrorKind.INVALID_METADATA,
                    errorMessage = "Update metadata failed security validation."
                )
            }
            return
        }

        val finalApk = targetApkFileFor(metadata)
        // Reuse already-downloaded APK if checksum & package checks still pass
        if (AppUpdateValidator.verifyFileSha256(finalApk, metadata.sha256)) {
            _state.update {
                it.copy(
                    status = AppUpdateStatus.VERIFYING,
                    downloadedBytes = finalApk.length(),
                    totalBytes = finalApk.length(),
                    errorKind = AppUpdateErrorKind.NONE,
                    errorMessage = null
                )
            }
            if (verifyDownloadedApk(finalApk, metadata)) {
                saveVerifiedDownloadPrefs(finalApk, metadata)
                _state.update {
                    it.copy(
                        status = AppUpdateStatus.READY_TO_INSTALL,
                        downloadedApkPath = finalApk.absolutePath,
                        downloadedBytes = finalApk.length(),
                        totalBytes = finalApk.length(),
                        errorKind = AppUpdateErrorKind.NONE,
                        errorMessage = null,
                        needsUnknownSourcesPermission = !canInstallUnknownApps()
                    )
                }
                return
            }
        }

        if (!isOnline()) {
            _state.update {
                it.copy(
                    status = AppUpdateStatus.FAILED,
                    errorKind = AppUpdateErrorKind.OFFLINE,
                    errorMessage = "You're offline. Connect to the internet to download RUSH v${metadata.versionName}."
                )
            }
            return
        }

        clearStaleApkFilesExcept(finalApk.name)
        val tempFile = File(updatesDir, "${finalApk.name}.part")
        runCatching { tempFile.delete() }

        _state.update {
            it.copy(
                status = AppUpdateStatus.DOWNLOADING,
                downloadedBytes = 0L,
                totalBytes = -1L,
                downloadedApkPath = null,
                errorKind = AppUpdateErrorKind.NONE,
                errorMessage = null
            )
        }

        val request = Request.Builder()
            .url(metadata.downloadUrl)
            .header("User-Agent", "RUSH-Android/$installedVersionName ($installedVersionCode)")
            .get()
            .build()

        try {
            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) {
                    _state.update {
                        it.copy(
                            status = AppUpdateStatus.FAILED,
                            errorKind = AppUpdateErrorKind.SERVER_UNAVAILABLE,
                            errorMessage = "Failed to download APK (HTTP ${response.code})."
                        )
                    }
                    return
                }

                val body = response.body
                if (body == null) {
                    _state.update {
                        it.copy(
                            status = AppUpdateStatus.FAILED,
                            errorKind = AppUpdateErrorKind.DOWNLOAD_INTERRUPTED,
                            errorMessage = "Update download returned an empty file."
                        )
                    }
                    return
                }

                val totalBytes = body.contentLength()
                val availableBytes = runCatching {
                    StatFs(updatesDir.absolutePath).availableBytes
                }.getOrDefault(Long.MAX_VALUE)

                val requiredBytes = if (totalBytes > 0L) {
                    totalBytes + AppUpdateValidator.STORAGE_BUFFER_BYTES
                } else {
                    40L * 1024L * 1024L
                }
                if (availableBytes < requiredBytes) {
                    _state.update {
                        it.copy(
                            status = AppUpdateStatus.FAILED,
                            errorKind = AppUpdateErrorKind.INSUFFICIENT_STORAGE,
                            errorMessage = "Not enough free storage space to download RUSH v${metadata.versionName}."
                        )
                    }
                    return
                }

                var downloaded = 0L
                var lastEmitMs = 0L
                val buffer = ByteArray(16 * 1024)
                body.byteStream().use { input ->
                    FileOutputStream(tempFile).use { output ->
                        while (true) {
                            val read = input.read(buffer)
                            if (read == -1) break
                            output.write(buffer, 0, read)
                            downloaded += read
                            val now = System.currentTimeMillis()
                            if (now - lastEmitMs >= 150L || (totalBytes > 0L && downloaded >= totalBytes)) {
                                lastEmitMs = now
                                _state.update {
                                    it.copy(
                                        status = AppUpdateStatus.DOWNLOADING,
                                        downloadedBytes = downloaded,
                                        totalBytes = totalBytes
                                    )
                                }
                            }
                        }
                        output.fd.sync()
                    }
                }

                if (totalBytes > 0L && downloaded != totalBytes) {
                    runCatching { tempFile.delete() }
                    _state.update {
                        it.copy(
                            status = AppUpdateStatus.FAILED,
                            errorKind = AppUpdateErrorKind.DOWNLOAD_INTERRUPTED,
                            errorMessage = "Download ended unexpectedly before completion. Please try again."
                        )
                    }
                    return
                }

                if (finalApk.exists()) {
                    runCatching { finalApk.delete() }
                }
                if (!tempFile.renameTo(finalApk)) {
                    tempFile.copyTo(finalApk, overwrite = true)
                    runCatching { tempFile.delete() }
                }
            }
        } catch (e: IOException) {
            runCatching { tempFile.delete() }
            val storageIssue = e.message?.contains("ENOSPC", ignoreCase = true) == true ||
                e.message?.contains("No space", ignoreCase = true) == true
            _state.update {
                it.copy(
                    status = AppUpdateStatus.FAILED,
                    errorKind = if (storageIssue) AppUpdateErrorKind.INSUFFICIENT_STORAGE else AppUpdateErrorKind.DOWNLOAD_INTERRUPTED,
                    errorMessage = if (storageIssue) {
                        "Not enough storage space to finish downloading the update."
                    } else {
                        "Download interrupted: ${e.localizedMessage ?: "connection lost"}."
                    }
                )
            }
            return
        }

        _state.update {
            it.copy(
                status = AppUpdateStatus.VERIFYING,
                downloadedBytes = finalApk.length(),
                totalBytes = finalApk.length()
            )
        }

        if (verifyDownloadedApk(finalApk, metadata)) {
            saveVerifiedDownloadPrefs(finalApk, metadata)
            _state.update {
                it.copy(
                    status = AppUpdateStatus.READY_TO_INSTALL,
                    downloadedApkPath = finalApk.absolutePath,
                    downloadedBytes = finalApk.length(),
                    totalBytes = finalApk.length(),
                    errorKind = AppUpdateErrorKind.NONE,
                    errorMessage = null,
                    needsUnknownSourcesPermission = !canInstallUnknownApps()
                )
            }
        }
    }

    private fun verifyDownloadedApk(apkFile: File, metadata: AppUpdateMetadata): Boolean {
        if (!AppUpdateValidator.verifyFileSha256(apkFile, metadata.sha256)) {
            runCatching { apkFile.delete() }
            clearCachedDownloadPrefs()
            _state.update {
                it.copy(
                    status = AppUpdateStatus.FAILED,
                    downloadedApkPath = null,
                    errorKind = AppUpdateErrorKind.CHECKSUM_MISMATCH,
                    errorMessage = "Downloaded APK failed SHA-256 verification and was removed."
                )
            }
            return false
        }

        val pm = context.packageManager
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            PackageManager.GET_SIGNING_CERTIFICATES or PackageManager.GET_SIGNATURES
        } else {
            PackageManager.GET_SIGNATURES
        }

        @Suppress("DEPRECATION")
        val archiveInfo = runCatching {
            pm.getPackageArchiveInfo(apkFile.absolutePath, flags)
        }.getOrNull()

        if (archiveInfo == null) {
            runCatching { apkFile.delete() }
            clearCachedDownloadPrefs()
            _state.update {
                it.copy(
                    status = AppUpdateStatus.FAILED,
                    downloadedApkPath = null,
                    errorKind = AppUpdateErrorKind.INVALID_APK,
                    errorMessage = "Downloaded file is not a valid Android APK package."
                )
            }
            return false
        }

        if (archiveInfo.packageName != expectedPackageName) {
            runCatching { apkFile.delete() }
            clearCachedDownloadPrefs()
            _state.update {
                it.copy(
                    status = AppUpdateStatus.FAILED,
                    downloadedApkPath = null,
                    errorKind = AppUpdateErrorKind.PACKAGE_MISMATCH,
                    errorMessage = "APK package ID (${archiveInfo.packageName}) does not match $expectedPackageName."
                )
            }
            return false
        }

        val archiveVersionCode = PackageInfoCompat.getLongVersionCode(archiveInfo)
        if (archiveVersionCode <= installedVersionCode || archiveVersionCode != metadata.versionCode) {
            runCatching { apkFile.delete() }
            clearCachedDownloadPrefs()
            _state.update {
                it.copy(
                    status = AppUpdateStatus.FAILED,
                    downloadedApkPath = null,
                    errorKind = AppUpdateErrorKind.INVALID_APK,
                    errorMessage = "APK version code ($archiveVersionCode) does not match expected update (${metadata.versionCode})."
                )
            }
            return false
        }

        @Suppress("DEPRECATION")
        val installedInfo = runCatching {
            pm.getPackageInfo(expectedPackageName, flags)
        }.getOrNull()

        val installedCerts = installedInfo?.let { extractSigningCertDigests(it) }.orEmpty()
        val candidateCerts = extractSigningCertDigests(archiveInfo)
        if (!AppUpdateValidator.doSigningCertificatesMatch(installedCerts, candidateCerts)) {
            runCatching { apkFile.delete() }
            clearCachedDownloadPrefs()
            _state.update {
                it.copy(
                    status = AppUpdateStatus.FAILED,
                    downloadedApkPath = null,
                    errorKind = AppUpdateErrorKind.SIGNATURE_MISMATCH,
                    errorMessage = "APK signing certificate does not match the installed RUSH app. Update blocked for safety."
                )
            }
            return false
        }

        return true
    }

    @Suppress("DEPRECATION")
    private fun extractSigningCertDigests(packageInfo: PackageInfo): Set<String> {
        val signers = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val signingInfo = packageInfo.signingInfo
            if (signingInfo != null) {
                if (signingInfo.hasMultipleSigners()) {
                    signingInfo.apkContentsSigners
                } else {
                    signingInfo.signingCertificateHistory
                }
            } else {
                packageInfo.signatures
            }
        } else {
            packageInfo.signatures
        }
        if (signers == null || signers.isEmpty()) return emptySet()
        return signers.map { sig -> AppUpdateValidator.sha256Hex(sig.toByteArray()) }.toSet()
    }

    fun prepareInstallIntent(): AppUpdateInstallLaunch {
        val current = _state.value
        val meta = current.latestMetadata
            ?: return AppUpdateInstallLaunch.Failed("No update metadata loaded.")
        val apkPath = current.downloadedApkPath ?: targetApkFileFor(meta).absolutePath
        val apkFile = File(apkPath)

        if (!AppUpdateValidator.verifyFileSha256(apkFile, meta.sha256) || !verifyDownloadedApk(apkFile, meta)) {
            return AppUpdateInstallLaunch.Failed(
                _state.value.errorMessage ?: "Downloaded APK must be re-downloaded before installing."
            )
        }

        if (!canInstallUnknownApps()) {
            val msg = "Allow RUSH to install app updates in Android settings, then tap Install Update again."
            _state.update {
                it.copy(
                    status = AppUpdateStatus.READY_TO_INSTALL,
                    needsUnknownSourcesPermission = true,
                    errorKind = AppUpdateErrorKind.INSTALL_PERMISSION_REQUIRED,
                    errorMessage = msg
                )
            }
            return AppUpdateInstallLaunch.NeedsPermission(
                settingsIntent = createUnknownSourcesSettingsIntent(),
                message = msg
            )
        }

        val apkUri = runCatching {
            FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", apkFile)
        }.getOrElse { e ->
            val msg = "Unable to expose update APK to installer: ${e.localizedMessage ?: "FileProvider error"}."
            _state.update {
                it.copy(
                    status = AppUpdateStatus.FAILED,
                    errorKind = AppUpdateErrorKind.INSTALL_FAILED,
                    errorMessage = msg
                )
            }
            return AppUpdateInstallLaunch.Failed(msg)
        }

        prefs.edit()
            .putLong(KEY_PENDING_INSTALL_VERSION_CODE, meta.versionCode)
            .apply()

        @Suppress("DEPRECATION")
        val installIntent = Intent(Intent.ACTION_INSTALL_PACKAGE).apply {
            setDataAndType(apkUri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            putExtra(Intent.EXTRA_NOT_UNKNOWN_SOURCE, true)
            putExtra(Intent.EXTRA_RETURN_RESULT, true)
        }

        val resolvedIntent = if (installIntent.resolveActivity(context.packageManager) != null) {
            installIntent
        } else {
            Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(apkUri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
        }

        _state.update {
            it.copy(
                status = AppUpdateStatus.INSTALL_INITIATED,
                needsUnknownSourcesPermission = false,
                errorKind = AppUpdateErrorKind.NONE,
                errorMessage = null
            )
        }
        return AppUpdateInstallLaunch.Ready(resolvedIntent)
    }

    fun onInstallerResult(resultCode: Int) {
        val hasPerm = canInstallUnknownApps()
        val currentVersionNow = readLiveInstalledVersionCode()
        val pendingTarget = prefs.getLong(KEY_PENDING_INSTALL_VERSION_CODE, 0L).takeIf { it > 0L }

        if (AppUpdateValidator.evaluatePostInstallCompleted(currentVersionNow, pendingTarget)) {
            clearCachedDownloadsAndPending()
            _state.update {
                it.copy(
                    installedVersionCode = currentVersionNow,
                    status = AppUpdateStatus.UPDATE_INSTALLED,
                    isUpdateAvailable = false,
                    hasAvailableUpdateNotification = false,
                    downloadedApkPath = null,
                    errorKind = AppUpdateErrorKind.NONE,
                    errorMessage = null,
                    needsUnknownSourcesPermission = !hasPerm
                )
            }
            return
        }

        when (resultCode) {
            Activity.RESULT_OK -> {
                _state.update {
                    it.copy(
                        status = AppUpdateStatus.INSTALL_INITIATED,
                        needsUnknownSourcesPermission = !hasPerm,
                        errorKind = AppUpdateErrorKind.NONE,
                        errorMessage = null
                    )
                }
            }
            Activity.RESULT_CANCELED -> {
                _state.update {
                    it.copy(
                        status = AppUpdateStatus.READY_TO_INSTALL,
                        needsUnknownSourcesPermission = !hasPerm,
                        errorKind = AppUpdateErrorKind.INSTALL_CANCELLED,
                        errorMessage = "Installation was cancelled. Your verified update is still ready when you want to install."
                    )
                }
            }
            else -> {
                _state.update {
                    it.copy(
                        status = AppUpdateStatus.FAILED,
                        needsUnknownSourcesPermission = !hasPerm,
                        errorKind = AppUpdateErrorKind.INSTALL_FAILED,
                        errorMessage = "Android package installer could not finish updating RUSH. Tap Install Update to retry."
                    )
                }
            }
        }
    }

    fun onAppResumed() {
        val hasPerm = canInstallUnknownApps()
        val liveVersionCode = readLiveInstalledVersionCode()
        val pendingTarget = prefs.getLong(KEY_PENDING_INSTALL_VERSION_CODE, 0L).takeIf { it > 0L }

        if (AppUpdateValidator.evaluatePostInstallCompleted(liveVersionCode, pendingTarget)) {
            clearCachedDownloadsAndPending()
            _state.update {
                it.copy(
                    installedVersionCode = liveVersionCode,
                    status = AppUpdateStatus.UPDATE_INSTALLED,
                    isUpdateAvailable = false,
                    hasAvailableUpdateNotification = false,
                    downloadedApkPath = null,
                    errorKind = AppUpdateErrorKind.NONE,
                    errorMessage = null,
                    needsUnknownSourcesPermission = !hasPerm
                )
            }
            return
        }

        _state.update { state ->
            val clearPermError = hasPerm && state.errorKind == AppUpdateErrorKind.INSTALL_PERMISSION_REQUIRED
            state.copy(
                needsUnknownSourcesPermission = !hasPerm,
                errorKind = if (clearPermError) AppUpdateErrorKind.NONE else state.errorKind,
                errorMessage = if (clearPermError) null else state.errorMessage
            )
        }
    }

    fun clearError() {
        _state.update { state ->
            val restoredStatus = when {
                state.status != AppUpdateStatus.FAILED -> state.status
                state.downloadedApkPath != null && File(state.downloadedApkPath).exists() -> AppUpdateStatus.READY_TO_INSTALL
                state.isUpdateAvailable -> AppUpdateStatus.UPDATE_AVAILABLE
                else -> AppUpdateStatus.IDLE_UP_TO_DATE
            }
            state.copy(
                status = restoredStatus,
                errorKind = AppUpdateErrorKind.NONE,
                errorMessage = null
            )
        }
    }

    fun createUnknownSourcesSettingsIntent(): Intent {
        return Intent(
            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
            Uri.parse("package:${context.packageName}")
        )
    }

    fun canInstallUnknownApps(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            runCatching { context.packageManager.canRequestPackageInstalls() }.getOrDefault(false)
        } else {
            true
        }
    }

    private fun readLiveInstalledVersionCode(): Long {
        val info = runCatching {
            @Suppress("DEPRECATION")
            context.packageManager.getPackageInfo(expectedPackageName, 0)
        }.getOrNull() ?: return installedVersionCode
        return PackageInfoCompat.getLongVersionCode(info)
    }

    private fun findCachedVerifiedApk(metadata: AppUpdateMetadata): File? {
        val savedPath = prefs.getString(KEY_DOWNLOADED_APK_PATH, null)
        val savedCode = prefs.getLong(KEY_DOWNLOADED_APK_VERSION_CODE, 0L)
        val savedSha = prefs.getString(KEY_DOWNLOADED_APK_SHA256, null)
        val candidate = when {
            !savedPath.isNullOrBlank() && savedCode == metadata.versionCode && savedSha == metadata.sha256 -> File(savedPath)
            else -> targetApkFileFor(metadata)
        }
        return if (AppUpdateValidator.verifyFileSha256(candidate, metadata.sha256)) {
            candidate
        } else {
            null
        }
    }

    private fun targetApkFileFor(metadata: AppUpdateMetadata): File {
        val safeVersion = metadata.versionName.replace(Regex("[^A-Za-z0-9._-]"), "_")
        return File(updatesDir, "RUSH-v${safeVersion}-b${metadata.versionCode}.apk")
    }

    private fun saveVerifiedDownloadPrefs(apkFile: File, metadata: AppUpdateMetadata) {
        prefs.edit()
            .putString(KEY_DOWNLOADED_APK_PATH, apkFile.absolutePath)
            .putLong(KEY_DOWNLOADED_APK_VERSION_CODE, metadata.versionCode)
            .putString(KEY_DOWNLOADED_APK_SHA256, metadata.sha256)
            .apply()
    }

    private fun clearCachedDownloadPrefs() {
        prefs.edit()
            .remove(KEY_DOWNLOADED_APK_PATH)
            .remove(KEY_DOWNLOADED_APK_VERSION_CODE)
            .remove(KEY_DOWNLOADED_APK_SHA256)
            .apply()
    }

    private fun clearCachedDownloadsAndPending() {
        prefs.edit()
            .remove(KEY_CACHED_METADATA_JSON)
            .remove(KEY_PENDING_INSTALL_VERSION_CODE)
            .remove(KEY_DOWNLOADED_APK_PATH)
            .remove(KEY_DOWNLOADED_APK_VERSION_CODE)
            .remove(KEY_DOWNLOADED_APK_SHA256)
            .apply()
        clearAllApkFiles()
    }

    private fun clearAllApkFiles() {
        updatesDir.listFiles()?.forEach { file ->
            runCatching { file.delete() }
        }
    }

    private fun clearStaleApkFilesExcept(keepName: String) {
        updatesDir.listFiles()?.forEach { file ->
            if (file.name != keepName) {
                runCatching { file.delete() }
            }
        }
    }

    private fun isOnline(): Boolean {
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return true
        val network = cm.activeNetwork ?: return false
        val caps = cm.getNetworkCapabilities(network) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }
}
