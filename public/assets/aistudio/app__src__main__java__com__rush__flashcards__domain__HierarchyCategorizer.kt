package com.rush.flashcards.domain

import com.rush.flashcards.data.backup.DeckCategorizationRecordDto
import com.rush.flashcards.data.backup.HierarchicalCategorizationMetadataDto
import com.rush.flashcards.data.backup.HierarchyNodeRefDto
import com.rush.flashcards.data.local.entity.CardEntity
import com.rush.flashcards.data.local.entity.CategoryEntity
import com.rush.flashcards.data.local.entity.CategoryLevel
import com.rush.flashcards.data.local.entity.DeckEntity
import com.rush.flashcards.domain.util.RushJson
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString

enum class HierarchyLevel(
    val key: String,
    val label: String,
    val pluralLabel: String,
    val depthOrder: Int
) {
    PROGRAM("PROGRAM", "Program", "Programs", 0),
    COURSE("COURSE", "Course", "Courses", 1),
    MAJOR_TOPIC("MAJOR_TOPIC", "Major Topic", "Major Topics", 2),
    SUBTOPIC("SUBTOPIC", "Subtopic", "Subtopics", 3),
    SPECIFIC_LEARNING_AREA("SPECIFIC_LEARNING_AREA", "Specific Learning Area", "Specific Learning Areas", 4);

    companion object {
        val ORDERED: List<HierarchyLevel> = entries.sortedBy { it.depthOrder }

        fun fromKey(raw: String?): HierarchyLevel? {
            if (raw.isNullOrBlank()) return null
            val normalized = raw.trim().uppercase()
            return entries.firstOrNull { it.key == normalized || it.name == normalized }
        }
    }
}

object HierarchyCategorizer {

    const val SETTINGS_METADATA_KEY = "rush_hierarchy_categorization_v1"
    const val SOURCE_AUTO = "AUTO"
    const val SOURCE_CONFIRMED = "CONFIRMED"
    const val SOURCE_MANUAL = "MANUAL"

    private val programPatterns = listOf(
        Regex("\\bbsn\\b"),
        Regex("\\bpnle\\b"),
        Regex("\\bnclex\\b"),
        Regex("\\bboard\\s*(exam|review|prep)\\b"),
        Regex("\\bpre[- ]?board\\b"),
        Regex("\\breview\\s+program\\b"),
        Regex("\\bnursing\\s+program\\b"),
        Regex("\\blicensure\\b"),
        Regex("\\bbachelor\\s+of\\b"),
        Regex("\\bmaster\\s+of\\b"),
        Regex("\\bmed\\s*school\\b"),
        Regex("\\bmedicine\\s+program\\b"),
        Regex("\\bpharmacy\\s+program\\b"),
        Regex("\\bmedtech\\b"),
        Regex("\\bphysical\\s+therapy\\s+program\\b"),
        Regex("\\bmidwifery\\s+program\\b")
    )

    private val coursePatterns = listOf(
        Regex("\\bmedical[- ]?surgical\\b"),
        Regex("\\bmed[- ]?surg\\b"),
        Regex("\\bmaternal\\s*(and|&)\\s*child\\b"),
        Regex("\\bmchn\\b"),
        Regex("\\bpediatric\\s+nursing\\b"),
        Regex("\\bcommunity\\s+health\\s+nursing\\b"),
        Regex("\\bchn\\b"),
        Regex("\\bpsychiatric\\s+nursing\\b"),
        Regex("\\bmental\\s+health\\s+nursing\\b"),
        Regex("\\bfundamentals\\s+of\\s+nursing\\b"),
        Regex("\\bhealth\\s+assessment\\b"),
        Regex("\\bpharmacology\\b"),
        Regex("\\banatomy\\s*(and|&)\\s*physiology\\b"),
        Regex("\\bmicrobiology\\b"),
        Regex("\\bbiochemistry\\b"),
        Regex("\\bnursing\\s+research\\b"),
        Regex("\\bleadership\\s*(and|&)\\s*management\\b"),
        Regex("\\bprofessional\\s+adjustment\\b"),
        Regex("\\bnursing\\s+jurisprudence\\b"),
        Regex("\\bgeriatric\\s+nursing\\b"),
        Regex("\\bob[- ]?gyne\\b"),
        Regex("\\bobstetric\\s+nursing\\b"),
        Regex("\\bemergency\\s+nursing\\b"),
        Regex("\\bcritical\\s+care\\s+nursing\\b"),
        Regex("\\bnursing\\s+care\\s+management\\b"),
        Regex("\\bncm\\s*\\d+\\b")
    )

    private val majorTopicPatterns = listOf(
        Regex("\\brespiratory\\b"),
        Regex("\\bpulmonary\\b"),
        Regex("\\bcardiovascular\\b"),
        Regex("\\bcardiac\\b"),
        Regex("\\bneurologic(al)?\\b"),
        Regex("\\bneuro\\b"),
        Regex("\\bgastrointestinal\\b"),
        Regex("\\bgi\\s+system\\b"),
        Regex("\\brenal\\b"),
        Regex("\\burinary\\b"),
        Regex("\\bgenitourinary\\b"),
        Regex("\\bendocrine\\b"),
        Regex("\\bmusculoskeletal\\b"),
        Regex("\\bhematolog(ic|y)\\b"),
        Regex("\\bimmunolog(ic|y)\\b"),
        Regex("\\bintegumentary\\b"),
        Regex("\\breproductive\\b"),
        Regex("\\bfluid\\s*(and|&)\\s*electrolytes?\\b"),
        Regex("\\bacid[- ]?base\\b"),
        Regex("\\bperioperative\\b"),
        Regex("\\boncology\\b"),
        Regex("\\binfectious\\s+diseases?\\b"),
        Regex("\\bsensory\\b"),
        Regex("\\beye\\s*(and|&)\\s*ear\\b"),
        Regex("\\bobstetrics?\\b"),
        Regex("\\bneonatal\\b"),
        Regex("\\bnewborn\\b"),
        Regex("\\bantepartum\\b"),
        Regex("\\bintrapartum\\b"),
        Regex("\\bpostpartum\\b"),
        Regex("\\bimmunization\\b"),
        Regex("\\bepidemiology\\b"),
        Regex("\\bcommunicable\\s+diseases?\\b"),
        Regex("\\bgrowth\\s*(and|&)\\s*development\\b"),
        Regex("\\bmental\\s+disorders?\\b"),
        Regex("\\bshock\\s*(and|&)\\s*trauma\\b"),
        Regex("\\bemergency\\s*(and|&)\\s*disaster\\b")
    )

