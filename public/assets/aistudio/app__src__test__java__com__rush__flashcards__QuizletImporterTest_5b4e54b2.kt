package com.rush.flashcards

import com.rush.flashcards.data.importer.ImportResult
import com.rush.flashcards.data.importer.QuizletFolderLinkDetectionResult
import com.rush.flashcards.data.importer.QuizletImporter
import com.rush.flashcards.data.importer.QuizletLinkDetectionResult
import com.rush.flashcards.data.importer.QuizletWebViewSessionPolicy
import com.rush.flashcards.data.local.entity.CardEntity
import com.rush.flashcards.data.local.entity.CardType
import com.rush.flashcards.domain.CardTypeDetector
import com.rush.flashcards.domain.DiagnosticEngine
import com.rush.flashcards.domain.McqChoice
import com.rush.flashcards.domain.McqMetadata
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.atomic.AtomicInteger

class QuizletImporterTest {

    private val importer = QuizletImporter()

    private fun jsonResponse(request: okhttp3.Request, code: Int, body: String): Response =
        Response.Builder()
            .request(request)
            .protocol(Protocol.HTTP_1_1)
            .code(code)
            .message(if (code in 200..299) "OK" else "ERR")
            .body(body.toResponseBody("application/json".toMediaType()))
            .build()

    private fun buildStudiableItemJson(id: Int, front: String, back: String): String =
        """{"id":$id,"cardSides":[{"sideId":0,"label":"word","media":[{"plainText":"$front"}]},{"sideId":1,"label":"definition","media":[{"plainText":"$back"}]}]}"""

    private fun buildPageJson(items: List<String>, token: String?, total: Int): String {
        val tokenJson = if (token == null) "null" else "\"$token\""
        return """{"responses":[{"paging":{"token":$tokenJson,"total":$total},"models":{"set":[{"title":"NCLEX Cardio Set","numTerms":$total}],"studiableItem":[${items.joinToString(",")}]}}]}"""
    }

    @Test
    fun `extractSetId and isValidQuizletUrl validate Quizlet set links`() {
        val valid1 = "https://quizlet.com/987654321/anatomy-cranial-nerves-flash-cards/"
        val valid2 = "https://www.quizlet.com/ph/123456/nursing-pharmacology-flash-cards/?x=1"
        val invalid = "https://example.com/not-quizlet"

        assertTrue(importer.isValidQuizletUrl(valid1))
        assertTrue(importer.isValidQuizletUrl(valid2))
        assertFalse(importer.isValidQuizletUrl(invalid))

        assertEquals("987654321", importer.extractSetId(valid1))
        assertEquals("123456", importer.extractSetId(valid2))
        assertNull(importer.extractSetId(invalid))
    }

    @Test
    fun `extractFallbackTitle parses readable title from Quizlet slug`() {
        val url = "https://quizlet.com/987654321/anatomy-cranial-nerves-flash-cards/"
        assertEquals("Anatomy Cranial Nerves", importer.extractFallbackTitle(url))
    }

    @Test
    fun `isQuizletFolderUrl and extractFolderFallbackTitle handle folder links`() {
        val folderUrl = "https://quizlet.com/user/IvanJohn00/folders/finals-brunner-based-ms-lec?i=5i1dgu&x=1xqt"
        assertTrue(importer.isQuizletFolderUrl(folderUrl))
        assertFalse(importer.isQuizletFolderUrl("https://quizlet.com/123456/sample-flash-cards/"))
        assertEquals("Finals Brunner Based Ms Lec", importer.extractFolderFallbackTitle(folderUrl))
    }

    @Test
    fun `detectStudySetLink extracts URL from full Quizlet sharing message and strips tracking params`() {
        val shared = "Studying NCLEX-Style Questions: Pacemakers and Implantable Cardioverter Defibrillators (ICDs) on Quizlet: " +
            "https://quizlet.com/ph/1238239332/nclex-style-questions-pacemakers-and-implantable-cardioverter-defibrillators-icds-flash-cards/?x=1jqU&i=5i1dgu"

        val result = importer.detectStudySetLink(shared)
        assertTrue(result is QuizletLinkDetectionResult.SingleMatch)
        val match = (result as QuizletLinkDetectionResult.SingleMatch).link
        assertEquals("1238239332", match.setId)
        assertEquals(
            "https://quizlet.com/ph/1238239332/nclex-style-questions-pacemakers-and-implantable-cardioverter-defibrillators-icds-flash-cards/",
            match.cleanedUrl
        )
        assertTrue(importer.isValidQuizletUrl(shared))
    }

    @Test
    fun `detectStudySetLink handles title prefix, spaces, line breaks, trailing punctuation, and regional paths`() {
        val titlePlusUrl = "Pharmacology Exam 2: https://quizlet.com/us/554433/pharmacology-exam-2-flash-cards/"
        val res1 = importer.detectStudySetLink(titlePlusUrl) as QuizletLinkDetectionResult.SingleMatch
        assertEquals("554433", res1.link.setId)
        assertEquals("https://quizlet.com/us/554433/pharmacology-exam-2-flash-cards/", res1.link.cleanedUrl)

        val multilineWithPunctuation = "  Check out this deck:\n\n   (https://quizlet.com/en-gb/778899/maternal%20health-flash-cards/?x=1jqU&i=5i1dgu&tab=terms).  \n"
        val res2 = importer.detectStudySetLink(multilineWithPunctuation) as QuizletLinkDetectionResult.SingleMatch
        assertEquals("778899", res2.link.setId)
        assertEquals("https://quizlet.com/en-gb/778899/maternal%20health-flash-cards/?tab=terms", res2.link.cleanedUrl)
        assertEquals("Maternal Health", res2.link.fallbackTitle)
    }

