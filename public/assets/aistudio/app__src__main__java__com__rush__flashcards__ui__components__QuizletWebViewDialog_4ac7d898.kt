package com.rush.flashcards.ui.components

import android.annotation.SuppressLint
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.rush.flashcards.data.importer.QuizletImporter

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun QuizletWebViewDialog(
    url: String,
    setId: String,
    isFolder: Boolean = false,
    onExtractedJson: (String) -> Unit,
    onDismiss: () -> Unit
) {
    var webViewRef by remember { mutableStateOf<WebView?>(null) }
    var isPageLoading by remember { mutableStateOf(true) }
    var isExtracting by remember { mutableStateOf(false) }
    var statusText by remember {
        mutableStateOf("Loading Quizlet page. Complete any security check or login if prompted.")
    }
    var autoAttemptCount by remember { mutableIntStateOf(0) }
    var lastAutoFinishedUrl by remember { mutableStateOf<String?>(null) }
    var destroyed by remember { mutableStateOf(false) }

    fun triggerExtraction(view: WebView?, isAuto: Boolean) {
        if (view == null || destroyed) return
        if (isAuto && autoAttemptCount >= 3) return
        if (isAuto) autoAttemptCount++
        isExtracting = true
        statusText = if (isFolder) {
            "Scanning Quizlet folder for study sets..."
        } else if (isAuto) {
            "Preparing page & extracting flashcards (attempt $autoAttemptCount/3)..."
        } else {
            "Scrolling to load all cards & extracting..."
        }
        val script = if (isFolder) {
            QuizletImporter.buildWebViewFolderExtractionJs()
        } else {
            QuizletImporter.buildWebViewPrepareAndExtractJs(setId, scrollBeforeExtract = true)
        }
        view.evaluateJavascript(script, null)
    }

    DisposableEffect(Unit) {
        onDispose { destroyed = true }
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Surface(
            modifier = Modifier.fillMaxSize().padding(12.dp),
            shape = MaterialTheme.shapes.large,
            color = MaterialTheme.colorScheme.background,
            contentColor = MaterialTheme.colorScheme.onBackground,
            tonalElevation = 4.dp
        ) {
            Column(modifier = Modifier.fillMaxSize()) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp)
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            "Quizlet Browser",
                            style = MaterialTheme.typography.titleMedium,
                            color = MaterialTheme.colorScheme.onBackground
                        )
                        Text(
                            statusText,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    IconButton(onClick = onDismiss) {
                        Icon(
                            Icons.Rounded.Close,
                            contentDescription = "Close",
                            tint = MaterialTheme.colorScheme.onBackground
                        )
                    }
                }

                if (isPageLoading || isExtracting) {
                    LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
                }

                Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
                    AndroidView(
                        factory = { context ->
                            WebView(context).apply {
                                CookieManager.getInstance().setAcceptCookie(true)
                                CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)
                                settings.javaScriptEnabled = true
                                settings.domStorageEnabled = true
                                settings.userAgentString = QuizletImporter.MOBILE_CHROME_UA
                                webChromeClient = WebChromeClient()
                                addJavascriptInterface(
                                    object {
                                        @JavascriptInterface
                                        fun onExtracted(jsonPayload: String) {
                                            post {
                                                if (destroyed) return@post
                                                isExtracting = false
                                                val isChallenge = jsonPayload.contains("\"challengeDetected\":true")
                                                val looksEmpty = jsonPayload.contains("\"apiItems\":[]") &&
                                                    jsonPayload.contains("\"domPairs\":[]")
                                                if (isChallenge) {
                                                    statusText = "Complete the security check below, then tap Extract."
                                                    return@post
                                                }
                                                if (!isFolder && looksEmpty && autoAttemptCount < 3) {
                                                    statusText = "Waiting for cards to finish loading (retrying...)"
                                                    val retryDelayMs = 1500L * autoAttemptCount
                                                    webViewRef?.postDelayed({
                                                        triggerExtraction(webViewRef, isAuto = true)
                                                    }, retryDelayMs)
                                                    return@post
                                                }
                                                statusText = "Processing extracted cards..."
                                                onExtractedJson(jsonPayload)
                                            }
                                        }
                                    },
                                    "RushQuizletBridge"
                                )
                                webViewClient = object : WebViewClient() {
                                    override fun onPageStarted(view: WebView?, startedUrl: String?, favicon: android.graphics.Bitmap?) {
                                        isPageLoading = true
                                    }

                                    override fun onPageFinished(view: WebView?, finishedUrl: String?) {
                                        isPageLoading = false
                                        if (view == null || destroyed) return
                                        // Allow SPA hydration and redirects to settle; retry on redirect URLs
                                        val isSameUrl = finishedUrl != null && finishedUrl == lastAutoFinishedUrl
                                        if (!isSameUrl && autoAttemptCount < 3) {
                                            lastAutoFinishedUrl = finishedUrl
                                            val delayMs = if (autoAttemptCount == 0) 1200L else 2200L
                                            view.postDelayed({
                                                if (!destroyed && !isExtracting) {
                                                    triggerExtraction(view, isAuto = true)
                                                }
                                            }, delayMs)
                                        }
                                    }
                                }
                                loadUrl(url)
                            }.also { webViewRef = it }
                        },
                        modifier = Modifier.fillMaxSize()
                    )
                }

                Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
                    modifier = Modifier.fillMaxWidth().padding(12.dp)
                ) {
                    OutlinedButton(
                        onClick = onDismiss,
                        colors = ButtonDefaults.outlinedButtonColors(
                            contentColor = MaterialTheme.colorScheme.onBackground
                        )
                    ) { Text("Cancel") }
                    Button(
                        onClick = {
                            triggerExtraction(webViewRef, isAuto = false)
                        }
                    ) {
                        Icon(Icons.Rounded.Download, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(6.dp))
                        Text(if (isExtracting) "Re-Extract" else "Extract")
                    }
                }
            }
        }
    }
}