    private val subtopicPatterns = listOf(
        Regex("\\basthma\\b"),
        Regex("\\bcopd\\b"),
        Regex("\\bpneumonia\\b"),
        Regex("\\btuberculosis\\b"),
        Regex("\\bptb\\b"),
        Regex("\\bards\\b"),
        Regex("\\bpulmonary\\s+embolism\\b"),
        Regex("\\bpneumothorax\\b"),
        Regex("\\bpleural\\s+effusion\\b"),
        Regex("\\bhypertension\\b"),
        Regex("\\bhtn\\b"),
        Regex("\\bheart\\s+failure\\b"),
        Regex("\\bchf\\b"),
        Regex("\\bmyocardial\\s+infarction\\b"),
        Regex("\\bcoronary\\s+artery\\s+disease\\b"),
        Regex("\\bangina\\b"),
        Regex("\\barrhythmia\\b"),
        Regex("\\bdysrhythmia\\b"),
        Regex("\\batrial\\s+fibrillation\\b"),
        Regex("\\bstroke\\b"),
        Regex("\\bcva\\b"),
        Regex("\\bseizure\\b"),
        Regex("\\bepilepsy\\b"),
        Regex("\\bmeningitis\\b"),
        Regex("\\bparkinson\\b"),
        Regex("\\bmyasthenia\\s+gravis\\b"),
        Regex("\\bguillain[- ]?barre\\b"),
        Regex("\\bdiabetes\\b"),
        Regex("\\bdka\\b"),
        Regex("\\bhhs\\b"),
        Regex("\\bhypothyroidism\\b"),
        Regex("\\bhyperthyroidism\\b"),
        Regex("\\bcushing\\b"),
        Regex("\\baddison\\b"),
        Regex("\\bckd\\b"),
        Regex("\\baki\\b"),
        Regex("\\bchronic\\s+kidney\\b"),
        Regex("\\bacute\\s+kidney\\b"),
        Regex("\\bnephrotic\\b"),
        Regex("\\bglomerulonephritis\\b"),
        Regex("\\bcirrhosis\\b"),
        Regex("\\bpancreatitis\\b"),
        Regex("\\bcholecystitis\\b"),
        Regex("\\bpeptic\\s+ulcer\\b"),
        Regex("\\bgerd\\b"),
        Regex("\\bhepatitis\\b"),
        Regex("\\bappendicitis\\b"),
        Regex("\\banemia\\b"),
        Regex("\\bleukemia\\b"),
        Regex("\\bhemophilia\\b"),
        Regex("\\bsepsis\\b"),
        Regex("\\bpreeclampsia\\b"),
        Regex("\\beclampsia\\b"),
        Regex("\\bplacenta\\s+previa\\b"),
        Regex("\\babruptio\\s+placentae\\b"),
        Regex("\\bpostpartum\\s+hemorrhage\\b"),
        Regex("\\bkawasaki\\b"),
        Regex("\\brheumatic\\s+fever\\b"),
        Regex("\\bschizophrenia\\b"),
        Regex("\\bbipolar\\b"),
        Regex("\\bdepression\\b"),
        Regex("\\banxiety\\b"),
        Regex("\\bdvt\\b"),
        Regex("\\bfracture\\b"),
        Regex("\\bosteoarthritis\\b"),
        Regex("\\brheumatoid\\s+arthritis\\b"),
        Regex("\\bburns?\\b"),
        Regex("\\bhiv\\b"),
        Regex("\\bdengue\\b")
    )

    private val specificAreaPatterns = listOf(
        Regex("\\bdiseases?\\b"),
        Regex("\\bmedications?\\b"),
        Regex("\\bdrugs?\\b"),
        Regex("\\bpharmacotherapy\\b"),
        Regex("\\bpathophysiology\\b"),
        Regex("\\bnursing\\s+management\\b"),
        Regex("\\bnursing\\s+interventions?\\b"),
        Regex("\\bnursing\\s+care\\b"),
        Regex("\\bnursing\\s+responsibilities?\\b"),
        Regex("\\bassessment\\b"),
        Regex("\\bdiagnostic\\s+procedures?\\b"),
        Regex("\\bdiagnostics?\\b"),
        Regex("\\blaboratory\\b"),
        Regex("\\blab\\s+values?\\b"),
        Regex("\\bcomplications?\\b"),
        Regex("\\betiology\\b"),
        Regex("\\bclinical\\s+manifestations?\\b"),
        Regex("\\bsigns?\\s*(and|&)\\s*symptoms?\\b"),
        Regex("\\bprevention\\b"),
        Regex("\\bpatient\\s+education\\b"),
        Regex("\\bhealth\\s+teaching\\b"),
        Regex("\\btreatment\\b"),
        Regex("\\bmanagement\\b"),
        Regex("\\btherapeutics?\\b"),
        Regex("\\bprioritization\\b"),
        Regex("\\bprocedures?\\b"),
        Regex("\\bside\\s+effects?\\b"),
        Regex("\\bmechanism\\s+of\\s+action\\b"),
        Regex("\\bcontraindications?\\b")
    )

    fun encodeMetadata(meta: HierarchicalCategorizationMetadataDto): String =
        RushJson.coerced.encodeToString(meta)

    fun decodeMetadata(raw: String?): HierarchicalCategorizationMetadataDto? {
        if (raw.isNullOrBlank()) return null
        return runCatching {
            RushJson.coerced.decodeFromString<HierarchicalCategorizationMetadataDto>(raw)
        }.getOrNull()
    }

    fun slugId(level: HierarchyLevel, name: String): String {
        val clean = name.trim().lowercase()
            .replace(Regex("[^a-z0-9]+"), "-")
            .trim('-')
            .ifBlank { "node" }
        return "${level.key.lowercase()}:$clean"
    }

    fun formatHierarchyPath(record: DeckCategorizationRecordDto?): String {
        if (record == null) return ""
        return HierarchyLevel.ORDERED
            .mapNotNull { lvl -> record.hierarchy[lvl.key]?.name?.trim()?.takeIf { it.isNotEmpty() } }
            .distinct()
            .joinToString(" › ")
    }

    fun getAssignedLevel(record: DeckCategorizationRecordDto?): HierarchyLevel? =
        HierarchyLevel.fromKey(record?.assignedLevel)

    private fun countMatches(text: String, patterns: List<Regex>): Int =
        patterns.count { it.containsMatchIn(text) }

    private fun computeTreeDepth(deckId: String, decksById: Map<String, DeckEntity>): Int {
        var depth = 0
        var cur = decksById[deckId]?.parentDeckId
        val visited = HashSet<String>()
        visited.add(deckId)
        while (cur != null && visited.add(cur)) {
            depth++
            cur = decksById[cur]?.parentDeckId
        }
        return depth
    }