    @Test
    fun `detectStudySetLink rejects unrelated websites and text without URLs`() {
        val unrelated = importer.detectStudySetLink("Check this site: https://example.com/123456/flash-cards/")
        assertTrue(unrelated is QuizletLinkDetectionResult.InvalidUrl)

        val spoofed = importer.detectStudySetLink("https://evilquizlet.com/123456/fake-flash-cards/")
        assertTrue(spoofed is QuizletLinkDetectionResult.InvalidUrl)

        val noUrl = importer.detectStudySetLink("Studying Pacemakers and ICDs for NCLEX tonight!")
        assertTrue(noUrl is QuizletLinkDetectionResult.NoLinkFound)
    }

    @Test
    fun `detectStudySetLink detects multiple distinct Quizlet sets clearly and deduplicates identical set IDs`() {
        val twoSets = """
            Set 1: https://quizlet.com/ph/111222/cardio-flash-cards/?x=1jqU
            Set 2: https://quizlet.com/333444/respiratory-flash-cards/?i=abc
        """.trimIndent()
        val multi = importer.detectStudySetLink(twoSets)
        assertTrue(multi is QuizletLinkDetectionResult.MultipleMatches)
        val links = (multi as QuizletLinkDetectionResult.MultipleMatches).links
        assertEquals(listOf("111222", "333444"), links.map { it.setId })

        val duplicatedSameSet = """
            https://quizlet.com/ph/111222/cardio-flash-cards/?x=1jqU
            https://quizlet.com/111222/cardio-flash-cards/
        """.trimIndent()
        val deduped = importer.detectStudySetLink(duplicatedSameSet)
        assertTrue(deduped is QuizletLinkDetectionResult.SingleMatch)
        assertEquals("111222", (deduped as QuizletLinkDetectionResult.SingleMatch).link.setId)
    }

    @Test
    fun `detectFolderLink extracts folder link from pasted share message`() {
        val msg = "Check out my nursing folder on Quizlet: https://quizlet.com/user/IvanJohn00/folders/finals-brunner-based-ms-lec?i=5i1dgu&x=1xqt!"
        val res = importer.detectFolderLink(msg)
        assertTrue(res is QuizletFolderLinkDetectionResult.SingleMatch)
        val match = res as QuizletFolderLinkDetectionResult.SingleMatch
        assertEquals("https://quizlet.com/user/IvanJohn00/folders/finals-brunner-based-ms-lec", match.cleanedUrl)
        assertEquals("Finals Brunner Based Ms Lec", match.fallbackTitle)
    }

    @Test
    fun `120 card set across server-capped pages with URL-encoded pagingToken imports all 120 cards`() = kotlinx.coroutines.runBlocking {
        val seenQueryTokens = mutableListOf<String>()
        val client = OkHttpClient.Builder()
            .addInterceptor(Interceptor { chain ->
                val url = chain.request().url
                if (!url.encodedPath.contains("studiable-item-documents")) {
                    return@Interceptor jsonResponse(chain.request(), 404, "{}")
                }
                val page = url.queryParameter("page")?.toIntOrNull() ?: 1
                url.queryParameter("pagingToken")?.let { seenQueryTokens.add(it) }
                when (page) {
                    1 -> {
                        val items = (1..70).map { buildStudiableItemJson(it, "Q$it", "A$it") }
                        // Token contains '+', '/', '=' to verify URL encoding
                        jsonResponse(chain.request(), 200, buildPageJson(items, "tok+page/2==", total = 120))
                    }
                    2 -> {
                        val items = (71..120).map { buildStudiableItemJson(it, "Q$it", "A$it") }
                        jsonResponse(chain.request(), 200, buildPageJson(items, null, total = 120))
                    }
                    else -> jsonResponse(chain.request(), 500, "{}")
                }
            })
            .build()

        val testImporter = QuizletImporter(client)
        val res = testImporter.importFromUrl("https://quizlet.com/123456/nclex-cardio-flash-cards/")
        assertTrue(res is ImportResult.Success)
        val studySet = (res as ImportResult.Success).studySet
        assertEquals(120, studySet.cards.size)
        assertEquals(120, studySet.expectedCardCount)
        assertFalse(studySet.isIncomplete)
        assertEquals("NCLEX Cardio Set", studySet.title)
        assertEquals(listOf("tok+page/2=="), seenQueryTokens)
    }

    @Test
    fun `page 2 HTTP failure preserves page 1 cards and marks import incomplete`() = kotlinx.coroutines.runBlocking {
        val page2Attempts = AtomicInteger(0)
        val client = OkHttpClient.Builder()
            .addInterceptor(Interceptor { chain ->
                val url = chain.request().url
                if (!url.encodedPath.contains("studiable-item-documents")) {
                    return@Interceptor Response.Builder()
                        .request(chain.request())
                        .protocol(Protocol.HTTP_1_1)
                        .code(503)
                        .message("Unavailable")
                        .body("".toResponseBody("text/html".toMediaType()))
                        .build()
                }
                val page = url.queryParameter("page")?.toIntOrNull() ?: 1
                if (page == 1) {
                    val items = (1..70).map { buildStudiableItemJson(it, "Q$it", "A$it") }
                    jsonResponse(chain.request(), 200, buildPageJson(items, "tok_2", total = 120))
                } else {
                    page2Attempts.incrementAndGet()
                    jsonResponse(chain.request(), 500, "{}")
                }
            })
            .build()

        val testImporter = QuizletImporter(client)
        val res = testImporter.importFromUrl("https://quizlet.com/123456/nclex-cardio-flash-cards/")
        assertTrue(res is ImportResult.Success)
        val studySet = (res as ImportResult.Success).studySet
        assertEquals(70, studySet.cards.size)
        assertEquals(120, studySet.expectedCardCount)
        assertTrue(studySet.isIncomplete)
        assertNotNull(studySet.warningMessage)
        assertTrue(studySet.warningMessage!!.contains("70 of 120"))
        assertTrue(page2Attempts.get() >= 2)
    }

