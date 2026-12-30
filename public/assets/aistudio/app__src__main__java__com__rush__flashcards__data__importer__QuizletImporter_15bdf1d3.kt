package com.rush.flashcards.data.importer

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.*
import okhttp3.OkHttpClient
import okhttp3.Request
import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import java.util.concurrent.TimeUnit
import com.rush.flashcards.domain.util.RushJson

data class ImportedCardPair(
    val front: String,
    val back: String,
    val imageUrl: String? = null,
    val notes: String = "",
    val source: String? = null,
    val sourceItemId: String? = null,
    val unsupportedMediaNote: String? = null,
    val frontImageUrl: String? = null,
    val backImageUrl: String? = null
)

data class ImportedStudySet(
    val title: String,
    val sourceUrl: String?,
    val cards: List<ImportedCardPair>,
    val expectedCardCount: Int? = null,
    val isIncomplete: Boolean = false,
    val warningMessage: String? = null,
    val extractionSources: List<String> = emptyList(),
    val extractedTitle: String? = null,
    val unsupportedMediaCount: Int = 0
)

sealed class ImportResult {
    data class Success(val studySet: ImportedStudySet) : ImportResult()
    data class RequiresWebView(
        val url: String,
        val setId: String,
        val fallbackTitle: String,
        val explicitTitle: String? = null,
        val parentDeckId: String? = null,
        val isFromBatchOrFolder: Boolean = false
    ) : ImportResult()
    data class Error(val message: String, val isAccessRestricted: Boolean = false) : ImportResult()
}

data class QuizletFolderSetPreview(
    val url: String,
    val setId: String,
    val title: String,
    val cardCount: Int? = null
)

sealed class QuizletFolderResult {
    data class Success(
        val folderTitle: String,
        val folderUrl: String,
        val sets: List<QuizletFolderSetPreview>
    ) : QuizletFolderResult()
    data class RequiresWebView(
        val url: String,
        val fallbackTitle: String
    ) : QuizletFolderResult()
    data class Error(val message: String, val isAccessRestricted: Boolean = false) : QuizletFolderResult()
}

data class QuizletExtractedLink(
    val originalUrl: String,
    val cleanedUrl: String,
    val setId: String,
    val fallbackTitle: String
)

sealed class QuizletLinkDetectionResult {
    data class SingleMatch(val link: QuizletExtractedLink) : QuizletLinkDetectionResult()
    data class MultipleMatches(
        val links: List<QuizletExtractedLink>,
        val message: String
    ) : QuizletLinkDetectionResult()
    data class FolderUrlFound(
        val cleanedUrl: String,
        val fallbackTitle: String,
        val message: String
    ) : QuizletLinkDetectionResult()
    data class InvalidUrl(val message: String) : QuizletLinkDetectionResult()
    data class NoLinkFound(val message: String) : QuizletLinkDetectionResult()
}

sealed class QuizletFolderLinkDetectionResult {
    data class SingleMatch(
        val originalUrl: String,
        val cleanedUrl: String,
        val fallbackTitle: String
    ) : QuizletFolderLinkDetectionResult()
    data class MultipleMatches(
        val urls: List<String>,
        val message: String
    ) : QuizletFolderLinkDetectionResult()
    data class InvalidUrl(val message: String) : QuizletFolderLinkDetectionResult()
    data class NoLinkFound(val message: String) : QuizletFolderLinkDetectionResult()
}