    private fun computeSubtreeHeight(
        deckId: String,
        childrenByParent: Map<String?, List<DeckEntity>>,
        memo: MutableMap<String, Int>,
        visiting: MutableSet<String> = HashSet()
    ): Int {
        memo[deckId]?.let { return it }
        if (!visiting.add(deckId)) return 0
        val children = childrenByParent[deckId].orEmpty()
        val height = if (children.isEmpty()) {
            0
        } else {
            1 + (children.maxOfOrNull { computeSubtreeHeight(it.id, childrenByParent, memo, visiting) } ?: 0)
        }
        visiting.remove(deckId)
        memo[deckId] = height
        return height
    }

    private fun sampleCardText(cards: List<CardEntity>): String {
        if (cards.isEmpty()) return ""
        val sb = StringBuilder(512)
        val limit = cards.size.coerceAtMost(12)
        for (i in 0 until limit) {
            val c = cards[i]
            if (sb.length >= 1600) break
            sb.append(c.front.take(120)).append(' ').append(c.back.take(120)).append(' ')
        }
        return sb.toString().lowercase()
    }

    private fun hasValidExistingCategory(
        deck: DeckEntity,
        categoriesById: Map<String, CategoryEntity>
    ): Boolean {
        val ids = listOfNotNull(
            deck.programCategoryId,
            deck.courseCategoryId,
            deck.topicCategoryId,
            deck.categoryId
        )
        return ids.any { cid ->
            val cat = categoriesById[cid]
            cat != null &&
                cat.deletedAt == null &&
                cat.name.isNotBlank() &&
                !cat.id.startsWith("auto-cat-")
        }
    }

    private fun nextLevelDown(level: HierarchyLevel): HierarchyLevel = when (level) {
        HierarchyLevel.PROGRAM -> HierarchyLevel.COURSE
        HierarchyLevel.COURSE -> HierarchyLevel.MAJOR_TOPIC
        HierarchyLevel.MAJOR_TOPIC -> HierarchyLevel.SUBTOPIC
        HierarchyLevel.SUBTOPIC -> HierarchyLevel.SPECIFIC_LEARNING_AREA
        HierarchyLevel.SPECIFIC_LEARNING_AREA -> HierarchyLevel.SPECIFIC_LEARNING_AREA
    }

