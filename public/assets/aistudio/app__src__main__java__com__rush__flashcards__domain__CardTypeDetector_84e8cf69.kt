package com.rush.flashcards.domain

import com.rush.flashcards.data.local.entity.CardEntity
import com.rush.flashcards.data.local.entity.CardType
import com.rush.flashcards.data.local.entity.StudyCardFilter
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import com.rush.flashcards.domain.util.RushJson

@Serializable
data class McqChoice(
    val label: String,
    val text: String
)

@Serializable
data class McqMetadata(
    val question: String,
    val choices: List<McqChoice>,
    val correctAnswer: String? = null,
    val rationale: String? = null
)

@Serializable
private data class CardTypeMetadataEnvelope(
    val manualOverride: Boolean = false,
    val mcq: McqMetadata? = null
)

data class CardDetectionResult(
    val cardType: CardType,
    val mcqMetadata: McqMetadata? = null,
    val metadataJson: String? = null,
    val isManualOverride: Boolean = false
)

object CardTypeDetector {
    private val json = RushJson.defaults

    private val allowedLabels = listOf("A", "B", "C", "D", "E", "F", "G", "H", "I", "J")
    private val delimitedOptionRegex = Regex("""([A-Ja-j])([.):])""")
    private val multiColumnBareRegex = Regex("""(?:^|\t|[ \t]{2,})([A-Ja-j])[ \t]+(?=\S)""")
    private val lowerCamelGluedRegex = Regex("""^([a-j])([A-Z][A-Za-z0-9].*)$""")
    private val upperCamelGluedRegex = Regex("""^([A-J])([A-Z][a-z].*)$""")
    private val abbreviationAfterDotRegex = Regex("""^[A-Za-z]\.""")

    private data class RawMcqMarker(
        val label: String,
        val rawLabel: String,
        val delimiter: String,
        val start: Int,
        val contentStart: Int,
        val atLineStart: Boolean
    )

    fun isManualOverride(rawJson: String?): Boolean {
        if (rawJson.isNullOrBlank()) return false
        return runCatching {
            val el = json.parseToJsonElement(rawJson)
            val obj = el as? JsonObject ?: return@runCatching false
            obj["manualOverride"]?.jsonPrimitive?.booleanOrNull ?: false
        }.getOrDefault(false)
    }

    fun detect(
        front: String,
        back: String,
        notes: String = "",
        explicitCardType: CardType? = null,
        existingMetadataJson: String? = null,
        structuredFields: Map<String, String> = emptyMap(),
        isClozeModel: Boolean = false,
        currentCardType: CardType = CardType.BASIC,
        manualOverride: Boolean? = null,
        overrideMcqMetadata: McqMetadata? = null
    ): CardDetectionResult {
        val existingMeta = parseMcqMetadata(existingMetadataJson)
        val effectiveManual = manualOverride ?: isManualOverride(existingMetadataJson)

        if (explicitCardType != null) {
            val resolvedManual = manualOverride ?: true
            val meta = when (explicitCardType) {
                CardType.MULTIPLE_CHOICE -> {
                    overrideMcqMetadata
                        ?: parseStructuredMcq(structuredFields)
                        ?: parseInlineOrLineMcq(front, back, notes, existingMeta)
                        ?: existingMeta
                        ?: fallbackMcqFromCard(front, back, notes)
                }
                CardType.CLOZE, CardType.BASIC -> {
                    overrideMcqMetadata
                        ?: existingMeta
                        ?: parseInlineOrLineMcq(front, back, notes, null)
                }
            }
            return CardDetectionResult(
                cardType = explicitCardType,
                mcqMetadata = meta,
                metadataJson = encodeMetadata(meta, resolvedManual),
                isManualOverride = resolvedManual
            )
        }

        if (effectiveManual) {
            val meta = overrideMcqMetadata
                ?: if (currentCardType == CardType.MULTIPLE_CHOICE) {
                    parseStructuredMcq(structuredFields)
                        ?: parseInlineOrLineMcq(front, back, notes, existingMeta)
                        ?: existingMeta
                } else {
                    existingMeta ?: parseInlineOrLineMcq(front, back, notes, null)
                }
            return CardDetectionResult(
                cardType = currentCardType,
                mcqMetadata = meta,
                metadataJson = encodeMetadata(meta, true),
                isManualOverride = true
            )
        }

        // 1. Check structured Anki MCQ fields if provided
        val structuredMcq = parseStructuredMcq(structuredFields)
        if (structuredMcq != null && structuredMcq.choices.size >= 3) {
            val resolvedMeta = overrideMcqMetadata ?: structuredMcq
            return CardDetectionResult(
                cardType = CardType.MULTIPLE_CHOICE,
                mcqMetadata = resolvedMeta,
                metadataJson = encodeMetadata(resolvedMeta, false),
                isManualOverride = false
            )
        }

        // 2. Flexible automatic MCQ detection: >=3 consecutive A..J labels (case/punctuation/space/column tolerant)
        val detectedMcq = parseInlineOrLineMcq(front, back, notes, existingMeta)
        if (detectedMcq != null && hasConsecutiveLabelsFromA(detectedMcq.choices.map { it.label })) {
            val resolvedMeta = overrideMcqMetadata ?: detectedMcq
            return CardDetectionResult(
                cardType = CardType.MULTIPLE_CHOICE,
                mcqMetadata = resolvedMeta,
                metadataJson = encodeMetadata(resolvedMeta, false),
                isManualOverride = false
            )
        }

        // 3. Cloze detection
        if (isClozeModel || ClozeParser.hasClozeSyntax(front)) {
            val resolvedMeta = overrideMcqMetadata ?: existingMeta
            return CardDetectionResult(
                cardType = CardType.CLOZE,
                mcqMetadata = resolvedMeta,
                metadataJson = encodeMetadata(resolvedMeta, false),
                isManualOverride = false
            )
        }

        // 4. Default unidentified cards to BASIC
        val resolvedMeta = overrideMcqMetadata ?: existingMeta
        return CardDetectionResult(
            cardType = CardType.BASIC,
            mcqMetadata = resolvedMeta,
            metadataJson = encodeMetadata(resolvedMeta, false),
            isManualOverride = false
        )
    }