class QuizletImporter(
    private val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .followRedirects(true)
        .build()
) {
    private val json = RushJson.ignoreUnknown

    fun isValidQuizletUrl(url: String): Boolean {
        return detectStudySetLink(url) is QuizletLinkDetectionResult.SingleMatch
    }

    fun isQuizletFolderUrl(url: String): Boolean {
        return detectFolderLink(url) is QuizletFolderLinkDetectionResult.SingleMatch
    }

    fun detectStudySetLink(rawInput: String): QuizletLinkDetectionResult =
        Companion.detectStudySetLink(rawInput)

    fun extractAllStudySetLinks(rawInput: String): List<QuizletExtractedLink> =
        Companion.extractAllStudySetLinks(rawInput)

    fun detectFolderLink(rawInput: String): QuizletFolderLinkDetectionResult =
        Companion.detectFolderLink(rawInput)

    fun extractFolderFallbackTitle(url: String): String =
        Companion.extractFolderFallbackTitle(url)

    suspend fun fetchFolderSets(rawUrl: String): QuizletFolderResult = withContext(Dispatchers.IO) {
        val detection = detectFolderLink(rawUrl)
        val url = when (detection) {
            is QuizletFolderLinkDetectionResult.SingleMatch -> detection.cleanedUrl
            is QuizletFolderLinkDetectionResult.MultipleMatches ->
                return@withContext QuizletFolderResult.Error(detection.message)
            is QuizletFolderLinkDetectionResult.InvalidUrl ->
                return@withContext QuizletFolderResult.Error(detection.message)
            is QuizletFolderLinkDetectionResult.NoLinkFound ->
                return@withContext QuizletFolderResult.Error(detection.message)
        }
        val fallbackTitle = extractFolderFallbackTitle(url)
        try {
            val req = Request.Builder()
                .url(url)
                .header("User-Agent", MOBILE_CHROME_UA)
                .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
                .header("Accept-Language", "en-US,en;q=0.9")
                .build()
            client.newCall(req).execute().use { resp ->
                if (resp.code == 403 || resp.code == 429) {
                    return@withContext QuizletFolderResult.RequiresWebView(url, fallbackTitle)
                }
                if (resp.code == 404) {
                    return@withContext QuizletFolderResult.Error("Quizlet folder not found (HTTP 404). Verify the folder link is public.")
                }
                if (resp.code !in 200..299) {
                    return@withContext QuizletFolderResult.RequiresWebView(url, fallbackTitle)
                }
                val html = resp.body?.string().orEmpty()
                if (html.isBlank() || looksLikeBotChallenge(html)) {
                    return@withContext QuizletFolderResult.RequiresWebView(url, fallbackTitle)
                }
                val parsed = parseFolderHtml(html, url, fallbackTitle)
                if (parsed is QuizletFolderResult.Success && parsed.sets.isNotEmpty()) {
                    return@withContext parsed
                }
                return@withContext QuizletFolderResult.RequiresWebView(url, fallbackTitle)
            }
        } catch (_: Exception) {
            return@withContext QuizletFolderResult.RequiresWebView(url, fallbackTitle)
        }
    }

    fun parseFolderHtml(
        html: String,
        folderUrl: String,
        fallbackTitle: String = "Quizlet Folder"
    ): QuizletFolderResult {
        if (looksLikeBotChallenge(html)) {
            return QuizletFolderResult.RequiresWebView(folderUrl, fallbackTitle)
        }
        val folderTitle = extractTitle(html)
            ?.removeSuffix("Folder | Quizlet")
            ?.removeSuffix("| Quizlet")
            ?.trim()
            ?.takeIf { it.isNotBlank() }
            ?: fallbackTitle

        val sets = linkedMapOf<String, QuizletFolderSetPreview>()

        val nextDataMatch = Regex("""<script[^>]*id="__NEXT_DATA__"[^>]*>(.*?)</script>""", RegexOption.DOT_MATCHES_ALL)
            .find(html)
        if (nextDataMatch != null) {
            collectFolderSetsFromAnyJson(nextDataMatch.groupValues[1], sets)
        }

        // Also scan anchor tags pointing to study sets
        val anchorRegex = Regex(
            """<a[^>]*href="(https?://quizlet\.com/(?:[a-z]{2}(?:-[a-z]{2})?/)?\d+[^"]*|/(?:[a-z]{2}(?:-[a-z]{2})?/)?\d+[^"]*)"[^>]*>(.*?)</a>""",
            setOf(RegexOption.DOT_MATCHES_ALL, RegexOption.IGNORE_CASE)
        )
        anchorRegex.findAll(html).forEach { match ->
            val rawHref = match.groupValues[1].trim()
            val fullUrl = if (rawHref.startsWith("http")) rawHref else "https://quizlet.com$rawHref"
            val setId = extractSetId(fullUrl) ?: return@forEach
            val anchorText = cleanHtmlText(match.groupValues[2])
            val title = anchorText.takeIf { it.isNotBlank() && !it.all { ch -> ch.isDigit() } }
                ?: extractFallbackTitle(fullUrl)
            if (!sets.containsKey(setId)) {
                sets[setId] = QuizletFolderSetPreview(
                    url = fullUrl.substringBefore("?"),
                    setId = setId,
                    title = title
                )
            }
        }

        return if (sets.isNotEmpty()) {
            QuizletFolderResult.Success(
                folderTitle = folderTitle,
                folderUrl = folderUrl,
                sets = sets.values.toList()
            )
        } else {
            QuizletFolderResult.RequiresWebView(folderUrl, fallbackTitle)
        }
    }

    fun parseFolderWebViewPayload(
        payloadJson: String,
        folderUrl: String,
        fallbackTitle: String
    ): QuizletFolderResult {
        return try {
            val root = json.parseToJsonElement(payloadJson).asJsonObjectOrNull()
                ?: return QuizletFolderResult.Error("Failed to parse Quizlet folder: unexpected payload format.")
            val rawTitle = root["title"].asStringOrNull()?.trim()
                ?.removeSuffix("Folder | Quizlet")
                ?.removeSuffix("| Quizlet")
                ?.trim()
                ?.takeIf { it.isNotBlank() && !it.contains("Just a moment", ignoreCase = true) }
            val folderTitle = rawTitle ?: fallbackTitle

            val sets = linkedMapOf<String, QuizletFolderSetPreview>()
            val domSets = root["folderSets"].asJsonArrayOrNull()
            domSets?.forEach { elem ->
                val obj = elem.asJsonObjectOrNull() ?: return@forEach
                val url = obj["url"].asStringOrNull()?.trim().orEmpty()
                val setId = obj["setId"].asStringOrNull()?.trim()
                    ?: extractSetId(url)
                    ?: return@forEach
                val title = obj["title"].asStringOrNull()?.trim()
                    ?.takeIf { it.isNotBlank() }
                    ?: extractFallbackTitle(url)
                val count = obj["cardCount"].asIntOrNull()
                if (!sets.containsKey(setId)) {
                    sets[setId] = QuizletFolderSetPreview(
                        url = if (url.startsWith("http")) url else "https://quizlet.com/$setId/",
                        setId = setId,
                        title = title,
                        cardCount = count
                    )
                }
            }

            if (sets.isEmpty()) {
                val nextData = root["nextData"].asStringOrNull()
                if (!nextData.isNullOrBlank()) {
                    collectFolderSetsFromAnyJson(nextData, sets)
                }
            }

            if (sets.isNotEmpty()) {
                QuizletFolderResult.Success(
                    folderTitle = folderTitle,
                    folderUrl = folderUrl,
                    sets = sets.values.toList()
                )
            } else {
                val errorMsg = root["error"].asStringOrNull()?.takeIf { it.isNotBlank() }
                QuizletFolderResult.Error(
                    errorMsg ?: "No study sets found in this folder yet. If Quizlet shows a security check or login prompt, complete it in the browser view and tap Extract again.",
                    isAccessRestricted = true
                )
            }
        } catch (e: Exception) {
            QuizletFolderResult.Error("Failed to parse Quizlet folder: ${e.localizedMessage ?: "Unknown error"}")
        }
    }

    private fun collectFolderSetsFromAnyJson(
        jsonStr: String,
        out: MutableMap<String, QuizletFolderSetPreview>
    ) {
        runCatching {
            val root = json.parseToJsonElement(jsonStr)
            collectFolderSets(root, out)
        }
    }

    private fun collectFolderSets(
        element: JsonElement,
        out: MutableMap<String, QuizletFolderSetPreview>
    ) {
        when (element) {
            is JsonObject -> {
                val idVal = element["id"].asStringOrNull()
                val webUrl = element["webUrl"].asStringOrNull()
                    ?: element["_webUrl"].asStringOrNull()
                    ?: element["url"].asStringOrNull()
                val title = element["title"].asStringOrNull()?.trim()
                val numTerms = element["numTerms"].asIntOrNull()
                if (idVal != null && idVal.all { it.isDigit() } && !title.isNullOrBlank()) {
                    val candidateUrl = when {
                        !webUrl.isNullOrBlank() && webUrl.startsWith("http") -> webUrl
                        !webUrl.isNullOrBlank() -> "https://quizlet.com$webUrl"
                        else -> "https://quizlet.com/$idVal/"
                    }
                    if (extractSetId(candidateUrl) != null && !out.containsKey(idVal)) {
                        out[idVal] = QuizletFolderSetPreview(
                            url = candidateUrl.substringBefore("?"),
                            setId = idVal,
                            title = title,
                            cardCount = numTerms
                        )
                    }
                }
                element.values.forEach { collectFolderSets(it, out) }
            }
            is JsonArray -> element.forEach { collectFolderSets(it, out) }
            else -> Unit
        }
    }

    fun extractSetId(url: String): String? = Companion.extractSetId(url)

    fun extractFallbackTitle(url: String): String = Companion.extractFallbackTitle(url)

    suspend fun importFromUrl(rawUrl: String): ImportResult = withContext(Dispatchers.IO) {
        val detection = detectStudySetLink(rawUrl)
        val extracted = when (detection) {
            is QuizletLinkDetectionResult.SingleMatch -> detection.link
            is QuizletLinkDetectionResult.MultipleMatches ->
                return@withContext ImportResult.Error(detection.message)
            is QuizletLinkDetectionResult.FolderUrlFound ->
                return@withContext ImportResult.Error(detection.message)
            is QuizletLinkDetectionResult.InvalidUrl ->
                return@withContext ImportResult.Error(detection.message)
            is QuizletLinkDetectionResult.NoLinkFound ->
                return@withContext ImportResult.Error(detection.message)
        }

        val url = extracted.cleanedUrl
        val setId = extracted.setId
        val fallbackTitle = extracted.fallbackTitle
        var hitBotProtection = false

        val sourceBatches = mutableListOf<SourceCardBatch>()
        val diagnostics = mutableListOf<String>()
        var extractedTitle: String? = null
        var expectedCount: Int? = null
        var apiIncomplete = false
        var apiErrorMsg: String? = null
        var incompleteSideCount = 0

        // 1. Try Quizlet's paginated WebAPI 3.4 directly (never discard partial results)
        try {
            val apiFetch = fetchAllPagesFromWebApiDetailed(setId, url)
            if (apiFetch.requiresWebView) hitBotProtection = true
            if (apiFetch.isAccessRestricted) hitBotProtection = true
            apiIncomplete = apiFetch.isIncomplete
            apiErrorMsg = apiFetch.errorMessage
            incompleteSideCount += apiFetch.incompleteItemCount
            if (apiFetch.expectedCardCount != null) {
                expectedCount = maxOf(expectedCount ?: 0, apiFetch.expectedCardCount)
            }
            if (!apiFetch.extractedTitle.isNullOrBlank()) {
                extractedTitle = apiFetch.extractedTitle
            }
            if (apiFetch.cards.isNotEmpty()) {
                sourceBatches.add(SourceCardBatch("webapi", apiFetch.cards))
            }
            if (!apiFetch.errorMessage.isNullOrBlank()) {
                diagnostics.add(apiFetch.errorMessage)
            }
            if (apiFetch.fatalNotFound && apiFetch.cards.isEmpty()) {
                return@withContext ImportResult.Error(
                    apiFetch.errorMessage ?: "This Quizlet set was not found (HTTP 404). Verify the link is public and active."
                )
            }
        } catch (e: Exception) {
            diagnostics.add("WebAPI fetch error: ${e.localizedMessage ?: "Unknown error"}")
        }

        val currentMergedCount = reconcileSourceBatches(sourceBatches).size
        val needsSupplement = currentMergedCount == 0 ||
            apiIncomplete ||
            incompleteSideCount > 0 ||
            (expectedCount != null && currentMergedCount < expectedCount!!)

        var htmlIncompleteCount = 0
        // 2. Try direct HTML fetch whenever API returned nothing or appears incomplete
        if (needsSupplement) {
            try {
                val htmlFetch = fetchHtmlAndExtractDetailed(url, url, setId, fallbackTitle)
                if (htmlFetch.requiresWebView) hitBotProtection = true
                if (htmlFetch.expectedCardCount != null) {
                    expectedCount = maxOf(expectedCount ?: 0, htmlFetch.expectedCardCount)
                }
                if (extractedTitle.isNullOrBlank() && !htmlFetch.extractedTitle.isNullOrBlank()) {
                    extractedTitle = htmlFetch.extractedTitle
                }
                if (htmlFetch.nextDataCards.isNotEmpty()) {
                    sourceBatches.add(SourceCardBatch("next_data", htmlFetch.nextDataCards))
                }
                if (htmlFetch.htmlCards.isNotEmpty()) {
                    sourceBatches.add(SourceCardBatch("html", htmlFetch.htmlCards))
                }
                if (htmlFetch.incompleteHtmlCount > 0) {
                    htmlIncompleteCount += htmlFetch.incompleteHtmlCount
                    diagnostics.add("${htmlFetch.incompleteHtmlCount} HTML card(s) were missing a front or back side.")
                }
                if (htmlFetch.fatalNotFound && sourceBatches.isEmpty()) {
                    return@withContext ImportResult.Error(
                        htmlFetch.errorMessage ?: "This Quizlet set was not found (404). Check that the link is public."
                    )
                }
            } catch (e: Exception) {
                diagnostics.add("HTML fetch error: ${e.localizedMessage ?: "Unknown error"}")
            }
        }

        val countAfterHtml = reconcileSourceBatches(sourceBatches).size
        val stillNeedsSupplement = countAfterHtml == 0 ||
            apiIncomplete ||
            incompleteSideCount > 0 ||
            htmlIncompleteCount > 0 ||
            (expectedCount != null && countAfterHtml < expectedCount!!)

        // 3. Try Quizlet embed endpoint (often lighter markup) if still empty or incomplete
        if (stillNeedsSupplement) {
            try {
                val embedUrl = "https://quizlet.com/$setId/flashcards/embed"
                val embedFetch = fetchHtmlAndExtractDetailed(embedUrl, url, setId, fallbackTitle)
                if (embedFetch.requiresWebView) hitBotProtection = true
                if (embedFetch.expectedCardCount != null) {
                    expectedCount = maxOf(expectedCount ?: 0, embedFetch.expectedCardCount)
                }
                if (extractedTitle.isNullOrBlank() && !embedFetch.extractedTitle.isNullOrBlank()) {
                    extractedTitle = embedFetch.extractedTitle
                }
                if (embedFetch.nextDataCards.isNotEmpty()) {
                    sourceBatches.add(SourceCardBatch("embed_next_data", embedFetch.nextDataCards))
                }
                if (embedFetch.htmlCards.isNotEmpty()) {
                    sourceBatches.add(SourceCardBatch("embed_html", embedFetch.htmlCards))
                }
                if (embedFetch.incompleteHtmlCount > 0) {
                    htmlIncompleteCount += embedFetch.incompleteHtmlCount
                    diagnostics.add("${embedFetch.incompleteHtmlCount} embed card(s) were missing a front or back side.")
                }
            } catch (_: Exception) {
                // Fall through
            }
        }

        val merged = reconcileSourceBatches(sourceBatches)
        if (merged.isNotEmpty()) {
            val resolvedTitle = resolveImportTitle(
                explicitUserTitle = null,
                extractedTitle = extractedTitle,
                fallbackTitle = fallbackTitle
            )
            val missingFromExpected = expectedCount != null && merged.size < expectedCount!!
            val hasUnrecoveredIncomplete = (incompleteSideCount > 0 || htmlIncompleteCount > 0) &&
                (expectedCount == null || merged.size < expectedCount!!)
            val isIncomplete = missingFromExpected ||
                (apiIncomplete && (expectedCount == null || merged.size < expectedCount!!)) ||
                hasUnrecoveredIncomplete
            val unsupportedCount = merged.count { !it.unsupportedMediaNote.isNullOrBlank() }
            val warning = buildImportWarning(
                extractedCount = merged.size,
                expectedCount = expectedCount,
                isIncomplete = isIncomplete,
                unsupportedMediaCount = unsupportedCount,
                details = diagnostics.ifEmpty { listOfNotNull(apiErrorMsg) }
            )
            return@withContext ImportResult.Success(
                ImportedStudySet(
                    title = resolvedTitle,
                    sourceUrl = url,
                    cards = merged,
                    expectedCardCount = expectedCount,
                    isIncomplete = isIncomplete,
                    warningMessage = warning,
                    extractionSources = sourceBatches.map { it.source }.distinct(),
                    extractedTitle = extractedTitle,
                    unsupportedMediaCount = unsupportedCount
                )
            )
        }

        if (hitBotProtection) {
            return@withContext ImportResult.RequiresWebView(
                url = url,
                setId = setId,
                fallbackTitle = fallbackTitle
            )
        }

        ImportResult.RequiresWebView(
            url = url,
            setId = setId,
            fallbackTitle = fallbackTitle
        )
    }

    private data class SourceCardBatch(
        val source: String,
        val cards: List<ImportedCardPair>
    )

    private data class WebApiFetchOutcome(
        val cards: List<ImportedCardPair> = emptyList(),
        val expectedCardCount: Int? = null,
        val extractedTitle: String? = null,
        val isIncomplete: Boolean = false,
        val requiresWebView: Boolean = false,
        val isAccessRestricted: Boolean = false,
        val fatalNotFound: Boolean = false,
        val errorMessage: String? = null,
        val incompleteItemCount: Int = 0
    )

    private data class HtmlFetchOutcome(
        val nextDataCards: List<ImportedCardPair> = emptyList(),
        val htmlCards: List<ImportedCardPair> = emptyList(),
        val expectedCardCount: Int? = null,
        val extractedTitle: String? = null,
        val requiresWebView: Boolean = false,
        val fatalNotFound: Boolean = false,
        val errorMessage: String? = null,
        val incompleteHtmlCount: Int = 0
    )

    private fun fetchAllPagesFromWebApiDetailed(setId: String, sourceUrl: String): WebApiFetchOutcome {
        val allCards = mutableListOf<ImportedCardPair>()
        val seenTokens = mutableSetOf<String>()
        var page = 1
        var pagingToken: String? = null
        val perPage = 200
        var expectedCount: Int? = null
        var extractedTitle: String? = null
        var isIncomplete = false
        var hitWebView = false
        var accessRestricted = false
        var lastError: String? = null
        var incompleteItemCount = 0

        while (page <= MAX_WEBAPI_PAGES) {
            val apiUrl = buildString {
                append("https://quizlet.com/webapi/3.4/studiable-item-documents")
                append("?filters%5BstudiableContainerId%5D=").append(URLEncoder.encode(setId, "UTF-8"))
                append("&filters%5BstudiableContainerType%5D=1")
                append("&perPage=").append(perPage)
                append("&page=").append(page)
                if (!pagingToken.isNullOrBlank()) {
                    append("&pagingToken=").append(URLEncoder.encode(pagingToken, "UTF-8"))
                }
            }

            var pageSuccess: WebApiPage? = null
            var fatalNotFound = false
            var attempt = 0
            while (attempt <= MAX_PAGE_RETRIES && pageSuccess == null) {
                attempt++
                try {
                    val req = Request.Builder()
                        .url(apiUrl)
                        .header("User-Agent", MOBILE_CHROME_UA)
                        .header("Accept", "application/json, text/plain, */*")
                        .header("Accept-Language", "en-US,en;q=0.9")
                        .header("Referer", sourceUrl)
                        .build()

                    client.newCall(req).execute().use { resp ->
                        when {
                            resp.code == 404 -> {
                                fatalNotFound = true
                                lastError = "This Quizlet set was not found (HTTP 404). Verify the link is public and active."
                            }
                            resp.code == 403 -> {
                                hitWebView = true
                                accessRestricted = true
                                lastError = "Quizlet blocked page $page (HTTP 403)."
                                attempt = MAX_PAGE_RETRIES + 1
                            }
                            resp.code == 429 || resp.code in 500..599 -> {
                                if (resp.code == 429) {
                                    hitWebView = true
                                    accessRestricted = true
                                }
                                lastError = "Quizlet returned HTTP ${resp.code} on page $page."
                                if (attempt <= MAX_PAGE_RETRIES) {
                                    val retryAfterMs = resp.header("Retry-After")?.toLongOrNull()
                                        ?.coerceIn(1L, 2L)?.times(1000L)
                                        ?: (350L * attempt)
                                    runCatching { Thread.sleep(retryAfterMs) }
                                }
                            }
                            resp.code !in 200..299 -> {
                                lastError = "Quizlet returned HTTP ${resp.code} on page $page."
                                accessRestricted = true
                                attempt = MAX_PAGE_RETRIES + 1
                            }
                            else -> {
                                val body = resp.body?.string().orEmpty()
                                if (body.isBlank()) {
                                    lastError = "Quizlet returned an empty response on page $page."
                                } else if (looksLikeBotChallenge(body)) {
                                    hitWebView = true
                                    accessRestricted = true
                                    lastError = "Quizlet showed an anti-bot verification check on page $page."
                                    attempt = MAX_PAGE_RETRIES + 1
                                } else {
                                    val parsed = parseWebApiResponsePage(body, source = "webapi")
                                    if (parsed.parseError != null) {
                                        lastError = "Malformed Quizlet API response on page $page: ${parsed.parseError}"
                                    } else {
                                        pageSuccess = parsed
                                    }
                                }
                            }
                        }
                    }
                } catch (e: Exception) {
                    lastError = "Network error on page $page: ${e.localizedMessage ?: "Unknown error"}"
                    if (attempt <= MAX_PAGE_RETRIES) {
                        runCatching { Thread.sleep(350L * attempt) }
                    }
                }
                if (fatalNotFound) break
            }

            if (fatalNotFound) {
                return WebApiFetchOutcome(
                    cards = allCards,
                    expectedCardCount = expectedCount,
                    extractedTitle = extractedTitle,
                    isIncomplete = allCards.isNotEmpty(),
                    fatalNotFound = true,
                    errorMessage = lastError
                )
            }

            val parsed = pageSuccess
            if (parsed == null) {
                // Preserve any cards already collected from previous pages and mark incomplete!
                isIncomplete = allCards.isNotEmpty() || expectedCount != null
                break
            }

            if (parsed.expectedCardCount != null && parsed.expectedCardCount > 0) {
                expectedCount = maxOf(expectedCount ?: 0, parsed.expectedCardCount)
            }
            if (extractedTitle.isNullOrBlank() && !parsed.extractedTitle.isNullOrBlank()) {
                extractedTitle = parsed.extractedTitle
            }

            if (parsed.incompleteItemCount > 0) {
                incompleteItemCount += parsed.incompleteItemCount
                lastError = lastError ?: "${parsed.incompleteItemCount} Quizlet API item(s) had a missing front or back side."
            }

            if (parsed.cards.isEmpty()) {
                // Terminal condition: empty page
                if (expectedCount != null && allCards.size < expectedCount!!) {
                    isIncomplete = true
                    lastError = lastError ?: "Quizlet returned an empty page at page $page before reaching $expectedCount expected cards."
                }
                break
            }

            allCards.addAll(parsed.cards)

            val nextToken = parsed.nextPagingToken?.trim()?.takeIf { it.isNotEmpty() }
            if (nextToken == null) {
                // Terminal condition: no next-page token (even if fewer than perPage items returned)
                if (expectedCount != null && allCards.size < expectedCount!!) {
                    isIncomplete = true
                    lastError = lastError ?: "Pagination ended without a next-page token at ${allCards.size} of $expectedCount expected cards."
                }
                break
            }

            if (!seenTokens.add(nextToken)) {
                // Terminal condition: repeated token prevents infinite loop
                isIncomplete = true
                lastError = "Quizlet returned a repeated paging token on page $page; stopping to avoid an infinite loop."
                break
            }

            // Continue pagination whenever a valid new pagingToken exists — even when parsed.cards.size < perPage!
            pagingToken = nextToken
            page++
        }

        if (page > MAX_WEBAPI_PAGES) {
            isIncomplete = true
            lastError = lastError ?: "Reached maximum pagination limit ($MAX_WEBAPI_PAGES pages)."
        }

        return WebApiFetchOutcome(
            cards = allCards,
            expectedCardCount = expectedCount,
            extractedTitle = extractedTitle,
            isIncomplete = isIncomplete || incompleteItemCount > 0 || (expectedCount != null && allCards.size < expectedCount!!),
            requiresWebView = hitWebView,
            isAccessRestricted = accessRestricted,
            errorMessage = lastError,
            incompleteItemCount = incompleteItemCount
        )
    }

    private fun fetchHtmlAndExtractDetailed(
        fetchUrl: String,
        originalUrl: String,
        setId: String,
        fallbackTitle: String
    ): HtmlFetchOutcome {
        val request = Request.Builder()
            .url(fetchUrl)
            .header("User-Agent", MOBILE_CHROME_UA)
            .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
            .header("Accept-Language", "en-US,en;q=0.9")
            .build()

        client.newCall(request).execute().use { response ->
            when (response.code) {
                403, 429 -> return HtmlFetchOutcome(requiresWebView = true, errorMessage = "HTTP ${response.code}")
                404 -> return HtmlFetchOutcome(fatalNotFound = true, errorMessage = "This Quizlet set was not found (404). Check that the link is public.")
                !in 200..299 -> return HtmlFetchOutcome(errorMessage = "Unable to fetch Quizlet set (HTTP ${response.code}).")
            }
            val html = response.body?.string().orEmpty()
            if (html.isBlank()) {
                return HtmlFetchOutcome(errorMessage = "Received an empty response from Quizlet.")
            }
            if (looksLikeBotChallenge(html)) {
                return HtmlFetchOutcome(requiresWebView = true, errorMessage = "Anti-bot verification detected.")
            }
            val extractedTitle = extractTitle(html)
            val nextDataCards = mutableListOf<ImportedCardPair>()
            var expectedCount: Int? = null
            val nextDataRegex = Regex("""<script[^>]*id="__NEXT_DATA__"[^>]*>(.*?)</script>""", RegexOption.DOT_MATCHES_ALL)
            val nextDataMatch = nextDataRegex.find(html)
            if (nextDataMatch != null) {
                val nextJson = nextDataMatch.groupValues[1]
                expectedCount = extractExpectedCountFromJson(nextJson)
                nextDataCards.addAll(extractCardsFromAnyJson(nextJson, source = "next_data"))
            }
            val htmlExtract = extractHtmlTermPairsDetailed(html, source = "html")
            return HtmlFetchOutcome(
                nextDataCards = nextDataCards,
                htmlCards = htmlExtract.pairs,
                expectedCardCount = expectedCount,
                extractedTitle = extractedTitle,
                requiresWebView = nextDataCards.isEmpty() && htmlExtract.pairs.isEmpty(),
                incompleteHtmlCount = htmlExtract.incompleteCount
            )
        }
    }

    fun parseQuizletHtml(
        html: String,
        sourceUrl: String,
        fallbackTitle: String = "Imported Quizlet Set"
    ): ImportResult {
        if (looksLikeBotChallenge(html)) {
            val setId = extractSetId(sourceUrl)
            return if (setId != null) {
                ImportResult.RequiresWebView(sourceUrl, setId, fallbackTitle)
            } else {
                ImportResult.Error(
                    "Quizlet is protected by anti-bot verification on this link. Use the built-in browser extractor or file/text import.",
                    isAccessRestricted = true
                )
            }
        }

        val extractedTitle = extractTitle(html)
        val title = resolveImportTitle(explicitUserTitle = null, extractedTitle = extractedTitle, fallbackTitle = fallbackTitle)
        val batches = mutableListOf<SourceCardBatch>()
        var expectedCount: Int? = null

        val nextDataRegex = Regex("""<script[^>]*id="__NEXT_DATA__"[^>]*>(.*?)</script>""", RegexOption.DOT_MATCHES_ALL)
        val nextDataMatch = nextDataRegex.find(html)
        if (nextDataMatch != null) {
            val nextJson = nextDataMatch.groupValues[1]
            expectedCount = extractExpectedCountFromJson(nextJson)
            val nextCards = extractCardsFromAnyJson(nextJson, source = "next_data")
            if (nextCards.isNotEmpty()) {
                batches.add(SourceCardBatch("next_data", nextCards))
            }
        }

        val htmlExtract = extractHtmlTermPairsDetailed(html, source = "html")
        if (htmlExtract.pairs.isNotEmpty()) {
            batches.add(SourceCardBatch("html", htmlExtract.pairs))
        }

        val merged = reconcileSourceBatches(batches)
        if (merged.isNotEmpty()) {
            val missingFromExpected = expectedCount != null && merged.size < expectedCount!!
            val hasUnrecoveredHtmlGaps = htmlExtract.incompleteCount > 0 &&
                (expectedCount == null || merged.size < expectedCount!!)
            val isIncomplete = missingFromExpected || hasUnrecoveredHtmlGaps
            val unsupportedCount = merged.count { !it.unsupportedMediaNote.isNullOrBlank() }
            val details = if (htmlExtract.incompleteCount > 0) {
                listOf("${htmlExtract.incompleteCount} HTML card(s) were missing a front or back side.")
            } else {
                emptyList()
            }
            val warning = buildImportWarning(
                extractedCount = merged.size,
                expectedCount = expectedCount,
                isIncomplete = isIncomplete,
                unsupportedMediaCount = unsupportedCount,
                details = details
            )
            return ImportResult.Success(
                ImportedStudySet(
                    title = title,
                    sourceUrl = sourceUrl,
                    cards = merged,
                    expectedCardCount = expectedCount,
                    isIncomplete = isIncomplete,
                    warningMessage = warning,
                    extractionSources = batches.map { it.source }.distinct(),
                    extractedTitle = extractedTitle,
                    unsupportedMediaCount = unsupportedCount
                )
            )
        }

        val setId = extractSetId(sourceUrl)
        return if (setId != null) {
            ImportResult.RequiresWebView(sourceUrl, setId, fallbackTitle)
        } else {
            ImportResult.Error(
                if (htmlExtract.incompleteCount > 0) {
                    "Found ${htmlExtract.incompleteCount} Quizlet card container(s), but the answer/back side could not be extracted."
                } else {
                    "Could not extract flashcards from this Quizlet page. The set may be private or require sign-in."
                },
                isAccessRestricted = htmlExtract.incompleteCount == 0
            )
        }
    }

    private data class HtmlExtractResult(
        val pairs: List<ImportedCardPair>,
        val incompleteCount: Int = 0
    )

    private data class BalancedHtmlElement(
        val openTag: String,
        val innerHtml: String
    )

    private fun extractHtmlTermPairs(html: String, source: String): List<ImportedCardPair> =
        extractHtmlTermPairsDetailed(html, source).pairs

    private data class HtmlSideSelection(
        val textHtml: String?,
        val imageSearchHtml: String?
    )

    private fun extractHtmlTermPairsDetailed(html: String, source: String): HtmlExtractResult {
        val pairs = mutableListOf<ImportedCardPair>()
        var incompleteCount = 0
        val termIdRegex = Regex("data-term-id=[\"'](\\d+)[\"']", RegexOption.IGNORE_CASE)

        // Strategy 1: Structural balanced container extraction.
        // Matches exact CSS class token "SetPageTerm" (never "SetPageTerm-content",
        // "SetPageTerm-side", "SetPageTerm-wordText", or "SetPageTerm-definitionText")
        // or data-testid="set-page-term".
        val termContainers = extractBalancedElementsByExactClass(html, "SetPageTerm")
            .ifEmpty { extractBalancedElementsByAttribute(html, "data-testid", "set-page-term") }

        for (container in termContainers) {
            val (frontSide, backSide) = extractSidesFromHtmlContainer(container.innerHtml)
            if (frontSide == null && backSide == null) continue

            val frontImgUrl = frontSide?.imageSearchHtml?.let { extractFirstImageSrc(it) }
            val backImgUrl = backSide?.imageSearchHtml?.let { extractFirstImageSrc(it) }
            val qRaw = frontSide?.textHtml?.let { cleanHtmlText(it) }.orEmpty()
            val aRaw = backSide?.textHtml?.let { cleanHtmlText(it) }.orEmpty()
            val q = qRaw.ifBlank { if (frontImgUrl != null) "[Image]" else "" }
            val a = aRaw.ifBlank { if (backImgUrl != null) "[Image]" else "" }

            if (q.isNotBlank() && a.isNotBlank()) {
                val termId = termIdRegex.find(container.openTag)?.groupValues?.getOrNull(1)
                    ?: termIdRegex.find(container.innerHtml)?.groupValues?.getOrNull(1)
                val unsupported = if (qRaw.isBlank() || aRaw.isBlank()) "Image-only or non-text media side preserved." else null
                pairs.add(
                    ImportedCardPair(
                        front = q,
                        back = a,
                        imageUrl = backImgUrl ?: frontImgUrl,
                        source = source,
                        sourceItemId = termId,
                        unsupportedMediaNote = unsupported,
                        frontImageUrl = frontImgUrl,
                        backImageUrl = backImgUrl
                    )
                )
            } else {
                incompleteCount++
            }
        }

        // Strategy 2: Balanced side-element pairing fallback.
        // Never silently drops mismatched counts and never arbitrarily shifts unrelated fronts/backs.
        if (pairs.isEmpty()) {
            val words = extractBalancedElementsByExactClass(html, "SetPageTerm-wordText")
            val defs = extractBalancedElementsByExactClass(html, "SetPageTerm-definitionText")
            if (words.isNotEmpty() || defs.isNotEmpty()) {
                if (words.size == defs.size) {
                    var fallbackIncomplete = 0
                    for (i in words.indices) {
                        val rawWord = words[i].innerHtml
                        val rawDef = defs[i].innerHtml
                        val frontImgUrl = extractFirstImageSrc(rawWord)
                        val backImgUrl = extractFirstImageSrc(rawDef)
                        val qRaw = cleanHtmlText(rawWord)
                        val aRaw = cleanHtmlText(rawDef)
                        val q = qRaw.ifBlank { if (frontImgUrl != null) "[Image]" else "" }
                        val a = aRaw.ifBlank { if (backImgUrl != null) "[Image]" else "" }
                        if (q.isNotBlank() && a.isNotBlank()) {
                            val termId = termIdRegex.find(words[i].openTag)?.groupValues?.getOrNull(1)
                                ?: termIdRegex.find(defs[i].openTag)?.groupValues?.getOrNull(1)
                            val unsupported = if (qRaw.isBlank() || aRaw.isBlank()) "Image-only or non-text media side preserved." else null
                            pairs.add(
                                ImportedCardPair(
                                    front = q,
                                    back = a,
                                    imageUrl = backImgUrl ?: frontImgUrl,
                                    source = source,
                                    sourceItemId = termId,
                                    unsupportedMediaNote = unsupported,
                                    frontImageUrl = frontImgUrl,
                                    backImageUrl = backImgUrl
                                )
                            )
                        } else {
                            fallbackIncomplete++
                        }
                    }
                    incompleteCount = maxOf(incompleteCount, fallbackIncomplete)
                } else {
                    // Mismatched counts: attempt reliable pairing ONLY by explicit data-term-id
                    val wordsById = linkedMapOf<String, BalancedHtmlElement>()
                    val defsById = linkedMapOf<String, BalancedHtmlElement>()
                    var unmatchedWithoutId = 0
                    for (w in words) {
                        val tid = termIdRegex.find(w.openTag)?.groupValues?.getOrNull(1)
                            ?: termIdRegex.find(w.innerHtml)?.groupValues?.getOrNull(1)
                        if (tid != null && !wordsById.containsKey(tid)) wordsById[tid] = w else unmatchedWithoutId++
                    }
                    for (d in defs) {
                        val tid = termIdRegex.find(d.openTag)?.groupValues?.getOrNull(1)
                            ?: termIdRegex.find(d.innerHtml)?.groupValues?.getOrNull(1)
                        if (tid != null && !defsById.containsKey(tid)) defsById[tid] = d else unmatchedWithoutId++
                    }
                    if (wordsById.isNotEmpty() || defsById.isNotEmpty()) {
                        val allIds = LinkedHashSet<String>().apply {
                            addAll(wordsById.keys)
                            addAll(defsById.keys)
                        }
                        var mismatchedIncomplete = unmatchedWithoutId
                        for (tid in allIds) {
                            val w = wordsById[tid]
                            val d = defsById[tid]
                            if (w == null || d == null) {
                                mismatchedIncomplete++
                                continue
                            }
                            val frontImgUrl = extractFirstImageSrc(w.innerHtml)
                            val backImgUrl = extractFirstImageSrc(d.innerHtml)
                            val qRaw = cleanHtmlText(w.innerHtml)
                            val aRaw = cleanHtmlText(d.innerHtml)
                            val q = qRaw.ifBlank { if (frontImgUrl != null) "[Image]" else "" }
                            val a = aRaw.ifBlank { if (backImgUrl != null) "[Image]" else "" }
                            if (q.isNotBlank() && a.isNotBlank()) {
                                val unsupported = if (qRaw.isBlank() || aRaw.isBlank()) "Image-only or non-text media side preserved." else null
                                pairs.add(
                                    ImportedCardPair(
                                        front = q,
                                        back = a,
                                        imageUrl = backImgUrl ?: frontImgUrl,
                                        source = source,
                                        sourceItemId = tid,
                                        unsupportedMediaNote = unsupported,
                                        frontImageUrl = frontImgUrl,
                                        backImageUrl = backImgUrl
                                    )
                                )
                            } else {
                                mismatchedIncomplete++
                            }
                        }
                        incompleteCount = maxOf(incompleteCount, mismatchedIncomplete.coerceAtLeast(kotlin.math.abs(words.size - defs.size)))
                    } else {
                        // No reliable IDs to pair mismatched elements — report accurately without shifting cards
                        incompleteCount = maxOf(incompleteCount, maxOf(words.size, defs.size))
                    }
                }
            }
        }

        return HtmlExtractResult(pairs = pairs, incompleteCount = incompleteCount)
    }

    private fun extractSidesFromHtmlContainer(containerHtml: String): Pair<HtmlSideSelection?, HtmlSideSelection?> {
        // Prefer full side containers first so sibling images inside .SetPageTerm-side / .SetPageTerm-sideContent
        // are always associated with the correct side while staying strictly isolated from the opposite side.
        val sideContainers = extractBalancedElementsByExactClass(containerHtml, "SetPageTerm-side")
            .ifEmpty { extractBalancedElementsByAttribute(containerHtml, "data-testid", "set-page-card-side") }
            .ifEmpty { extractBalancedElementsByExactClass(containerHtml, "SetPageTerm-sideContent") }

        if (sideContainers.isNotEmpty()) {
            val wordSideIdx = sideContainers.indexOfFirst {
                extractBalancedElementContent(it.innerHtml, "SetPageTerm-wordText") != null
            }
            val defSideIdx = sideContainers.indexOfFirst {
                extractBalancedElementContent(it.innerHtml, "SetPageTerm-definitionText") != null
            }

            val frontIdx = when {
                wordSideIdx >= 0 -> wordSideIdx
                sideContainers.size >= 2 && defSideIdx == 0 -> 1
                sideContainers.size == 1 && defSideIdx == 0 -> -1
                else -> 0
            }
            val backIdx = when {
                defSideIdx >= 0 && defSideIdx != frontIdx -> defSideIdx
                sideContainers.size >= 2 -> sideContainers.indices.firstOrNull { it != frontIdx } ?: -1
                else -> -1
            }

            fun toSelection(sideHtml: String, preferredTextClass: String): HtmlSideSelection {
                val sideContentHtml = extractBalancedElementContent(sideHtml, "SetPageTerm-sideContent") ?: sideHtml
                val preferredText = extractBalancedElementContent(sideContentHtml, preferredTextClass)
                    ?: extractBalancedElementContent(sideHtml, preferredTextClass)
                val textHtml = preferredText ?: sideContentHtml
                return HtmlSideSelection(
                    textHtml = textHtml,
                    imageSearchHtml = sideContentHtml
                )
            }

            val frontSel = if (frontIdx in sideContainers.indices) {
                toSelection(sideContainers[frontIdx].innerHtml, "SetPageTerm-wordText")
            } else {
                null
            }
            val backSel = if (backIdx in sideContainers.indices) {
                toSelection(sideContainers[backIdx].innerHtml, "SetPageTerm-definitionText")
            } else {
                null
            }
            return frontSel to backSel
        }

        // Minimal layout fallback when side wrapper elements are absent
        val rawWord = extractBalancedElementContent(containerHtml, "SetPageTerm-wordText")
        val rawDef = extractBalancedElementContent(containerHtml, "SetPageTerm-definitionText")
        val frontSel = rawWord?.let { HtmlSideSelection(textHtml = it, imageSearchHtml = it) }
        val backSel = rawDef?.let { HtmlSideSelection(textHtml = it, imageSearchHtml = it) }
        return frontSel to backSel
    }

    private data class ScannedHtmlTag(
        val start: Int,
        val end: Int, // exclusive
        val isClosing: Boolean,
        val isSelfClosing: Boolean,
        val tagName: String,
        val rawTag: String
    )

    private fun scanNextHtmlTag(html: String, fromIndex: Int): ScannedHtmlTag? {
        val len = html.length
        var i = fromIndex
        while (i < len) {
            val lt = html.indexOf('<', i)
            if (lt < 0 || lt + 1 >= len) return null

            // 1. Skip HTML comments <!-- ... -->
            if (html.startsWith("<!--", lt)) {
                val commentEnd = html.indexOf("-->", lt + 4)
                i = if (commentEnd >= 0) commentEnd + 3 else len
                continue
            }

            // 2. Skip doctype / processing instructions / declarations
            val nextCh = html[lt + 1]
            if (nextCh == '!' || nextCh == '?') {
                val gt = findTagEndRespectingQuotes(html, lt + 2)
                i = if (gt >= 0) gt + 1 else len
                continue
            }

            val isClosing = nextCh == '/'
            val nameStart = if (isClosing) lt + 2 else lt + 1
            if (nameStart >= len || !html[nameStart].isLetter()) {
                i = lt + 1
                continue
            }
            var nameEnd = nameStart
            while (nameEnd < len && (html[nameEnd].isLetterOrDigit() || html[nameEnd] == '-' || html[nameEnd] == ':')) {
                nameEnd++
            }
            val tagName = html.substring(nameStart, nameEnd).lowercase()
            val gt = findTagEndRespectingQuotes(html, nameEnd)
            if (gt < 0) return null

            val rawTag = html.substring(lt, gt + 1)
            // 3. Skip <script>...</script> and <style>...</style> contents so HTML-like strings aren't parsed as DOM
            if (!isClosing && (tagName == "script" || tagName == "style")) {
                val closeMatch = Regex("</$tagName\\s*>", RegexOption.IGNORE_CASE).find(html, gt + 1)
                i = if (closeMatch != null) closeMatch.range.last + 1 else len
                continue
            }

            val beforeGt = html.substring(nameEnd, gt).trimEnd()
            val isSelfClosing = !isClosing && (beforeGt.endsWith("/") || tagName in HTML_VOID_TAGS)
            return ScannedHtmlTag(
                start = lt,
                end = gt + 1,
                isClosing = isClosing,
                isSelfClosing = isSelfClosing,
                tagName = tagName,
                rawTag = rawTag
            )
        }
        return null
    }

    private fun findTagEndRespectingQuotes(html: String, fromIndex: Int): Int {
        var i = fromIndex
        var quote: Char? = null
        while (i < html.length) {
            val ch = html[i]
            if (quote != null) {
                if (ch == quote) quote = null
            } else {
                if (ch == '"' || ch == '\'') {
                    quote = ch
                } else if (ch == '>') {
                    return i
                }
            }
            i++
        }
        return -1
    }

    private fun parseHtmlAttribute(rawTag: String, attrName: String): String? {
        val len = rawTag.length
        var i = 0
        // Skip "<tagName"
        while (i < len && rawTag[i] != ' ' && rawTag[i] != '\t' && rawTag[i] != '\n' && rawTag[i] != '\r' && rawTag[i] != '>' && rawTag[i] != '/') {
            i++
        }
        while (i < len) {
            while (i < len && (rawTag[i].isWhitespace() || rawTag[i] == '/')) i++
            if (i >= len || rawTag[i] == '>') return null
            val nameStart = i
            while (i < len && rawTag[i] != '=' && !rawTag[i].isWhitespace() && rawTag[i] != '>' && rawTag[i] != '/') i++
            val name = rawTag.substring(nameStart, i)
            while (i < len && rawTag[i].isWhitespace()) i++
            if (i >= len || rawTag[i] != '=') {
                continue
            }
            i++ // skip '='
            while (i < len && rawTag[i].isWhitespace()) i++
            if (i >= len) return null
            val value = if (rawTag[i] == '"' || rawTag[i] == '\'') {
                val q = rawTag[i++]
                val valStart = i
                while (i < len && rawTag[i] != q) i++
                val v = rawTag.substring(valStart, i)
                if (i < len) i++
                v
            } else {
                val valStart = i
                while (i < len && !rawTag[i].isWhitespace() && rawTag[i] != '>') i++
                rawTag.substring(valStart, i)
            }
            if (name.equals(attrName, ignoreCase = true)) {
                return value
            }
        }
        return null
    }

    private fun extractBalancedElementsByExactClass(html: String, classNameToken: String): List<BalancedHtmlElement> {
        return extractBalancedElementsMatching(html) { tag ->
            val cls = parseHtmlAttribute(tag.rawTag, "class") ?: return@extractBalancedElementsMatching false
            cls.split(Regex("\\s+")).any { it == classNameToken }
        }
    }

    private fun extractBalancedElementsByAttribute(
        html: String,
        attrName: String,
        attrValue: String
    ): List<BalancedHtmlElement> {
        return extractBalancedElementsMatching(html) { tag ->
            val value = parseHtmlAttribute(tag.rawTag, attrName) ?: return@extractBalancedElementsMatching false
            value.equals(attrValue, ignoreCase = true)
        }
    }

    private fun extractBalancedElementsMatching(
        html: String,
        predicate: (ScannedHtmlTag) -> Boolean
    ): List<BalancedHtmlElement> {
        val results = mutableListOf<BalancedHtmlElement>()
        var searchFrom = 0
        while (searchFrom < html.length) {
            val tag = scanNextHtmlTag(html, searchFrom) ?: break
            if (tag.isClosing || !predicate(tag)) {
                searchFrom = tag.end
                continue
            }
            if (tag.isSelfClosing) {
                results.add(BalancedHtmlElement(openTag = tag.rawTag, innerHtml = ""))
                searchFrom = tag.end
                continue
            }
            val contentStart = tag.end
            val closeRange = findMatchingCloseTagRange(html, tag.tagName, contentStart)
            if (closeRange != null) {
                results.add(
                    BalancedHtmlElement(
                        openTag = tag.rawTag,
                        innerHtml = html.substring(contentStart, closeRange.first)
                    )
                )
                searchFrom = closeRange.last + 1
            } else {
                // Malformed unclosed element: capture through end of fragment and continue cleanly
                results.add(
                    BalancedHtmlElement(
                        openTag = tag.rawTag,
                        innerHtml = html.substring(contentStart)
                    )
                )
                break
            }
        }
        return results
    }

    private fun findMatchingCloseTagRange(html: String, tagName: String, contentStart: Int): IntRange? {
        val target = tagName.lowercase()
        var depth = 1
        var cursor = contentStart
        while (cursor < html.length) {
            val tag = scanNextHtmlTag(html, cursor) ?: return null
            cursor = tag.end
            if (tag.tagName != target || tag.isSelfClosing) continue
            if (tag.isClosing) {
                depth--
                if (depth == 0) {
                    return tag.start until tag.end
                }
            } else {
                depth++
            }
        }
        return null
    }

    private fun extractBalancedElementContent(html: String, classNameToken: String): String? {
        return extractBalancedElementsByExactClass(html, classNameToken).firstOrNull()?.innerHtml
    }

    private fun extractFirstImageSrc(html: String): String? {
        if (!html.contains("<img", ignoreCase = true)) return null
        val imgTags = mutableListOf<ScannedHtmlTag>()
        var cursor = 0
        while (cursor < html.length) {
            val tag = scanNextHtmlTag(html, cursor) ?: break
            cursor = tag.end
            if (!tag.isClosing && tag.tagName == "img") {
                imgTags.add(tag)
            }
        }
        // Prefer Quizlet term/card image classes before other images inside the side container
        val ordered = imgTags.sortedBy { tag ->
            val cls = parseHtmlAttribute(tag.rawTag, "class").orEmpty()
            if (cls.contains("SetPageTerm-image", ignoreCase = true) || cls.contains("Image", ignoreCase = true)) 0 else 1
        }
        for (tag in ordered) {
            val src = parseHtmlAttribute(tag.rawTag, "src")?.trim()
                ?.takeIf { it.startsWith("http", ignoreCase = true) }
                ?: parseHtmlAttribute(tag.rawTag, "data-src")?.trim()
                    ?.takeIf { it.startsWith("http", ignoreCase = true) }
            if (src != null) return src
        }
        return null
    }

    /**
     * Parses the JSON payload sent by our in-app WebView JS bridge.
     * Reconciles ALL available sources (WebAPI + __NEXT_DATA__ + DOM) rather than
     * dropping fallback sources when the API returns a partial result.
     */
    fun parseWebViewPayload(payloadJson: String, sourceUrl: String, fallbackTitle: String): ImportResult {
        return try {
            val root = json.parseToJsonElement(payloadJson).asJsonObjectOrNull()
                ?: return ImportResult.Error("Failed to parse Quizlet data: unexpected payload format.")
            val rawTitle = root["title"].asStringOrNull()?.trim()
                ?.removeSuffix("Flashcards | Quizlet")
                ?.removeSuffix("| Quizlet")
                ?.trim()
                ?.removeSuffix("Flashcards")
                ?.trim()
                ?.takeIf { it.isNotBlank() && !it.contains("Just a moment", ignoreCase = true) && !it.equals("Quizlet", ignoreCase = true) }
            val title = resolveImportTitle(explicitUserTitle = null, extractedTitle = rawTitle, fallbackTitle = fallbackTitle)

            val errorMsg = root["error"].asStringOrNull()?.takeIf { it.isNotBlank() }
            val apiError = root["apiError"].asStringOrNull()?.takeIf { it.isNotBlank() }
            val apiIncomplete = root["apiIncomplete"].asBooleanOrNull() == true
            val scrollTimedOut = root["scrollTimedOut"].asBooleanOrNull() == true
            var expectedCount = root["expectedCount"].asIntOrNull()?.takeIf { it > 0 }
            val fieldDiagnostics = mutableListOf<String>()

            if (root["expectedCount"] != null && root["expectedCount"] !is JsonNull && expectedCount == null) {
                fieldDiagnostics.add("Ignored malformed expectedCount field in WebView payload.")
            }

            val batches = mutableListOf<SourceCardBatch>()

            // 1. WebAPI items array (check both models and studiableItem arrays)
            val apiStats = CollectionStats()
            val apiCollected = mutableListOf<ImportedCardPair>()
            root["apiItems"]?.let { apiEl ->
                if (apiEl is JsonArray || apiEl is JsonObject) {
                    collectTermPairs(apiEl, apiCollected, source = "webapi", stats = apiStats)
                } else if (apiEl !is JsonNull) {
                    fieldDiagnostics.add("Ignored malformed apiItems field in WebView payload.")
                }
            }
            if (apiCollected.isNotEmpty()) {
                batches.add(SourceCardBatch("webapi", apiCollected))
            }

            // 2. ALWAYS check __NEXT_DATA__ string if present (reconciles partial API results!)
            val nextStats = CollectionStats()
            val nextData = root["nextData"].asStringOrNull()
            if (!nextData.isNullOrBlank()) {
                val nextExpected = extractExpectedCountFromJson(nextData)
                if (nextExpected != null && nextExpected > 0) {
                    expectedCount = maxOf(expectedCount ?: 0, nextExpected)
                }
                val nextCards = extractCardsFromAnyJson(nextData, source = "next_data", stats = nextStats)
                if (nextCards.isNotEmpty()) {
                    batches.add(SourceCardBatch("next_data", nextCards))
                }
            }

            // 3. ALWAYS check DOM scraped pairs (reconciles missing lazy-loaded/API cards!)
            val domCollected = mutableListOf<ImportedCardPair>()
            var domIncompleteCount = root["domIncompleteCount"].asIntOrNull()?.coerceAtLeast(0) ?: 0
            val domIncompleteIds = root["domIncompleteIds"].asJsonArrayOrNull()
                ?.mapNotNull { it.asStringOrNull()?.trim()?.takeIf { id -> id.isNotEmpty() } }
                ?.toSet()
                .orEmpty()
            val domPairsEl = root["domPairs"]
            val domPairs = domPairsEl.asJsonArrayOrNull()
            if (domPairsEl != null && domPairsEl !is JsonNull && domPairs == null) {
                fieldDiagnostics.add("Ignored malformed domPairs field in WebView payload.")
            }
            domPairs?.forEach { elem ->
                val obj = elem.asJsonObjectOrNull() ?: return@forEach
                val rawFront = obj["front"].asStringOrNull()?.let { normalizePreservingLayout(it) }.orEmpty()
                val rawBack = obj["back"].asStringOrNull()?.let { normalizePreservingLayout(it) }.orEmpty()
                val frontImgUrl = obj["frontImageUrl"].asStringOrNull()?.trim()?.takeIf { it.isNotBlank() }
                val backImgUrl = obj["backImageUrl"].asStringOrNull()?.trim()?.takeIf { it.isNotBlank() }
                val legacyImgUrl = obj["imageUrl"].asStringOrNull()?.trim()?.takeIf { it.isNotBlank() }
                val itemId = obj["sourceItemId"].asStringOrNull()?.trim()?.takeIf { it.isNotBlank() }
                val f = rawFront.ifBlank { if (frontImgUrl != null) "[Image]" else "" }
                val b = rawBack.ifBlank { if (backImgUrl != null) "[Image]" else "" }
                if (f.isNotBlank() && b.isNotBlank()) {
                    val unsupported = if (rawFront.isBlank() || rawBack.isBlank()) "Image-only or non-text media side preserved." else null
                    domCollected.add(
                        ImportedCardPair(
                            front = f,
                            back = b,
                            imageUrl = backImgUrl ?: frontImgUrl ?: legacyImgUrl,
                            source = "dom",
                            sourceItemId = itemId,
                            unsupportedMediaNote = unsupported,
                            frontImageUrl = frontImgUrl,
                            backImageUrl = backImgUrl
                        )
                    )
                } else if (f.isNotBlank() || b.isNotBlank()) {
                    domIncompleteCount++
                }
            }
            if (domCollected.isNotEmpty()) {
                batches.add(SourceCardBatch("dom", domCollected))
            }

            val merged = reconcileSourceBatches(batches)
            if (merged.isNotEmpty()) {
                val mergedIds = merged.mapNotNull { it.sourceItemId }.toSet()
                // Resolve transient DOM incomplete warnings when the final merged result contains those card IDs
                val unresolvedDomIncomplete = if (domIncompleteIds.isNotEmpty()) {
                    domIncompleteIds.count { it !in mergedIds }
                } else {
                    domIncompleteCount
                }
                val missingFromExpected = expectedCount != null && merged.size < expectedCount!!
                val totalIncompleteItems = apiStats.incompleteCount + nextStats.incompleteCount + unresolvedDomIncomplete
                val hasUnrecoveredGaps = totalIncompleteItems > 0 && (expectedCount == null || merged.size < expectedCount!!)
                val isIncomplete = missingFromExpected ||
                    scrollTimedOut ||
                    (apiIncomplete && (expectedCount == null || merged.size < expectedCount!!)) ||
                    hasUnrecoveredGaps
                val unsupportedCount = merged.count { !it.unsupportedMediaNote.isNullOrBlank() }
                val details = buildList {
                    apiError?.let { add(it) }
                    errorMsg?.let { add(it) }
                    if (scrollTimedOut) {
                        add("Stopped scrolling before reaching the bottom of the page; some lower cards may be missing.")
                    }
                    if (totalIncompleteItems > 0) {
                        add("$totalIncompleteItems card(s) were skipped because a front or back side was missing.")
                    }
                    addAll(fieldDiagnostics)
                }
                val warning = buildImportWarning(
                    extractedCount = merged.size,
                    expectedCount = expectedCount,
                    isIncomplete = isIncomplete,
                    unsupportedMediaCount = unsupportedCount,
                    details = details
                )
                ImportResult.Success(
                    ImportedStudySet(
                        title = title,
                        sourceUrl = sourceUrl,
                        cards = merged,
                        expectedCardCount = expectedCount,
                        isIncomplete = isIncomplete,
                        warningMessage = warning,
                        extractionSources = batches.map { it.source }.distinct(),
                        extractedTitle = rawTitle,
                        unsupportedMediaCount = unsupportedCount
                    )
                )
            } else {
                ImportResult.Error(
                    errorMsg ?: apiError ?: "No flashcards found yet. If Quizlet shows a verification check or login prompt, complete it in the browser view and tap Extract again.",
                    isAccessRestricted = true
                )
            }
        } catch (e: Exception) {
            ImportResult.Error("Failed to parse Quizlet data: ${e.localizedMessage ?: "Unknown error"}")
        }
    }

    /**
     * Reconciles cards across multiple extraction sources (e.g., webapi + next_data + dom).
     *
     * Rules:
     * - Deduplicates across sources by stable Quizlet [ImportedCardPair.sourceItemId] first.
     * - When IDs are absent, matches conservatively by exact normalized (front, back) across
     *   DIFFERENT sources only — never drops distinct cards within the same source.
     * - Enriches an already-matched card with missing imageUrl / notes / sourceItemId.
     */
    private fun reconcileSourceBatches(batches: List<SourceCardBatch>): List<ImportedCardPair> {
        if (batches.isEmpty()) return emptyList()
        val result = mutableListOf<ImportedCardPair>()
        val indexBySourceId = HashMap<String, Int>()
        // Maps exact normalized (front, back) -> list of (resultIndex, originSource)
        val indexByContent = HashMap<Pair<String, String>, MutableList<Pair<Int, String>>>()

        for (batch in batches) {
            val currentSource = batch.source
            val usedMatchIndicesThisSource = mutableSetOf<Int>()

            for (card in batch.cards) {
                val sid = card.sourceItemId?.takeIf { it.isNotBlank() }
                if (sid != null) {
                    val existingIdx = indexBySourceId[sid]
                    if (existingIdx != null) {
                        result[existingIdx] = enrichCard(result[existingIdx], card)
                        usedMatchIndicesThisSource.add(existingIdx)
                        continue
                    }
                }

                val key = ImportDuplicateDetector.exactKey(card.front, card.back)
                val candidates = indexByContent[key].orEmpty()
                // Only merge with a card from a DIFFERENT extraction source that hasn't already been claimed by this source
                val matchIdx = candidates.firstOrNull { (idx, originSource) ->
                    originSource != currentSource &&
                        idx !in usedMatchIndicesThisSource &&
                        (sid == null || result[idx].sourceItemId == null || result[idx].sourceItemId == sid)
                }?.first

                if (matchIdx != null) {
                    result[matchIdx] = enrichCard(result[matchIdx], card)
                    usedMatchIndicesThisSource.add(matchIdx)
                    if (sid != null && result[matchIdx].sourceItemId != null) {
                        indexBySourceId.putIfAbsent(result[matchIdx].sourceItemId!!, matchIdx)
                    }
                } else {
                    val newIdx = result.size
                    val stored = if (card.source == null) card.copy(source = currentSource) else card
                    result.add(stored)
                    if (sid != null) {
                        indexBySourceId[sid] = newIdx
                    }
                    indexByContent.getOrPut(key) { mutableListOf() }.add(newIdx to currentSource)
                }
            }
        }
        return result
    }

    private fun enrichCard(primary: ImportedCardPair, secondary: ImportedCardPair): ImportedCardPair {
        val mergedFrontImage = primary.frontImageUrl ?: secondary.frontImageUrl
        val mergedBackImage = primary.backImageUrl ?: secondary.backImageUrl
        val mergedImage = mergedBackImage ?: mergedFrontImage ?: primary.imageUrl ?: secondary.imageUrl
        val mergedNotes = primary.notes.ifBlank { secondary.notes }
        val mergedId = primary.sourceItemId ?: secondary.sourceItemId
        val mergedUnsupported = primary.unsupportedMediaNote ?: secondary.unsupportedMediaNote
        return primary.copy(
            imageUrl = mergedImage,
            notes = mergedNotes,
            sourceItemId = mergedId,
            unsupportedMediaNote = mergedUnsupported,
            frontImageUrl = mergedFrontImage,
            backImageUrl = mergedBackImage
        )
    }

    private fun buildImportWarning(
        extractedCount: Int,
        expectedCount: Int?,
        isIncomplete: Boolean,
        unsupportedMediaCount: Int,
        details: List<String> = emptyList()
    ): String? {
        val parts = mutableListOf<String>()
        if (expectedCount != null && extractedCount < expectedCount) {
            parts.add("Incomplete import: extracted $extractedCount of $expectedCount expected card(s).")
        } else if (isIncomplete) {
            parts.add("Import may be incomplete ($extractedCount card(s) extracted).")
        }
        if (unsupportedMediaCount > 0) {
            parts.add("$unsupportedMediaCount card(s) contained image-only or unsupported media (references preserved).")
        }
        val cleanDetails = details.map { it.trim() }.filter { it.isNotBlank() }.distinct()
        if (isIncomplete && cleanDetails.isNotEmpty()) {
            parts.add(cleanDetails.joinToString(" "))
        }
        return parts.joinToString(" ").takeIf { it.isNotBlank() }
    }

    /**
     * Parses manual pasted text supporting:
     * - Multiline flashcards and multiline MCQs (blank-line-separated blocks)
     * - Explicit Q:/A:, Question:/Answer:, and Rationale:/Explanation: sections
     * - Questions containing commas, semicolons, hyphens, and other punctuation
     * - Backward-compatible single-line Tab, ' :: ', ' - ', semicolon, and comma pairs
     */
    fun parseManualText(title: String, rawText: String): ImportResult {
        val cleanTitle = title.trim().ifBlank { "Imported Study Set" }
        val normalized = rawText.replace("\r\n", "\n").replace("\r", "\n").trim()
        if (normalized.isBlank()) {
            return ImportResult.Error("No text provided to import.")
        }

        val pairs = mutableListOf<ImportedCardPair>()

        // 1. Split on blank lines, then classify each block independently so stacked
        //    single-line Tab / " :: " rows are never collapsed into one giant card.
        val blocks = normalized.split(Regex("\\n[ \\t]*\\n+"))
            .map { it.trim() }
            .filter { it.isNotBlank() }

        for (block in blocks) {
            if (!block.contains('\n')) {
                parseSingleManualLine(block)?.let { pairs.add(it) }
                continue
            }

            val nonBlankLines = block.lines().map { it.trimEnd() }.filter { it.isNotBlank() }
            val hasHeaders = ANSWER_HEADER_REGEX.containsMatchIn(block) ||
                QUESTION_HEADER_REGEX.containsMatchIn(block)

            if (hasHeaders) {
                parseManualBlock(block)?.let { pairs.add(it) }
                continue
            }

            val strongDelimiterIndices = nonBlankLines.indices.filter { idx ->
                isStrongCardDelimiterLine(nonBlankLines[idx])
            }
            val otherLinesLookLikeCards = strongDelimiterIndices.size == 1 && nonBlankLines.indices.any { idx ->
                idx != strongDelimiterIndices[0] && isStandaloneWeakCardLine(nonBlankLines[idx])
            }

            val treatAsSingleBlock = strongDelimiterIndices.size == 1 && !otherLinesLookLikeCards

            if (treatAsSingleBlock) {
                parseManualBlock(block)?.let { pairs.add(it) }
            } else {
                // Group consecutive non-delimiter lines onto the preceding card if it started with a strong delimiter
                val grouped = mutableListOf<String>()
                for (line in nonBlankLines) {
                    val startsNewCard = isStrongCardDelimiterLine(line) || isStandaloneWeakCardLine(line)
                    if (startsNewCard || grouped.isEmpty()) {
                        grouped.add(line)
                    } else {
                        grouped[grouped.lastIndex] = grouped.last() + "\n" + line
                    }
                }
                for (entry in grouped) {
                    if (entry.contains('\n')) {
                        parseManualBlock(entry)?.let { pairs.add(it) }
                    } else {
                        parseSingleManualLine(entry)?.let { pairs.add(it) }
                    }
                }
            }
        }

        if (pairs.isEmpty()) {
            return ImportResult.Error(
                "No valid term/definition pairs found. Separate each question and answer with Tab, ' :: ', blank-line blocks with 'Answer:'/'Rationale:', or ' - '."
            )
        }
        return ImportResult.Success(
            ImportedStudySet(
                title = cleanTitle,
                sourceUrl = null,
                cards = pairs,
                extractionSources = listOf("manual"),
                extractedTitle = title.trim().takeIf { it.isNotBlank() }
            )
        )
    }

    private fun parseManualBlock(block: String): ImportedCardPair? {
        // Priority 1: Explicit Tab delimiter between front and back (preserves internal newlines/punctuation)
        val tabIdx = block.indexOf('\t')
        if (tabIdx > 0) {
            val front = block.substring(0, tabIdx).trim()
            val rest = block.substring(tabIdx + 1).trim()
            val (back, notes) = splitBackAndRationale(rest)
            if (front.isNotBlank() && back.isNotBlank()) {
                return ImportedCardPair(front = front, back = back, notes = notes, source = "manual")
            }
        }

        // Priority 2: Explicit " :: " delimiter
        val colonIdx = block.indexOf(" :: ")
        if (colonIdx > 0) {
            val front = block.substring(0, colonIdx).trim()
            val rest = block.substring(colonIdx + 4).trim()
            val (back, notes) = splitBackAndRationale(rest)
            if (front.isNotBlank() && back.isNotBlank()) {
                return ImportedCardPair(front = front, back = back, notes = notes, source = "manual")
            }
        }

        // Priority 3: Answer: / Correct Answer: / A: line header (supports multiline MCQ stems + choices + rationale!)
        val answerMatch = ANSWER_HEADER_REGEX.find(block)
        if (answerMatch != null && answerMatch.range.first > 0) {
            val rawFront = block.substring(0, answerMatch.range.first).trim()
                .replace(QUESTION_HEADER_REGEX, "")
                .trim()
            val afterAnswer = block.substring(answerMatch.range.last + 1).trim()
            val (back, notes) = splitBackAndRationale(afterAnswer)
            if (rawFront.isNotBlank() && back.isNotBlank()) {
                return ImportedCardPair(front = rawFront, back = back, notes = notes, source = "manual")
            }
        }

        // Priority 4: Single-line fallback inside block
        if (!block.contains('\n')) {
            return parseSingleManualLine(block)
        }
        return null
    }

    private fun parseSingleManualLine(rawLine: String): ImportedCardPair? {
        val line = rawLine.trim()
        if (line.isBlank()) return null

        // Never split an MCQ choice line as a standalone card when using weak punctuation
        val looksLikeMcqLine = Regex("""^[A-Ja-j][.):]\s+\S+""").containsMatchIn(line)

        val parts = when {
            line.contains("\t") -> line.split("\t", limit = 2)
            line.contains(" :: ") -> line.split(" :: ", limit = 2)
            looksLikeMcqLine -> emptyList()
            line.contains(" - ") -> {
                // Use LAST " - " only if first side is short? No — preserve standard first " - " for term - def
                // unless line has explicit Answer: marker
                val answerIdx = line.indexOf("Answer:", ignoreCase = true)
                if (answerIdx > 0) {
                    listOf(line.substring(0, answerIdx), line.substring(answerIdx + 7))
                } else {
                    line.split(" - ", limit = 2)
                }
            }
            line.contains(";") -> {
                // Don't split a question containing semicolons unless there is only one semicolon
                if (line.count { it == ';' } == 1 && !line.trimEnd().endsWith('?')) {
                    line.split(";", limit = 2)
                } else {
                    emptyList()
                }
            }
            line.contains(",") -> {
                // Don't split natural-language questions containing commas/question marks
                if (line.count { it == ',' } == 1 && !line.contains('?')) {
                    line.split(",", limit = 2)
                } else {
                    emptyList()
                }
            }
            else -> emptyList()
        }

        if (parts.size == 2 && parts[0].isNotBlank() && parts[1].isNotBlank()) {
            val (back, notes) = splitBackAndRationale(parts[1].trim())
            return ImportedCardPair(front = parts[0].trim(), back = back, notes = notes, source = "manual")
        }
        return null
    }

    private fun splitBackAndRationale(rawBack: String): Pair<String, String> {
        val rationaleMatch = RATIONALE_HEADER_REGEX.find(rawBack)
        return if (rationaleMatch != null && rationaleMatch.range.first > 0) {
            val back = rawBack.substring(0, rationaleMatch.range.first).trim()
            val rationale = rawBack.substring(rationaleMatch.range.last + 1).trim()
            back to rationale
        } else {
            rawBack.trim() to ""
        }
    }

    private data class CollectionStats(
        var incompleteCount: Int = 0
    )

    private data class WebApiPage(
        val cards: List<ImportedCardPair>,
        val nextPagingToken: String?,
        val expectedCardCount: Int? = null,
        val extractedTitle: String? = null,
        val parseError: String? = null,
        val incompleteItemCount: Int = 0
    )

    private fun isStrongCardDelimiterLine(line: String): Boolean {
        val tabIdx = line.indexOf('\t')
        if (tabIdx > 0 && line.substring(0, tabIdx).isNotBlank() && line.substring(tabIdx + 1).isNotBlank()) {
            val left = line.substring(0, tabIdx).trim()
            if (!NON_CARD_PREFIX_REGEX.containsMatchIn(left)) return true
        }
        val colonIdx = line.indexOf(" :: ")
        if (colonIdx > 0 && line.substring(0, colonIdx).isNotBlank() && line.substring(colonIdx + 4).isNotBlank()) {
            val left = line.substring(0, colonIdx).trim()
            if (!NON_CARD_PREFIX_REGEX.containsMatchIn(left)) return true
        }
        return false
    }

    private fun isStandaloneWeakCardLine(line: String): Boolean {
        val trimmed = line.trim()
        if (trimmed.isBlank()) return false
        if (trimmed.startsWith("-") || trimmed.startsWith("*") || trimmed.startsWith("•")) return false
        if (NON_CARD_PREFIX_REGEX.containsMatchIn(trimmed)) return false
        if (Regex("""^[A-Ja-j][.):]\s+\S+""").containsMatchIn(trimmed)) return false
        val dashIdx = trimmed.indexOf(" - ")
        return dashIdx > 0 &&
            trimmed.substring(0, dashIdx).isNotBlank() &&
            trimmed.substring(dashIdx + 3).isNotBlank()
    }

    private fun parseWebApiResponsePage(jsonStr: String, source: String = "webapi"): WebApiPage {
        val cards = mutableListOf<ImportedCardPair>()
        val stats = CollectionStats()
        val diagnostics = mutableListOf<String>()
        var nextToken: String? = null
        var expectedCount: Int? = null
        var extractedTitle: String? = null
        var parseError: String? = null
        try {
            val root = json.parseToJsonElement(jsonStr).asJsonObjectOrNull()
                ?: return WebApiPage(
                    cards = emptyList(),
                    nextPagingToken = null,
                    parseError = "Root JSON element is not an object."
                )
            val responsesEl = root["responses"]
            val responses = responsesEl.asJsonArrayOrNull()
            if (responsesEl != null && responsesEl !is JsonNull && responses == null) {
                diagnostics.add("Unexpected 'responses' field type in WebAPI response.")
            }

            if (responses != null && responses.isNotEmpty()) {
                for (respEl in responses) {
                    val respObj = respEl.asJsonObjectOrNull()
                    if (respObj == null) {
                        if (respEl !is JsonNull) {
                            diagnostics.add("Skipped malformed entry in WebAPI 'responses' array.")
                        }
                        continue
                    }
                    val pagingEl = respObj["paging"]
                    val pagingObj = pagingEl.asJsonObjectOrNull()
                    if (pagingEl != null && pagingEl !is JsonNull && pagingObj == null) {
                        diagnostics.add("Ignored malformed 'paging' metadata in WebAPI response.")
                    }
                    if (nextToken == null) {
                        nextToken = pagingObj?.get("token").asStringOrNull()
                    }
                    val pagingTotal = pagingObj?.get("total").asIntOrNull()?.takeIf { it > 0 }
                    if (pagingTotal != null) {
                        expectedCount = maxOf(expectedCount ?: 0, pagingTotal)
                    }
                    if (extractedTitle.isNullOrBlank()) {
                        extractedTitle = extractSetTitleFromElement(respObj)
                    }
                    val models = respObj["models"]
                    if (models != null && models !is JsonNull) {
                        collectTermPairs(models, cards, source = source, stats = stats)
                    } else {
                        collectTermPairs(respObj, cards, source = source, stats = stats)
                    }
                }
            }

            if (expectedCount == null) {
                expectedCount = extractExpectedCountFromElement(root)
            }
            if (extractedTitle.isNullOrBlank()) {
                extractedTitle = extractSetTitleFromElement(root)
            }
            if (cards.isEmpty()) {
                collectTermPairs(root, cards, source = source, stats = stats)
            }
            if (diagnostics.isNotEmpty() && cards.isEmpty()) {
                parseError = diagnostics.joinToString(" ")
            }
        } catch (e: Exception) {
            if (cards.isEmpty()) {
                parseError = e.localizedMessage ?: "Invalid JSON"
            } else {
                diagnostics.add("Partial JSON parse issue: ${e.localizedMessage ?: "Unknown error"}")
            }
        }
        return WebApiPage(
            cards = cards,
            nextPagingToken = nextToken,
            expectedCardCount = expectedCount,
            extractedTitle = extractedTitle,
            parseError = parseError,
            incompleteItemCount = stats.incompleteCount
        )
    }

    private fun extractExpectedCountFromJson(jsonStr: String): Int? =
        runCatching { extractExpectedCountFromElement(json.parseToJsonElement(jsonStr)) }.getOrNull()

    private fun extractExpectedCountFromElement(element: JsonElement): Int? {
        var best: Int? = null
        fun visit(el: JsonElement) {
            when (el) {
                is JsonObject -> {
                    for (key in listOf("numTerms", "totalCount", "termCount", "studiableItemCount", "expectedCardCount")) {
                        val v = el[key].asIntOrNull()
                        if (v != null && v > 0 && (best == null || v > best!!)) {
                            best = v
                        }
                    }
                    el.values.forEach { visit(it) }
                }
                is JsonArray -> el.forEach { visit(it) }
                else -> Unit
            }
        }
        visit(element)
        return best
    }

    private fun extractSetTitleFromElement(element: JsonElement): String? {
        var found: String? = null
        fun visit(el: JsonElement) {
            if (found != null) return
            when (el) {
                is JsonObject -> {
                    val sets = el["set"].asJsonArrayOrNull()
                    val setTitle = sets?.firstOrNull()?.asJsonObjectOrNull()?.get("title").asStringOrNull()?.trim()
                    if (!setTitle.isNullOrBlank()) {
                        found = setTitle
                        return
                    }
                    el.values.forEach { visit(it) }
                }
                is JsonArray -> el.forEach { visit(it) }
                else -> Unit
            }
        }
        visit(element)
        return found
    }

    fun extractCardsFromAnyJson(jsonStr: String, source: String = "next_data"): List<ImportedCardPair> =
        extractCardsFromAnyJson(jsonStr, source, null)

    private fun extractCardsFromAnyJson(
        jsonStr: String,
        source: String,
        stats: CollectionStats?
    ): List<ImportedCardPair> {
        val results = mutableListOf<ImportedCardPair>()
        runCatching {
            val root = json.parseToJsonElement(jsonStr)
            collectTermPairs(root, results, source = source, stats = stats)
        }
        return results
    }

    private data class SideContent(
        val text: String,
        val imageUrl: String? = null,
        val unsupportedMediaNote: String? = null
    )

    private data class IndexedCardSide(
        val index: Int,
        val sideId: Int?,
        val label: String,
        val obj: JsonObject
    )

    private fun selectFrontAndBackSides(cardSides: JsonArray): Pair<JsonObject?, JsonObject?> {
        val indexed = cardSides.mapIndexedNotNull { idx, elem ->
            val obj = elem.asJsonObjectOrNull() ?: return@mapIndexedNotNull null
            val sideId = obj["sideId"].asIntOrNull()
            val label = obj["label"].asStringOrNull()?.trim()?.lowercase().orEmpty()
            IndexedCardSide(idx, sideId, label, obj)
        }
        if (indexed.size < 2) return null to null

        // 1. Prefer semantic labels first so conflicting sideIds can never swap or collide sides
        var front = indexed.firstOrNull { it.label in FRONT_SIDE_LABELS }
        var back = indexed.firstOrNull { it.label in BACK_SIDE_LABELS && it.index != front?.index }

        val hasDistinctSideIds = indexed.mapNotNull { it.sideId }.toSet().size >= 2

        // 2. Use sideId only when semantic label is absent and sideIds are genuinely distinct
        if (front == null && hasDistinctSideIds) {
            front = indexed.firstOrNull { it.sideId == 0 && it.index != back?.index }
        }
        if (back == null && hasDistinctSideIds) {
            back = indexed.firstOrNull { it.sideId == 1 && it.index != front?.index }
        }

        // 3. Safe positional fallback that guarantees front and back are never the same source side
        if (front == null) {
            front = indexed.firstOrNull { it.index != back?.index }
        }
        if (back == null) {
            back = indexed.firstOrNull { it.index != front?.index }
        }

        return front?.obj to back?.obj
    }

    private fun collectTermPairs(
        element: JsonElement,
        out: MutableList<ImportedCardPair>,
        source: String = "webapi",
        stats: CollectionStats? = null
    ) {
        when (element) {
            is JsonObject -> {
                // Format 1: Quizlet WebAPI 3.4 studiableItem with cardSides
                val cardSides = element["cardSides"] as? JsonArray
                if (cardSides != null && cardSides.size >= 2) {
                    val (frontSide, backSide) = selectFrontAndBackSides(cardSides)
                    val frontContent = extractSideContent(frontSide)
                    val backContent = extractSideContent(backSide)
                    val frontImgUrl = frontContent.imageUrl
                    val backImgUrl = backContent.imageUrl
                    val frontText = frontContent.text.ifBlank { if (frontImgUrl != null) "[Image]" else "" }
                    val backText = backContent.text.ifBlank { if (backImgUrl != null) "[Image]" else "" }
                    val unsupported = listOfNotNull(frontContent.unsupportedMediaNote, backContent.unsupportedMediaNote)
                        .distinct()
                        .joinToString(" ")
                        .takeIf { it.isNotBlank() }

                    if (frontText.isNotBlank() && backText.isNotBlank()) {
                        val itemId = element["id"].asStringOrNull()?.takeIf { it.isNotBlank() }
                        val notes = extractExtraRationale(element)
                        out.add(
                            ImportedCardPair(
                                front = frontText,
                                back = backText,
                                imageUrl = backImgUrl ?: frontImgUrl,
                                notes = notes,
                                source = source,
                                sourceItemId = itemId,
                                unsupportedMediaNote = unsupported,
                                frontImageUrl = frontImgUrl,
                                backImageUrl = backImgUrl
                            )
                        )
                    } else if (frontText.isNotBlank() || backText.isNotBlank()) {
                        // Never fabricate "[Empty side]" or borrow the front image as a fake back!
                        stats?.let { it.incompleteCount++ }
                    }
                    return
                }

                // Format 2: Legacy / __NEXT_DATA__ term with word + definition (including richText & independent images)
                val hasTermShape = (element.containsKey("word") || element.containsKey("wordRichText")) &&
                    (element.containsKey("definition") || element.containsKey("definitionRichText"))
                if (hasTermShape) {
                    val wordPlain = (element["word"] as? JsonPrimitive)?.contentOrNull?.let { normalizePreservingLayout(it) }
                    val defPlain = (element["definition"] as? JsonPrimitive)?.contentOrNull?.let { normalizePreservingLayout(it) }
                    val wordRich = element["wordRichText"]?.let { extractRichText(it) }?.takeIf { it.isNotBlank() }
                    val defRich = element["definitionRichText"]?.let { extractRichText(it) }?.takeIf { it.isNotBlank() }

                    val frontImgUrl = extractFirstHttpUrl(
                        element["wordPhotoUrl"],
                        element["frontImageUrl"],
                        (element["wordImage"] as? JsonObject)?.get("url")
                    )
                    // Historically Quizlet term-level photoUrl/imageUrl belongs to the definition side
                    val backImgUrl = extractFirstHttpUrl(
                        element["definitionPhotoUrl"],
                        element["backImageUrl"],
                        (element["definitionImage"] as? JsonObject)?.get("url"),
                        element["photoUrl"],
                        element["imageUrl"],
                        (element["image"] as? JsonObject)?.get("url")
                    )

                    val fRaw = wordPlain?.takeIf { it.isNotBlank() } ?: wordRich.orEmpty()
                    val bRaw = defPlain?.takeIf { it.isNotBlank() } ?: defRich.orEmpty()
                    val f = fRaw.ifBlank { if (frontImgUrl != null) "[Image]" else "" }
                    val b = bRaw.ifBlank { if (backImgUrl != null) "[Image]" else "" }
                    if (f.isNotBlank() && b.isNotBlank()) {
                        val itemId = (element["id"] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() }
                        val notes = extractExtraRationale(element)
                        val unsupported = if (fRaw.isBlank() || bRaw.isBlank()) "Image-only or non-text media side preserved." else null
                        out.add(
                            ImportedCardPair(
                                front = f,
                                back = b,
                                imageUrl = backImgUrl ?: frontImgUrl,
                                notes = notes,
                                source = source,
                                sourceItemId = itemId,
                                unsupportedMediaNote = unsupported,
                                frontImageUrl = frontImgUrl,
                                backImageUrl = backImgUrl
                            )
                        )
                    } else if (f.isNotBlank() || b.isNotBlank()) {
                        stats?.let { it.incompleteCount++ }
                    }
                    return
                }

                element.values.forEach { collectTermPairs(it, out, source = source, stats = stats) }
            }
            is JsonArray -> element.forEach { collectTermPairs(it, out, source = source, stats = stats) }
            else -> Unit
        }
    }

    private fun extractFirstHttpUrl(vararg candidates: JsonElement?): String? {
        for (el in candidates) {
            val url = (el as? JsonPrimitive)?.contentOrNull?.trim()
            if (!url.isNullOrBlank() && url.startsWith("http", ignoreCase = true)) {
                return url
            }
        }
        return null
    }

    private fun extractExtraRationale(element: JsonObject): String {
        val rationale = (element["rationale"] ?: element["explanation"])
            ?.let { it as? JsonPrimitive }
            ?.contentOrNull
            ?.let { normalizePreservingLayout(it) }
            .orEmpty()
        return rationale
    }

    private fun extractTextFromJsonObject(obj: JsonObject): String? {
        val candidates = listOf("plainText", "text", "value", "markdown", "html", "attributedText", "caption")
        for (key in candidates) {
            val raw = obj[key] ?: continue
            val extracted = when (raw) {
                is JsonPrimitive -> raw.contentOrNull?.let {
                    if (key == "html" || it.contains('<') || it.contains('&')) cleanHtmlText(it) else normalizePreservingLayout(it)
                }
                is JsonObject, is JsonArray -> extractRichText(raw)
            }?.takeIf { it.isNotBlank() }
            if (extracted != null) return extracted
        }
        val rich = obj["richText"]?.let { extractRichText(it) }?.takeIf { it.isNotBlank() }
        if (rich != null) return rich
        val latex = (obj["latex"] ?: obj["formula"])?.let { it as? JsonPrimitive }?.contentOrNull?.trim()?.takeIf { it.isNotBlank() }
        return latex
    }

    private fun extractSideContent(sideElement: JsonElement?): SideContent {
        val obj = sideElement as? JsonObject ?: return SideContent("")
        val mediaArr = obj["media"] as? JsonArray
        val textParts = mutableListOf<String>()
        var imageUrl: String? = null
        val unsupportedNotes = mutableListOf<String>()

        if (mediaArr != null) {
            for (m in mediaArr) {
                val mObj = m as? JsonObject ?: continue
                val mediaTypeInt = (mObj["type"] as? JsonPrimitive)?.intOrNull
                val mediaTypeStr = (mObj["type"] as? JsonPrimitive)?.contentOrNull?.lowercase()

                val candidateText = extractTextFromJsonObject(mObj)
                if (!candidateText.isNullOrBlank()) {
                    textParts.add(candidateText)
                }

                // Preserve image/audio/unknown media references & URLs
                val url = extractFirstHttpUrl(mObj["url"], mObj["src"], mObj["imageUrl"])
                val isImage = mediaTypeInt == 2 || mediaTypeStr == "image" ||
                    (url != null && Regex("""\.(png|jpe?g|gif|webp|svg|bmp)(\?|$)""", RegexOption.IGNORE_CASE).containsMatchIn(url))
                val isAudio = mediaTypeInt == 3 || mediaTypeStr == "audio" ||
                    (url != null && Regex("""\.(mp3|m4a|wav|ogg)(\?|$)""", RegexOption.IGNORE_CASE).containsMatchIn(url))

                if (isImage && url != null && imageUrl == null) {
                    imageUrl = url
                } else if (isAudio && url != null) {
                    unsupportedNotes.add("Audio media preserved as reference.")
                    if (candidateText.isNullOrBlank()) {
                        textParts.add("[Audio: $url]")
                    }
                } else if (candidateText.isNullOrBlank() && url != null && imageUrl == null) {
                    unsupportedNotes.add("Media reference preserved.")
                    textParts.add("[Media: $url]")
                }
            }
        }

        // Fallback: check side-level text fields when media array is absent or contained no text
        if (textParts.isEmpty()) {
            extractTextFromJsonObject(obj)?.let { textParts.add(it) }
        }

        val combinedText = textParts.joinToString("\n").trim()
        if (combinedText.isBlank() && imageUrl != null) {
            unsupportedNotes.add("Image-only side preserved.")
        }
        return SideContent(
            text = combinedText,
            imageUrl = imageUrl,
            unsupportedMediaNote = unsupportedNotes.distinct().joinToString(" ").takeIf { it.isNotBlank() }
        )
    }

    private fun extractRichText(element: JsonElement): String {
        return when (element) {
            is JsonPrimitive -> {
                val content = element.contentOrNull.orEmpty().trim()
                if (content.startsWith("{") || content.startsWith("[")) {
                    val nested = runCatching { json.parseToJsonElement(content) }.getOrNull()
                    if (nested != null) return extractRichText(nested)
                }
                if (content.contains('<') || content.contains('&')) cleanHtmlText(content) else normalizePreservingLayout(content)
            }
            is JsonObject -> {
                val type = (element["type"] as? JsonPrimitive)?.contentOrNull?.lowercase()
                when (type) {
                    "hardbreak", "hard_break", "br" -> "\n"
                    "text" -> (element["text"] as? JsonPrimitive)?.contentOrNull.orEmpty()
                    "paragraph", "heading", "listitem", "list_item", "blockquote" -> {
                        val inner = element["content"]?.let { extractRichText(it) }.orEmpty()
                        if (inner.isNotBlank()) "$inner\n" else ""
                    }
                    else -> {
                        val content = element["content"]
                        val text = (element["text"] as? JsonPrimitive)?.contentOrNull
                        val value = (element["value"] as? JsonPrimitive)?.contentOrNull
                        if (content != null) extractRichText(content) else (text ?: value.orEmpty())
                    }
                }
            }
            is JsonArray -> element.joinToString("") { extractRichText(it) }.let { normalizePreservingLayout(it) }
            else -> ""
        }
    }

    private fun normalizePreservingLayout(raw: String): String {
        return raw
            .replace("\r\n", "\n")
            .replace("\r", "\n")
            .replace('\u00A0', ' ')
            .split('\n')
            .joinToString("\n") { it.trimEnd() }
            .replace(Regex("\\n{3,}"), "\n\n")
            .trim()
    }

    private fun looksLikeBotChallenge(content: String): Boolean {
        return content.contains("cf-browser-verification", ignoreCase = true) ||
            content.contains("Just a moment...", ignoreCase = true) ||
            content.contains("challenge-platform", ignoreCase = true) ||
            content.contains("Enable JavaScript and cookies to continue", ignoreCase = true)
    }

    private fun extractTitle(html: String): String? {
        val ogTitle = Regex("<meta[^>]*property=\"og:title\"[^>]*content=\"([^\"]+)\"", RegexOption.IGNORE_CASE)
            .find(html)?.groupValues?.getOrNull(1)
        val tagTitle = Regex("""<title>(.*?)</title>""", setOf(RegexOption.DOT_MATCHES_ALL, RegexOption.IGNORE_CASE))
            .find(html)?.groupValues?.getOrNull(1)
        val raw = (ogTitle ?: tagTitle)?.let { cleanHtmlText(it).replace('\n', ' ').trim() } ?: return null
        return raw.removeSuffix("Flashcards | Quizlet").removeSuffix("| Quizlet").trim().removeSuffix("Flashcards").trim().ifBlank { null }
    }

    private fun cleanHtmlText(raw: String): String {
        if (!raw.contains('<')) {
            return normalizePreservingLayout(decodeHtmlEntities(raw))
        }
        val out = StringBuilder(raw.length)
        var i = 0
        val len = raw.length
        while (i < len) {
            val lt = raw.indexOf('<', i)
            if (lt < 0) {
                out.append(raw, i, len)
                break
            }
            out.append(raw, i, lt)
            if (lt + 1 >= len) {
                out.append('<')
                break
            }

            // Skip HTML comments <!-- ... -->
            if (raw.startsWith("<!--", lt)) {
                val commentEnd = raw.indexOf("-->", lt + 4)
                i = if (commentEnd >= 0) commentEnd + 3 else len
                continue
            }

            val nextCh = raw[lt + 1]
            // Preserve bare '<' in text like "glucose < 70 mg/dL"
            if (nextCh != '/' && nextCh != '!' && nextCh != '?' && !nextCh.isLetter()) {
                out.append('<')
                i = lt + 1
                continue
            }

            val isClosing = nextCh == '/'
            val nameStart = if (isClosing) lt + 2 else lt + 1
            if (nameStart >= len || (nextCh != '!' && nextCh != '?' && !raw[nameStart].isLetter())) {
                out.append('<')
                i = lt + 1
                continue
            }

            var nameEnd = nameStart
            while (nameEnd < len && (raw[nameEnd].isLetterOrDigit() || raw[nameEnd] == '-' || raw[nameEnd] == ':')) {
                nameEnd++
            }
            val tagName = raw.substring(nameStart, nameEnd).lowercase()
            val gt = findTagEndRespectingQuotes(raw, nameEnd)
            if (gt < 0) {
                out.append(raw, lt, len)
                break
            }

            if (!isClosing && (tagName == "script" || tagName == "style")) {
                val closeMatch = Regex("</$tagName\\s*>", RegexOption.IGNORE_CASE).find(raw, gt + 1)
                i = if (closeMatch != null) closeMatch.range.last + 1 else len
                continue
            }

            when (tagName) {
                "br", "p", "div", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "section", "article" ->
                    out.append('\n')
                "td", "th" ->
                    out.append('\t')
            }
            i = gt + 1
        }
        return normalizePreservingLayout(decodeHtmlEntities(out.toString()))
    }

    private fun decodeHtmlEntities(input: String): String {
        if (!input.contains('&')) return input
        return HTML_ENTITY_REGEX.replace(input) { match ->
            val token = match.groupValues[1]
            when {
                token.startsWith("#x", ignoreCase = true) -> {
                    val code = token.substring(2).toIntOrNull(16)
                    if (code != null && Character.isValidCodePoint(code)) String(Character.toChars(code)) else match.value
                }
                token.startsWith("#") -> {
                    val code = token.substring(1).toIntOrNull()
                    if (code != null && Character.isValidCodePoint(code)) String(Character.toChars(code)) else match.value
                }
                else -> NAMED_HTML_ENTITIES[token.lowercase()] ?: match.value
            }
        }
    }

    companion object {
        const val MOBILE_CHROME_UA =
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"

        private const val MAX_WEBAPI_PAGES = 50
        private const val MAX_PAGE_RETRIES = 2

        private val FRONT_SIDE_LABELS = setOf("word", "term", "question", "front", "prompt")
        private val BACK_SIDE_LABELS = setOf("definition", "def", "answer", "back", "explanation")
        private val HTML_VOID_TAGS = setOf(
            "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"
        )

        private val QUESTION_HEADER_REGEX = Regex("""^(?:question|q)\s*:\s*""", RegexOption.IGNORE_CASE)
        private val ANSWER_HEADER_REGEX = Regex("""(?im)^(?:correct\s+answer|answer|ans)\s*:\s*""")
        private val RATIONALE_HEADER_REGEX = Regex("""(?im)^(?:rationale|explanation|explain|notes?)\s*:\s*""")
        private val NON_CARD_PREFIX_REGEX = Regex("""^(?:rationale|explanation|explain|notes?|example)\s*:""", RegexOption.IGNORE_CASE)
        private val HTML_ENTITY_REGEX = Regex("&(#[xX][0-9a-fA-F]+|#\\d+|[a-zA-Z]+);")

        private fun JsonElement?.asJsonObjectOrNull(): JsonObject? = this as? JsonObject
        private fun JsonElement?.asJsonArrayOrNull(): JsonArray? = this as? JsonArray
        private fun JsonElement?.asStringOrNull(): String? =
            (this as? JsonPrimitive)?.takeUnless { it is JsonNull }?.contentOrNull
        private fun JsonElement?.asIntOrNull(): Int? =
            (this as? JsonPrimitive)?.takeUnless { it is JsonNull }?.let {
                it.intOrNull ?: it.contentOrNull?.trim()?.toIntOrNull()
            }
        private fun JsonElement?.asBooleanOrNull(): Boolean? =
            (this as? JsonPrimitive)?.takeUnless { it is JsonNull }?.booleanOrNull

        private val NAMED_HTML_ENTITIES = mapOf(
            "amp" to "&",
            "lt" to "<",
            "gt" to ">",
            "quot" to "\"",
            "apos" to "'",
            "nbsp" to " ",
            "rsquo" to "\u2019",
            "lsquo" to "\u2018",
            "rdquo" to "\u201D",
            "ldquo" to "\u201C",
            "ndash" to "\u2013",
            "mdash" to "\u2014",
            "hellip" to "\u2026",
            "times" to "\u00D7",
            "divide" to "\u00F7",
            "plusmn" to "\u00B1",
            "deg" to "\u00B0",
            "micro" to "\u00B5",
            "le" to "\u2264",
            "ge" to "\u2265",
            "ne" to "\u2260",
            "alpha" to "\u03B1",
            "beta" to "\u03B2",
            "gamma" to "\u03B3",
            "delta" to "\u03B4",
            "rarr" to "\u2192",
            "larr" to "\u2190",
            "bull" to "\u2022",
            "copy" to "\u00A9"
        )

        /**
         * Resolves deck title using strict precedence:
         * 1. Explicit user-supplied title
         * 2. Actual extracted Quizlet set title
         * 3. Fallback slug/default title
         */
        fun resolveImportTitle(
            explicitUserTitle: String?,
            extractedTitle: String?,
            fallbackTitle: String?
        ): String {
            val user = explicitUserTitle?.trim()?.takeIf { it.isNotBlank() }
            if (user != null) return user
            val extracted = extractedTitle?.trim()
                ?.takeIf {
                    it.isNotBlank() &&
                        !it.contains("Just a moment", ignoreCase = true) &&
                        !it.equals("Quizlet", ignoreCase = true)
                }
            if (extracted != null) return extracted
            return fallbackTitle?.trim()?.takeIf { it.isNotBlank() } ?: "Imported Quizlet Set"
        }

        private val CANDIDATE_URL_REGEX = Regex(
            """(?:https?://[^\s<>"'`]+|(?<![@\w./-])(?:www\.|m\.)?quizlet\.com/[^\s<>"'`]+)""",
            RegexOption.IGNORE_CASE
        )

        private val SET_ID_PATH_REGEX = Regex(
            """^/(?:[a-z]{2}(?:-[a-z]{2})?/)?(\d+)(?:/|$)""",
            RegexOption.IGNORE_CASE
        )

        private val SET_SLUG_PATH_REGEX = Regex(
            """^/(?:[a-z]{2}(?:-[a-z]{2})?/)?\d+/([^/?#]+)""",
            RegexOption.IGNORE_CASE
        )

        private val FOLDER_PATH_REGEX = Regex(
            """^/(?:[a-z]{2}(?:-[a-z]{2})?/)?user/[^/?#]+/folders/([^/?#]+)|^/(?:[a-z]{2}(?:-[a-z]{2})?/)?folders/([^/?#]+)""",
            RegexOption.IGNORE_CASE
        )

        private val TRACKING_QUERY_PARAMS = setOf(
            "x", "i", "fbclid", "gclid", "funneluuid", "source", "ref",
            "share", "share_source", "shared", "mc_cid", "mc_eid"
        )

        private fun isQuizletHost(host: String?): Boolean {
            val normalized = host?.trim()?.lowercase()?.trimEnd('.') ?: return false
            return normalized == "quizlet.com" || normalized.endsWith(".quizlet.com")
        }

        private fun stripTrailingPunctuation(raw: String): String {
            var s = raw.trim()
            while (s.isNotEmpty()) {
                val last = s.last()
                val shouldStrip = when (last) {
                    '.', ',', ';', ':', '!', '?', '"', '\'', '’', '”', '›', '»', '…' -> true
                    ')' -> s.count { it == ')' } > s.count { it == '(' }
                    ']' -> s.count { it == ']' } > s.count { it == '[' }
                    '}' -> s.count { it == '}' } > s.count { it == '{' }
                    '>' -> s.count { it == '>' } > s.count { it == '<' }
                    else -> false
                }
                if (shouldStrip) {
                    s = s.dropLast(1)
                } else {
                    break
                }
            }
            return s
        }

        private fun parseCandidateUri(rawCandidate: String): URI? {
            val trimmed = stripTrailingPunctuation(rawCandidate)
            if (trimmed.isBlank()) return null
            val withScheme = if (trimmed.startsWith("http://", ignoreCase = true) ||
                trimmed.startsWith("https://", ignoreCase = true)
            ) {
                trimmed
            } else {
                "https://$trimmed"
            }
            val parsed = runCatching { URI(withScheme) }.getOrNull()
                ?: runCatching {
                    // Encode stray spaces or unsafe characters if present
                    URI(withScheme.replace(" ", "%20"))
                }.getOrNull()
            return parsed?.takeIf { !it.host.isNullOrBlank() }
        }

        private fun isTrackingQueryParam(key: String): Boolean {
            val lower = key.trim().lowercase()
            return lower in TRACKING_QUERY_PARAMS || lower.startsWith("utm_")
        }

        private fun buildCleanQuizletUrl(uri: URI): String {
            val scheme = "https"
            val host = (uri.host ?: "quizlet.com").lowercase()
            val rawPath = uri.rawPath?.takeIf { it.isNotBlank() } ?: "/"
            val cleanedQuery = uri.rawQuery
                ?.split("&")
                ?.filter { pair ->
                    if (pair.isBlank()) return@filter false
                    val key = pair.substringBefore("=")
                    !isTrackingQueryParam(key)
                }
                ?.joinToString("&")
                ?.takeIf { it.isNotBlank() }
            return buildString {
                append(scheme).append("://").append(host).append(rawPath)
                if (cleanedQuery != null) {
                    append("?").append(cleanedQuery)
                }
            }
        }

        private fun safeUrlDecode(value: String): String {
            return runCatching {
                URLDecoder.decode(value.replace("+", "%2B"), "UTF-8")
            }.getOrDefault(value)
        }

        fun extractSetId(url: String): String? {
            val directUri = parseCandidateUri(url.trim())
            if (directUri != null && isQuizletHost(directUri.host)) {
                val path = directUri.rawPath.orEmpty()
                val match = SET_ID_PATH_REGEX.find(path)
                if (match != null) return match.groupValues.getOrNull(1)
            }
            // Fallback when a full share string is passed directly to extractSetId
            val detected = extractAllStudySetLinks(url)
            return detected.singleOrNull()?.setId
        }

        fun extractFallbackTitle(url: String): String {
            val uri = parseCandidateUri(url.trim())
                ?: extractAllStudySetLinks(url).firstOrNull()?.cleanedUrl?.let { parseCandidateUri(it) }
                ?: return "Imported Quizlet Set"
            if (!isQuizletHost(uri.host)) return "Imported Quizlet Set"
            val rawSlug = SET_SLUG_PATH_REGEX.find(uri.rawPath.orEmpty())?.groupValues?.getOrNull(1)
                ?: return "Imported Quizlet Set"
            val decoded = safeUrlDecode(rawSlug)
            val cleaned = decoded
                .removeSuffix("-flash-cards")
                .removeSuffix("-flashcards")
                .replace("-", " ")
                .replace("_", " ")
                .trim()
            if (cleaned.isBlank()) return "Imported Quizlet Set"
            return cleaned.split(Regex("\\s+")).joinToString(" ") { word ->
                word.replaceFirstChar { if (it.isLowerCase()) it.titlecase() else it.toString() }
            }
        }

        fun extractFolderFallbackTitle(url: String): String {
            val uri = parseCandidateUri(url.trim())
                ?: (detectFolderLink(url) as? QuizletFolderLinkDetectionResult.SingleMatch)
                    ?.cleanedUrl?.let { parseCandidateUri(it) }
                ?: return "Quizlet Folder"
            if (!isQuizletHost(uri.host)) return "Quizlet Folder"
            val match = FOLDER_PATH_REGEX.find(uri.rawPath.orEmpty()) ?: return "Quizlet Folder"
            val rawSlug = match.groupValues.getOrNull(1)?.takeIf { it.isNotBlank() }
                ?: match.groupValues.getOrNull(2)?.takeIf { it.isNotBlank() }
                ?: return "Quizlet Folder"
            val cleaned = safeUrlDecode(rawSlug).replace("-", " ").replace("_", " ").trim()
            if (cleaned.isBlank()) return "Quizlet Folder"
            return cleaned.split(Regex("\\s+")).joinToString(" ") { word ->
                word.replaceFirstChar { if (it.isLowerCase()) it.titlecase() else it.toString() }
            }
        }

        fun extractAllStudySetLinks(rawInput: String): List<QuizletExtractedLink> {
            if (rawInput.isBlank()) return emptyList()
            val matchesBySetId = linkedMapOf<String, QuizletExtractedLink>()
            CANDIDATE_URL_REGEX.findAll(rawInput).forEach { match ->
                val original = stripTrailingPunctuation(match.value)
                val uri = parseCandidateUri(original) ?: return@forEach
                if (!isQuizletHost(uri.host)) return@forEach
                val setId = SET_ID_PATH_REGEX.find(uri.rawPath.orEmpty())?.groupValues?.getOrNull(1)
                    ?: return@forEach
                if (!matchesBySetId.containsKey(setId)) {
                    val cleanedUrl = buildCleanQuizletUrl(uri)
                    matchesBySetId[setId] = QuizletExtractedLink(
                        originalUrl = original,
                        cleanedUrl = cleanedUrl,
                        setId = setId,
                        fallbackTitle = extractFallbackTitle(cleanedUrl)
                    )
                }
            }
            return matchesBySetId.values.toList()
        }

        fun detectStudySetLink(rawInput: String): QuizletLinkDetectionResult {
            val trimmed = rawInput.trim()
            if (trimmed.isBlank()) {
                return QuizletLinkDetectionResult.NoLinkFound(
                    "Paste a Quizlet link or sharing message to import flashcards."
                )
            }

            val studySets = linkedMapOf<String, QuizletExtractedLink>()
            val folderLinks = linkedMapOf<String, String>()
            var foundAnyUrl = false
            var foundQuizletUrl = false

            CANDIDATE_URL_REGEX.findAll(trimmed).forEach { match ->
                val original = stripTrailingPunctuation(match.value)
                val uri = parseCandidateUri(original) ?: return@forEach
                foundAnyUrl = true
                if (!isQuizletHost(uri.host)) return@forEach
                foundQuizletUrl = true
                val rawPath = uri.rawPath.orEmpty()
                val setId = SET_ID_PATH_REGEX.find(rawPath)?.groupValues?.getOrNull(1)
                if (setId != null) {
                    if (!studySets.containsKey(setId)) {
                        val cleanedUrl = buildCleanQuizletUrl(uri)
                        studySets[setId] = QuizletExtractedLink(
                            originalUrl = original,
                            cleanedUrl = cleanedUrl,
                            setId = setId,
                            fallbackTitle = extractFallbackTitle(cleanedUrl)
                        )
                    }
                } else if (FOLDER_PATH_REGEX.containsMatchIn(rawPath)) {
                    val cleanedFolder = buildCleanQuizletUrl(uri)
                    folderLinks.putIfAbsent(cleanedFolder.lowercase(), cleanedFolder)
                }
            }

            if (studySets.size == 1) {
                return QuizletLinkDetectionResult.SingleMatch(studySets.values.first())
            }
            if (studySets.size > 1) {
                val list = studySets.values.toList()
                return QuizletLinkDetectionResult.MultipleMatches(
                    links = list,
                    message = "Multiple Quizlet links were detected (${list.size} sets). Choose the set you want to import or use Multiple Links mode."
                )
            }
            if (folderLinks.isNotEmpty()) {
                val folderUrl = folderLinks.values.first()
                return QuizletLinkDetectionResult.FolderUrlFound(
                    cleanedUrl = folderUrl,
                    fallbackTitle = extractFolderFallbackTitle(folderUrl),
                    message = "This looks like a Quizlet folder link. Switch to Quizlet Folder mode to import sets from this folder."
                )
            }
            if (foundQuizletUrl) {
                return QuizletLinkDetectionResult.InvalidUrl(
                    "This Quizlet link does not point to a valid study set (missing set ID)."
                )
            }
            if (foundAnyUrl) {
                return QuizletLinkDetectionResult.InvalidUrl(
                    "No Quizlet link found. The pasted URL belongs to another website — please paste a valid Quizlet link or sharing message."
                )
            }
            return QuizletLinkDetectionResult.NoLinkFound(
                "No Quizlet link was found in the pasted text. Paste a Quizlet study set URL or sharing message."
            )
        }

        fun detectFolderLink(rawInput: String): QuizletFolderLinkDetectionResult {
            val trimmed = rawInput.trim()
            if (trimmed.isBlank()) {
                return QuizletFolderLinkDetectionResult.NoLinkFound(
                    "Paste a Quizlet folder URL or sharing message."
                )
            }
            val folders = linkedMapOf<String, Pair<String, String>>()
            var foundAnyUrl = false
            var foundQuizletUrl = false
            CANDIDATE_URL_REGEX.findAll(trimmed).forEach { match ->
                val original = stripTrailingPunctuation(match.value)
                val uri = parseCandidateUri(original) ?: return@forEach
                foundAnyUrl = true
                if (!isQuizletHost(uri.host)) return@forEach
                foundQuizletUrl = true
                if (FOLDER_PATH_REGEX.containsMatchIn(uri.rawPath.orEmpty())) {
                    val cleaned = buildCleanQuizletUrl(uri)
                    folders.putIfAbsent(cleaned.lowercase(), original to cleaned)
                }
            }
            if (folders.size == 1) {
                val (orig, clean) = folders.values.first()
                return QuizletFolderLinkDetectionResult.SingleMatch(
                    originalUrl = orig,
                    cleanedUrl = clean,
                    fallbackTitle = extractFolderFallbackTitle(clean)
                )
            }
            if (folders.size > 1) {
                val urls = folders.values.map { it.second }
                return QuizletFolderLinkDetectionResult.MultipleMatches(
                    urls = urls,
                    message = "Multiple Quizlet folder links were detected (${urls.size}). Paste a single folder link to continue."
                )
            }
            if (foundQuizletUrl) {
                return QuizletFolderLinkDetectionResult.InvalidUrl(
                    "This Quizlet link is not a folder URL. Use Single Link mode for individual study sets."
                )
            }
            if (foundAnyUrl) {
                return QuizletFolderLinkDetectionResult.InvalidUrl(
                    "The pasted URL is not a Quizlet folder link (for example: https://quizlet.com/user/username/folders/folder-name)."
                )
            }
            return QuizletFolderLinkDetectionResult.NoLinkFound(
                "No Quizlet folder link was found in the pasted text."
            )
        }

        fun buildWebViewFolderExtractionJs(): String {
            return """
                (function() {
                    try {
                        var h1 = document.querySelector('h1');
                        var og = document.querySelector('meta[property="og:title"]');
                        var title = (h1 && h1.innerText ? h1.innerText.trim() : '') ||
                                    (og ? og.getAttribute('content') : '') ||
                                    document.title || '';
                        var seen = {};
                        var folderSets = [];
                        var links = document.querySelectorAll('a[href]');
                        for (var i = 0; i < links.length; i++) {
                            var a = links[i];
                            var href = a.href || a.getAttribute('href') || '';
                            var m = href.match(/quizlet\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(\d+)(?:\/|\?|$)/i);
                            if (m && m[1]) {
                                var sid = m[1];
                                if (!seen[sid]) {
                                    seen[sid] = true;
                                    var cleanUrl = href.split('?')[0];
                                    var label = (a.innerText || '').trim().split('\n')[0].trim();
                                    folderSets.push({
                                        url: cleanUrl,
                                        setId: sid,
                                        title: label
                                    });
                                }
                            }
                        }
                        var nextEl = document.getElementById('__NEXT_DATA__');
                        var nextData = nextEl ? nextEl.textContent : '';
                        window.RushQuizletBridge.onExtracted(JSON.stringify({
                            title: title,
                            folderSets: folderSets,
                            nextData: nextData
                        }));
                    } catch (e) {
                        window.RushQuizletBridge.onExtracted(JSON.stringify({
                            title: document.title || '',
                            folderSets: [],
                            nextData: '',
                            error: String(e)
                        }));
                    }
                })();
            """.trimIndent()
        }

        fun buildWebViewReadinessAndScrollJs(): String {
            return """
                (async function() {
                    function getScrollHeight() {
                        return Math.max(
                            (document.body && document.body.scrollHeight) || 0,
                            (document.documentElement && document.documentElement.scrollHeight) || 0,
                            (document.body && document.body.offsetHeight) || 0,
                            (document.documentElement && document.documentElement.offsetHeight) || 0
                        );
                    }
                    try {
                        var bodyText = (document.body && document.body.innerText) || '';
                        var isChallenge = /cf-browser-verification|Just a moment|challenge-platform|Enable JavaScript and cookies to continue/i.test(bodyText) ||
                            /Just a moment/i.test(document.title || '');
                        if (isChallenge) {
                            return JSON.stringify({ ready: false, challenge: true });
                        }
                        var maxScrollPasses = 200;
                        var maxDurationMs = 25000;
                        var startedAt = Date.now();
                        var stablePasses = 0;
                        var prevHeight = 0;
                        var prevCount = 0;
                        var step = Math.max(450, Math.floor((window.innerHeight || 700) * 0.85));
                        var timedOut = false;
                        for (var p = 0; p < maxScrollPasses; p++) {
                            if (Date.now() - startedAt > maxDurationMs) { timedOut = true; break; }
                            var buttons = document.querySelectorAll('button');
                            for (var bi = 0; bi < buttons.length; bi++) {
                                var txt = (buttons[bi].innerText || '').trim().toLowerCase();
                                if (txt === 'see more' || txt === 'show more' || txt === 'load more') {
                                    try { buttons[bi].click(); } catch (_err) {}
                                }
                            }
                            var maxScrollY = Math.max(0, getScrollHeight() - (window.innerHeight || 0));
                            var nextY = Math.min(maxScrollY, (window.scrollY || 0) + step);
                            try { window.scrollTo({ top: nextY, behavior: 'auto' }); } catch (_s) { window.scrollTo(0, nextY); }
                            await new Promise(function(r) { setTimeout(r, 260); });
                            var h = getScrollHeight();
                            var c = document.querySelectorAll('.SetPageTerm, [data-testid="set-page-term"], .SetPageTerm-wordText').length;
                            var atBottom = nextY >= Math.max(0, h - (window.innerHeight || 0)) - 4;
                            if (atBottom && h === prevHeight && c === prevCount && p >= 2) {
                                stablePasses++;
                                if (stablePasses >= 3) break;
                            } else {
                                stablePasses = 0;
                            }
                            prevHeight = h;
                            prevCount = c;
                        }
                        try { window.scrollTo({ top: 0, behavior: 'auto' }); } catch (_s2) { window.scrollTo(0, 0); }
                        return JSON.stringify({ ready: true, challenge: false, renderedCount: prevCount, scrollTimedOut: timedOut });
                    } catch (e) {
                        return JSON.stringify({ ready: true, challenge: false, error: String(e) });
                    }
                })();
            """.trimIndent()
        }

        fun buildWebViewPrepareAndExtractJs(setId: String, scrollBeforeExtract: Boolean = true): String {
            val extractJs = buildWebViewExtractionJs(setId)
            if (!scrollBeforeExtract) return extractJs
            return """
                (async function() {
                    function delay(ms) { return new Promise(function(r) { setTimeout(r, ms); }); }
                    function getScrollHeight() {
                        return Math.max(
                            (document.body && document.body.scrollHeight) || 0,
                            (document.documentElement && document.documentElement.scrollHeight) || 0,
                            (document.body && document.body.offsetHeight) || 0,
                            (document.documentElement && document.documentElement.offsetHeight) || 0
                        );
                    }
                    function extractNodeText(node) {
                        if (!node) return '';
                        try {
                            var txt = (node.innerText || node.textContent || '');
                            return txt.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
                        } catch (_e) { return ''; }
                    }
                    function extractImg(node) {
                        if (!node || !node.querySelectorAll) return '';
                        var imgs = node.querySelectorAll('img');
                        var fallback = '';
                        for (var i = 0; i < imgs.length; i++) {
                            var img = imgs[i];
                            var src = img.getAttribute('src') || img.getAttribute('data-src') || img.src || '';
                            if (!/^https?:\/\//i.test(src)) continue;
                            var cls = img.getAttribute('class') || '';
                            if (/SetPageTerm-image|Image/i.test(cls)) return src;
                            if (!fallback) fallback = src;
                        }
                        return fallback;
                    }
                    function resolveCardSides(container) {
                        var sides = container.querySelectorAll('.SetPageTerm-side');
                        if (!sides || sides.length === 0) sides = container.querySelectorAll('[data-testid="set-page-card-side"]');
                        if (!sides || sides.length === 0) sides = container.querySelectorAll('.SetPageTerm-sideContent');
                        var frontSide = null;
                        var backSide = null;
                        if (sides && sides.length > 0) {
                            var wordIdx = -1;
                            var defIdx = -1;
                            for (var si = 0; si < sides.length; si++) {
                                if (wordIdx < 0 && sides[si].querySelector('.SetPageTerm-wordText')) wordIdx = si;
                                if (defIdx < 0 && sides[si].querySelector('.SetPageTerm-definitionText')) defIdx = si;
                            }
                            var fIdx = wordIdx >= 0 ? wordIdx : (sides.length >= 2 && defIdx === 0 ? 1 : (sides.length === 1 && defIdx === 0 ? -1 : 0));
                            var bIdx = (defIdx >= 0 && defIdx !== fIdx) ? defIdx : -1;
                            if (bIdx < 0 && sides.length >= 2) {
                                for (var bi = 0; bi < sides.length; bi++) {
                                    if (bi !== fIdx) { bIdx = bi; break; }
                                }
                            }
                            if (fIdx >= 0) frontSide = sides[fIdx];
                            if (bIdx >= 0) backSide = sides[bIdx];
                        }
                        var fScope = frontSide ? (frontSide.querySelector('.SetPageTerm-sideContent') || frontSide) : null;
                        var bScope = backSide ? (backSide.querySelector('.SetPageTerm-sideContent') || backSide) : null;
                        var wEl = fScope ? (fScope.querySelector('.SetPageTerm-wordText') || fScope) : container.querySelector('.SetPageTerm-wordText');
                        var dEl = bScope ? (bScope.querySelector('.SetPageTerm-definitionText') || bScope) : container.querySelector('.SetPageTerm-definitionText');
                        return {
                            cf: extractNodeText(wEl),
                            cb: extractNodeText(dEl),
                            fImg: extractImg(fScope || wEl),
                            bImg: extractImg(bScope || dEl)
                        };
                    }
                    function recordPair(store, seenIds, seenKeys, unresolvedMap, cf, cb, fImg, bImg, cId) {
                        var incompleteKey = cId || ('text:' + (cf || fImg || cb || bImg));
                        if ((cf || fImg) && (cb || bImg)) {
                            var normKey = (cf + '\u0000' + cb + '\u0000' + fImg + '\u0000' + bImg).trim();
                            if (unresolvedMap && unresolvedMap[incompleteKey]) delete unresolvedMap[incompleteKey];
                            if (cId && seenIds[cId]) return false;
                            if (!cId && seenKeys[normKey]) return false;
                            if (cId) seenIds[cId] = true; else seenKeys[normKey] = true;
                            store.push({
                                front: cf,
                                back: cb,
                                frontImageUrl: fImg,
                                backImageUrl: bImg,
                                imageUrl: bImg || fImg,
                                sourceItemId: cId
                            });
                            return true;
                        }
                        if (Boolean(cf || fImg) !== Boolean(cb || bImg) && unresolvedMap) {
                            if (!(cId && seenIds[cId])) unresolvedMap[incompleteKey] = cId || '';
                        }
                        return false;
                    }
                    function snapshotDom(store, seenIds, seenKeys, unresolvedMap) {
                        var containers = document.querySelectorAll('.SetPageTerm, [data-testid="set-page-term"]');
                        for (var c = 0; c < containers.length; c++) {
                            var container = containers[c];
                            var s = resolveCardSides(container);
                            var cId = container.getAttribute('data-term-id') || container.getAttribute('id') || '';
                            recordPair(store, seenIds, seenKeys, unresolvedMap, s.cf, s.cb, s.fImg, s.bImg, cId);
                        }
                    }
                    var docEl = document.documentElement;
                    var prevDocScrollBehavior = docEl ? docEl.style.scrollBehavior : '';
                    var prevBodyScrollBehavior = document.body ? document.body.style.scrollBehavior : '';
                    try {
                        var bodyText = (document.body && document.body.innerText) || '';
                        var isChallenge = /cf-browser-verification|Just a moment|challenge-platform|Enable JavaScript and cookies to continue/i.test(bodyText) ||
                            /Just a moment/i.test(document.title || '');
                        if (isChallenge) {
                            window.RushQuizletBridge.onExtracted(JSON.stringify({
                                title: document.title || '',
                                apiItems: [],
                                nextData: '',
                                domPairs: [],
                                domIncompleteCount: 0,
                                challengeDetected: true,
                                apiIncomplete: true,
                                error: 'Complete the security check shown on screen, then tap Extract.'
                            }));
                            return;
                        }
                        if (document.readyState !== 'complete') {
                            for (var w = 0; w < 10 && document.readyState !== 'complete'; w++) {
                                await delay(250);
                            }
                        }
                        // Neutralize smooth scrolling during automated extraction so snapshots occur after movement settles
                        if (docEl) docEl.style.scrollBehavior = 'auto';
                        if (document.body) document.body.style.scrollBehavior = 'auto';

                        window.__rushCollectedDomPairs = [];
                        window.__rushUnresolvedIncomplete = {};
                        window.__rushScrollTimedOut = false;
                        var seenIds = {};
                        var seenKeys = {};
                        snapshotDom(window.__rushCollectedDomPairs, seenIds, seenKeys, window.__rushUnresolvedIncomplete);

                        var step = Math.max(450, Math.floor((window.innerHeight || 700) * 0.85));
                        var maxScrollPasses = 200;
                        var maxDurationMs = 25000;
                        var startedAt = Date.now();
                        var stablePasses = 0;
                        var prevHeight = getScrollHeight();
                        var prevCount = window.__rushCollectedDomPairs.length;

                        for (var p = 0; p < maxScrollPasses; p++) {
                            if (Date.now() - startedAt > maxDurationMs) {
                                window.__rushScrollTimedOut = true;
                                break;
                            }
                            var buttons = document.querySelectorAll('button');
                            for (var bi = 0; bi < buttons.length; bi++) {
                                var txt = (buttons[bi].innerText || '').trim().toLowerCase();
                                if (txt === 'see more' || txt === 'show more' || txt === 'load more') {
                                    try { buttons[bi].click(); } catch (_err) {}
                                }
                            }
                            var curHeight = getScrollHeight();
                            var maxScrollY = Math.max(0, curHeight - (window.innerHeight || 0));
                            var curY = window.scrollY || 0;
                            var nextY = Math.min(maxScrollY, curY + step);
                            try { window.scrollTo({ top: nextY, behavior: 'auto' }); } catch (_s) { window.scrollTo(0, nextY); }
                            await delay(220);

                            // Wait briefly if lazy-loaded cards or images expand page height right after scrolling
                            snapshotDom(window.__rushCollectedDomPairs, seenIds, seenKeys, window.__rushUnresolvedIncomplete);
                            var afterHeight = getScrollHeight();
                            var afterCount = window.__rushCollectedDomPairs.length;
                            if (afterHeight > curHeight || afterCount > prevCount) {
                                for (var sp = 0; sp < 2; sp++) {
                                    await delay(180);
                                    snapshotDom(window.__rushCollectedDomPairs, seenIds, seenKeys, window.__rushUnresolvedIncomplete);
                                    var hCheck = getScrollHeight();
                                    var cCheck = window.__rushCollectedDomPairs.length;
                                    if (hCheck === afterHeight && cCheck === afterCount) break;
                                    afterHeight = hCheck;
                                    afterCount = cCheck;
                                }
                            }

                            var finalMaxY = Math.max(0, afterHeight - (window.innerHeight || 0));
                            var atBottom = nextY >= finalMaxY - 4 && (window.scrollY || 0) >= finalMaxY - 8;
                            if (atBottom && afterHeight === prevHeight && afterCount === prevCount && p >= 2) {
                                stablePasses++;
                                if (stablePasses >= 3) break;
                            } else {
                                stablePasses = 0;
                            }
                            prevHeight = afterHeight;
                            prevCount = afterCount;
                            if (p === maxScrollPasses - 1 && !atBottom) {
                                window.__rushScrollTimedOut = true;
                            }
                        }
                        try { window.scrollTo({ top: 0, behavior: 'auto' }); } catch (_s2) { window.scrollTo(0, 0); }
                    } catch (_prepErr) {
                    } finally {
                        if (docEl) docEl.style.scrollBehavior = prevDocScrollBehavior;
                        if (document.body) document.body.style.scrollBehavior = prevBodyScrollBehavior;
                    }
                    $extractJs
                })();
            """.trimIndent()
        }

        fun buildWebViewExtractionJs(setId: String): String {
            return """
                (async function() {
                    function extractNodeText(node) {
                        if (!node) return '';
                        try {
                            var txt = (node.innerText || node.textContent || '');
                            return txt.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
                        } catch (_e) {
                            return '';
                        }
                    }
                    function extractImg(node) {
                        if (!node || !node.querySelectorAll) return '';
                        var imgs = node.querySelectorAll('img');
                        var fallback = '';
                        for (var i = 0; i < imgs.length; i++) {
                            var img = imgs[i];
                            var src = img.getAttribute('src') || img.getAttribute('data-src') || img.src || '';
                            if (!/^https?:\/\//i.test(src)) continue;
                            var cls = img.getAttribute('class') || '';
                            if (/SetPageTerm-image|Image/i.test(cls)) return src;
                            if (!fallback) fallback = src;
                        }
                        return fallback;
                    }
                    function resolveCardSides(container) {
                        var sides = container.querySelectorAll('.SetPageTerm-side');
                        if (!sides || sides.length === 0) sides = container.querySelectorAll('[data-testid="set-page-card-side"]');
                        if (!sides || sides.length === 0) sides = container.querySelectorAll('.SetPageTerm-sideContent');
                        var frontSide = null;
                        var backSide = null;
                        if (sides && sides.length > 0) {
                            var wordIdx = -1;
                            var defIdx = -1;
                            for (var si = 0; si < sides.length; si++) {
                                if (wordIdx < 0 && sides[si].querySelector('.SetPageTerm-wordText')) wordIdx = si;
                                if (defIdx < 0 && sides[si].querySelector('.SetPageTerm-definitionText')) defIdx = si;
                            }
                            var fIdx = wordIdx >= 0 ? wordIdx : (sides.length >= 2 && defIdx === 0 ? 1 : (sides.length === 1 && defIdx === 0 ? -1 : 0));
                            var bIdx = (defIdx >= 0 && defIdx !== fIdx) ? defIdx : -1;
                            if (bIdx < 0 && sides.length >= 2) {
                                for (var bi = 0; bi < sides.length; bi++) {
                                    if (bi !== fIdx) { bIdx = bi; break; }
                                }
                            }
                            if (fIdx >= 0) frontSide = sides[fIdx];
                            if (bIdx >= 0) backSide = sides[bIdx];
                        }
                        var fScope = frontSide ? (frontSide.querySelector('.SetPageTerm-sideContent') || frontSide) : null;
                        var bScope = backSide ? (backSide.querySelector('.SetPageTerm-sideContent') || backSide) : null;
                        var wEl = fScope ? (fScope.querySelector('.SetPageTerm-wordText') || fScope) : container.querySelector('.SetPageTerm-wordText');
                        var dEl = bScope ? (bScope.querySelector('.SetPageTerm-definitionText') || bScope) : container.querySelector('.SetPageTerm-definitionText');
                        return {
                            cf: extractNodeText(wEl),
                            cb: extractNodeText(dEl),
                            fImg: extractImg(fScope || wEl),
                            bImg: extractImg(bScope || dEl)
                        };
                    }
                    function addDomPair(out, seenIds, seenKeys, unresolvedMap, cf, cb, fImg, bImg, cId) {
                        var incompleteKey = cId || ('text:' + (cf || fImg || cb || bImg));
                        if (!((cf || fImg) && (cb || bImg))) {
                            if (Boolean(cf || fImg) !== Boolean(cb || bImg) && unresolvedMap) {
                                if (!(cId && seenIds[cId])) unresolvedMap[incompleteKey] = cId || '';
                            }
                            return false;
                        }
                        if (unresolvedMap && unresolvedMap[incompleteKey]) delete unresolvedMap[incompleteKey];
                        if (cId && seenIds[cId]) return false;
                        var key = (cf + '\u0000' + cb + '\u0000' + fImg + '\u0000' + bImg).trim();
                        if (!cId && seenKeys[key]) return false;
                        if (cId) seenIds[cId] = true; else seenKeys[key] = true;
                        out.push({
                            front: cf,
                            back: cb,
                            frontImageUrl: fImg,
                            backImageUrl: bImg,
                            imageUrl: bImg || fImg,
                            sourceItemId: cId || ''
                        });
                        return true;
                    }
                    function delay(ms) { return new Promise(function(r) { setTimeout(r, ms); }); }
                    try {
                        var h1 = document.querySelector('h1');
                        var og = document.querySelector('meta[property="og:title"]');
                        var title = (h1 && h1.innerText ? h1.innerText.trim() : '') ||
                                    (og ? og.getAttribute('content') : '') ||
                                    document.title || '';
                        var apiItems = [];
                        var seenTokens = {};
                        var page = 1;
                        var pagingToken = '';
                        var perPage = 200;
                        var expectedCount = null;
                        var apiIncomplete = false;
                        var apiError = '';
                        while (page <= 50) {
                            var qs = 'filters%5BstudiableContainerId%5D=' + encodeURIComponent('$setId') + '&filters%5BstudiableContainerType%5D=1&perPage=' + perPage + '&page=' + page;
                            if (pagingToken) qs += '&pagingToken=' + encodeURIComponent(pagingToken);
                            var respData = null;
                            var attempt = 0;
                            while (attempt < 3 && !respData) {
                                attempt++;
                                try {
                                    var resp = await fetch('https://quizlet.com/webapi/3.4/studiable-item-documents?' + qs, { credentials: 'include' });
                                    if (resp.ok) {
                                        respData = await resp.json();
                                    } else if (resp.status === 429 || resp.status >= 500) {
                                        apiError = 'Quizlet API returned HTTP ' + resp.status + ' on page ' + page + '.';
                                        if (attempt < 3) await delay(400 * attempt);
                                    } else {
                                        apiError = 'Quizlet API returned HTTP ' + resp.status + ' on page ' + page + '.';
                                        break;
                                    }
                                } catch (fe) {
                                    apiError = 'Network error on page ' + page + ': ' + String(fe);
                                    if (attempt < 3) await delay(400 * attempt);
                                }
                            }
                            if (!respData) {
                                apiIncomplete = true;
                                break;
                            }
                            var firstResp = respData && respData.responses && respData.responses[0];
                            var paging = firstResp && firstResp.paging;
                            if (paging && typeof paging.total === 'number' && paging.total > 0) {
                                expectedCount = Math.max(expectedCount || 0, paging.total);
                            }
                            var models = firstResp && firstResp.models;
                            if (models && models.set && models.set[0] && typeof models.set[0].numTerms === 'number' && models.set[0].numTerms > 0) {
                                expectedCount = Math.max(expectedCount || 0, models.set[0].numTerms);
                            }
                            var pageModels = (models && models.studiableItem) || [];
                            if (pageModels.length === 0 && models && models.term) {
                                pageModels = models.term;
                            }
                            if (pageModels.length === 0) break;
                            for (var i = 0; i < pageModels.length; i++) apiItems.push(pageModels[i]);
                            var nextToken = (paging && paging.token) ? String(paging.token).trim() : '';
                            if (!nextToken) {
                                if (expectedCount && apiItems.length < expectedCount) {
                                    apiIncomplete = true;
                                    apiError = apiError || ('Pagination ended at ' + apiItems.length + ' of ' + expectedCount + ' expected cards.');
                                }
                                break;
                            }
                            if (seenTokens[nextToken]) {
                                apiIncomplete = true;
                                apiError = 'Repeated paging token detected on page ' + page + '.';
                                break;
                            }
                            seenTokens[nextToken] = true;
                            pagingToken = nextToken;
                            page++;
                        }
                        if (page > 50) {
                            apiIncomplete = true;
                            apiError = apiError || 'Reached maximum pagination limit (50 pages).';
                        }

                        var nextEl = document.getElementById('__NEXT_DATA__');
                        var nextData = nextEl ? nextEl.textContent : '';

                        // Merge incremental scroll snapshots in order, resolving transient incomplete entries
                        var domPairs = [];
                        var seenIds = {};
                        var seenKeys = {};
                        var unresolvedMap = window.__rushUnresolvedIncomplete || {};
                        var scrollTimedOut = Boolean(window.__rushScrollTimedOut);
                        var prevCollected = window.__rushCollectedDomPairs || [];
                        for (var pc = 0; pc < prevCollected.length; pc++) {
                            var pItem = prevCollected[pc];
                            addDomPair(
                                domPairs,
                                seenIds,
                                seenKeys,
                                unresolvedMap,
                                pItem.front || '',
                                pItem.back || '',
                                pItem.frontImageUrl || '',
                                pItem.backImageUrl || '',
                                pItem.sourceItemId || ''
                            );
                        }
                        window.__rushCollectedDomPairs = null;
                        window.__rushUnresolvedIncomplete = null;
                        window.__rushScrollTimedOut = false;

                        var containers = document.querySelectorAll('.SetPageTerm, [data-testid="set-page-term"]');
                        if (containers && containers.length > 0) {
                            for (var c = 0; c < containers.length; c++) {
                                var container = containers[c];
                                var s = resolveCardSides(container);
                                var cId = container.getAttribute('data-term-id') || container.getAttribute('id') || '';
                                addDomPair(domPairs, seenIds, seenKeys, unresolvedMap, s.cf, s.cb, s.fImg, s.bImg, cId);
                            }
                        }
                        if (domPairs.length === 0) {
                            var words = document.querySelectorAll('.SetPageTerm-wordText');
                            var defs = document.querySelectorAll('.SetPageTerm-definitionText');
                            if (words.length > 0 && words.length === defs.length) {
                                for (var j = 0; j < words.length; j++) {
                                    var f = extractNodeText(words[j]);
                                    var b = extractNodeText(defs[j]);
                                    var wfImg = extractImg(words[j]);
                                    var dbImg = extractImg(defs[j]);
                                    addDomPair(domPairs, seenIds, seenKeys, unresolvedMap, f, b, wfImg, dbImg, '');
                                }
                            } else if (words.length !== defs.length) {
                                var mismatchDiff = Math.abs(words.length - defs.length);
                                for (var mm = 0; mm < mismatchDiff; mm++) {
                                    unresolvedMap['mismatch:' + mm] = '';
                                }
                            }
                        }
                        if (domPairs.length === 0) {
                            var sides = document.querySelectorAll('[data-testid="set-page-card-side"]');
                            for (var k = 0; k + 1 < sides.length; k += 2) {
                                var sf = extractNodeText(sides[k]);
                                var sb = extractNodeText(sides[k + 1]);
                                var sfImg = extractImg(sides[k]);
                                var sbImg = extractImg(sides[k + 1]);
                                addDomPair(domPairs, seenIds, seenKeys, unresolvedMap, sf, sb, sfImg, sbImg, '');
                            }
                        }

                        var domIncompleteIds = [];
                        var domIncompleteCount = 0;
                        var unresolvedKeys = Object.keys(unresolvedMap);
                        for (var uk = 0; uk < unresolvedKeys.length; uk++) {
                            var kName = unresolvedKeys[uk];
                            var uId = unresolvedMap[kName];
                            if (uId && seenIds[uId]) continue;
                            domIncompleteCount++;
                            if (uId) domIncompleteIds.push(uId);
                        }

                        window.RushQuizletBridge.onExtracted(JSON.stringify({
                            title: title,
                            apiItems: apiItems,
                            nextData: nextData,
                            domPairs: domPairs,
                            domIncompleteCount: domIncompleteCount,
                            domIncompleteIds: domIncompleteIds,
                            scrollTimedOut: scrollTimedOut,
                            expectedCount: expectedCount,
                            apiIncomplete: apiIncomplete,
                            apiError: apiError
                        }));
                    } catch (e) {
                        window.RushQuizletBridge.onExtracted(JSON.stringify({
                            title: document.title || '',
                            apiItems: [],
                            nextData: '',
                            domPairs: [],
                            domIncompleteCount: 0,
                            domIncompleteIds: [],
                            scrollTimedOut: false,
                            apiIncomplete: true,
                            error: String(e)
                        }));
                    }
                })();
            """.trimIndent()
        }
    }
}