    private fun inferDeckLevel(
        deck: DeckEntity,
        parentLevel: HierarchyLevel?,
        children: List<DeckEntity>,
        subtreeHeight: Int,
        cards: List<CardEntity>,
        categoriesById: Map<String, CategoryEntity>
    ): Triple<HierarchyLevel, Double, String> {
        // Deterministic top-down cascade: once a parent deck has a tier, ALL non-manual
        // direct subdecks strictly inherit nextLevelDown(parentLevel).
        if (parentLevel != null) {
            val cascaded = nextLevelDown(parentLevel)
            return Triple(
                cascaded,
                0.94,
                "Auto-cascaded as ${cascaded.label} under ${parentLevel.label}"
            )
        }

        val titleLower = deck.title.trim().lowercase()
        val descLower = deck.description.trim().lowercase()
        val combinedTitle = "$titleLower $descLower"

        val scores = mutableMapOf(
            HierarchyLevel.PROGRAM to 0.0,
            HierarchyLevel.COURSE to 0.0,
            HierarchyLevel.MAJOR_TOPIC to 0.0,
            HierarchyLevel.SUBTOPIC to 0.0,
            HierarchyLevel.SPECIFIC_LEARNING_AREA to 0.0
        )
        val reasons = mutableListOf<String>()

        // 1. Title & description semantic signals
        val progHits = countMatches(combinedTitle, programPatterns)
        val courseHits = countMatches(combinedTitle, coursePatterns)
        val majorHits = countMatches(combinedTitle, majorTopicPatterns)
        val subHits = countMatches(combinedTitle, subtopicPatterns)
        val areaHits = countMatches(combinedTitle, specificAreaPatterns)

        if (progHits > 0) {
            scores[HierarchyLevel.PROGRAM] = scores[HierarchyLevel.PROGRAM]!! + 4.8 + (progHits - 1) * 1.2
            reasons.add("Program title pattern")
        }
        if (courseHits > 0) {
            scores[HierarchyLevel.COURSE] = scores[HierarchyLevel.COURSE]!! + 4.8 + (courseHits - 1) * 1.2
            reasons.add("Course title pattern")
        }
        if (majorHits > 0) {
            scores[HierarchyLevel.MAJOR_TOPIC] = scores[HierarchyLevel.MAJOR_TOPIC]!! + 4.2 + (majorHits - 1) * 1.0
            reasons.add("Major subject/system topic")
        }
        if (subHits > 0) {
            scores[HierarchyLevel.SUBTOPIC] = scores[HierarchyLevel.SUBTOPIC]!! + 4.4 + (subHits - 1) * 1.0
            reasons.add("Specific condition/concept")
        }
        if (areaHits > 0) {
            scores[HierarchyLevel.SPECIFIC_LEARNING_AREA] = scores[HierarchyLevel.SPECIFIC_LEARNING_AREA]!! + 4.5 + (areaHits - 1) * 1.0
            reasons.add("Focused learning area")
        }

        // 2. Existing Room category hints
        val progCat = deck.programCategoryId?.let { categoriesById[it] }
        val courseCat = deck.courseCategoryId?.let { categoriesById[it] }
        val topicCat = deck.topicCategoryId?.let { categoriesById[it] }
        val legacyCat = deck.categoryId?.let { categoriesById[it] }

        if (progCat != null && deck.title.equals(progCat.name, ignoreCase = true)) {
            scores[HierarchyLevel.PROGRAM] = scores[HierarchyLevel.PROGRAM]!! + 3.2
            reasons.add("Matches Program category")
        }
        if (courseCat != null && deck.title.equals(courseCat.name, ignoreCase = true)) {
            scores[HierarchyLevel.COURSE] = scores[HierarchyLevel.COURSE]!! + 3.2
            reasons.add("Matches Course category")
        }
        if (topicCat != null && deck.title.equals(topicCat.name, ignoreCase = true)) {
            scores[HierarchyLevel.MAJOR_TOPIC] = scores[HierarchyLevel.MAJOR_TOPIC]!! + 2.4
            reasons.add("Matches Topic category")
        }
        if (legacyCat != null && legacyCat.level == CategoryLevel.COURSE && deck.parentDeckId == null && children.isNotEmpty()) {
            scores[HierarchyLevel.COURSE] = scores[HierarchyLevel.COURSE]!! + 1.2
        }

        // 3. Bottom-up child subject diversity & structural signals
        if (children.isNotEmpty()) {
            val childTitles = children.map { it.title.trim().lowercase() }
            val childCourseCount = childTitles.count { countMatches(it, coursePatterns) > 0 }
            val childMajorCount = childTitles.count { countMatches(it, majorTopicPatterns) > 0 }
            val childSubCount = childTitles.count { countMatches(it, subtopicPatterns) > 0 }
            val childAreaCount = childTitles.count { countMatches(it, specificAreaPatterns) > 0 }

            if (childCourseCount >= 2 || (childCourseCount >= 1 && subtreeHeight >= 2 && progHits > 0)) {
                scores[HierarchyLevel.PROGRAM] = scores[HierarchyLevel.PROGRAM]!! + 3.6 + (childCourseCount * 0.6).coerceAtMost(2.4)
                reasons.add("Groups $childCourseCount course subdecks")
            }
            if (childMajorCount >= 2 || (childMajorCount >= 1 && children.size >= 2 && courseHits == 0 && subHits == 0 && areaHits == 0)) {
                scores[HierarchyLevel.COURSE] = scores[HierarchyLevel.COURSE]!! + 3.4 + (childMajorCount * 0.5).coerceAtMost(2.0)
                reasons.add("Contains $childMajorCount major topic subdecks")
            }
            if (childSubCount >= 1) {
                scores[HierarchyLevel.MAJOR_TOPIC] = scores[HierarchyLevel.MAJOR_TOPIC]!! + 3.2 + (childSubCount * 0.5).coerceAtMost(2.0)
                reasons.add("Groups $childSubCount condition subtopics")
            }
            if (childAreaCount >= 1) {
                scores[HierarchyLevel.SUBTOPIC] = scores[HierarchyLevel.SUBTOPIC]!! + 2.8 + (childAreaCount * 0.4).coerceAtMost(1.6)
                reasons.add("Splits into focused learning areas")
            }

            if (deck.parentDeckId == null && deck.isMainDeck) {
                when {
                    subtreeHeight >= 3 && progHits > 0 ->
                        scores[HierarchyLevel.PROGRAM] = scores[HierarchyLevel.PROGRAM]!! + 1.5
                    subtreeHeight >= 1 && subHits == 0 && areaHits == 0 ->
                        scores[HierarchyLevel.COURSE] = scores[HierarchyLevel.COURSE]!! + 1.4
                }
            }
        }

        // 4. Top-down parent context (without forcing every deck through all 5 levels)
        when (parentLevel) {
            HierarchyLevel.PROGRAM -> {
                scores[HierarchyLevel.COURSE] = scores[HierarchyLevel.COURSE]!! + 2.4
                if (majorHits > 0 && courseHits == 0) {
                    scores[HierarchyLevel.MAJOR_TOPIC] = scores[HierarchyLevel.MAJOR_TOPIC]!! + 1.4
                }
            }
            HierarchyLevel.COURSE -> {
                scores[HierarchyLevel.MAJOR_TOPIC] = scores[HierarchyLevel.MAJOR_TOPIC]!! + 2.8
                if (subHits > 0 && majorHits == 0) {
                    scores[HierarchyLevel.SUBTOPIC] = scores[HierarchyLevel.SUBTOPIC]!! + 1.8
                }
                if (areaHits > 0 && majorHits == 0) {
                    scores[HierarchyLevel.SPECIFIC_LEARNING_AREA] = scores[HierarchyLevel.SPECIFIC_LEARNING_AREA]!! + 1.4
                }
            }
            HierarchyLevel.MAJOR_TOPIC -> {
                scores[HierarchyLevel.SUBTOPIC] = scores[HierarchyLevel.SUBTOPIC]!! + 2.8
                if (areaHits > 0 && subHits == 0) {
                    scores[HierarchyLevel.SPECIFIC_LEARNING_AREA] = scores[HierarchyLevel.SPECIFIC_LEARNING_AREA]!! + 2.0
                }
            }
            HierarchyLevel.SUBTOPIC -> {
                scores[HierarchyLevel.SPECIFIC_LEARNING_AREA] = scores[HierarchyLevel.SPECIFIC_LEARNING_AREA]!! + 3.4
            }
            HierarchyLevel.SPECIFIC_LEARNING_AREA -> {
                scores[HierarchyLevel.SPECIFIC_LEARNING_AREA] = scores[HierarchyLevel.SPECIFIC_LEARNING_AREA]!! + 3.0
            }
            null -> {
                // Standalone top-level deck without children: default to Course only if broad/course-like, else Major Topic or Subtopic
                if (children.isEmpty() && !deck.isMainDeck) {
                    if (subHits > 0) {
                        scores[HierarchyLevel.SUBTOPIC] = scores[HierarchyLevel.SUBTOPIC]!! + 1.2
                    } else if (areaHits > 0) {
                        scores[HierarchyLevel.SPECIFIC_LEARNING_AREA] = scores[HierarchyLevel.SPECIFIC_LEARNING_AREA]!! + 1.2
                    } else if (majorHits > 0) {
                        scores[HierarchyLevel.MAJOR_TOPIC] = scores[HierarchyLevel.MAJOR_TOPIC]!! + 1.2
                    } else if (courseHits == 0 && progHits == 0) {
                        scores[HierarchyLevel.MAJOR_TOPIC] = scores[HierarchyLevel.MAJOR_TOPIC]!! + 0.9
                    }
                } else if (deck.isMainDeck && progHits == 0 && majorHits == 0 && subHits == 0 && areaHits == 0) {
                    scores[HierarchyLevel.COURSE] = scores[HierarchyLevel.COURSE]!! + 1.6
                }
            }
        }

        // 5. Card content signals (only when title/category signals are ambiguous to stay instant on 10k+ card decks)
        val hasDirectSignal = (progHits + courseHits + majorHits + subHits + areaHits) > 0 ||
            progCat != null || courseCat != null || topicCat != null
        val cardText = if (!hasDirectSignal && cards.isNotEmpty()) sampleCardText(cards) else ""
        if (cardText.isNotBlank()) {
            val cardAreaHits = countMatches(cardText, specificAreaPatterns)
            val cardSubHits = countMatches(cardText, subtopicPatterns)
            val cardMajorHits = countMatches(cardText, majorTopicPatterns)
            if (cardAreaHits >= 2 && children.isEmpty()) {
                scores[HierarchyLevel.SPECIFIC_LEARNING_AREA] = scores[HierarchyLevel.SPECIFIC_LEARNING_AREA]!! + 0.9
            }
            if (cardSubHits >= 2 && children.isEmpty() && majorHits == 0 && courseHits == 0) {
                scores[HierarchyLevel.SUBTOPIC] = scores[HierarchyLevel.SUBTOPIC]!! + 0.8
            }
            if (cardMajorHits >= 3 && children.isNotEmpty() && courseHits == 0) {
                scores[HierarchyLevel.COURSE] = scores[HierarchyLevel.COURSE]!! + 0.8
            }
        }

        // 6. Anti-misclassification guardrails
        if (subHits > 0 && courseHits == 0 && progHits == 0 && children.size < 3) {
            scores[HierarchyLevel.COURSE] = (scores[HierarchyLevel.COURSE]!! - 2.6).coerceAtLeast(0.0)
            scores[HierarchyLevel.PROGRAM] = (scores[HierarchyLevel.PROGRAM]!! - 3.0).coerceAtLeast(0.0)
        }
        if (areaHits > 0 && courseHits == 0 && progHits == 0 && majorHits == 0) {
            scores[HierarchyLevel.PROGRAM] = (scores[HierarchyLevel.PROGRAM]!! - 3.5).coerceAtLeast(0.0)
            scores[HierarchyLevel.COURSE] = (scores[HierarchyLevel.COURSE]!! - 3.0).coerceAtLeast(0.0)
            scores[HierarchyLevel.MAJOR_TOPIC] = (scores[HierarchyLevel.MAJOR_TOPIC]!! - 1.5).coerceAtLeast(0.0)
        }
        if (parentLevel != null) {
            // A child deck cannot outrank its parent level
            HierarchyLevel.ORDERED.forEach { lvl ->
                if (lvl.depthOrder < parentLevel.depthOrder) {
                    scores[lvl] = 0.0
                } else if (lvl == parentLevel && lvl != HierarchyLevel.SPECIFIC_LEARNING_AREA) {
                    scores[lvl] = (scores[lvl]!! - 2.2).coerceAtLeast(0.0)
                }
            }
        }

        val ranked = scores.entries.sortedWith(
            compareByDescending<Map.Entry<HierarchyLevel, Double>> { it.value }
                .thenBy { it.key.depthOrder }
        )
        val best = ranked.first()
        val second = ranked.getOrNull(1)?.value ?: 0.0
        val margin = (best.value - second).coerceAtLeast(0.0)
        val confidence = (0.58 + (margin / 6.5) * 0.37).coerceIn(0.55, 0.96)
        val reason = reasons.distinct().take(2).joinToString(" • ")
            .ifBlank {
                when (parentLevel) {
                    HierarchyLevel.PROGRAM -> "Course under Program"
                    HierarchyLevel.COURSE -> "Major Topic under Course"
                    HierarchyLevel.MAJOR_TOPIC -> "Subtopic under Major Topic"
                    HierarchyLevel.SUBTOPIC -> "Focused area under Subtopic"
                    else -> if (children.isNotEmpty()) "Structured parent deck" else "Standalone study deck"
                }
            }

        return Triple(best.key, confidence, reason)
    }