    @Test
    fun `repeated pagingToken stops pagination cleanly and flags incomplete`() = kotlinx.coroutines.runBlocking {
        val client = OkHttpClient.Builder()
            .addInterceptor(Interceptor { chain ->
                val url = chain.request().url
                if (!url.encodedPath.contains("studiable-item-documents")) {
                    return@Interceptor jsonResponse(chain.request(), 500, "{}")
                }
                val items = (1..50).map { buildStudiableItemJson(it, "Q$it", "A$it") }
                jsonResponse(chain.request(), 200, buildPageJson(items, "loop_token", total = 120))
            })
            .build()

        val testImporter = QuizletImporter(client)
        val res = testImporter.importFromUrl("https://quizlet.com/123456/loop-test-flash-cards/")
        assertTrue(res is ImportResult.Success)
        val studySet = (res as ImportResult.Success).studySet
        assertTrue(studySet.isIncomplete)
        assertEquals(50, studySet.cards.size)
        assertTrue(studySet.warningMessage!!.contains("repeated", ignoreCase = true))
    }

    @Test
    fun `parseWebViewPayload reconciles 70 API cards with 120 DOM cards without double counting`() {
        val apiItems = (1..70).map { buildStudiableItemJson(it, "Question $it", "Answer $it") }
        val domPairs = (1..120).map { """{"front":"Question $it","back":"Answer $it"}""" }
        val payload = """
            {
              "title": "Real Quizlet Title Flashcards | Quizlet",
              "apiItems": [${apiItems.joinToString(",")}],
              "nextData": "",
              "domPairs": [${domPairs.joinToString(",")}],
              "expectedCount": 120,
              "apiIncomplete": true,
              "apiError": "HTTP 429 on page 2"
            }
        """.trimIndent()

        val res = importer.parseWebViewPayload(payload, "https://quizlet.com/123/slug-title/", "Slug Title")
        assertTrue(res is ImportResult.Success)
        val set = (res as ImportResult.Success).studySet
        assertEquals(120, set.cards.size)
        assertFalse(set.isIncomplete)
        assertEquals("Real Quizlet Title", set.extractedTitle)
        assertEquals(listOf("webapi", "dom"), set.extractionSources)
    }

    @Test
    fun `parseQuizletHtml preserves line breaks and decodes HTML entities for MCQ detection`() {
        val html = """
            <html>
              <head><title>Nursing MCQ Set | Quizlet</title></head>
              <body>
                <div class="SetPageTerm" data-term-id="901">
                  <div class="SetPageTerm-wordText"><span>Which electrolyte imbalance causes peaked T waves?<br>A. Hypokalemia<br>B. Hyperkalemia (K&#x2B; &gt; 5.0)<br>C. Hypocalcemia</span></div>
                  <div class="SetPageTerm-definitionText"><span>B. Hyperkalemia &amp; arrhythmias</span></div>
                </div>
              </body>
            </html>
        """.trimIndent()

        val res = importer.parseQuizletHtml(html, "https://quizlet.com/901/nursing-mcq/")
        assertTrue(res is ImportResult.Success)
        val card = (res as ImportResult.Success).studySet.cards.single()
        assertTrue(card.front.contains("\nA. Hypokalemia\nB. Hyperkalemia (K+ > 5.0)\nC. Hypocalcemia"))
        assertEquals("B. Hyperkalemia & arrhythmias", card.back)

        val detected = CardTypeDetector.detect(front = card.front, back = card.back)
        assertEquals(CardType.MULTIPLE_CHOICE, detected.cardType)
        assertEquals(3, detected.mcqMetadata?.choices?.size)
    }

    @Test
    fun `extractCardsFromAnyJson preserves richText, missing plainText, and image-only media`() {
        val json = """
            {
              "studiableItem": [
                {
                  "id": 11,
                  "cardSides": [
                    {"sideId": 0, "label": "word", "media": [{"richText": {"type": "doc", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Stem line"}]}, {"type": "paragraph", "content": [{"type": "text", "text": "A. First"}]}, {"type": "paragraph", "content": [{"type": "text", "text": "B. Second"}]}, {"type": "paragraph", "content": [{"type": "text", "text": "C. Third"}]}]}}]},
                    {"sideId": 1, "label": "definition", "media": [{"type": 2, "url": "https://cdn.example.com/ecg.png"}]}
                  ]
                }
              ]
            }
        """.trimIndent()

        val cards = importer.extractCardsFromAnyJson(json)
        assertEquals(1, cards.size)
        val card = cards.single()
        assertTrue(card.front.contains("Stem line\nA. First\nB. Second\nC. Third"))
        assertEquals("[Image]", card.back)
        assertEquals("https://cdn.example.com/ecg.png", card.imageUrl)
        assertNotNull(card.unsupportedMediaNote)
    }

    @Test
    fun `parseManualText preserves multiline MCQs, punctuation, and rationales`() {
        val raw = """
            A 65-year-old patient with CHF, hypertension, and edema; which medication is priority?
            A. Ibuprofen
            B. Furosemide
            C. Prednisone
            Answer: B. Furosemide
            Rationale: Loop diuretics reduce fluid overload in acute CHF.

            Normal potassium level (mEq/L) :: 3.5 - 5.0
        """.trimIndent()

        val res = importer.parseManualText("Manual Test", raw)
        assertTrue(res is ImportResult.Success)
        val cards = (res as ImportResult.Success).studySet.cards
        assertEquals(2, cards.size)
        assertTrue(cards[0].front.contains("CHF, hypertension, and edema;"))
        assertTrue(cards[0].front.contains("B. Furosemide"))
        assertEquals("B. Furosemide", cards[0].back)
        assertEquals("Loop diuretics reduce fluid overload in acute CHF.", cards[0].notes)
        assertEquals(CardType.MULTIPLE_CHOICE, CardTypeDetector.detect(cards[0].front, cards[0].back, cards[0].notes).cardType)
        assertEquals("Normal potassium level (mEq/L)", cards[1].front)
        assertEquals("3.5 - 5.0", cards[1].back)
    }

    @Test
    fun `resolveImportTitle respects user title then extracted title then fallback`() {
        assertEquals("My Custom Name", QuizletImporter.resolveImportTitle("My Custom Name", "Quizlet Real Title", "Slug Title"))
        assertEquals("Quizlet Real Title", QuizletImporter.resolveImportTitle("  ", "Quizlet Real Title", "Slug Title"))
        assertEquals("Slug Title", QuizletImporter.resolveImportTitle(null, "Just a moment...", "Slug Title"))
    }

