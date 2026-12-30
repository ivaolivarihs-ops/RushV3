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
    const val CURRENT_SCHEMA_VERSION = 2
    const val SOURCE_AUTO = "AUTO"
    const val SOURCE_CONFIRMED = "CONFIRMED"
    const val SOURCE_MANUAL = "MANUAL"
    const val SOURCE_UNCATEGORIZED = "UNCATEGORIZED"
    const val SOURCE_NORMAL = "NORMAL"
    const val LEVEL_UNCLASSIFIED = "UNCLASSIFIED"

    fun isExcludedFromCategorization(record: DeckCategorizationRecordDto?): Boolean =
        record != null && (
            record.source == SOURCE_UNCATEGORIZED ||
                record.source == SOURCE_NORMAL ||
                record.assignedLevel.equals(LEVEL_UNCLASSIFIED, ignoreCase = true)
            )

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

    fun nextLevelDown(level: HierarchyLevel): HierarchyLevel = when (level) {
        HierarchyLevel.PROGRAM -> HierarchyLevel.COURSE
        HierarchyLevel.COURSE -> HierarchyLevel.MAJOR_TOPIC
        HierarchyLevel.MAJOR_TOPIC -> HierarchyLevel.SUBTOPIC
        HierarchyLevel.SUBTOPIC -> HierarchyLevel.SPECIFIC_LEARNING_AREA
        HierarchyLevel.SPECIFIC_LEARNING_AREA -> HierarchyLevel.SPECIFIC_LEARNING_AREA
    }

    /**
     * Determines a deck's automatic categorical level strictly from its actual
     * parent-child position in the deck hierarchy:
     *   Top-level deck (depth 0) -> PROGRAM
     *   Child of Program (depth 1) -> COURSE
     *   Child of Course (depth 2) -> MAJOR_TOPIC
     *   Child of Major Topic (depth 3) -> SUBTOPIC
     *   Child of Subtopic or deeper (depth 4+) -> SPECIFIC_LEARNING_AREA
     */
    fun inferStructuralLevel(parentLevel: HierarchyLevel?): Triple<HierarchyLevel, Double, String> {
        if (parentLevel == null) {
            return Triple(
                HierarchyLevel.PROGRAM,
                0.96,
                "Top-level deck automatically classified as Program"
            )
        }
        val cascaded = nextLevelDown(parentLevel)
        return Triple(
            cascaded,
            0.96,
            "Auto-assigned as ${cascaded.label} under ${parentLevel.label}"
        )
    }

    /**
     * Reconciles hierarchical categorization metadata for all active decks:
     * - Automatically derives PROGRAM -> COURSE -> MAJOR_TOPIC -> SUBTOPIC -> SPECIFIC_LEARNING_AREA
     *   from actual parent-child deck relationships.
     * - Preserves existing MANUAL overrides unless the deck was moved to a different parent deck.
     * - Automatically migrates legacy schemaVersion < 2 non-manual records to structural roles.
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
                schemaVersion = CURRENT_SCHEMA_VERSION,
                updatedAt = now,
                records = emptyMap()
            )
        }

        val decksById = activeDecks.associateBy { it.id }
        val categoriesById = categories.filter { it.deletedAt == null }.associateBy { it.id }
        val isLegacySchema = existing != null && existing.schemaVersion < CURRENT_SCHEMA_VERSION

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
            val parentChanged = prev != null && prev.parentDeckId != deck.parentDeckId
            val isManual = prev != null && prev.source == SOURCE_MANUAL && !parentChanged
            val parentIsExcluded = parentRecord != null && isExcludedFromCategorization(parentRecord)
            val isExcluded = isExcludedFromCategorization(prev)
            val isExplicitNormal = prev?.source == SOURCE_NORMAL
            val parentWasExcluded = deck.parentDeckId != null &&
                isExcludedFromCategorization(existingRecords[deck.parentDeckId])
            val parentBecameCategorized =
                deck.parentDeckId != null && parentWasExcluded && !parentIsExcluded && parentLevel != null
            val hasValidCat = hasValidExistingCategory(deck, categoriesById)
            // Keep explicitly uncategorized / normal decks excluded unless moved under a categorized parent.
            // Also keep non-manual children of an excluded parent uncategorized unless they carry a valid user category,
            // and cascade them when their previously excluded parent transitions into a categorized branch.
            val keepExcluded = (isExcluded &&
                (!parentChanged || parentLevel == null) &&
                !(parentBecameCategorized && !isExplicitNormal)) ||
                (deck.parentDeckId != null && parentIsExcluded && !hasValidCat && !isManual)

            if (keepExcluded) {
                val keptSource = when (prev?.source) {
                    SOURCE_NORMAL -> SOURCE_NORMAL
                    SOURCE_UNCATEGORIZED -> SOURCE_UNCATEGORIZED
                    else -> SOURCE_UNCATEGORIZED
                }
                val keptReason = if (keptSource == SOURCE_NORMAL) {
                    "Normal deck (no categorical role)"
                } else {
                    "No category assigned"
                }
                resolvedRecords[deck.id] = DeckCategorizationRecordDto(
                    deckId = deck.id,
                    assignedLevel = LEVEL_UNCLASSIFIED,
                    source = keptSource,
                    confidence = 1.0,
                    reason = keptReason,
                    parentDeckId = deck.parentDeckId,
                    hierarchy = emptyMap(),
                    updatedAt = prev?.updatedAt ?: now,
                    confirmedAt = null
                )
                return@forEach
            }

            // Resolve explicit non-auto user category hierarchy on root decks so assigning a deck
            // to a Major Topic or Course category never promotes the deck title into a top-level Program.
            val explicitTopicCat = deck.topicCategoryId
                ?.takeIf { !it.startsWith("auto-cat-") }
                ?.let { categoriesById[it] }
                ?.takeIf { it.deletedAt == null && it.name.isNotBlank() }
            val explicitCourseCat = deck.courseCategoryId
                ?.takeIf { !it.startsWith("auto-cat-") }
                ?.let { categoriesById[it] }
                ?.takeIf { it.deletedAt == null && it.name.isNotBlank() }
            val explicitProgCat = deck.programCategoryId
                ?.takeIf { !it.startsWith("auto-cat-") }
                ?.let { categoriesById[it] }
                ?.takeIf { it.deletedAt == null && it.name.isNotBlank() }
            val hasExplicitUserCategoryAnchor =
                deck.parentDeckId == null && (explicitTopicCat != null || explicitCourseCat != null || explicitProgCat != null)

            val expectedStructuralLevel = when {
                parentLevel != null -> nextLevelDown(parentLevel)
                explicitTopicCat != null -> HierarchyLevel.MAJOR_TOPIC
                explicitCourseCat != null -> HierarchyLevel.COURSE
                else -> HierarchyLevel.PROGRAM
            }
            val isConfirmedAndAligned =
                !isLegacySchema &&
                    prev != null &&
                    prev.source == SOURCE_CONFIRMED &&
                    !parentChanged &&
                    getAssignedLevel(prev) == expectedStructuralLevel
            val preserveExistingNonProgram =
                deck.parentDeckId == null &&
                    !isLegacySchema &&
                    !parentChanged &&
                    prev != null &&
                    !hasExplicitUserCategoryAnchor &&
                    getAssignedLevel(prev)?.let { it != HierarchyLevel.PROGRAM } == true &&
                    prev.hierarchy.isNotEmpty()

            if (isManual && prev != null) {
                val assigned = getAssignedLevel(prev) ?: expectedStructuralLevel
                val mergedHierarchy = buildHierarchyMap(
                    deck = deck,
                    assignedLevel = assigned,
                    parentRecord = parentRecord,
                    categoriesById = categoriesById,
                    explicitHierarchy = prev.hierarchy,
                    preserveManualAncestors = true
                )
                resolvedRecords[deck.id] = prev.copy(
                    assignedLevel = assigned.key,
                    parentDeckId = deck.parentDeckId,
                    hierarchy = mergedHierarchy
                )
            } else if (preserveExistingNonProgram && prev != null) {
                val assigned = getAssignedLevel(prev) ?: expectedStructuralLevel
                val mergedHierarchy = buildHierarchyMap(
                    deck = deck,
                    assignedLevel = assigned,
                    parentRecord = parentRecord,
                    categoriesById = categoriesById,
                    explicitHierarchy = prev.hierarchy,
                    preserveManualAncestors = true
                )
                resolvedRecords[deck.id] = prev.copy(
                    assignedLevel = assigned.key,
                    parentDeckId = deck.parentDeckId,
                    hierarchy = mergedHierarchy
                )
            } else if (isConfirmedAndAligned && prev != null) {
                val mergedHierarchy = buildHierarchyMap(
                    deck = deck,
                    assignedLevel = expectedStructuralLevel,
                    parentRecord = parentRecord,
                    categoriesById = categoriesById,
                    explicitHierarchy = emptyMap(),
                    preserveManualAncestors = hasExplicitUserCategoryAnchor
                )
                resolvedRecords[deck.id] = prev.copy(
                    assignedLevel = expectedStructuralLevel.key,
                    parentDeckId = deck.parentDeckId,
                    hierarchy = mergedHierarchy
                )
            } else {
                val (assigned, confidence, reason) = if (hasExplicitUserCategoryAnchor && parentLevel == null) {
                    Triple(
                        expectedStructuralLevel,
                        1.0,
                        "Categorized via explicit ${expectedStructuralLevel.label} category"
                    )
                } else {
                    inferStructuralLevel(parentLevel)
                }
                val hierarchyMap = buildHierarchyMap(
                    deck = deck,
                    assignedLevel = assigned,
                    parentRecord = parentRecord,
                    categoriesById = categoriesById,
                    explicitHierarchy = emptyMap(),
                    preserveManualAncestors = hasExplicitUserCategoryAnchor
                )
                val autoConfirm = hasValidCat && hierarchyMap.isNotEmpty()
                resolvedRecords[deck.id] = DeckCategorizationRecordDto(
                    deckId = deck.id,
                    assignedLevel = assigned.key,
                    source = if (autoConfirm) SOURCE_CONFIRMED else SOURCE_AUTO,
                    confidence = confidence,
                    reason = reason,
                    parentDeckId = deck.parentDeckId,
                    hierarchy = hierarchyMap,
                    updatedAt = now,
                    confirmedAt = if (autoConfirm) now else null
                )
            }
        }

        return HierarchicalCategorizationMetadataDto(
            schemaVersion = CURRENT_SCHEMA_VERSION,
            updatedAt = now,
            records = resolvedRecords
        )
    }

    private fun buildHierarchyMap(
        deck: DeckEntity,
        assignedLevel: HierarchyLevel,
        parentRecord: DeckCategorizationRecordDto?,
        categoriesById: Map<String, CategoryEntity>,
        explicitHierarchy: Map<String, HierarchyNodeRefDto>,
        preserveManualAncestors: Boolean
    ): Map<String, HierarchyNodeRefDto> {
        val map = LinkedHashMap<String, HierarchyNodeRefDto>()

        // 1. Inherit higher-level nodes strictly above assignedLevel from actual parent deck
        if (parentRecord != null) {
            HierarchyLevel.ORDERED.forEach { lvl ->
                if (lvl.depthOrder < assignedLevel.depthOrder) {
                    parentRecord.hierarchy[lvl.key]?.let { map[lvl.key] = it }
                }
            }
        }

        // Resolve full category ancestor chain (walking parentCategoryId when only topicCategoryId or courseCategoryId is set)
        var resolvedProgCat = deck.programCategoryId?.takeIf { !it.startsWith("auto-cat-") }?.let { categoriesById[it] }
        var resolvedCourseCat = deck.courseCategoryId?.takeIf { !it.startsWith("auto-cat-") }?.let { categoriesById[it] }
        var resolvedTopicCat = deck.topicCategoryId?.takeIf { !it.startsWith("auto-cat-") }?.let { categoriesById[it] }
        if (resolvedTopicCat != null) {
            var cursor = resolvedTopicCat.parentCategoryId?.let { categoriesById[it] }
            val seen = HashSet<String>()
            while (cursor != null && seen.add(cursor.id)) {
                if (cursor.level == CategoryLevel.COURSE && resolvedCourseCat == null) resolvedCourseCat = cursor
                else if (cursor.level == CategoryLevel.PROGRAM && resolvedProgCat == null) resolvedProgCat = cursor
                cursor = cursor.parentCategoryId?.let { categoriesById[it] }
            }
        }
        if (resolvedCourseCat != null && resolvedProgCat == null) {
            var cursor = resolvedCourseCat.parentCategoryId?.let { categoriesById[it] }
            val seen = HashSet<String>()
            while (cursor != null && seen.add(cursor.id)) {
                if (cursor.level == CategoryLevel.PROGRAM) {
                    resolvedProgCat = cursor
                    break
                }
                cursor = cursor.parentCategoryId?.let { categoriesById[it] }
            }
        }

        // 2. For manual overrides or explicit user-category anchors, populate Room category nodes up to assignedLevel
        if (preserveManualAncestors) {
            resolvedProgCat?.let { prog ->
                if (HierarchyLevel.PROGRAM.depthOrder <= assignedLevel.depthOrder && HierarchyLevel.PROGRAM.key !in map) {
                    map[HierarchyLevel.PROGRAM.key] = HierarchyNodeRefDto(
                        id = slugId(HierarchyLevel.PROGRAM, prog.name),
                        level = HierarchyLevel.PROGRAM.key,
                        name = prog.name,
                        categoryId = prog.id
                    )
                }
            }
            resolvedCourseCat?.let { crs ->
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
            resolvedTopicCat?.let { top ->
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

            // 3. Apply explicit manual overrides strictly up to assignedLevel
            explicitHierarchy.forEach { (k, v) ->
                val lvl = HierarchyLevel.fromKey(k) ?: return@forEach
                if (lvl.depthOrder <= assignedLevel.depthOrder && v.name.isNotBlank()) {
                    map[lvl.key] = v
                }
            }
        }

        // 4. Bind this deck's own identity at assignedLevel unless already anchored to an explicit user category at that tier
        val alreadyAnchoredByUserCat = preserveManualAncestors && (
            (assignedLevel == HierarchyLevel.PROGRAM && resolvedProgCat != null && HierarchyLevel.PROGRAM.key in map) ||
                (assignedLevel == HierarchyLevel.COURSE && resolvedCourseCat != null && HierarchyLevel.COURSE.key in map) ||
                (assignedLevel == HierarchyLevel.MAJOR_TOPIC && resolvedTopicCat != null && HierarchyLevel.MAJOR_TOPIC.key in map)
            )
        if (!alreadyAnchoredByUserCat) {
            val existingAtAssigned = if (preserveManualAncestors) explicitHierarchy[assignedLevel.key] else null
            val nearestParentId = HierarchyLevel.ORDERED
                .filter { it.depthOrder < assignedLevel.depthOrder }
                .lastOrNull { it.key in map }
                ?.let { map[it.key]?.id }

            val ownCategoryId = when (assignedLevel) {
                HierarchyLevel.PROGRAM -> deck.programCategoryId?.takeIf { cid ->
                    categoriesById[cid]?.name?.equals(deck.title.trim(), ignoreCase = true) == true
                }
                HierarchyLevel.COURSE -> deck.courseCategoryId?.takeIf { cid ->
                    categoriesById[cid]?.name?.equals(deck.title.trim(), ignoreCase = true) == true
                }
                HierarchyLevel.MAJOR_TOPIC -> deck.topicCategoryId?.takeIf { cid ->
                    categoriesById[cid]?.name?.equals(deck.title.trim(), ignoreCase = true) == true
                }
                else -> null
            }

            map[assignedLevel.key] = HierarchyNodeRefDto(
                id = existingAtAssigned?.id?.takeIf { it.isNotBlank() } ?: slugId(assignedLevel, deck.title),
                level = assignedLevel.key,
                name = existingAtAssigned?.name?.takeIf { it.isNotBlank() } ?: deck.title.trim(),
                categoryId = existingAtAssigned?.categoryId ?: ownCategoryId,
                parentId = nearestParentId
            )
        }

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
        val childrenByParent = decks.filter { it.deletedAt == null }.groupBy { it.parentDeckId }
        val affectedIds = HashSet<String>()
        affectedIds.add(deckId)
        val stack = ArrayDeque<String>()
        childrenByParent[deckId].orEmpty().forEach { stack.addLast(it.id) }
        while (stack.isNotEmpty()) {
            val curId = stack.removeLast()
            if (!affectedIds.add(curId)) continue
            childrenByParent[curId].orEmpty().forEach { stack.addLast(it.id) }
        }
        val stripped = existing?.copy(
            records = existing.records.filter { (id, rec) ->
                id !in affectedIds || (id != deckId && rec.source == SOURCE_MANUAL)
            }
        )
        return reconcileMetadata(decks, cards, categories, stripped, now)
    }

    fun uncategorizeDeck(
        existing: HierarchicalCategorizationMetadataDto?,
        decks: List<DeckEntity>,
        cards: List<CardEntity>,
        categories: List<CategoryEntity>,
        deckId: String,
        now: Long = System.currentTimeMillis()
    ): HierarchicalCategorizationMetadataDto = setExcludedDeckState(
        existing = existing,
        decks = decks,
        cards = cards,
        categories = categories,
        deckId = deckId,
        source = SOURCE_UNCATEGORIZED,
        reason = "No category assigned",
        now = now
    )

    fun setDeckAsNormal(
        existing: HierarchicalCategorizationMetadataDto?,
        decks: List<DeckEntity>,
        cards: List<CardEntity>,
        categories: List<CategoryEntity>,
        deckId: String,
        now: Long = System.currentTimeMillis()
    ): HierarchicalCategorizationMetadataDto = setExcludedDeckState(
        existing = existing,
        decks = decks,
        cards = cards,
        categories = categories,
        deckId = deckId,
        source = SOURCE_NORMAL,
        reason = "Normal deck (no categorical role)",
        now = now
    )

    private fun setExcludedDeckState(
        existing: HierarchicalCategorizationMetadataDto?,
        decks: List<DeckEntity>,
        cards: List<CardEntity>,
        categories: List<CategoryEntity>,
        deckId: String,
        source: String,
        reason: String,
        now: Long
    ): HierarchicalCategorizationMetadataDto {
        val deck = decks.firstOrNull { it.id == deckId } ?: return existing ?: reconcileMetadata(decks, cards, categories, existing, now)
        val excludedRec = DeckCategorizationRecordDto(
            deckId = deckId,
            assignedLevel = LEVEL_UNCLASSIFIED,
            source = source,
            confidence = 1.0,
            reason = reason,
            parentDeckId = deck.parentDeckId,
            hierarchy = emptyMap(),
            updatedAt = now,
            confirmedAt = null
        )
        val baseRecords = existing?.records.orEmpty() + (deckId to excludedRec)
        val nextBase = HierarchicalCategorizationMetadataDto(
            schemaVersion = CURRENT_SCHEMA_VERSION,
            updatedAt = now,
            records = baseRecords
        )
        return reconcileMetadata(decks, cards, categories, nextBase, now)
    }

    /**
     * Marks the provided deck IDs as uncategorized (excluded from automatic Program promotion
     * and Categorical Learning Progress) without touching any other deck records.
     */
    fun markDecksUncategorized(
        existing: HierarchicalCategorizationMetadataDto?,
        deckIds: Collection<String>,
        decks: List<DeckEntity>,
        now: Long = System.currentTimeMillis()
    ): HierarchicalCategorizationMetadataDto {
        if (deckIds.isEmpty()) {
            return existing ?: HierarchicalCategorizationMetadataDto(
                schemaVersion = CURRENT_SCHEMA_VERSION,
                updatedAt = now,
                records = emptyMap()
            )
        }
        val decksById = decks.associateBy { it.id }
        val nextRecords = LinkedHashMap<String, DeckCategorizationRecordDto>(existing?.records.orEmpty())
        deckIds.forEach { deckId ->
            val deck = decksById[deckId] ?: return@forEach
            nextRecords[deckId] = DeckCategorizationRecordDto(
                deckId = deckId,
                assignedLevel = LEVEL_UNCLASSIFIED,
                source = SOURCE_UNCATEGORIZED,
                confidence = 1.0,
                reason = "No category assigned",
                parentDeckId = deck.parentDeckId,
                hierarchy = emptyMap(),
                updatedAt = now,
                confirmedAt = null
            )
        }
        return HierarchicalCategorizationMetadataDto(
            schemaVersion = CURRENT_SCHEMA_VERSION,
            updatedAt = now,
            records = nextRecords
        )
    }

    /**
     * Infers the appropriate persistent CategoryLevel and parentCategoryId for creating a new
     * category directly from a deck without requiring the user to pick a parent deck or level.
     */
    fun inferCategoryTargetForDeck(
        deckId: String,
        decks: List<DeckEntity>,
        categories: List<CategoryEntity>,
        existingMetadata: HierarchicalCategorizationMetadataDto?
    ): Pair<CategoryLevel, String?> {
        val activeDecksById = decks.filter { it.deletedAt == null }.associateBy { it.id }
        val activeCategoriesById = categories.filter { it.deletedAt == null }.associateBy { it.id }
        val deck = activeDecksById[deckId] ?: return CategoryLevel.PROGRAM to null
        val parentDeck = deck.parentDeckId?.let { activeDecksById[it] }
        if (parentDeck == null) {
            return CategoryLevel.PROGRAM to null
        }
        val parentRec = existingMetadata?.records?.get(parentDeck.id)
        val parentLevel = getAssignedLevel(parentRec)
        val parentValidCourse = parentDeck.courseCategoryId?.takeIf { it in activeCategoriesById }
        val parentValidProgram = parentDeck.programCategoryId?.takeIf { it in activeCategoriesById }
        val parentValidTopic = parentDeck.topicCategoryId?.takeIf { it in activeCategoriesById }
        return when (parentLevel) {
            HierarchyLevel.PROGRAM -> CategoryLevel.COURSE to parentValidProgram
            HierarchyLevel.COURSE -> CategoryLevel.TOPIC to (parentValidCourse ?: parentValidProgram)
            HierarchyLevel.MAJOR_TOPIC,
            HierarchyLevel.SUBTOPIC,
            HierarchyLevel.SPECIFIC_LEARNING_AREA -> CategoryLevel.TOPIC to (parentValidTopic ?: parentValidCourse ?: parentValidProgram)
            null -> when {
                parentValidCourse != null -> CategoryLevel.TOPIC to parentValidCourse
                parentValidProgram != null -> CategoryLevel.COURSE to parentValidProgram
                else -> CategoryLevel.PROGRAM to null
            }
        }
    }

    fun redetectUnconfirmed(
        existing: HierarchicalCategorizationMetadataDto?,
        decks: List<DeckEntity>,
        cards: List<CardEntity>,
        categories: List<CategoryEntity>,
        now: Long = System.currentTimeMillis()
    ): HierarchicalCategorizationMetadataDto {
        val keptLocked = existing?.records?.filterValues {
            it.source == SOURCE_MANUAL || isExcludedFromCategorization(it)
        }.orEmpty()
        return reconcileMetadata(
            decks = decks,
            cards = cards,
            categories = categories,
            existing = HierarchicalCategorizationMetadataDto(
                schemaVersion = CURRENT_SCHEMA_VERSION,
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
        categoryIdRemap: Map<String, String>,
        deckIdRemap: Map<String, String> = emptyMap()
    ): HierarchicalCategorizationMetadataDto? {
        if (incoming == null || incoming.records.isEmpty()) return null
        if (categoryIdRemap.isEmpty() && deckIdRemap.isEmpty()) return incoming
        val remappedRecords = LinkedHashMap<String, DeckCategorizationRecordDto>(incoming.records.size)
        for ((keyDeckId, record) in incoming.records) {
            val rawDeckId = record.deckId.ifBlank { keyDeckId }
            val mappedDeckId = deckIdRemap[rawDeckId] ?: rawDeckId
            val mappedParentDeckId = record.parentDeckId?.let { deckIdRemap[it] ?: it }
            val mappedHierarchy = record.hierarchy.mapValues { (_, node) ->
                val newCatId = node.categoryId?.let { categoryIdRemap[it] ?: it }
                node.copy(
                    name = node.effectiveName(),
                    categoryId = newCatId
                )
            }
            remappedRecords[mappedDeckId] = record.copy(
                deckId = mappedDeckId,
                parentDeckId = mappedParentDeckId,
                hierarchy = mappedHierarchy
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

        fun isUserCategoryId(id: String?): Boolean {
            val valid = validCatId(id) ?: return false
            return !valid.startsWith("auto-cat")
        }

        val updatedDecksById = LinkedHashMap<String, DeckEntity>()
        activeDecks.forEach { deck ->
            val rec = baseMeta.records[deck.id]
            // Never auto-create categories or promote decks that are uncategorized / normal.
            if (isExcludedFromCategorization(rec)) {
                val clearedProg = if (isUserCategoryId(deck.programCategoryId)) validCatId(deck.programCategoryId) else null
                val clearedCourse = if (isUserCategoryId(deck.courseCategoryId)) validCatId(deck.courseCategoryId) else null
                val clearedTopic = if (isUserCategoryId(deck.topicCategoryId)) validCatId(deck.topicCategoryId) else null
                val clearedLegacy = if (isUserCategoryId(deck.categoryId)) validCatId(deck.categoryId) else null
                if (
                    clearedProg != deck.programCategoryId ||
                    clearedCourse != deck.courseCategoryId ||
                    clearedTopic != deck.topicCategoryId ||
                    clearedLegacy != deck.categoryId
                ) {
                    updatedDecksById[deck.id] = deck.copy(
                        categoryId = clearedLegacy,
                        programCategoryId = clearedProg,
                        courseCategoryId = clearedCourse,
                        topicCategoryId = clearedTopic,
                        updatedAt = now
                    )
                }
                return@forEach
            }

            val isManual = rec?.source == SOURCE_MANUAL
            val progNode = rec?.hierarchy?.get(HierarchyLevel.PROGRAM.key)
            val courseNode = rec?.hierarchy?.get(HierarchyLevel.COURSE.key)
            val topicNode = rec?.hierarchy?.get(HierarchyLevel.MAJOR_TOPIC.key)

            var progId = validCatId(deck.programCategoryId)
            var courseId = validCatId(deck.courseCategoryId)
            var topicId = validCatId(deck.topicCategoryId)
            val hasExplicitUserCategory = isUserCategoryId(progId) ||
                isUserCategoryId(courseId) ||
                isUserCategoryId(topicId) ||
                isUserCategoryId(deck.categoryId)

            if (!isManual && !hasExplicitUserCategory) {
                progId = if (progNode != null && progNode.name.isNotBlank()) {
                    findOrCreateCategory(progNode.name, CategoryLevel.PROGRAM, null)?.id
                } else {
                    null
                }
                courseId = if (courseNode != null && courseNode.name.isNotBlank()) {
                    findOrCreateCategory(courseNode.name, CategoryLevel.COURSE, progId)?.id
                } else {
                    null
                }
                topicId = if (topicNode != null && topicNode.name.isNotBlank()) {
                    findOrCreateCategory(topicNode.name, CategoryLevel.TOPIC, courseId)?.id
                } else {
                    null
                }
            }

            val legacyId = if (isManual || hasExplicitUserCategory) {
                validCatId(deck.categoryId) ?: topicId ?: courseId ?: progId
            } else {
                topicId ?: courseId ?: progId
            }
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
            }
        }

        val finalMeta = if (newCategories.isNotEmpty() || updatedDecksById.isNotEmpty()) {
            // Link created category IDs into hierarchy nodes without altering source flags
            val updatedRecords = baseMeta.records.mapValues { (deckId, rec) ->
                val updatedDeck = updatedDecksById[deckId] ?: return@mapValues rec
                val nextHierarchy = rec.hierarchy.mapValues { (lvlKey, node) ->
                    val linkedCatId = when (lvlKey) {
                        HierarchyLevel.PROGRAM.key -> updatedDeck.programCategoryId
                        HierarchyLevel.COURSE.key -> updatedDeck.courseCategoryId
                        HierarchyLevel.MAJOR_TOPIC.key -> updatedDeck.topicCategoryId
                        else -> node.categoryId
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
            existingMetadata.schemaVersion != finalMeta.schemaVersion ||
            existingMetadata.records.keys != finalMeta.records.keys ||
            existingMetadata.records.any { (id, prevRec) ->
                val nextRec = finalMeta.records[id]
                nextRec == null ||
                    prevRec.source != nextRec.source ||
                    prevRec.assignedLevel != nextRec.assignedLevel ||
                    prevRec.parentDeckId != nextRec.parentDeckId ||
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