    /**
     * Reconciles hierarchical categorization metadata for all active decks:
     * - Preserves existing MANUAL and CONFIRMED records.
     * - Dynamically infers 5-tier roles for any unconfirmed/new decks.
     * - Skips unnecessary levels when not supported by structure or categories.
     */
    fun reconcileMetadata(
        decks: List<DeckEntity>,
        cards: List<CardEntity>,
        categories: List<CategoryEntity> = emptyList(),
        existing: HierarchicalCategorizationMetadataDto? = null,
        now: Long = System.currentTimeMillis()
    ): HierarchicalCategorizationMetadataDto {
        val activeDecks = decks.filter { it.deletedAt == null }
        if (activeDecks.isEmpty()) {
            return HierarchicalCategorizationMetadataDto(
                schemaVersion = existing?.schemaVersion ?: 1,
                updatedAt = now,
                records = emptyMap()
            )
        }

        val decksById = activeDecks.associateBy { it.id }
        val childrenByParent = activeDecks.groupBy { it.parentDeckId }
        val cardsByDeck = cards.filter { it.deletedAt == null }.groupBy { it.deckId }
        val categoriesById = categories.filter { it.deletedAt == null }.associateBy { it.id }
        val heightMemo = HashMap<String, Int>()
        activeDecks.forEach { computeSubtreeHeight(it.id, childrenByParent, heightMemo) }

        val orderedDecks = activeDecks.sortedWith(
            compareBy<DeckEntity> { computeTreeDepth(it.id, decksById) }
                .thenBy { it.sortOrder }
                .thenBy { it.title.lowercase() }
        )

        val existingRecords = existing?.records.orEmpty()
        val resolvedRecords = LinkedHashMap<String, DeckCategorizationRecordDto>(activeDecks.size)

        orderedDecks.forEach { deck ->
            val parentRecord = deck.parentDeckId?.let { resolvedRecords[it] }
            val parentLevel = getAssignedLevel(parentRecord)
            val prev = existingRecords[deck.id]
            val isManual = prev != null && prev.source == SOURCE_MANUAL
            val isConfirmed = prev != null && prev.source == SOURCE_CONFIRMED
            val hasValidCat = hasValidExistingCategory(deck, categoriesById)

            if (isManual && prev != null) {
                val assigned = getAssignedLevel(prev) ?: HierarchyLevel.MAJOR_TOPIC
                val mergedHierarchy = buildHierarchyMap(
                    deck = deck,
                    assignedLevel = assigned,
                    parentRecord = parentRecord,
                    categoriesById = categoriesById,
                    explicitHierarchy = prev.hierarchy
                )
                resolvedRecords[deck.id] = prev.copy(
                    assignedLevel = assigned.key,
                    parentDeckId = deck.parentDeckId,
                    hierarchy = mergedHierarchy
                )
            } else if (isConfirmed && prev != null && (parentLevel == null || getAssignedLevel(prev) == nextLevelDown(parentLevel))) {
                val assigned = getAssignedLevel(prev) ?: HierarchyLevel.MAJOR_TOPIC
                val mergedHierarchy = buildHierarchyMap(
                    deck = deck,
                    assignedLevel = assigned,
                    parentRecord = parentRecord,
                    categoriesById = categoriesById,
                    explicitHierarchy = prev.hierarchy
                )
                resolvedRecords[deck.id] = prev.copy(
                    assignedLevel = assigned.key,
                    parentDeckId = deck.parentDeckId,
                    hierarchy = mergedHierarchy
                )
            } else {
                val children = childrenByParent[deck.id].orEmpty()
                val height = heightMemo[deck.id] ?: 0
                val (assigned, confidence, reason) = inferDeckLevel(
                    deck = deck,
                    parentLevel = parentLevel,
                    children = children,
                    subtreeHeight = height,
                    cards = cardsByDeck[deck.id].orEmpty(),
                    categoriesById = categoriesById
                )
                val hierarchyMap = buildHierarchyMap(
                    deck = deck,
                    assignedLevel = assigned,
                    parentRecord = parentRecord,
                    categoriesById = categoriesById,
                    explicitHierarchy = emptyMap()
                )
                // Automatically confirm decks whose existing category hierarchy is already valid
                val autoConfirm = hasValidCat && hierarchyMap.isNotEmpty()
                resolvedRecords[deck.id] = DeckCategorizationRecordDto(
                    deckId = deck.id,
                    assignedLevel = assigned.key,
                    source = if (autoConfirm) SOURCE_CONFIRMED else SOURCE_AUTO,
                    confidence = if (autoConfirm) confidence.coerceAtLeast(0.88) else confidence,
                    reason = if (autoConfirm) "Automatically confirmed from existing category" else reason,
                    parentDeckId = deck.parentDeckId,
                    hierarchy = hierarchyMap,
                    updatedAt = now,
                    confirmedAt = if (autoConfirm) now else null
                )
            }
        }

        return HierarchicalCategorizationMetadataDto(
            schemaVersion = 1,
            updatedAt = now,
            records = resolvedRecords
        )
    }