    @Test
    fun `manual card type override stays preserved on imported card`() {
        val manualBasic = CardTypeDetector.classifyManually(
            CardEntity(
                id = "c1",
                deckId = "d1",
                front = "Stem\nA. One\nB. Two\nC. Three",
                back = "A. One"
            ),
            targetType = CardType.BASIC
        )
        assertEquals(CardType.BASIC, CardTypeDetector.resolveEffectiveCardType(manualBasic))
    }

    @Test
    fun `nested Quizlet SetPageTerm HTML preserves front, back, order, and images independently`() {
        val html = """
            <html>
              <head><title>Real Nested Quizlet Set | Quizlet</title></head>
              <body>
                <div class="SetPageTerm has-definitionText" data-term-id="101">
                  <div class="SetPageTerm-content">
                    <div class="SetPageTerm-side SetPageTerm-smallSide">
                      <div class="SetPageTerm-sideContent">
                        <a class="SetPageTerm-wordText"><span class="TermText">Text only front</span></a>
                      </div>
                    </div>
                    <div class="SetPageTerm-side SetPageTerm-largeSide">
                      <div class="SetPageTerm-sideContent">
                        <a class="SetPageTerm-definitionText"><span class="TermText">Line 1<br>Line 2 &amp; <b>bold</b></span></a>
                      </div>
                    </div>
                  </div>
                </div>
                <div class="SetPageTerm" data-term-id="102">
                  <div class="SetPageTerm-content">
                    <div class="SetPageTerm-side SetPageTerm-smallSide">
                      <a class="SetPageTerm-wordText"><span>Front with image <img src="https://cdn.example.com/front102.png" /></span></a>
                    </div>
                    <div class="SetPageTerm-side SetPageTerm-largeSide">
                      <a class="SetPageTerm-definitionText"><div><span>Text only back 102</span></div></a>
                    </div>
                  </div>
                </div>
                <div class="SetPageTerm" data-term-id="103">
                  <div class="SetPageTerm-content">
                    <div class="SetPageTerm-side SetPageTerm-smallSide">
                      <a class="SetPageTerm-wordText"><span>Text only front 103</span></a>
                    </div>
                    <div class="SetPageTerm-side SetPageTerm-largeSide">
                      <a class="SetPageTerm-definitionText"><img src="https://cdn.example.com/back103.png"></a>
                    </div>
                  </div>
                </div>
                <div class="SetPageTerm" data-term-id="104">
                  <div class="SetPageTerm-content">
                    <div class="SetPageTerm-side SetPageTerm-smallSide">
                      <a class="SetPageTerm-wordText"><img src="https://cdn.example.com/front104.png"></a>
                    </div>
                    <div class="SetPageTerm-side SetPageTerm-largeSide">
                      <a class="SetPageTerm-definitionText"><img src="https://cdn.example.com/back104.png"></a>
                    </div>
                  </div>
                </div>
              </body>
            </html>
        """.trimIndent()

        val res = importer.parseQuizletHtml(html, "https://quizlet.com/555/real-nested/")
        assertTrue(res is ImportResult.Success)
        val set = (res as ImportResult.Success).studySet
        assertFalse(set.isIncomplete)
        assertEquals(4, set.cards.size)

        // Card 1: text-only with multiline HTML formatting
        assertEquals("Text only front", set.cards[0].front)
        assertEquals("Line 1\nLine 2 & bold", set.cards[0].back)
        assertEquals("101", set.cards[0].sourceItemId)
        assertNull(set.cards[0].frontImageUrl)
        assertNull(set.cards[0].backImageUrl)

        // Card 2: front image + text-only back
        assertEquals("Front with image", set.cards[1].front)
        assertEquals("Text only back 102", set.cards[1].back)
        assertEquals("https://cdn.example.com/front102.png", set.cards[1].frontImageUrl)
        assertNull(set.cards[1].backImageUrl)

        // Card 3: text-only front + image-only back
        assertEquals("Text only front 103", set.cards[2].front)
        assertEquals("[Image]", set.cards[2].back)
        assertNull(set.cards[2].frontImageUrl)
        assertEquals("https://cdn.example.com/back103.png", set.cards[2].backImageUrl)

        // Card 4: images on both sides kept independently
        assertEquals("[Image]", set.cards[3].front)
        assertEquals("[Image]", set.cards[3].back)
        assertEquals("https://cdn.example.com/front104.png", set.cards[3].frontImageUrl)
        assertEquals("https://cdn.example.com/back104.png", set.cards[3].backImageUrl)
    }

    @Test
    fun `front image with genuinely missing back never fabricates Image answer and marks incomplete`() {
        val html = """
            <html>
              <body>
                <div class="SetPageTerm" data-term-id="201">
                  <div class="SetPageTerm-content">
                    <div class="SetPageTerm-side SetPageTerm-smallSide">
                      <a class="SetPageTerm-wordText"><span>Valid Question</span></a>
                    </div>
                    <div class="SetPageTerm-side SetPageTerm-largeSide">
                      <a class="SetPageTerm-definitionText"><span>Valid Answer</span></a>
                    </div>
                  </div>
                </div>
                <div class="SetPageTerm" data-term-id="202">
                  <div class="SetPageTerm-content">
                    <div class="SetPageTerm-side SetPageTerm-smallSide">
                      <a class="SetPageTerm-wordText"><span>Front only <img src="https://cdn.example.com/only-front.png"></span></a>
                    </div>
                  </div>
                </div>
              </body>
            </html>
        """.trimIndent()

        val res = importer.parseQuizletHtml(html, "https://quizlet.com/202/missing-back/")
        assertTrue(res is ImportResult.Success)
        val set = (res as ImportResult.Success).studySet
        assertEquals(1, set.cards.size)
        assertEquals("Valid Question", set.cards[0].front)
        assertEquals("Valid Answer", set.cards[0].back)
        assertTrue(set.isIncomplete)
        assertNotNull(set.warningMessage)
    }

