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
enum class AnswerProvenance {
    IMPORTED_KEY,
    MANUALLY_VERIFIED,
    STUDENT_EVIDENCE,
    UNRESOLVED,
    CONFLICTING
}

@Serializable
data class ChoiceEvidenceRecord(
    val choiceId: String,
    val fingerprint: String,
    val rightCount: Int = 0,
    val wrongCount: Int = 0,
    val lastMarkedAt: Long = 0L,
    val lastOutcome: String = "RIGHT"
)

@Serializable
data class ComboEvidenceRecord(
    val comboKey: String,
    val choiceIds: List<String> = emptyList(),
    val fingerprints: List<String> = emptyList(),
    val rightCount: Int = 0,
    val wrongCount: Int = 0,
    val lastMarkedAt: Long = 0L,
    val lastOutcome: String = "RIGHT"
)

@Serializable
data class McqStudentEvidence(
    val singleByKey: Map<String, ChoiceEvidenceRecord> = emptyMap(),
    val multiByCombo: Map<String, ComboEvidenceRecord> = emptyMap(),
    val totalRightJudgments: Int = 0,
    val totalWrongJudgments: Int = 0,
    val totalUnselectedJudgments: Int = 0,
    val lastJudgedAt: Long? = null,
    val derivedStatus: AnswerProvenance = AnswerProvenance.UNRESOLVED
)

@Serializable
data class McqChoice(
    val label: String,
    val text: String,
    val choiceId: String? = null,
    val fingerprint: String? = null
)