    private fun buildHierarchyMap(
        deck: DeckEntity,
        assignedLevel: HierarchyLevel,
        parentRecord: DeckCategorizationRecordDto?,
        categoriesById: Map<String, CategoryEntity>,
        explicitHierarchy: Map<String, HierarchyNodeRefDto>
    ): Map<String, HierarchyNodeRefDto> {
        val map = LinkedHashMap<String, HierarchyNodeRefDto>()

        // 1. Inherit higher-level nodes from parent record (strictly above assignedLevel)
        if (parentRecord != null) {
            HierarchyLevel.ORDERED.forEach { lvl ->
                if (lvl.depthOrder < assignedLevel.depthOrder) {
                    parentRecord.hierarchy[lvl.key]?.let { map[lvl.key] = it }
                }
            }
        }

        // 2. Attach explicit Room categories (Program / Course / Topic) when not already filled
        deck.programCategoryId?.let { categoriesById[it] }?.let { prog ->
            if (HierarchyLevel.PROGRAM.depthOrder <= assignedLevel.depthOrder && HierarchyLevel.PROGRAM.key !in map) {
                map[HierarchyLevel.PROGRAM.key] = HierarchyNodeRefDto(
                    id = slugId(HierarchyLevel.PROGRAM, prog.name),
                    level = HierarchyLevel.PROGRAM.key,
                    name = prog.name,
                    categoryId = prog.id
                )
            }
        }
        deck.courseCategoryId?.let { categoriesById[it] }?.let { crs ->
            if (HierarchyLevel.COURSE.depthOrder <= assignedLevel.depthOrder && HierarchyLevel.COURSE.key !in map) {
                map[HierarchyLevel.COURSE.key] = HierarchyNodeRefDto(
                    id = slugId(HierarchyLevel.COURSE, crs.name),
                    level = HierarchyLevel.COURSE.key,
                    name = crs.name,
                    categoryId = crs.id,
                    parentId = map[HierarchyLevel.PROGRAM.key]?.id
                )
            }
        }
        deck.topicCategoryId?.let { categoriesById[it] }?.let { top ->
            if (HierarchyLevel.MAJOR_TOPIC.depthOrder <= assignedLevel.depthOrder && HierarchyLevel.MAJOR_TOPIC.key !in map) {
                map[HierarchyLevel.MAJOR_TOPIC.key] = HierarchyNodeRefDto(
                    id = slugId(HierarchyLevel.MAJOR_TOPIC, top.name),
                    level = HierarchyLevel.MAJOR_TOPIC.key,
                    name = top.name,
                    categoryId = top.id,
                    parentId = map[HierarchyLevel.COURSE.key]?.id ?: map[HierarchyLevel.PROGRAM.key]?.id
                )
            }
        }

        // 3. Apply explicit manual overrides if present
        explicitHierarchy.forEach { (k, v) ->
            val lvl = HierarchyLevel.fromKey(k) ?: return@forEach
            if (v.name.isNotBlank()) {
                map[lvl.key] = v
            }
        }

        // 4. Always bind this deck's own title at its assignedLevel (unless explicitly named differently in manual override)
        val existingAtAssigned = explicitHierarchy[assignedLevel.key]
        val nearestParentId = HierarchyLevel.ORDERED
            .filter { it.depthOrder < assignedLevel.depthOrder }
            .lastOrNull { it.key in map }
            ?.let { map[it.key]?.id }

        map[assignedLevel.key] = HierarchyNodeRefDto(
            id = existingAtAssigned?.id?.takeIf { it.isNotBlank() } ?: slugId(assignedLevel, deck.title),
            level = assignedLevel.key,
            name = existingAtAssigned?.name?.takeIf { it.isNotBlank() } ?: deck.title.trim(),
            categoryId = existingAtAssigned?.categoryId ?: when (assignedLevel) {
                HierarchyLevel.PROGRAM -> deck.programCategoryId
                HierarchyLevel.COURSE -> deck.courseCategoryId
                HierarchyLevel.MAJOR_TOPIC -> deck.topicCategoryId
                else -> null
            },
            parentId = nearestParentId
        )

        return map
    }

    fun confirmDeckCategorization(
        existing: HierarchicalCategorizationMetadataDto?,
        decks: List<DeckEntity>,
        cards: List<CardEntity>,
        categories: List<CategoryEntity>,
        deckId: String,
        now: Long = System.currentTimeMillis()
    ): HierarchicalCategorizationMetadataDto {
        val base = reconcileMetadata(decks, cards, categories, existing, now)
        val rec = base.records[deckId] ?: return base
        val confirmed = rec.copy(
            source = SOURCE_CONFIRMED,
            confidence = rec.confidence.coerceAtLeast(0.95),
            updatedAt = now,
            confirmedAt = now
        )
        return base.copy(
            updatedAt = now,
            records = base.records + (deckId to confirmed)
        )
    }