    @Test
    fun `collectTermPairs handles conflicting sideIds, reversed sideIds, and prevents self-collision`() {
        val json = """
            {
              "studiableItem": [
                {
                  "id": 301,
                  "cardSides": [
                    {"sideId": 1, "label": "word", "media": [{"plainText": "Conflicting Front 1"}]},
                    {"sideId": 0, "label": "definition", "media": [{"plainText": "Conflicting Back 1"}]}
                  ]
                },
                {
                  "id": 302,
                  "cardSides": [
                    {"sideId": 1, "label": "definition", "media": [{"plainText": "Reversed Back 2"}]},
                    {"sideId": 0, "label": "word", "media": [{"plainText": "Reversed Front 2"}]}
                  ]
                },
                {
                  "id": 303,
                  "cardSides": [
                    {"sideId": 1, "label": "word", "media": [{"plainText": "No-collision Front 3"}]},
                    {"sideId": 2, "label": "definition", "media": [{"plainText": "No-collision Back 3"}]}
                  ]
                },
                {
                  "id": 304,
                  "cardSides": [
                    {"sideId": 99, "label": "prompt", "media": [{"value": "Alt field front"}]},
                    {"sideId": 100, "label": "answer", "media": [{"markdown": "Alt field back"}]}
                  ]
                }
              ]
            }
        """.trimIndent()

        val cards = importer.extractCardsFromAnyJson(json)
        assertEquals(4, cards.size)

        assertEquals("Conflicting Front 1", cards[0].front)
        assertEquals("Conflicting Back 1", cards[0].back)

        assertEquals("Reversed Front 2", cards[1].front)
        assertEquals("Reversed Back 2", cards[1].back)

        assertEquals("No-collision Front 3", cards[2].front)
        assertEquals("No-collision Back 3", cards[2].back)

        assertEquals("Alt field front", cards[3].front)
        assertEquals("Alt field back", cards[3].back)
    }

    @Test
    fun `missing back in WebAPI studiableItem never fabricates Empty side placeholder`() {
        val json = """
            {
              "studiableItem": [
                {
                  "id": 401,
                  "cardSides": [
                    {"sideId": 0, "label": "word", "media": [{"plainText": "Only front text"}]},
                    {"sideId": 1, "label": "definition", "media": []}
                  ]
                },
                {
                  "id": 402,
                  "cardSides": [
                    {"sideId": 0, "label": "word", "media": [{"plainText": "Real question"}]},
                    {"sideId": 1, "label": "definition", "media": [{"plainText": "Real answer"}]}
                  ]
                }
              ]
            }
        """.trimIndent()

        val cards = importer.extractCardsFromAnyJson(json)
        assertEquals(1, cards.size)
        assertEquals("Real question", cards[0].front)
        assertEquals("Real answer", cards[0].back)
        assertFalse(cards.any { it.back == "[Empty side]" })
    }

    @Test
    fun `parseWebViewPayload preserves independent DOM images, order, and flags incomplete DOM cards`() {
        val payload = """
            {
              "title": "Dynamic Virtualized Set",
              "apiItems": [],
              "nextData": "",
              "domIncompleteCount": 1,
              "domPairs": [
                {"front": "First", "back": "Answer 1", "frontImageUrl": "https://cdn.example.com/f1.png", "backImageUrl": "", "sourceItemId": "1"},
                {"front": "Second", "back": "", "frontImageUrl": "https://cdn.example.com/f2.png", "backImageUrl": "", "imageUrl": "https://cdn.example.com/f2.png", "sourceItemId": "2"},
                {"front": "Third", "back": "Answer 3", "frontImageUrl": "", "backImageUrl": "https://cdn.example.com/b3.png", "sourceItemId": "3"},
                {"front": "Third", "back": "Answer 3", "frontImageUrl": "", "backImageUrl": "https://cdn.example.com/b3.png", "sourceItemId": "3"}
              ]
            }
        """.trimIndent()

        val res = importer.parseWebViewPayload(payload, "https://quizlet.com/777/dynamic/", "Fallback")
        assertTrue(res is ImportResult.Success)
        val set = (res as ImportResult.Success).studySet
        assertEquals(2, set.cards.size)
        assertTrue(set.isIncomplete)
        assertEquals("First", set.cards[0].front)
        assertEquals("Answer 1", set.cards[0].back)
        assertEquals("https://cdn.example.com/f1.png", set.cards[0].frontImageUrl)
        assertNull(set.cards[0].backImageUrl)
        assertEquals("Third", set.cards[1].front)
        assertEquals("Answer 3", set.cards[1].back)
        assertEquals("https://cdn.example.com/b3.png", set.cards[1].backImageUrl)
        assertFalse(set.cards.any { it.front == "Second" })

        val js = QuizletImporter.buildWebViewPrepareAndExtractJs("777", scrollBeforeExtract = true)
        assertTrue(js.contains("window.__rushCollectedDomPairs"))
        assertTrue(js.contains("frontImageUrl"))
        assertTrue(js.contains("backImageUrl"))
        assertTrue(js.contains("domIncompleteCount"))
        assertTrue(js.contains("Boolean(cf || fImg) !== Boolean(cb || bImg)"))
    }