object QuizletWebViewSessionPolicy {
    fun createBlockedLinkRequest(
        url: String,
        setId: String,
        title: String?,
        fallbackTitle: String,
        parentDeckId: String?
    ): ImportResult.RequiresWebView = ImportResult.RequiresWebView(
        url = url,
        setId = setId,
        fallbackTitle = fallbackTitle,
        explicitTitle = title?.trim()?.takeIf { it.isNotBlank() },
        parentDeckId = parentDeckId?.takeIf { it.isNotBlank() },
        isFromBatchOrFolder = true
    )

    fun resolveTitle(
        request: ImportResult.RequiresWebView,
        singleLinkCustomTitle: String?,
        extractedTitle: String?
    ): String {
        val explicit = if (request.isFromBatchOrFolder) {
            request.explicitTitle
        } else {
            singleLinkCustomTitle?.trim()?.takeIf { it.isNotBlank() } ?: request.explicitTitle
        }
        return QuizletImporter.resolveImportTitle(
            explicitUserTitle = explicit,
            extractedTitle = extractedTitle,
            fallbackTitle = request.fallbackTitle
        )
    }

    fun resolveParentDeckId(request: ImportResult.RequiresWebView): String? =
        request.parentDeckId?.takeIf { it.isNotBlank() }
}