@Serializable
data class McqMetadata(
    val question: String = "",
    val choices: List<McqChoice> = emptyList(),
    val correctAnswer: String? = null,
    val correctLabel: String? = null,
    val rationale: String? = null,
    val importedCorrectAnswer: String? = null,
    val importedCorrectLabels: List<String> = emptyList(),
    val manuallyVerifiedLabels: List<String> = emptyList(),
    val isMultiSelect: Boolean? = null,
    val multiSelectOverride: Boolean? = null,
    val answerStatus: AnswerProvenance? = null,
    val studentEvidence: McqStudentEvidence? = null
) {
    fun effectiveCorrectAnswer(): String? =
        correctAnswer?.trim()?.takeIf { it.isNotEmpty() }
            ?: correctLabel?.trim()?.takeIf { it.isNotEmpty() }
}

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

    private fun normalizeMcqCanonical(mcq: McqMetadata): McqMetadata {
        val canonicalAnswer = mcq.effectiveCorrectAnswer()?.uppercase()
        return mcq.copy(
            correctAnswer = canonicalAnswer,
            correctLabel = canonicalAnswer ?: mcq.correctLabel
        )
    }

    fun encodeMetadata(mcq: McqMetadata?, manualOverride: Boolean = false): String? {
        if (mcq == null && !manualOverride) return null
        return json.encodeToString(
            CardTypeMetadataEnvelope(
                manualOverride = manualOverride,
                mcq = mcq?.let { normalizeMcqCanonical(it) }
            )
        )
    }

    fun encodeMcqMetadata(meta: McqMetadata, manualOverride: Boolean = false): String {
        return encodeMetadata(meta, manualOverride) ?: json.encodeToString(normalizeMcqCanonical(meta))
    }

    private fun jsonStringOrNull(obj: JsonObject, key: String): String? {
        val prim = obj[key] as? kotlinx.serialization.json.JsonPrimitive ?: return null
        return if (prim.isString) prim.content.trim().takeIf { it.isNotEmpty() } else null
    }

    /**
     * Canonicalizes `correctAnswer` and `correctLabel` in raw `typeMetadataJson` while
     * preserving all unknown JSON keys and never guessing missing answer keys.
     */
    fun canonicalizeMetadataJson(rawJson: String?): String? {
        if (rawJson.isNullOrBlank()) return rawJson
        return runCatching {
            val el = json.parseToJsonElement(rawJson)
            val obj = el as? JsonObject ?: return@runCatching rawJson
            val mcqEl = obj["mcq"] as? JsonObject ?: return@runCatching rawJson
            val rawAnswer = jsonStringOrNull(mcqEl, "correctAnswer")
            val rawLabel = jsonStringOrNull(mcqEl, "correctLabel")
            val canonical = (rawAnswer ?: rawLabel)?.uppercase()
            val updatedMcq = LinkedHashMap(mcqEl)
            if (!updatedMcq.containsKey("question")) {
                updatedMcq["question"] = kotlinx.serialization.json.JsonPrimitive("")
            }
            if (canonical != null) {
                updatedMcq["correctAnswer"] = kotlinx.serialization.json.JsonPrimitive(canonical)
                updatedMcq["correctLabel"] = kotlinx.serialization.json.JsonPrimitive(canonical)
            }
            val updatedRoot = LinkedHashMap(obj)
            updatedRoot["mcq"] = JsonObject(updatedMcq)
            json.encodeToString(JsonObject.serializer(), JsonObject(updatedRoot))
        }.getOrDefault(rawJson)
    }

    /**
     * Strips user-specific `mcq.studentEvidence` for `includeProgress = false` exports while
     * preserving educational content, choices, answer keys, rationales, manualOverride, and unknown fields.
     */
    fun stripStudentEvidence(rawJson: String?): String? {
        if (rawJson.isNullOrBlank()) return rawJson
        return runCatching {
            val el = json.parseToJsonElement(rawJson)
            val obj = el as? JsonObject ?: return@runCatching rawJson
            val mcqEl = obj["mcq"] as? JsonObject ?: return@runCatching rawJson
            if ("studentEvidence" !in mcqEl) return@runCatching canonicalizeMetadataJson(rawJson)
            val updatedMcq = LinkedHashMap(mcqEl)
            updatedMcq.remove("studentEvidence")
            // Reset answerStatus derived solely from student evidence back to neutral provenance
            val currentStatus = jsonStringOrNull(updatedMcq.let { JsonObject(it) }, "answerStatus")
            if (currentStatus == AnswerProvenance.STUDENT_EVIDENCE.name || currentStatus == AnswerProvenance.CONFLICTING.name) {
                val hasKey = jsonStringOrNull(mcqEl, "correctAnswer") != null ||
                    jsonStringOrNull(mcqEl, "correctLabel") != null ||
                    jsonStringOrNull(mcqEl, "importedCorrectAnswer") != null
                updatedMcq["answerStatus"] = kotlinx.serialization.json.JsonPrimitive(
                    if (hasKey) AnswerProvenance.IMPORTED_KEY.name else AnswerProvenance.UNRESOLVED.name
                )
            }
            val updatedRoot = LinkedHashMap(obj)
            updatedRoot["mcq"] = JsonObject(updatedMcq)
            canonicalizeMetadataJson(json.encodeToString(JsonObject.serializer(), JsonObject(updatedRoot)))
        }.getOrDefault(rawJson)
    }

    /**
     * Merges `mcq.studentEvidence` independently of card content edits: preserves all text/choices/key
     * fields from [contentWinnerJson], while adopting `studentEvidence` from [otherJson] when it has
     * a newer `lastJudgedAt` (or when the content winner has no studentEvidence).
     */
    fun mergeStudentEvidencePreservingContent(
        contentWinnerJson: String?,
        otherJson: String?
    ): String? {
        if (contentWinnerJson.isNullOrBlank()) return otherJson
        if (otherJson.isNullOrBlank()) return contentWinnerJson
        return runCatching {
            val winnerMcq = parseMcqMetadata(contentWinnerJson) ?: return@runCatching contentWinnerJson
            val otherMcq = parseMcqMetadata(otherJson) ?: return@runCatching contentWinnerJson
            val otherEv = otherMcq.studentEvidence ?: return@runCatching contentWinnerJson
            val winnerEv = winnerMcq.studentEvidence
            val otherTs = otherEv.lastJudgedAt ?: 0L
            val winnerTs = winnerEv?.lastJudgedAt ?: 0L
            val otherTotal = otherEv.totalRightJudgments + otherEv.totalWrongJudgments
            val winnerTotal = (winnerEv?.totalRightJudgments ?: 0) + (winnerEv?.totalWrongJudgments ?: 0)
            val adoptOther = winnerEv == null ||
                otherTs > winnerTs ||
                (otherTs == winnerTs && otherTotal > winnerTotal)
            if (!adoptOther) return@runCatching contentWinnerJson

            val isMulti = McqAdaptiveEngine.resolveEffectiveMultiSelect(winnerMcq.question, winnerMcq)
            val reconciled = McqAdaptiveEngine.reconcileChoicesAndEvidence(
                oldChoices = otherMcq.choices,
                newChoicesInput = winnerMcq.choices,
                oldEvidence = otherEv,
                isMultiSelect = isMulti
            )
            val mergedEvidence = reconciled.studentEvidence ?: return@runCatching contentWinnerJson
            val refLabels = winnerMcq.manuallyVerifiedLabels.ifEmpty { winnerMcq.importedCorrectLabels }
            val finalEvidence = mergedEvidence.copy(
                derivedStatus = McqAdaptiveEngine.deriveEvidenceStatus(
                    mergedEvidence,
                    isMulti,
                    refLabels,
                    reconciled.choices
                )
            )
            val mergedMcq = winnerMcq.copy(
                choices = reconciled.choices,
                studentEvidence = finalEvidence
            )
            val withStatus = mergedMcq.copy(
                answerStatus = McqAdaptiveEngine.resolveAnswerProvenance(mergedMcq, isMulti)
            )
            val isManual = isManualOverride(contentWinnerJson)
            encodeMcqMetadata(withStatus, isManual)
        }.getOrDefault(contentWinnerJson)
    }

    fun parseMcqMetadata(rawJson: String?): McqMetadata? {
        if (rawJson.isNullOrBlank()) return null
        return runCatching {
            val el = json.parseToJsonElement(rawJson)
            val obj = el as? JsonObject
            if (obj != null && ("mcq" in obj || "manualOverride" in obj)) {
                val env = json.decodeFromString<CardTypeMetadataEnvelope>(rawJson)
                env.mcq
                    ?.let { normalizeMcqCanonical(it) }
                    ?.takeIf { it.choices.isNotEmpty() || it.question.isNotBlank() || it.effectiveCorrectAnswer() != null || it.rationale != null }
            } else {
                val parsed = normalizeMcqCanonical(json.decodeFromString<McqMetadata>(rawJson))
                if (parsed.choices.isNotEmpty() || parsed.question.isNotBlank() || parsed.effectiveCorrectAnswer() != null || parsed.rationale != null) {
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

data class ReconciledMcqChoicesResult(
    val choices: List<McqChoice>,
    val studentEvidence: McqStudentEvidence?,
    val invalidatedCount: Int
)

/**
 * Pure offline adaptive MCQ engine matching Web src/utils/mcqAdaptive.ts byte-for-byte.
 * - Zero AI/API calls, zero DB schema migrations.
 * - Never auto-infers correct choices from student Wrong judgments.
 * - Never fabricates choice evidence when no choices are selected.
 * - Tracks single-select and multi-select (SATA) evidence separately.
 * - Uses stable choiceId + FNV-1a content fingerprints so reordering preserves evidence
 *   while editing or removing a choice invalidates ONLY affected evidence.
 */
object McqAdaptiveEngine {
    val MCQ_LABELS: List<String> = listOf("A", "B", "C", "D", "E", "F", "G", "H", "I", "J")

    private val sataNegationRegex = Regex(
        """\b(?:not|never|avoid|unlike|except|instead\s+of|without)\s+(?:a\s+)?(?:sata(?:\s+questions?)?|select\s+all(?:\s+that\s+apply|\s+applicable)?|choose\s+all(?:\s+that\s+apply)?|mark\s+all(?:\s+that\s+apply)?|check\s+all(?:\s+that\s+apply)?)\b""",
        RegexOption.IGNORE_CASE
    )
    private val singleBestRegex = Regex(
        """\b(?:choose|select)\s+(?:the\s+)?(?:one|single)\s+best\s+(?:answer|option|choice)\b""",
        RegexOption.IGNORE_CASE
    )
    private val parenSataRegex = Regex("""\(\s*(?:sata|select\s+all[^)]*)\)""", RegexOption.IGNORE_CASE)
    private val sataTipsRegex = Regex(
        """\bsata\s+(?:format|tips?|questions?\s+are|strategy|strategies|pitfalls?)\b""",
        RegexOption.IGNORE_CASE
    )
    private val sataPositivePatterns: List<Regex> = listOf(
        Regex("""\(\s*sata\s*\)""", RegexOption.IGNORE_CASE),
        Regex("""\bsata\s*[?:.!]*\s*$""", RegexOption.IGNORE_CASE),
        Regex("""\bsata\b""", RegexOption.IGNORE_CASE),
        Regex("""\bselect\s+all\s+that\s+apply\b""", RegexOption.IGNORE_CASE),
        Regex("""\bselect\s+all\s+applicable\b""", RegexOption.IGNORE_CASE),
        Regex("""\bselect\s+all\s+(?:of\s+)?(?:the\s+)?correct\s+(?:answers?|options?|choices?|statements?|responses?|findings?|actions?|interventions?)\b""", RegexOption.IGNORE_CASE),
        Regex("""\bselect\s+all\s+(?:correct|true|appropriate|priority)\s+(?:answers?|options?|choices?|statements?|responses?|findings?|actions?|interventions?)\b""", RegexOption.IGNORE_CASE),
        Regex("""\bchoose\s+all\s+that\s+apply\b""", RegexOption.IGNORE_CASE),
        Regex("""\bchoose\s+all\s+(?:of\s+)?(?:the\s+)?correct\s+(?:answers?|options?|choices?|statements?|responses?)\b""", RegexOption.IGNORE_CASE),
        Regex("""\bmark\s+all\s+that\s+apply\b""", RegexOption.IGNORE_CASE),
        Regex("""\bcheck\s+all\s+that\s+apply\b""", RegexOption.IGNORE_CASE),
        Regex("""\bselect\s+more\s+than\s+one\b""", RegexOption.IGNORE_CASE),
        Regex("""\bselect\s+all\s+answers\s+that\s+apply\b""", RegexOption.IGNORE_CASE)
    )

    fun normalizeChoiceText(text: String): String =
        text.trim().replace(Regex("""\s+"""), " ").lowercase()

    fun choiceFingerprint(text: String): String {
        val normalized = normalizeChoiceText(text)
        var hash: Int = 0x811c9dc5.toInt()
        for (ch in normalized) {
            hash = hash xor ch.code
            hash *= 0x01000193
        }
        val hex = (hash.toLong() and 0xffffffffL).toString(16).padStart(8, '0')
        return "cf_$hex"
    }

    fun makeStableChoiceId(label: String, text: String, occurrence: Int = 0): String {
        val fp = choiceFingerprint(text)
        val cleanLabel = label.trim().uppercase().replace(Regex("""[^A-Z0-9]"""), "").ifEmpty { "X" }
        return if (occurrence > 0) "ch_${cleanLabel}_${fp}_$occurrence" else "ch_${cleanLabel}_$fp"
    }

    fun ensureStableChoices(choices: List<McqChoice>): List<McqChoice> {
        val seenIds = HashSet<String>()
        return choices.map { choice ->
            val label = choice.label.trim().uppercase()
            val fp = choiceFingerprint(choice.text)
            val existingId = choice.choiceId?.trim()?.takeIf { it.isNotEmpty() }
            val existingFp = choice.fingerprint?.trim()?.takeIf { it.isNotEmpty() }
            val id = if (existingId != null && (existingFp == null || existingFp == fp) && existingId !in seenIds) {
                existingId
            } else {
                var occ = 0
                var candidate = makeStableChoiceId(label, choice.text, occ)
                while (candidate in seenIds) {
                    occ += 1
                    candidate = makeStableChoiceId(label, choice.text, occ)
                }
                candidate
            }
            seenIds.add(id)
            choice.copy(label = label, choiceId = id, fingerprint = fp)
        }
    }

    fun detectSataQuestion(questionStem: String): Boolean {
        val stem = questionStem.replace("\r\n", "\n").trim()
        if (stem.isEmpty()) return false
        val withoutNegated = sataNegationRegex.replace(stem, " ")
        if (singleBestRegex.containsMatchIn(withoutNegated) && !parenSataRegex.containsMatchIn(withoutNegated)) {
            return false
        }
        if (sataNegationRegex.containsMatchIn(stem) && !parenSataRegex.containsMatchIn(stem)) {
            return sataPositivePatterns.any { it.containsMatchIn(withoutNegated) }
        }
        val strippedTips = sataTipsRegex.replace(withoutNegated, " ")
        return sataPositivePatterns.any { it.containsMatchIn(strippedTips) }
    }

    fun resolveEffectiveMultiSelect(questionStem: String, metadata: McqMetadata?): Boolean {
        metadata?.multiSelectOverride?.let { return it }
        if (metadata?.isMultiSelect == true) return true
        return detectSataQuestion(questionStem)
    }

    fun encodeSelectedLabels(labels: Collection<String>): String? {
        val unique = labels
            .map { it.trim().uppercase() }
            .filter { it in MCQ_LABELS }
            .distinct()
            .sortedBy { MCQ_LABELS.indexOf(it) }
        return if (unique.isEmpty()) null else unique.joinToString(",")
    }

    fun decodeSelectedLabels(raw: String?): List<String> {
        if (raw.isNullOrBlank()) return emptyList()
        return raw.split(',', ' ', ';', '|')
            .map { it.trim().uppercase() }
            .filter { it in MCQ_LABELS }
            .distinct()
            .sortedBy { MCQ_LABELS.indexOf(it) }
    }

    fun toggleSelectedChoice(
        current: Collection<String>,
        label: String,
        isMultiSelect: Boolean
    ): List<String> {
        val clean = label.trim().uppercase()
        if (clean.isEmpty()) return current.toList()
        if (!isMultiSelect) {
            val normalized = current.map { it.trim().uppercase() }.filter { it.isNotEmpty() }.distinct()
            return if (normalized.size == 1 && normalized[0] == clean) emptyList() else listOf(clean)
        }
        val set = current.map { it.trim().uppercase() }.filter { it.isNotEmpty() }.toMutableSet()
        if (!set.add(clean)) set.remove(clean)
        return set.sortedBy { MCQ_LABELS.indexOf(it) }
    }

    fun buildComboKey(choiceIds: Collection<String>): String =
        choiceIds.map { it.trim() }.filter { it.isNotEmpty() }.distinct().sorted().joinToString("|")

    internal fun deriveEvidenceStatus(
        evidence: McqStudentEvidence,
        isMultiSelect: Boolean,
        referenceLabels: List<String>,
        choices: List<McqChoice>
    ): AnswerProvenance {
        if (isMultiSelect) {
            val combos = evidence.multiByCombo.values
            if (combos.isEmpty()) return AnswerProvenance.UNRESOLVED
            if (combos.any { it.rightCount > 0 && it.wrongCount > 0 }) return AnswerProvenance.CONFLICTING
            val positive = combos.filter { it.rightCount > it.wrongCount }
            if (positive.size > 1) return AnswerProvenance.CONFLICTING
            if (positive.size == 1 && referenceLabels.isNotEmpty()) {
                val refIds = choices.filter { it.label.uppercase() in referenceLabels }.mapNotNull { it.choiceId }
                val refKey = buildComboKey(refIds)
                if (refKey.isNotEmpty() && positive[0].comboKey != refKey) {
                    return AnswerProvenance.CONFLICTING
                }
            }
            return if (positive.size == 1) AnswerProvenance.STUDENT_EVIDENCE else AnswerProvenance.UNRESOLVED
        }

        val singles = evidence.singleByKey.values
        if (singles.isEmpty()) return AnswerProvenance.UNRESOLVED
        if (singles.any { it.rightCount > 0 && it.wrongCount > 0 }) return AnswerProvenance.CONFLICTING
        val positive = singles.filter { it.rightCount > it.wrongCount }
        if (positive.size > 1) return AnswerProvenance.CONFLICTING
        if (positive.size == 1 && referenceLabels.isNotEmpty()) {
            val matched = choices.firstOrNull { it.choiceId == positive[0].choiceId }
            if (matched != null && matched.label.uppercase() !in referenceLabels) {
                return AnswerProvenance.CONFLICTING
            }
        }
        return if (positive.size == 1) AnswerProvenance.STUDENT_EVIDENCE else AnswerProvenance.UNRESOLVED
    }

    fun resolveAnswerProvenance(mcq: McqMetadata, isMultiSelect: Boolean): AnswerProvenance {
        val manual = mcq.manuallyVerifiedLabels.map { it.trim().uppercase() }.filter { it.isNotEmpty() }
        val imported = mcq.importedCorrectLabels.map { it.trim().uppercase() }.filter { it.isNotEmpty() }
        val hasImportedKey = !mcq.importedCorrectAnswer.isNullOrBlank() || imported.isNotEmpty()
        val ref = manual.ifEmpty { imported }
        val studentStatus = mcq.studentEvidence?.let {
            deriveEvidenceStatus(it, isMultiSelect, ref, mcq.choices)
        } ?: AnswerProvenance.UNRESOLVED

        return when {
            studentStatus == AnswerProvenance.CONFLICTING -> AnswerProvenance.CONFLICTING
            manual.isNotEmpty() -> AnswerProvenance.MANUALLY_VERIFIED
            hasImportedKey -> AnswerProvenance.IMPORTED_KEY
            studentStatus == AnswerProvenance.STUDENT_EVIDENCE -> AnswerProvenance.STUDENT_EVIDENCE
            else -> AnswerProvenance.UNRESOLVED
        }
    }

    fun formatProvenanceLabel(status: AnswerProvenance): String = when (status) {
        AnswerProvenance.MANUALLY_VERIFIED -> "Manually Verified Key"
        AnswerProvenance.IMPORTED_KEY -> ""
        AnswerProvenance.STUDENT_EVIDENCE -> "Student-Reported Evidence"
        AnswerProvenance.CONFLICTING -> ""
        AnswerProvenance.UNRESOLVED -> "Unresolved"
    }

    fun recordStudentJudgmentInMetadata(
        card: CardEntity,
        fallbackMcq: McqMetadata,
        selectedLabels: Collection<String>,
        isRight: Boolean,
        isMultiSelect: Boolean,
        nowMs: Long = System.currentTimeMillis()
    ): String {
        val existingMeta = CardTypeDetector.parseMcqMetadata(card.typeMetadataJson)
        val isManual = CardTypeDetector.isManualOverride(card.typeMetadataJson)
        val baseMcq = existingMeta ?: fallbackMcq
        val stableChoices = ensureStableChoices(
            if (baseMcq.choices.size >= 2) baseMcq.choices else fallbackMcq.choices
        )
        val byLabel = stableChoices.associateBy { it.label.uppercase() }
        val selectedChoices = selectedLabels
            .map { it.trim().uppercase() }
            .distinct()
            .mapNotNull { byLabel[it] }

        val prevEv = baseMcq.studentEvidence ?: McqStudentEvidence()
        val nextSingle = prevEv.singleByKey.toMutableMap()
        val nextMulti = prevEv.multiByCombo.toMutableMap()
        val outcome = if (isRight) "RIGHT" else "WRONG"
        var nextUnselected = prevEv.totalUnselectedJudgments

        if (selectedChoices.isEmpty()) {
            nextUnselected += 1
        } else if (isMultiSelect) {
            val ids = selectedChoices.mapNotNull { it.choiceId }.sorted()
            val fps = selectedChoices.mapNotNull { it.fingerprint }
            val key = buildComboKey(ids)
            val prev = nextMulti[key]
            nextMulti[key] = ComboEvidenceRecord(
                comboKey = key,
                choiceIds = ids,
                fingerprints = fps,
                rightCount = (prev?.rightCount ?: 0) + if (isRight) 1 else 0,
                wrongCount = (prev?.wrongCount ?: 0) + if (!isRight) 1 else 0,
                lastMarkedAt = nowMs,
                lastOutcome = outcome
            )
        } else {
            val chosen = selectedChoices.first()
            val cid = chosen.choiceId ?: makeStableChoiceId(chosen.label, chosen.text)
            val fp = chosen.fingerprint ?: choiceFingerprint(chosen.text)
            val prev = nextSingle[cid]
            val sameFp = prev == null || prev.fingerprint == fp
            nextSingle[cid] = ChoiceEvidenceRecord(
                choiceId = cid,
                fingerprint = fp,
                rightCount = (if (sameFp) prev?.rightCount ?: 0 else 0) + if (isRight) 1 else 0,
                wrongCount = (if (sameFp) prev?.wrongCount ?: 0 else 0) + if (!isRight) 1 else 0,
                lastMarkedAt = nowMs,
                lastOutcome = outcome
            )
        }

        val nextEv = McqStudentEvidence(
            singleByKey = nextSingle,
            multiByCombo = nextMulti,
            totalRightJudgments = prevEv.totalRightJudgments + if (isRight) 1 else 0,
            totalWrongJudgments = prevEv.totalWrongJudgments + if (!isRight) 1 else 0,
            totalUnselectedJudgments = nextUnselected,
            lastJudgedAt = nowMs
        )
        val preservedImported = baseMcq.importedCorrectAnswer ?: baseMcq.correctAnswer?.trim()?.takeIf { it.isNotEmpty() }
        val updatedRef = baseMcq.manuallyVerifiedLabels.ifEmpty { baseMcq.importedCorrectLabels }
        val finalEv = nextEv.copy(
            derivedStatus = deriveEvidenceStatus(nextEv, isMultiSelect, updatedRef, stableChoices)
        )
        val updatedMcq = baseMcq.copy(
            choices = stableChoices,
            importedCorrectAnswer = preservedImported,
            isMultiSelect = isMultiSelect,
            studentEvidence = finalEv
        )
        val withStatus = updatedMcq.copy(
            answerStatus = resolveAnswerProvenance(updatedMcq, isMultiSelect)
        )
        return CardTypeDetector.encodeMcqMetadata(withStatus, isManual)
    }

    fun reconcileChoicesAndEvidence(
        oldChoices: List<McqChoice>,
        newChoicesInput: List<McqChoice>,
        oldEvidence: McqStudentEvidence?,
        isMultiSelect: Boolean
    ): ReconciledMcqChoicesResult {
        val stableOld = ensureStableChoices(oldChoices)
        val oldById = stableOld.mapNotNull { ch -> ch.choiceId?.let { it to ch } }.toMap()
        val oldByFpPool = HashMap<String, MutableList<McqChoice>>()
        stableOld.forEach { ch ->
            val fp = ch.fingerprint ?: choiceFingerprint(ch.text)
            oldByFpPool.getOrPut(fp) { mutableListOf() }.add(ch)
        }

        val claimed = HashSet<String>()
        val newChoices = newChoicesInput.mapIndexed { idx, input ->
            val label = input.label.trim().uppercase().ifEmpty { MCQ_LABELS.getOrElse(idx) { (idx + 1).toString() } }
            val fp = choiceFingerprint(input.text)
            val candidateId = input.choiceId?.trim()?.takeIf { it.isNotEmpty() }
            val exactOld = if (candidateId != null && candidateId !in claimed) oldById[candidateId] else null
            if (exactOld != null && exactOld.fingerprint == fp) {
                val id = exactOld.choiceId!!
                claimed.add(id)
                McqChoice(label = label, text = input.text, choiceId = id, fingerprint = fp)
            } else {
                val poolMatch = oldByFpPool[fp]?.firstOrNull { it.choiceId != null && it.choiceId !in claimed }
                if (poolMatch != null) {
                    val id = poolMatch.choiceId!!
                    claimed.add(id)
                    McqChoice(label = label, text = input.text, choiceId = id, fingerprint = fp)
                } else {
                    var occ = 0
                    var freshId = makeStableChoiceId(label, input.text, occ)
                    while (freshId in oldById || freshId in claimed) {
                        occ += 1
                        freshId = makeStableChoiceId(label, input.text, occ)
                    }
                    claimed.add(freshId)
                    McqChoice(label = label, text = input.text, choiceId = freshId, fingerprint = fp)
                }
            }
        }

        if (oldEvidence == null) {
            return ReconciledMcqChoicesResult(newChoices, null, 0)
        }

        val surviving = newChoices.mapNotNull { ch -> ch.choiceId?.let { it to (ch.fingerprint ?: choiceFingerprint(ch.text)) } }.toMap()
        var invalidated = 0

        val nextSingle = LinkedHashMap<String, ChoiceEvidenceRecord>()
        for ((cid, rec) in oldEvidence.singleByKey) {
            val fp = surviving[cid]
            if (fp != null && fp == rec.fingerprint) {
                nextSingle[cid] = rec
            } else {
                invalidated += 1
            }
        }

        val nextMulti = LinkedHashMap<String, ComboEvidenceRecord>()
        for ((key, combo) in oldEvidence.multiByCombo) {
            val intact = combo.choiceIds.isNotEmpty() && combo.choiceIds.indices.all { i ->
                val cid = combo.choiceIds[i]
                val fp = surviving[cid]
                val expectedFp = combo.fingerprints.getOrNull(i) ?: oldById[cid]?.fingerprint
                fp != null && (expectedFp == null || fp == expectedFp)
            }
            if (intact) {
                nextMulti[key] = combo
            } else {
                invalidated += 1
            }
        }

        val rawNext = oldEvidence.copy(singleByKey = nextSingle, multiByCombo = nextMulti)
        val nextEv = rawNext.copy(
            derivedStatus = deriveEvidenceStatus(rawNext, isMultiSelect, emptyList(), newChoices)
        )
        return ReconciledMcqChoicesResult(newChoices, nextEv, invalidated)
    }
}