    @Test
    fun `regular flashcards with long answers and MCQs with choices and rationales remain intact`() {
        val html = """
            <html>
              <body>
                <div class="SetPageTerm" data-term-id="501">
                  <div class="SetPageTerm-content">
                    <a class="SetPageTerm-wordText"><span>Explain the Frank-Starling law of the heart.</span></a>
                    <a class="SetPageTerm-definitionText"><span>A greater end-diastolic volume stretches myocardial fibers and increases the force of contraction up to physiological limits, raising stroke volume.</span></a>
                  </div>
                </div>
                <div class="SetPageTerm" data-term-id="502">
                  <div class="SetPageTerm-content">
                    <a class="SetPageTerm-wordText"><span>Which drug reduces myocardial oxygen demand?<br>A. Metoprolol<br>B. Epinephrine<br>C. Atropine</span></a>
                    <a class="SetPageTerm-definitionText"><span>A. Metoprolol<br>Rationale: A beta-blocker reduces heart rate and contractility.</span></a>
                  </div>
                </div>
              </body>
            </html>
        """.trimIndent()

        val res = importer.parseQuizletHtml(html, "https://quizlet.com/501/cardio/")
        assertTrue(res is ImportResult.Success)
        val cards = (res as ImportResult.Success).studySet.cards
        assertEquals(2, cards.size)

        val basicDetect = CardTypeDetector.detect(cards[0].front, cards[0].back)
        assertEquals(CardType.BASIC, basicDetect.cardType)
        assertTrue(cards[0].back.startsWith("A greater end-diastolic volume"))

        val mcqDetect = CardTypeDetector.detect(cards[1].front, cards[1].back)
        assertEquals(CardType.MULTIPLE_CHOICE, mcqDetect.cardType)
        assertTrue(cards[1].back.contains("Rationale: A beta-blocker reduces heart rate and contractility."))
    }

    @Test
    fun `resolveAnswerChoiceLabel never misinterprets ordinary sentences starting with A as choice A`() {
        val mcq = McqMetadata(
            question = "Which medication lowers heart rate and blood pressure?",
            choices = listOf(
                McqChoice("A", "Epinephrine"),
                McqChoice("B", "Metoprolol"),
                McqChoice("C", "Atropine")
            ),
            correctAnswer = "A beta-blocker reduces heart rate and contractility."
        )
        assertNull(CardTypeDetector.resolveAnswerChoiceLabel(mcq, mcq.correctAnswer!!))
        assertNull(DiagnosticEngine.resolveCorrectChoiceLabel(mcq, mcq.correctAnswer!!))
        assertFalse(DiagnosticEngine.isChoiceCorrect("A", mcq.correctAnswer!!, mcq.choices))

        // Valid label formats still resolve properly
        assertEquals("B", CardTypeDetector.resolveAnswerChoiceLabel(mcq.copy(correctAnswer = "B"), ""))
        assertEquals("B", CardTypeDetector.resolveAnswerChoiceLabel(mcq.copy(correctAnswer = "b. Metoprolol"), ""))
        assertEquals("B", CardTypeDetector.resolveAnswerChoiceLabel(mcq.copy(correctAnswer = "b) Metoprolol"), ""))
        assertEquals("B", CardTypeDetector.resolveAnswerChoiceLabel(mcq.copy(correctAnswer = "Answer: b"), ""))
        assertEquals("B", CardTypeDetector.resolveAnswerChoiceLabel(mcq.copy(correctAnswer = "b Metoprolol"), ""))
        assertEquals("B", CardTypeDetector.resolveAnswerChoiceLabel(mcq.copy(correctAnswer = "Metoprolol"), ""))
    }

    // --- Round 2 Regression Tests (Bugs #1 - #8) ---

    @Test
    fun `webapi paging null and malformed optional metadata never discard valid cards`() = kotlinx.coroutines.runBlocking {
        val body = """
            {
              "responses": [
                {
                  "paging": null,
                  "models": {
                    "set": [{"id": {"unexpected": true}, "title": "Safe Set", "numTerms": "not-a-number"}],
                    "studiableItem": [
                      {
                        "id": {"nested": 1},
                        "cardSides": [
                          {"sideId": "bad", "label": "word", "media": [{"plainText": "Term 1"}]},
                          {"sideId": [1, 2], "label": "definition", "media": [{"plainText": "Def 1"}]}
                        ]
                      },
                      {
                        "id": 902,
                        "cardSides": [
                          {"sideId": 0, "label": {"bad": true}, "media": [{"plainText": "Term 2"}]},
                          {"sideId": 1, "label": 123, "media": [{"plainText": "Def 2"}]}
                        ]
                      }
                    ]
                  }
                }
              ]
            }
        """.trimIndent()
        val client = OkHttpClient.Builder()
            .addInterceptor { chain ->
                Response.Builder()
                    .request(chain.request())
                    .protocol(Protocol.HTTP_1_1)
                    .code(200)
                    .message("OK")
                    .body(body.toResponseBody("application/json".toMediaType()))
                    .build()
            }
            .build()

        val res = QuizletImporter(client).importFromUrl("https://quizlet.com/9001/safe-json/")
        assertTrue(res is ImportResult.Success)
        val set = (res as ImportResult.Success).studySet
        assertEquals(2, set.cards.size)
        assertEquals("Term 1", set.cards[0].front)
        assertEquals("Def 1", set.cards[0].back)
        assertEquals("Term 2", set.cards[1].front)
        assertEquals("Def 2", set.cards[1].back)
    }

    @Test
    fun `webapi missing paging missing responses and unexpected responses type are handled safely`() {
        val missingPaging = """
            {
              "responses": [
                {
                  "models": {
                    "studiableItem": [
                      {"id": 1, "cardSides": [{"sideId": 0, "label": "word", "media": [{"plainText": "Q1"}]}, {"sideId": 1, "label": "definition", "media": [{"plainText": "A1"}]}]}
                    ]
                  }
                }
              ]
            }
        """.trimIndent()
        val missingResponses = """
            {
              "term": [{"id": 2, "word": "Q2", "definition": "A2"}]
            }
        """.trimIndent()
        val badResponsesType = """
            {
              "responses": "unexpected-string",
              "term": [{"id": 3, "word": "Q3", "definition": "A3"}]
            }
        """.trimIndent()

        assertEquals(1, importer.extractCardsFromAnyJson(missingPaging).size)
        assertEquals(1, importer.extractCardsFromAnyJson(missingResponses).size)
        assertEquals(1, importer.extractCardsFromAnyJson(badResponsesType).size)

        val malformedPayload = """
            {
              "title": "Partial WebView Set",
              "expectedCount": "oops",
              "apiItems": "bad-type",
              "domIncompleteIds": "not-an-array",
              "domPairs": [
                {"front": "Valid Front", "back": "Valid Back", "sourceItemId": "10"}
              ]
            }
        """.trimIndent()
        val webViewRes = importer.parseWebViewPayload(malformedPayload, "https://quizlet.com/9002/test/", "Fallback")
        assertTrue(webViewRes is ImportResult.Success)
        val set = (webViewRes as ImportResult.Success).studySet
        assertEquals(1, set.cards.size)
        assertEquals("Valid Front", set.cards[0].front)
        assertEquals("Valid Back", set.cards[0].back)
    }