    fun classifyManually(
        card: CardEntity,
        targetType: CardType,
        overrideMcq: McqMetadata? = null
    ): CardEntity {
        val result = detect(
            front = card.front,
            back = card.back,
            notes = card.notes,
            explicitCardType = targetType,
            existingMetadataJson = card.typeMetadataJson,
            isClozeModel = targetType == CardType.CLOZE,
            currentCardType = targetType,
            manualOverride = true,
            overrideMcqMetadata = overrideMcq
        )
        return card.copy(
            cardType = result.cardType,
            typeMetadataJson = result.metadataJson,
            updatedAt = System.currentTimeMillis()
        )
    }

    fun encodeMetadata(mcq: McqMetadata?, manualOverride: Boolean = false): String? {
        if (mcq == null && !manualOverride) return null
        return json.encodeToString(
            CardTypeMetadataEnvelope(
                manualOverride = manualOverride,
                mcq = mcq
            )
        )
    }

    fun encodeMcqMetadata(meta: McqMetadata, manualOverride: Boolean = false): String {
        return encodeMetadata(meta, manualOverride) ?: json.encodeToString(meta)
    }

    fun parseMcqMetadata(rawJson: String?): McqMetadata? {
        if (rawJson.isNullOrBlank()) return null
        return runCatching {
            val el = json.parseToJsonElement(rawJson)
            val obj = el as? JsonObject
            if (obj != null && ("mcq" in obj || "manualOverride" in obj)) {
                val env = json.decodeFromString<CardTypeMetadataEnvelope>(rawJson)
                env.mcq?.takeIf { it.choices.isNotEmpty() || it.question.isNotBlank() || it.correctAnswer != null || it.rationale != null }
            } else {
                val parsed = json.decodeFromString<McqMetadata>(rawJson)
                if (parsed.choices.isNotEmpty() || parsed.question.isNotBlank() || parsed.correctAnswer != null || parsed.rationale != null) {
                    parsed
                } else {
                    null
                }
            }
        }.getOrNull()
    }

    fun hasConsecutiveLabelsFromA(labels: List<String>): Boolean {
        val normalized = labels.map { it.trim().uppercase() }
        if (normalized.size < 3 || normalized.size > allowedLabels.size) return false
        for (i in normalized.indices) {
            if (normalized[i] != allowedLabels[i]) return false
        }
        return true
    }