    fun setManualDeckCategorization(
        existing: HierarchicalCategorizationMetadataDto?,
        decks: List<DeckEntity>,
        cards: List<CardEntity>,
        categories: List<CategoryEntity>,
        deckId: String,
        assignedLevel: HierarchyLevel,
        customNodeNames: Map<HierarchyLevel, String> = emptyMap(),
        now: Long = System.currentTimeMillis()
    ): HierarchicalCategorizationMetadataDto {
        val base = reconcileMetadata(decks, cards, categories, existing, now)
        val deck = decks.firstOrNull { it.id == deckId } ?: return base
        val current = base.records[deckId]

        val explicitHierarchy = LinkedHashMap<String, HierarchyNodeRefDto>()
        current?.hierarchy?.forEach { (k, v) ->
            val lvl = HierarchyLevel.fromKey(k)
            if (lvl != null && lvl.depthOrder < assignedLevel.depthOrder) {
                explicitHierarchy[lvl.key] = v
            }
        }
        customNodeNames.forEach { (lvl, rawName) ->
            val trimmed = rawName.trim()
            if (trimmed.isNotEmpty()) {
                explicitHierarchy[lvl.key] = HierarchyNodeRefDto(
                    id = slugId(lvl, trimmed),
                    level = lvl.key,
                    name = trimmed
                )
            } else {
                explicitHierarchy.remove(lvl.key)
            }
        }
        if (assignedLevel.key !in explicitHierarchy) {
            explicitHierarchy[assignedLevel.key] = HierarchyNodeRefDto(
                id = slugId(assignedLevel, deck.title),
                level = assignedLevel.key,
                name = deck.title.trim()
            )
        }

        val manualRecord = DeckCategorizationRecordDto(
            deckId = deckId,
            assignedLevel = assignedLevel.key,
            source = SOURCE_MANUAL,
            confidence = 1.0,
            reason = "Manually assigned as ${assignedLevel.label}",
            parentDeckId = deck.parentDeckId,
            hierarchy = explicitHierarchy,
            updatedAt = now,
            confirmedAt = now
        )

        // Strip non-manual records from all descendants so subdecks immediately cascade
        // Course -> Major Topic -> Subtopic -> Specific Learning Area under this deck's new level.
        val childrenByParent = decks.filter { it.deletedAt == null }.groupBy { it.parentDeckId }
        val descendantIds = HashSet<String>()
        val stack = ArrayDeque<String>()
        childrenByParent[deckId].orEmpty().forEach { stack.addLast(it.id) }
        while (stack.isNotEmpty()) {
            val curId = stack.removeLast()
            if (!descendantIds.add(curId)) continue
            childrenByParent[curId].orEmpty().forEach { stack.addLast(it.id) }
        }
        val filteredRecords = LinkedHashMap<String, DeckCategorizationRecordDto>(base.records.size + 1)
        base.records.forEach { (id, rec) ->
            if (id !in descendantIds || rec.source == SOURCE_MANUAL) {
                filteredRecords[id] = rec
            }
        }
        filteredRecords[deckId] = manualRecord

        val updated = base.copy(
            updatedAt = now,
            records = filteredRecords
        )
        // Re-reconcile so all non-manual descendants cascade cleanly from the parent's new role
        return reconcileMetadata(decks, cards, categories, updated, now)
    }

    fun resetDeckCategorizationToAuto(
        existing: HierarchicalCategorizationMetadataDto?,
        decks: List<DeckEntity>,
        cards: List<CardEntity>,
        categories: List<CategoryEntity>,
        deckId: String,
        now: Long = System.currentTimeMillis()
    ): HierarchicalCategorizationMetadataDto {
        val stripped = existing?.copy(
            records = existing.records - deckId
        )
        return reconcileMetadata(decks, cards, categories, stripped, now)
    }

    fun redetectUnconfirmed(
        existing: HierarchicalCategorizationMetadataDto?,
        decks: List<DeckEntity>,
        cards: List<CardEntity>,
        categories: List<CategoryEntity>,
        now: Long = System.currentTimeMillis()
    ): HierarchicalCategorizationMetadataDto {
        val keptLocked = existing?.records?.filterValues {
            it.source == SOURCE_MANUAL || it.source == SOURCE_CONFIRMED
        }.orEmpty()
        return reconcileMetadata(
            decks = decks,
            cards = cards,
            categories = categories,
            existing = HierarchicalCategorizationMetadataDto(
                schemaVersion = 1,
                updatedAt = now,
                records = keptLocked
            ),
            now = now
        )
    }

    fun filterForDecks(
        meta: HierarchicalCategorizationMetadataDto?,
        deckIds: Set<String>
    ): HierarchicalCategorizationMetadataDto? {
        if (meta == null) return null
        val filtered = meta.records.filterKeys { it in deckIds }
        if (filtered.isEmpty()) return null
        return meta.copy(records = filtered)
    }

    fun remapForImport(
        incoming: HierarchicalCategorizationMetadataDto?,
        categoryIdRemap: Map<String, String>
    ): HierarchicalCategorizationMetadataDto? {
        if (incoming == null || incoming.records.isEmpty()) return null
        if (categoryIdRemap.isEmpty()) return incoming
        val remappedRecords = incoming.records.mapValues { (_, record) ->
            record.copy(
                hierarchy = record.hierarchy.mapValues { (_, node) ->
                    val newCatId = node.categoryId?.let { categoryIdRemap[it] ?: it }
                    node.copy(categoryId = newCatId)
                }
            )
        }
        return incoming.copy(records = remappedRecords)
    }

    fun mergeForRestore(
        existing: HierarchicalCategorizationMetadataDto?,
        incoming: HierarchicalCategorizationMetadataDto?,
        replaceExisting: Boolean,
        now: Long = System.currentTimeMillis()
    ): HierarchicalCategorizationMetadataDto? {
        if (replaceExisting) return incoming
        if (incoming == null || incoming.records.isEmpty()) return existing
        if (existing == null || existing.records.isEmpty()) return incoming
        val merged = LinkedHashMap<String, DeckCategorizationRecordDto>(existing.records)
        incoming.records.forEach { (deckId, inc) ->
            val cur = merged[deckId]
            val curLocked = cur != null && (cur.source == SOURCE_MANUAL || cur.source == SOURCE_CONFIRMED)
            val incLocked = inc.source == SOURCE_MANUAL || inc.source == SOURCE_CONFIRMED
            if (cur == null || (!curLocked && incLocked) || (curLocked == incLocked && inc.updatedAt >= cur.updatedAt)) {
                merged[deckId] = inc
            }
        }
        return HierarchicalCategorizationMetadataDto(
            schemaVersion = maxOf(existing.schemaVersion, incoming.schemaVersion),
            updatedAt = now,
            records = merged
        )
    }

    data class AutoCategorySyncPlan(
        val categoriesToInsert: List<CategoryEntity>,
        val decksToUpdate: List<DeckEntity>,
        val updatedMetadata: HierarchicalCategorizationMetadataDto,
        val metadataChanged: Boolean
    )