    @Test
    fun `sibling images inside SetPageTerm-sideContent are extracted independently and ignore unrelated images`() {
        val html = """
            <html>
              <body>
                <div class="SetPageTerm" data-term-id="601">
                  <img class="author-avatar" src="https://cdn.example.com/unrelated-avatar.png" />
                  <div class="SetPageTerm-content">
                    <div class="SetPageTerm-side SetPageTerm-smallSide">
                      <div class="SetPageTerm-sideContent">
                        <a class="SetPageTerm-wordText"><span class="TermText">Front sibling image</span></a>
                        <img class="SetPageTerm-image" src="https://cdn.example.com/front601.png" />
                      </div>
                    </div>
                    <div class="SetPageTerm-side SetPageTerm-largeSide">
                      <div class="SetPageTerm-sideContent">
                        <a class="SetPageTerm-definitionText"><span class="TermText">Back text only</span></a>
                      </div>
                    </div>
                  </div>
                </div>
                <div class="SetPageTerm" data-term-id="602">
                  <div class="SetPageTerm-content">
                    <div class="SetPageTerm-side SetPageTerm-smallSide">
                      <div class="SetPageTerm-sideContent">
                        <a class="SetPageTerm-wordText"><span class="TermText">Image-only back prompt</span></a>
                      </div>
                    </div>
                    <div class="SetPageTerm-side SetPageTerm-largeSide">
                      <div class="SetPageTerm-sideContent">
                        <img class="SetPageTerm-image" src="https://cdn.example.com/back602.png" />
                      </div>
                    </div>
                  </div>
                </div>
                <div class="SetPageTerm" data-term-id="603">
                  <div class="SetPageTerm-content">
                    <div class="SetPageTerm-side SetPageTerm-smallSide">
                      <div class="SetPageTerm-sideContent">
                        <a class="SetPageTerm-wordText"><span class="TermText">Both sides</span></a>
                        <img class="SetPageTerm-image" src="https://cdn.example.com/front603.png" />
                      </div>
                    </div>
                    <div class="SetPageTerm-side SetPageTerm-largeSide">
                      <div class="SetPageTerm-sideContent">
                        <a class="SetPageTerm-definitionText"><span class="TermText">Separate images</span></a>
                        <img class="SetPageTerm-image" src="https://cdn.example.com/back603.png" />
                      </div>
                    </div>
                  </div>
                </div>
              </body>
            </html>
        """.trimIndent()

        val res = importer.parseQuizletHtml(html, "https://quizlet.com/601/sibling-images/")
        assertTrue(res is ImportResult.Success)
        val set = (res as ImportResult.Success).studySet
        assertEquals(3, set.cards.size)

        assertEquals("Front sibling image", set.cards[0].front)
        assertEquals("Back text only", set.cards[0].back)
        assertEquals("https://cdn.example.com/front601.png", set.cards[0].frontImageUrl)
        assertNull(set.cards[0].backImageUrl)

        assertEquals("Image-only back prompt", set.cards[1].front)
        assertEquals("[Image]", set.cards[1].back)
        assertNull(set.cards[1].frontImageUrl)
        assertEquals("https://cdn.example.com/back602.png", set.cards[1].backImageUrl)

        assertEquals("https://cdn.example.com/front603.png", set.cards[2].frontImageUrl)
        assertEquals("https://cdn.example.com/back603.png", set.cards[2].backImageUrl)
    }

    @Test
    fun `webView scroll script uses documentElement height disables smooth scroll and flags timeout`() {
        val js = QuizletImporter.buildWebViewPrepareAndExtractJs("777", scrollBeforeExtract = true)
        assertTrue(js.contains("document.documentElement.scrollHeight"))
        assertTrue(js.contains("scrollBehavior = 'auto'"))
        assertTrue(js.contains("maxScrollPasses = 200"))
        assertTrue(js.contains("scrollTimedOut"))
        assertTrue(js.contains("domIncompleteIds"))

        val timedOutPayload = """
            {
              "title": "Huge Set",
              "apiItems": [],
              "nextData": "",
              "scrollTimedOut": true,
              "domIncompleteCount": 0,
              "domPairs": [{"front": "Q1", "back": "A1", "sourceItemId": "1"}]
            }
        """.trimIndent()
        val res = importer.parseWebViewPayload(timedOutPayload, "https://quizlet.com/777/huge/", "Fallback")
        assertTrue(res is ImportResult.Success)
        val set = (res as ImportResult.Success).studySet
        assertTrue(set.isIncomplete)
        assertTrue(set.warningMessage?.contains("scrolling", ignoreCase = true) == true)
    }

    @Test
    fun `domIncompleteIds resolved by final merged cards do not produce false incomplete warnings`() {
        val resolvedPayload = """
            {
              "title": "Recovered Set",
              "apiItems": [],
              "nextData": "",
              "domIncompleteCount": 1,
              "domIncompleteIds": ["42"],
              "domPairs": [
                {"front": "Q42", "back": "A42", "sourceItemId": "42"}
              ]
            }
        """.trimIndent()
        val resolvedRes = importer.parseWebViewPayload(resolvedPayload, "https://quizlet.com/42/recovered/", "Fallback")
        assertTrue(resolvedRes is ImportResult.Success)
        assertFalse((resolvedRes as ImportResult.Success).studySet.isIncomplete)

        val unresolvedPayload = """
            {
              "title": "Partially Recovered Set",
              "apiItems": [],
              "nextData": "",
              "domIncompleteCount": 1,
              "domIncompleteIds": ["42", "99"],
              "domPairs": [
                {"front": "Q42", "back": "A42", "sourceItemId": "42"}
              ]
            }
        """.trimIndent()
        val unresolvedRes = importer.parseWebViewPayload(unresolvedPayload, "https://quizlet.com/42/partial/", "Fallback")
        assertTrue(unresolvedRes is ImportResult.Success)
        assertTrue((unresolvedRes as ImportResult.Success).studySet.isIncomplete)
    }