    private fun parseStructuredMcq(fields: Map<String, String>): McqMetadata? {
        if (fields.isEmpty()) return null
        val lowerMap = fields.mapKeys { it.key.trim().lowercase() }

        val question = listOf("question", "prompt", "stem", "front", "q")
            .firstNotNullOfOrNull { lowerMap[it]?.trim()?.takeIf { s -> s.isNotEmpty() } }
            .orEmpty()

        val choices = mutableListOf<McqChoice>()
        for (label in allowedLabels) {
            val lower = label.lowercase()
            val rawOpt = lowerMap["option$lower"]
                ?: lowerMap["option_$lower"]
                ?: lowerMap["choice$lower"]
                ?: lowerMap["choice_$lower"]
                ?: lowerMap[lower]
            val cleanedOpt = rawOpt?.trim()?.takeIf { it.isNotEmpty() }
            if (cleanedOpt != null) {
                choices.add(McqChoice(label = label, text = cleanedOpt))
            } else if (choices.isNotEmpty()) {
                break
            }
        }

        if (choices.size < 3) {
            val combinedOptions = listOf("options", "choices", "answers")
                .firstNotNullOfOrNull { lowerMap[it]?.trim()?.takeIf { s -> s.isNotEmpty() } }
            if (combinedOptions != null) {
                val parsedCombined = extractChoicesFromText(combinedOptions)
                if (parsedCombined.isNotEmpty()) {
                    choices.clear()
                    choices.addAll(parsedCombined)
                }
            }
        }

        if (!hasConsecutiveLabelsFromA(choices.map { it.label })) return null

        val answer = listOf("answer", "correct", "correctanswer", "correct_answer", "key", "back")
            .firstNotNullOfOrNull { lowerMap[it]?.trim()?.takeIf { s -> s.isNotEmpty() } }

        val rationale = listOf("rationale", "explanation", "explain", "notes", "back extra", "back_extra")
            .firstNotNullOfOrNull { lowerMap[it]?.trim()?.takeIf { s -> s.isNotEmpty() } }

        val resolvedQuestion = question.ifBlank {
            lowerMap.entries.firstOrNull { (k, v) ->
                v.isNotBlank() && k !in setOf(
                    "answer", "correct", "correctanswer", "correct_answer", "key",
                    "rationale", "explanation", "explain", "notes", "options", "choices"
                ) && !Regex("""^(option|choice)_?[a-j]$""").matches(k)
            }?.value?.trim().orEmpty()
        }

        return McqMetadata(
            question = resolvedQuestion,
            choices = choices,
            correctAnswer = answer,
            rationale = rationale
        )
    }

    private fun parseInlineOrLineMcq(
        front: String,
        back: String,
        notes: String,
        existingMeta: McqMetadata?
    ): McqMetadata? {
        val normalized = front.replace("\r\n", "\n").replace("\r", "\n")
        val extracted = extractParsedMcqFromText(normalized) ?: return null
        val (stem, choices) = extracted
        if (!hasConsecutiveLabelsFromA(choices.map { it.label })) return null

        val answer = back.trim().takeIf { it.isNotEmpty() } ?: existingMeta?.correctAnswer
        val rationale = notes.trim().takeIf { it.isNotEmpty() } ?: existingMeta?.rationale

        return McqMetadata(
            question = stem.ifBlank { existingMeta?.question.orEmpty() },
            choices = choices,
            correctAnswer = answer,
            rationale = rationale
        )
    }

    private fun extractChoicesFromText(text: String): List<McqChoice> =
        extractParsedMcqFromText(text.replace("\r\n", "\n").replace("\r", "\n"))?.second.orEmpty()

    private fun extractParsedMcqFromText(text: String): Pair<String, List<McqChoice>>? {
        if (text.isBlank()) return null
        return tryDelimitedMcq(text)
            ?: tryBareOrMultiColumnMcq(text)
            ?: tryCompactGluedMcq(text)
    }

    private fun cleanMcqChoiceText(raw: String): String {
        return raw
            .replace(Regex("[ \t]*\n[ \t]*"), " ")
            .replace(Regex("[ \t]{2,}"), " ")
            .trim()
            .trimEnd(',', ';')
            .trim()
    }