    /**
     * Persists automatically detected Programs, Courses, and Major Topics into the
     * Room categories table and links missing deck category IDs without creating
     * duplicates or overwriting existing manual category overrides.
     */
    fun computeAutoCategorySyncPlan(
        decks: List<DeckEntity>,
        cards: List<CardEntity>,
        categories: List<CategoryEntity>,
        existingMetadata: HierarchicalCategorizationMetadataDto?,
        now: Long = System.currentTimeMillis()
    ): AutoCategorySyncPlan {
        val activeDecks = decks.filter { it.deletedAt == null }
        val baseMeta = reconcileMetadata(
            decks = decks,
            cards = cards,
            categories = categories,
            existing = existingMetadata,
            now = now
        )
        if (activeDecks.isEmpty()) {
            val changed = existingMetadata == null || existingMetadata.records != baseMeta.records
            return AutoCategorySyncPlan(
                categoriesToInsert = emptyList(),
                decksToUpdate = emptyList(),
                updatedMetadata = baseMeta,
                metadataChanged = changed
            )
        }

        val activeCategories = categories.filter { it.deletedAt == null }.toMutableList()
        val activeCatById = activeCategories.associateBy { it.id }.toMutableMap()
        val usedIds = categories.mapTo(HashSet()) { it.id }
        val newCategories = mutableListOf<CategoryEntity>()
        var nextSortOrder = (activeCategories.maxOfOrNull { it.sortOrder } ?: -1) + 1

        fun norm(name: String): String = name.trim().lowercase().replace(Regex("\\s+"), " ")

        fun findOrCreateCategory(
            rawName: String?,
            level: CategoryLevel,
            parentId: String?
        ): CategoryEntity? {
            val trimmed = rawName?.trim().orEmpty()
            if (trimmed.isEmpty()) return null
            val targetNorm = norm(trimmed)

            // 1. Exact match in same parent scope
            val exact = activeCategories.firstOrNull {
                it.level == level &&
                    it.parentCategoryId == parentId &&
                    norm(it.name) == targetNorm
            }
            if (exact != null) return exact

            // 2. Fallback match across same level when parent is null or for Program/Course
            if (parentId == null || level == CategoryLevel.PROGRAM || level == CategoryLevel.COURSE) {
                val crossParent = activeCategories.firstOrNull {
                    it.level == level && norm(it.name) == targetNorm
                }
                if (crossParent != null) return crossParent
            }

            // 3. Create persistent category with deterministic collision-free ID
            val slug = trimmed.lowercase()
                .replace(Regex("[^a-z0-9]+"), "-")
                .trim('-')
                .ifBlank { "category" }
            val parentPart = parentId?.take(12)?.replace(Regex("[^a-zA-Z0-9]+"), "")
            var candidateId = if (!parentPart.isNullOrBlank()) {
                "auto-cat-${level.name.lowercase()}-$parentPart-$slug"
            } else {
                "auto-cat-${level.name.lowercase()}-$slug"
            }
            var suffix = 2
            while (candidateId in usedIds) {
                candidateId = "auto-cat-${level.name.lowercase()}-$slug-$suffix"
                suffix++
            }
            usedIds.add(candidateId)

            val created = CategoryEntity(
                id = candidateId,
                name = trimmed,
                parentCategoryId = if (level == CategoryLevel.PROGRAM) null else parentId,
                level = level,
                sortOrder = nextSortOrder++,
                createdAt = now,
                updatedAt = now
            )
            activeCategories.add(created)
            activeCatById[created.id] = created
            newCategories.add(created)
            return created
        }

        fun validCatId(id: String?): String? =
            id?.takeIf { it.isNotBlank() && activeCatById[it] != null }

        val updatedDecksById = LinkedHashMap<String, DeckEntity>()
        val workingDecks = activeDecks.map { deck ->
            val rec = baseMeta.records[deck.id]
            val progNode = rec?.hierarchy?.get(HierarchyLevel.PROGRAM.key)
            val courseNode = rec?.hierarchy?.get(HierarchyLevel.COURSE.key)
            val topicNode = rec?.hierarchy?.get(HierarchyLevel.MAJOR_TOPIC.key)

            var progId = validCatId(deck.programCategoryId)
            var courseId = validCatId(deck.courseCategoryId)
            var topicId = validCatId(deck.topicCategoryId)
            val existingLegacyCat = validCatId(deck.categoryId)?.let { activeCatById[it] }
            val hasExplicitLeafCategory =
                courseId != null ||
                    topicId != null ||
                    (existingLegacyCat != null && existingLegacyCat.level != CategoryLevel.PROGRAM)

            if (!hasExplicitLeafCategory) {
                if (progId == null && progNode != null && progNode.name.isNotBlank()) {
                    progId = findOrCreateCategory(progNode.name, CategoryLevel.PROGRAM, null)?.id
                }
                if (courseId == null && courseNode != null && courseNode.name.isNotBlank()) {
                    courseId = findOrCreateCategory(courseNode.name, CategoryLevel.COURSE, progId)?.id
                }
                if (topicId == null && topicNode != null && topicNode.name.isNotBlank()) {
                    topicId = findOrCreateCategory(topicNode.name, CategoryLevel.TOPIC, courseId)?.id
                }
            }

            val legacyId = validCatId(deck.categoryId) ?: topicId ?: courseId ?: progId
            if (
                progId != deck.programCategoryId ||
                courseId != deck.courseCategoryId ||
                topicId != deck.topicCategoryId ||
                legacyId != deck.categoryId
            ) {
                val nextDeck = deck.copy(
                    categoryId = legacyId,
                    programCategoryId = progId,
                    courseCategoryId = courseId,
                    topicCategoryId = topicId,
                    updatedAt = now
                )
                updatedDecksById[deck.id] = nextDeck
                nextDeck
            } else {
                deck
            }
        }

        val finalMeta = if (newCategories.isNotEmpty() || updatedDecksById.isNotEmpty()) {
            // Link created category IDs into hierarchy nodes without flipping AUTO records to CONFIRMED
            val updatedRecords = baseMeta.records.mapValues { (deckId, rec) ->
                val updatedDeck = updatedDecksById[deckId] ?: return@mapValues rec
                val nextHierarchy = rec.hierarchy.mapValues { (lvlKey, node) ->
                    val linkedCatId = node.categoryId ?: when (lvlKey) {
                        HierarchyLevel.PROGRAM.key -> updatedDeck.programCategoryId
                        HierarchyLevel.COURSE.key -> updatedDeck.courseCategoryId
                        HierarchyLevel.MAJOR_TOPIC.key -> updatedDeck.topicCategoryId
                        else -> null
                    }
                    if (linkedCatId != node.categoryId) node.copy(categoryId = linkedCatId) else node
                }
                rec.copy(hierarchy = nextHierarchy)
            }
            baseMeta.copy(updatedAt = now, records = updatedRecords)
        } else {
            baseMeta
        }

        val metadataChanged = existingMetadata == null ||
            existingMetadata.records.keys != finalMeta.records.keys ||
            existingMetadata.records.any { (id, prevRec) ->
                val nextRec = finalMeta.records[id]
                nextRec == null ||
                    prevRec.source != nextRec.source ||
                    prevRec.assignedLevel != nextRec.assignedLevel ||
                    prevRec.hierarchy != nextRec.hierarchy
            }

        return AutoCategorySyncPlan(
            categoriesToInsert = newCategories,
            decksToUpdate = updatedDecksById.values.toList(),
            updatedMetadata = finalMeta,
            metadataChanged = metadataChanged
        )
    }
}