    @Test
    fun `QuizletWebViewSessionPolicy isolates blocked Bulk and Folder context from Single Link state`() {
        val blockedReq = QuizletWebViewSessionPolicy.createBlockedLinkRequest(
            url = "https://quizlet.com/888/pharma/",
            setId = "888",
            title = "Blocked Pharma Set",
            fallbackTitle = "Pharma",
            parentDeckId = "parent-folder-1"
        )
        assertEquals(
            "Blocked Pharma Set",
            QuizletWebViewSessionPolicy.resolveTitle(blockedReq, singleLinkCustomTitle = "Wrong Single Title", extractedTitle = "Extracted Title")
        )
        assertEquals("parent-folder-1", QuizletWebViewSessionPolicy.resolveParentDeckId(blockedReq))

        val singleReq = ImportResult.RequiresWebView(
            url = "https://quizlet.com/999/cardio/",
            setId = "999",
            fallbackTitle = "Cardio"
        )
        assertEquals(
            "My Single Set",
            QuizletWebViewSessionPolicy.resolveTitle(singleReq, singleLinkCustomTitle = "My Single Set", extractedTitle = "Extracted")
        )
        assertNull(QuizletWebViewSessionPolicy.resolveParentDeckId(singleReq))
    }

    @Test
    fun `Strategy 2 HTML fallback reports mismatched counts accurately and pairs matching data-term-id entries`() {
        val mismatchedNoIds = """
            <html><body>
              <a class="SetPageTerm-wordText">W1</a>
              <a class="SetPageTerm-wordText">W2</a>
              <a class="SetPageTerm-definitionText">D1</a>
            </body></html>
        """.trimIndent()
        val resNoIds = importer.parseQuizletHtml(mismatchedNoIds, "https://quizlet.com/111/mismatch/")
        assertTrue(resNoIds is ImportResult.RequiresWebView)

        val mismatchedWithIds = """
            <html><body>
              <a class="SetPageTerm-wordText" data-term-id="1">W1</a>
              <a class="SetPageTerm-wordText" data-term-id="2">W2</a>
              <a class="SetPageTerm-definitionText" data-term-id="1">D1</a>
            </body></html>
        """.trimIndent()
        val resWithIds = importer.parseQuizletHtml(mismatchedWithIds, "https://quizlet.com/112/mismatch-ids/")
        assertTrue(resWithIds is ImportResult.Success)
        val set = (resWithIds as ImportResult.Success).studySet
        assertEquals(1, set.cards.size)
        assertEquals("W1", set.cards[0].front)
        assertEquals("D1", set.cards[0].back)
        assertTrue(set.isIncomplete)
    }

    @Test
    fun `HTML tag scanner ignores comments script bodies and quoted greater-than symbols`() {
        val html = """
            <html>
              <body>
                <script>var fake = "</div><div class='SetPageTerm'><a class='SetPageTerm-wordText'>Fake</a><a class='SetPageTerm-definitionText'>Fake</a></div>";</script>
                <div class="SetPageTerm" data-term-id="701" data-expr="a > b">
                  <!-- </div><div class="SetPageTerm-definitionText">FAKE COMMENT</div> -->
                  <div class="SetPageTerm-side SetPageTerm-smallSide">
                    <div class="SetPageTerm-sideContent">
                      <a class="SetPageTerm-wordText"><span title="x > y">Real Front</span></a>
                    </div>
                  </div>
                  <div class="SetPageTerm-side SetPageTerm-largeSide">
                    <div class="SetPageTerm-sideContent">
                      <a class="SetPageTerm-definitionText"><span>Real Back</span></a>
                    </div>
                  </div>
                </div>
              </body>
            </html>
        """.trimIndent()

        val res = importer.parseQuizletHtml(html, "https://quizlet.com/701/scanner/")
        assertTrue(res is ImportResult.Success)
        val cards = (res as ImportResult.Success).studySet.cards
        assertEquals(1, cards.size)
        assertEquals("Real Front", cards[0].front)
        assertEquals("Real Back", cards[0].back)
    }

    @Test
    fun `parseManualText separates mixed delimiters without blank lines and keeps genuine multiline cards`() {
        val mixed = """
            Term 1 :: Def 1
            Term 2	Def 2
            Term 3 - Def 3
        """.trimIndent()
        val mixedRes = importer.parseManualText("Mixed", mixed)
        assertTrue(mixedRes is ImportResult.Success)
        val mixedCards = (mixedRes as ImportResult.Success).studySet.cards
        assertEquals(3, mixedCards.size)
        assertEquals("Term 1", mixedCards[0].front)
        assertEquals("Def 1", mixedCards[0].back)
        assertEquals("Term 2", mixedCards[1].front)
        assertEquals("Def 2", mixedCards[1].back)
        assertEquals("Term 3", mixedCards[2].front)
        assertEquals("Def 3", mixedCards[2].back)

        val multiline = """
            Java Map::Entry :: Represents a key-value pair
            - Accessed via entrySet()
            Note: use A :: B only for clarity
        """.trimIndent()
        val multiRes = importer.parseManualText("Multiline", multiline)
        assertTrue(multiRes is ImportResult.Success)
        val multiCards = (multiRes as ImportResult.Success).studySet.cards
        assertEquals(1, multiCards.size)
        assertEquals("Java Map::Entry", multiCards[0].front)
        assertTrue(multiCards[0].back.contains("- Accessed via entrySet()"))
        assertTrue(multiCards[0].back.contains("Note: use A :: B only for clarity"))
    }
}