    private fun buildValidatedRun(
        text: String,
        markers: List<RawMcqMarker>
    ): Pair<String, List<McqChoice>>? {
        if (markers.size < 3) return null
        val candidateStarts = markers.indices
            .filter { markers[it].label == "A" }
            .sortedWith(compareByDescending<Int> { markers[it].atLineStart }.thenBy { it })

        var bestResult: Pair<String, List<McqChoice>>? = null
        var bestCount = 0

        for (startIdx in candidateStarts) {
            val slice = markers.subList(startIdx, markers.size)
            val byLabel = LinkedHashMap<String, McqChoice>()
            var valid = true
            for (i in slice.indices) {
                val m = slice[i]
                if (m.label in byLabel) break
                val end = if (i + 1 < slice.size) slice[i + 1].start else text.length
                val choiceText = cleanMcqChoiceText(text.substring(m.contentStart, end))
                if (choiceText.isEmpty() || !choiceText.any { it.isLetterOrDigit() }) {
                    valid = false
                    break
                }
                byLabel[m.label] = McqChoice(m.label, choiceText)
            }
            if (!valid || byLabel.size < 3) continue
            val sortedLabels = byLabel.keys.sortedBy { allowedLabels.indexOf(it) }
            if (!hasConsecutiveLabelsFromA(sortedLabels)) continue

            val first = slice.first()
            if (!first.atLineStart && first.rawLabel == first.rawLabel.lowercase()) {
                val before = text.substring(0, first.start).trimEnd()
                if (before.isNotEmpty() && before.last() in 'a'..'z') continue
            }

            if (sortedLabels.size > bestCount) {
                bestCount = sortedLabels.size
                val stem = text.substring(0, first.start).trim()
                bestResult = stem to sortedLabels.map { byLabel.getValue(it) }
            }
        }
        return bestResult
    }

    private fun tryDelimitedMcq(text: String): Pair<String, List<McqChoice>>? {
        val markers = mutableListOf<RawMcqMarker>()
        for (match in delimitedOptionRegex.findAll(text)) {
            val idx = match.range.first
            val rawLabel = match.groupValues[1]
            val delim = match.groupValues[2]
            val prev = if (idx > 0) text[idx - 1] else '\u0000'
            val prevNewline = if (idx > 0) text.lastIndexOf('\n', idx - 1) else -1
            val linePrefix = if (idx == 0) "" else if (prevNewline >= 0) text.substring(prevNewline + 1, idx) else text.substring(0, idx)
            val atLineStart = idx == 0 || linePrefix.isBlank()

            if (idx > 0 && !prev.isWhitespace()) continue
            if (delim == ")" && prev == '(') continue

            val afterIdx = match.range.last + 1
            if (afterIdx >= text.length) continue
            val after = text.substring(afterIdx)
            if (delim == "." && abbreviationAfterDotRegex.containsMatchIn(after)) continue

            var wsLen = 0
            while (wsLen < after.length && (after[wsLen] == ' ' || after[wsLen] == '\t')) wsLen++
            val restStart = afterIdx + wsLen
            if (restStart >= text.length || text[restStart] == '\n') continue

            markers.add(
                RawMcqMarker(
                    label = rawLabel.uppercase(),
                    rawLabel = rawLabel,
                    delimiter = delim,
                    start = idx,
                    contentStart = restStart,
                    atLineStart = atLineStart
                )
            )
        }
        return buildValidatedRun(text, markers)
    }

    private fun tryBareOrMultiColumnMcq(text: String): Pair<String, List<McqChoice>>? {
        val lines = text.split('\n')
        var offset = 0
        var blockStartOffset = 0
        val markers = mutableListOf<RawMcqMarker>()
        var expectedUpper: Boolean? = null

        fun flush(): Pair<String, List<McqChoice>>? {
            if (markers.size < 3) return null
            val res = buildValidatedRun(text, markers) ?: return null
            val stem = text.substring(0, blockStartOffset).trim()
            return stem to res.second
        }

        for (line in lines) {
            if (line.isBlank()) {
                offset += line.length + 1
                continue
            }
            val firstNonWs = line.indexOfFirst { !it.isWhitespace() }
            val colMatches = multiColumnBareRegex.findAll(line).map { m ->
                val full = m.value
                val trimmedStart = full.indexOfFirst { !it.isWhitespace() }
                val labelStartInLine = m.range.first + trimmedStart
                val rawLabel = m.groupValues[1]
                val contentStartInLine = m.range.last + 1
                RawMcqMarker(
                    label = rawLabel.uppercase(),
                    rawLabel = rawLabel,
                    delimiter = "",
                    start = offset + labelStartInLine,
                    contentStart = offset + contentStartInLine,
                    atLineStart = labelStartInLine == firstNonWs
                )
            }.toList()

            if (colMatches.isNotEmpty() && colMatches.first().atLineStart) {
                val firstUpper = colMatches.first().rawLabel[0].isUpperCase()
                val sameCase = colMatches.all { it.rawLabel[0].isUpperCase() == firstUpper }
                if (sameCase) {
                    if (markers.isEmpty()) {
                        if (colMatches.first().label == "A") {
                            blockStartOffset = offset
                            expectedUpper = firstUpper
                            markers.addAll(colMatches)
                        }
                    } else if (expectedUpper == firstUpper) {
                        markers.addAll(colMatches)
                    } else {
                        flush()?.let { return it }
                        markers.clear()
                        expectedUpper = null
                        if (colMatches.first().label == "A") {
                            blockStartOffset = offset
                            expectedUpper = firstUpper
                            markers.addAll(colMatches)
                        }
                    }
                } else if (markers.isNotEmpty()) {
                    flush()?.let { return it }
                    markers.clear()
                    expectedUpper = null
                }
            } else if (markers.isNotEmpty()) {
                flush()?.let { return it }
                markers.clear()
                expectedUpper = null
            }
            offset += line.length + 1
        }
        return flush()
    }

