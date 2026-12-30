package com.rush.flashcards.data.importer

import java.security.MessageDigest
import java.text.Normalizer

/** An exact duplicate match found by comparing both normalized front and back (100% match). */
data class ImportDuplicateMatch(
    val matchedFront: String,
    val matchedBack: String,
    val similarityPercent: Int,
    val isExactMatch: Boolean = similarityPercent == 100
)

/**
 * Shared exact duplicate matcher for every import source in RUSH.
 *
 * Policy:
 * - Automatic duplicate detection requires a 100% exact match on BOTH front and back
 *   after safe normalization only.
 * - Safe normalization preserves punctuation, numbers, decimal points, lab values,
 *   patient ages, clinical details, answer choices, correct answers, rationales,
 *   case distinctions, and meaningful line breaks.
 * - Uses SHA-256 hash bucketing for O(1) lookups across 10k-50k+ card collections
 *   and always verifies the full normalized strings on hash match to prevent collisions.
 */
object ImportDuplicateDetector {
    private val nonBreakingSpace = Regex("[\\u00A0\\u2007\\u202F]")
    private val horizontalWhitespace = Regex("[ \\t]+")
    private val excessiveBlankLines = Regex("\\n{3,}")
    private val entityRegex = Regex("&(#[xX][0-9a-fA-F]+|#\\d+|[a-zA-Z]+);")

    private val namedEntities = mapOf(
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
        "hellip" to "\u2026"
    )

    private fun decodeBasicEntities(text: String): String {
        if (!text.contains('&')) return text
        return entityRegex.replace(text) { match ->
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
                else -> namedEntities[token.lowercase()] ?: match.value
            }
        }
    }

    /**
     * Safe content normalization that preserves punctuation, digits, clinical symbols,
     * case, answer choices, rationales, and meaningful line breaks.
     */
    fun normalize(text: String): String {
        if (text.isEmpty()) return ""
        val nfc = Normalizer.normalize(text, Normalizer.Form.NFC)
        val lineNormalized = nfc
            .replace("\r\n", "\n")
            .replace("\r", "\n")
            .replace(nonBreakingSpace, " ")
        val cleanedLines = lineNormalized
            .split('\n')
            .joinToString("\n") { line ->
                line.replace(horizontalWhitespace, " ").trim()
            }
        return cleanedLines
            .replace(excessiveBlankLines, "\n\n")
            .trim()
    }

    /**
     * Returns a canonical exact-match key for a (front, back) pair after safe normalization.
     */
    fun exactKey(front: String, back: String): Pair<String, String> =
        normalize(front) to normalize(back)

    /**
     * Computes a compact 32-byte SHA-256 digest key for O(1) lookup without duplicating
     * entire card texts as map keys.
     */
    private fun digestKey(normFront: String, normBack: String): DigestKey {
        val md = MessageDigest.getInstance("SHA-256")
        md.update(normFront.toByteArray(Charsets.UTF_8))
        md.update(0.toByte())
        md.update(normBack.toByteArray(Charsets.UTF_8))
        return DigestKey(md.digest())
    }

    private class DigestKey(private val bytes: ByteArray) {
        private val hash: Int = bytes.contentHashCode()
        override fun hashCode(): Int = hash
        override fun equals(other: Any?): Boolean =
            this === other || (other is DigestKey && bytes.contentEquals(other.bytes))
    }

    fun index(candidates: Iterable<Pair<String, String>> = emptyList()): DuplicateIndex =
        DuplicateIndex(candidates)

    fun findMatch(
        front: String,
        back: String,
        candidates: Iterable<Pair<String, String>>
    ): ImportDuplicateMatch? = index(candidates).findMatch(front, back)

    /**
     * High-performance, collision-safe 100% exact duplicate index.
     * Supports streaming insertion via [add] / [addAll] so large databases
     * can be scanned in chunks without holding full CardEntity objects in memory.
     */
    class DuplicateIndex(candidates: Iterable<Pair<String, String>> = emptyList()) {
        private data class StoredPair(
            val front: String,
            val back: String
        )

        private val buckets = HashMap<DigestKey, MutableList<StoredPair>>()

        init {
            addAll(candidates)
        }

        fun addAll(candidates: Iterable<Pair<String, String>>) {
            candidates.forEach { (front, back) -> add(front, back) }
        }

        fun add(front: String, back: String) {
            val normFront = normalize(front)
            val normBack = normalize(back)
            if (normFront.isEmpty() || normBack.isEmpty()) return
            val key = digestKey(normFront, normBack)
            val bucket = buckets.getOrPut(key) { mutableListOf() }
            // Avoid growing bucket with identical normalized copies already stored
            val exists = bucket.any { normalize(it.front) == normFront && normalize(it.back) == normBack }
            if (!exists) {
                bucket.add(StoredPair(front, back))
            }
        }

        fun containsExact(front: String, back: String): Boolean = findMatch(front, back) != null

        /**
         * Returns an [ImportDuplicateMatch] with similarityPercent = 100 ONLY when both
         * normalized front and normalized back are 100% identical to an indexed card.
         * Never returns fuzzy/partial matches.
         */
        fun findMatch(front: String, back: String): ImportDuplicateMatch? {
            val normFront = normalize(front)
            val normBack = normalize(back)
            if (normFront.isEmpty() || normBack.isEmpty()) return null
            val bucket = buckets[digestKey(normFront, normBack)] ?: return null
            for (candidate in bucket) {
                // Full content verification prevents any theoretical hash collision
                if (normalize(candidate.front) == normFront && normalize(candidate.back) == normBack) {
                    return ImportDuplicateMatch(
                        matchedFront = candidate.front,
                        matchedBack = candidate.back,
                        similarityPercent = 100,
                        isExactMatch = true
                    )
                }
            }
            return null
        }

        val size: Int
            get() = buckets.values.sumOf { it.size }
    }

    /**
     * Informational exact/similarity helper retained for UI display or diagnostics only.
     * Never used to block, skip, or reject imported cards.
     */
    fun similarityPercent(left: String, right: String): Int {
        val normLeft = normalize(decodeBasicEntities(left))
        val normRight = normalize(decodeBasicEntities(right))
        if (normLeft == normRight) return 100
        val longest = maxOf(normLeft.length, normRight.length)
        if (longest == 0) return 100
        // Fast length-bound guard for very large texts
        if (longest > 2000) return 0
        val maxDistance = (longest * 0.25).toInt()
        if (kotlin.math.abs(normLeft.length - normRight.length) > maxDistance) return 0

        val cap = maxDistance + 1
        var previous = IntArray(normRight.length + 1) { index -> if (index <= maxDistance) index else cap }
        var current = IntArray(normRight.length + 1) { cap }
        for (i in 1..normLeft.length) {
            java.util.Arrays.fill(current, cap)
            if (i <= maxDistance) current[0] = i
            val start = maxOf(1, i - maxDistance)
            val end = minOf(normRight.length, i + maxDistance)
            var rowMin = cap
            for (j in start..end) {
                current[j] = minOf(
                    previous[j] + 1,
                    current[j - 1] + 1,
                    previous[j - 1] + if (normLeft[i - 1] == normRight[j - 1]) 0 else 1
                ).coerceAtMost(cap)
                rowMin = minOf(rowMin, current[j])
            }
            if (rowMin > maxDistance) return 0
            val swap = previous
            previous = current
            current = swap
        }
        val distance = previous[normRight.length]
        if (distance > maxDistance) return 0
        return ((longest - distance) * 100.0 / longest).toInt()
    }
}