    private fun tryCompactGluedMcq(text: String): Pair<String, List<McqChoice>>? {
        val lines = text.split('\n')
        var offset = 0
        var blockStartOffset = 0
        val markers = mutableListOf<RawMcqMarker>()
        var expectedMode: Int? = null

        fun flush(): Pair<String, List<McqChoice>>? {
            if (markers.size < 3) return null
            if (!hasConsecutiveLabelsFromA(markers.map { it.label })) return null
            val choices = markers.mapIndexed { i, m ->
                val end = if (i + 1 < markers.size) markers[i + 1].start else text.length
                McqChoice(m.label, cleanMcqChoiceText(text.substring(m.contentStart, end)))
            }
            if (choices.any { it.text.isEmpty() }) return null
            val stem = text.substring(0, blockStartOffset).trim()
            return stem to choices
        }

        for (line in lines) {
            val firstNonWs = line.indexOfFirst { !it.isWhitespace() }
            if (firstNonWs == -1) {
                offset += line.length + 1
                continue
            }
            val content = line.substring(firstNonWs).trimEnd()
            val lowerMatch = lowerCamelGluedRegex.matchEntire(content)
            val upperMatch = if (lowerMatch == null) upperCamelGluedRegex.matchEntire(content) else null
            val mode = when {
                lowerMatch != null -> 1
                upperMatch != null -> 2
                else -> null
            }
            val rawLabel = lowerMatch?.groupValues?.get(1) ?: upperMatch?.groupValues?.get(1)

            if (mode != null && rawLabel != null) {
                val label = rawLabel.uppercase()
                val marker = RawMcqMarker(
                    label = label,
                    rawLabel = rawLabel,
                    delimiter = "",
                    start = offset + firstNonWs,
                    contentStart = offset + firstNonWs + 1,
                    atLineStart = true
                )
                if (markers.isEmpty()) {
                    if (label == "A") {
                        blockStartOffset = offset
                        expectedMode = mode
                        markers.add(marker)
                    }
                } else if (expectedMode == mode && markers.size < allowedLabels.size && label == allowedLabels[markers.size]) {
                    markers.add(marker)
                } else {
                    flush()?.let { return it }
                    markers.clear()
                    expectedMode = null
                    if (label == "A") {
                        blockStartOffset = offset
                        expectedMode = mode
                        markers.add(marker)
                    }
                }
            } else if (markers.isNotEmpty()) {
                flush()?.let { return it }
                markers.clear()
                expectedMode = null
            }
            offset += line.length + 1
        }
        return flush()
    }

    private fun fallbackMcqFromCard(front: String, back: String, notes: String): McqMetadata {
        val parsed = parseInlineOrLineMcq(front, back, notes, null)
        if (parsed != null) return parsed
        val defaultChoices = listOf(
            McqChoice("A", back.trim().ifBlank { "Option A" }),
            McqChoice("B", "Option B"),
            McqChoice("C", "Option C")
        )
        return McqMetadata(
            question = front.trim(),
            choices = defaultChoices,
            correctAnswer = back.trim().takeIf { it.isNotEmpty() },
            rationale = notes.trim().takeIf { it.isNotEmpty() }
        )
    }

    fun resolveEffectiveCardType(card: CardEntity): CardType {
        if (card.cardType == CardType.MULTIPLE_CHOICE) return CardType.MULTIPLE_CHOICE
        if (isManualOverride(card.typeMetadataJson)) return card.cardType
        if (card.cardType == CardType.CLOZE) return CardType.CLOZE
        val detected = detect(
            front = card.front,
            back = card.back,
            notes = card.notes,
            existingMetadataJson = card.typeMetadataJson,
            currentCardType = card.cardType
        )
        return detected.cardType
    }

    private val explicitAnswerHeaderRegex = Regex("""^(?:correct\s+answer|answer|ans)\s*:\s*""", RegexOption.IGNORE_CASE)
    private val bareLabelOnlyRegex = Regex("""^([A-Ja-j])$""")
    private val delimitedLabelPrefixRegex = Regex("""^([A-Ja-j])[.):](?:\s|$)""")
    private val spacedLabelPrefixRegex = Regex("""^([A-Ja-j])[ \t]+(.+)$""")

    fun extractExplicitChoiceLabel(
        rawCandidate: String,
        choices: List<McqChoice> = emptyList()
    ): String? {
        val raw = rawCandidate.trim()
        if (raw.isEmpty()) return null
        val headerMatch = explicitAnswerHeaderRegex.find(raw)
        val hasExplicitHeader = headerMatch != null
        val cleaned = (if (headerMatch != null) raw.substring(headerMatch.range.last + 1) else raw).trim()
        if (cleaned.isEmpty()) return null

        val firstLine = cleaned.lineSequence().firstOrNull()?.trim().orEmpty()

        // 1. Bare single letter (e.g. "B", "b", or "B\nRationale: ...")
        bareLabelOnlyRegex.matchEntire(firstLine)?.let { match ->
            val label = match.groupValues[1].uppercase()
            if (choices.isEmpty() || choices.any { it.label.trim().equals(label, ignoreCase = true) }) {
                return label
            }
        }

        // 2. Explicitly delimited label (e.g. "B.", "b)", "C:", "B. Hyperkalemia")
        delimitedLabelPrefixRegex.find(firstLine)?.let { match ->
            val label = match.groupValues[1].uppercase()
            if (choices.isEmpty() || choices.any { it.label.trim().equals(label, ignoreCase = true) }) {
                return label
            }
        }

        // 3. Space-separated label (e.g. "b Hyperkalemia" or "Answer: b"):
        //    Only accept when an explicit "Answer:" header was present OR the remaining text
        //    matches that choice's actual text (prevents "A beta-blocker reduces..." -> A).
        spacedLabelPrefixRegex.find(firstLine)?.let { match ->
            val label = match.groupValues[1].uppercase()
            val remainder = match.groupValues[2].trim()
            val matchedChoice = choices.firstOrNull { it.label.trim().equals(label, ignoreCase = true) }
            if (choices.isEmpty()) {
                if (hasExplicitHeader) return label
            } else if (matchedChoice != null) {
                val choiceText = matchedChoice.text.trim()
                val remainderMatchesChoice = choiceText.isNotEmpty() && (
                    remainder.equals(choiceText, ignoreCase = true) ||
                        remainder.startsWith(choiceText, ignoreCase = true)
                    )
                if (hasExplicitHeader || remainderMatchesChoice) {
                    return label
                }
            }
        }

        return null
    }

    fun resolveAnswerChoiceLabel(mcq: McqMetadata, fallbackBack: String): String? {
        val rawCandidates = listOfNotNull(
            mcq.correctAnswer?.trim()?.takeIf { it.isNotEmpty() },
            fallbackBack.trim().takeIf { it.isNotEmpty() }
        )
        for (raw in rawCandidates) {
            extractExplicitChoiceLabel(raw, mcq.choices)?.let { return it }

            val cleaned = raw.replace(explicitAnswerHeaderRegex, "").trim()
            val textMatch = mcq.choices.firstOrNull {
                it.text.trim().equals(cleaned, ignoreCase = true)
            }
            if (textMatch != null) {
                return textMatch.label.trim().uppercase()
            }
            val firstLine = cleaned.lineSequence().firstOrNull()?.trim().orEmpty()
            val firstLineMatch = mcq.choices.firstOrNull {
                firstLine.isNotEmpty() && it.text.trim().equals(firstLine, ignoreCase = true)
            }
            if (firstLineMatch != null) {
                return firstLineMatch.label.trim().uppercase()
            }
        }
        return null
    }

    fun matchesStudyFilter(card: CardEntity, filter: StudyCardFilter?): Boolean {
        if (filter == null) return true
        val effectiveType = resolveEffectiveCardType(card)
        return when (filter) {
            StudyCardFilter.FLASHCARDS -> effectiveType == CardType.BASIC || effectiveType == CardType.CLOZE
            StudyCardFilter.MCQ -> effectiveType == CardType.MULTIPLE_CHOICE
        }
    }
}
