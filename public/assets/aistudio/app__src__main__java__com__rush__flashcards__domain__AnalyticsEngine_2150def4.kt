package com.rush.flashcards.domain

import com.rush.flashcards.data.backup.DeckCategorizationRecordDto
import com.rush.flashcards.data.backup.HierarchicalCategorizationMetadataDto
import com.rush.flashcards.data.backup.HierarchyNodeRefDto
import com.rush.flashcards.data.local.entity.CardEntity
import com.rush.flashcards.data.local.entity.CategoryEntity
import com.rush.flashcards.data.local.entity.CategoryLevel
import com.rush.flashcards.data.local.entity.CardStatus
import com.rush.flashcards.data.local.entity.CramDifficulty
import com.rush.flashcards.data.local.entity.DeckEntity
import com.rush.flashcards.data.local.entity.ReviewHistoryEntity
import com.rush.flashcards.data.local.entity.ReviewRating
import com.rush.flashcards.data.local.entity.ReviewType
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import kotlin.math.abs
import kotlin.math.pow
import kotlin.math.roundToInt

enum class DeckPerformanceCategory(val label: String) {
    NEEDS_ATTENTION("Needs Attention"),
    HIGH_REP_SOLID("High Rep • Solid"),
    PERFORMING_WELL("Performing Well"),
    MODERATE("Moderate"),
    INSUFFICIENT_DATA("Insufficient Data"),
    UNSTUDIED("Unstudied")
}

data class DeckAnalyticsSummary(
    val deck: DeckEntity,
    val pathLabel: String,
    val totalReviews: Int,
    val failedAttempts: Int,
    val accuracyPercent: Int,
    val avgFsrsDifficulty: Double,
    val difficultyDelta: Double,
    val accuracyTrendDelta: Int,
    val cardCount: Int,
    val category: DeckPerformanceCategory,
    val learnedCount: Int = 0,
    val difficultCount: Int = 0,
    val needsReviewCount: Int = 0,
    val newCount: Int = 0,
    val learnedPercent: Int = 0,
    val availableCards: Int = cardCount,
    val attemptedCards: Int = 0,
    val unstudiedCards: Int = (cardCount - attemptedCards).coerceAtLeast(0),
    val coveragePercent: Int = 0,
    val cramActivityCount: Int = 0,
    val totalActivityCount: Int = totalReviews,
    val activityPercent: Int = 0,
    val hasInsufficientData: Boolean = false,
    val masteryPercent: Int = learnedPercent,
    val retentionPercent: Int = accuracyPercent,
    val hierarchyLevel: HierarchyLevel? = null,
    val hierarchyPath: String = "",
    val hierarchySource: String = HierarchyCategorizer.SOURCE_AUTO,
    val hierarchyConfidence: Double = 0.0
)

enum class DeckMasteryCategoryTab(val label: String) {
    COURSES("Courses"),
    TOPICS("Topics")
}

enum class DeckMasterySortMode(val label: String, val isDescending: Boolean) {
    MOST_REVIEWED("Most reviewed", true),
    LEAST_REVIEWED("Least reviewed", false),
    HIGHEST_MASTERY("Highest mastery", true),
    LOWEST_MASTERY("Lowest mastery", false),
    HIGHEST_ACCURACY("Highest accuracy", true),
    LOWEST_ACCURACY("Lowest accuracy", false),
    MOST_IMPROVED("Most improved", true),
    LEAST_IMPROVED("Least improved", false)
}

data class DailyReviewTrend(
    val date: LocalDate,
    val correctCount: Int,
    val againCount: Int
) {
    val totalCount: Int get() = correctCount + againCount
}

data class PerformanceTrendSummary(
    val totalReviews: Int,
    val correctCount: Int,
    val againCount: Int,
    val accuracyPercent: Int,
    val earlyAccuracyPercent: Int,
    val recentAccuracyPercent: Int,
    val accuracyDeltaPercent: Int,
    val earlyAvgDifficulty: Double,
    val recentAvgDifficulty: Double,
    val difficultyDelta: Double
)

data class CardChallengeItem(
    val card: CardEntity,
    val reviewCount: Int,
    val failedCount: Int,
    val fsrsDifficulty: Double
)

data class DeckDetailAnalytics(
    val summary: DeckAnalyticsSummary,
    val avgStabilityDays: Double,
    val newCount: Int,
    val learningCount: Int,
    val reviewCount: Int,
    val relearningCount: Int,
    val challengingCards: List<CardChallengeItem>
)

enum class CardMasteryBucket {
    LEARNED,
    DIFFICULT,
    NEEDS_REVIEW
}

data class ReviewRecommendation(
    val deck: DeckEntity,
    val pathLabel: String,
    val priorityScore: Double,
    val reason: String,
    val dueCount: Int,
    val avgFsrsDifficulty: Double,
    val accuracyPercent: Int,
    val totalCards: Int = 0,
    val learnedCount: Int = 0,
    val difficultCount: Int = 0,
    val learnedPercent: Int = 0,
    val difficultPercent: Int = 0,
    val subtopicTitle: String = deck.title.trim(),
    val overdueCount: Int = 0,
    val repeatedMistakeCount: Int = 0,
    val failedAttempts: Int = 0,
    val totalReviews: Int = 0
)

@Serializable
data class DailyRecommendationCacheDto(
    val dateKey: String = "",
    val recommendedDeckIds: List<String> = emptyList(),
    val historyByDate: Map<String, List<String>> = emptyMap()
)

data class DailyRecommendationResult(
    val recommendations: List<ReviewRecommendation>,
    val cacheState: DailyRecommendationCacheDto
)

data class CourseAttentionItem(
    val id: String,
    val nodeId: String?,
    val deckId: String?,
    val courseTitle: String,
    val programTitle: String?,
    val totalCards: Int,
    val learnedCards: Int,
    val learnedPercent: Int,
    val masteryPercent: Int,
    val accuracyPercent: Int,
    val totalReviews: Int,
    val failedAttempts: Int,
    val difficultCards: Int,
    val improvementDelta: Int,
    val severityScore: Double,
    val reason: String
)

data class MajorTopicAttentionItem(
    val id: String,
    val nodeId: String?,
    val deckId: String?,
    val majorTopicTitle: String,
    val courseTitle: String?,
    val totalCards: Int,
    val learnedCards: Int,
    val learnedPercent: Int,
    val masteryPercent: Int,
    val accuracyPercent: Int,
    val totalReviews: Int,
    val failedAttempts: Int,
    val repeatedMistakeCards: Int,
    val difficultCards: Int,
    val improvementDelta: Int,
    val severityScore: Double,
    val reason: String
)

enum class ProgressSortOrder {
    HIGHEST_FIRST,
    LOWEST_FIRST
}

data class CategoryDeckHierarchy(
    val representativeMainDeck: DeckEntity? = null,
    val directChildDecks: List<DeckEntity> = emptyList(),
    val topLevelDecks: List<DeckEntity> = emptyList()
)

data class CategoryLearningProgress(
    val categoryId: String?,
    val categoryName: String,
    val totalCards: Int,
    val learnedCards: Int,
    val difficultCards: Int,
    val needsReviewCards: Int,
    val learnedPercent: Int,
    val difficultPercent: Int,
    val needsReviewPercent: Int,
    val overallPercent: Int,
    val deckCount: Int,
    val level: CategoryLevel = CategoryLevel.GENERAL,
    val studiedCards: Int = totalCards,
    val parentCategoryId: String? = null,
    val deckIds: Set<String> = emptySet(),
    val courseCategoryIds: Set<String> = emptySet(),
    val topLevelDeckIds: Set<String> = deckIds
) {
    val topLevelDeckCount: Int get() = topLevelDeckIds.size
}

data class CollectionLearningOverview(
    val totalCards: Int = 0,
    val eligibleCards: Int = 0,
    val learnedCards: Int = 0,
    val difficultCards: Int = 0,
    val needsReviewCards: Int = 0,
    val newCards: Int = 0,
    val overallLearningPercent: Int = 0
)

data class DeckNumericRollup(
    val deckId: String,
    val totalCards: Int = 0,
    val newCards: Int = 0,
    val learningCards: Int = 0,
    val reviewCards: Int = 0,
    val attemptedCards: Int = 0,
    val learnedCards: Int = 0,
    val eligibleCards: Int = 0,
    val masteryScoreSum: Double = 0.0,
    val retentionSum: Double = 0.0,
    val retentionCount: Int = 0,
    val totalReviews: Int = 0,
    val failedAttempts: Int = 0,
    val recentReviews: Int = 0,
    val recentPassed: Int = 0,
    val earlierReviews: Int = 0,
    val earlierPassed: Int = 0,
    val isStrong: Boolean = false,
    val isWeak: Boolean = false
)

data class HierarchyIndexEntry(
    val id: String,
    val level: HierarchyLevel,
    val name: String,
    val parentId: String? = null,
    val primaryDeckId: String? = null,
    val categoryId: String? = null,
    val isPinned: Boolean = false,
    val directDeckIds: Set<String> = emptySet(),
    val expandedDeckIds: Set<String> = emptySet(),
    val childIds: List<String> = emptyList(),
    val totalCardsHint: Int = 0
)

data class LazyHierarchyIndex(
    val entriesById: Map<String, HierarchyIndexEntry> = emptyMap(),
    val deckRollups: Map<String, DeckNumericRollup> = emptyMap(),
    val rootIds: List<String> = emptyList()
)

data class HierarchyChildrenBatch(
    val items: List<HierarchyAnalyticsNode> = emptyList(),
    val totalCount: Int = 0,
    val hasMore: Boolean = false
)

data class HierarchyAnalyticsNode(
    val id: String,
    val level: HierarchyLevel,
    val name: String,
    val parentId: String? = null,
    val deckIds: Set<String> = emptySet(),
    val primaryDeckId: String? = null,
    val categoryId: String? = null,
    val isPinned: Boolean = false,
    val totalCards: Int = 0,
    val newCards: Int = 0,
    val learningCards: Int = 0,
    val reviewCards: Int = 0,
    val learnedCards: Int = 0,
    val attemptedCards: Int = 0,
    val reviewProgressPercent: Int = 0,
    val masteryPercent: Int = 0,
    val accuracyPercent: Int = 0,
    val retentionPercent: Int = 0,
    val coveragePercent: Int = 0,
    val totalReviews: Int = 0,
    val improvementDelta: Int = 0,
    val strengthsCount: Int = 0,
    val weaknessesCount: Int = 0,
    val children: List<HierarchyAnalyticsNode> = emptyList(),
    val childCount: Int = children.size
)

data class StudyAnalyticsDashboard(
    val majorDecks: List<DeckAnalyticsSummary>,
    val subdecks: List<DeckAnalyticsSummary>,
    val dailyTrends: List<DailyReviewTrend>,
    val performanceTrend: PerformanceTrendSummary,
    val attentionDecks: List<DeckAnalyticsSummary>,
    val strongDecks: List<DeckAnalyticsSummary>,
    val recommendations: List<ReviewRecommendation> = emptyList(),
    val categoryProgress: List<CategoryLearningProgress> = emptyList(),
    val collectionOverview: CollectionLearningOverview = CollectionLearningOverview(),
    val leastReviewedMajorDecks: List<DeckAnalyticsSummary> = emptyList(),
    val leastReviewedSubdecks: List<DeckAnalyticsSummary> = emptyList(),
    val mostRepeatedMajorDecks: List<DeckAnalyticsSummary> = emptyList(),
    val mostRepeatedSubdecks: List<DeckAnalyticsSummary> = emptyList(),
    val insufficientDataDecks: List<DeckAnalyticsSummary> = emptyList(),
    val courseMasteryDecks: List<DeckAnalyticsSummary> = majorDecks,
    val topicMasteryDecks: List<DeckAnalyticsSummary> = subdecks,
    val categorizationMetadata: HierarchicalCategorizationMetadataDto = HierarchicalCategorizationMetadataDto(),
    val hierarchyTree: List<HierarchyAnalyticsNode> = emptyList(),
    val hierarchyIndex: LazyHierarchyIndex = LazyHierarchyIndex(),
    val coursesNeedingAttention: List<CourseAttentionItem> = emptyList(),
    val majorTopicsNeedingAttention: List<MajorTopicAttentionItem> = emptyList(),
    val dailyRecommendationCache: DailyRecommendationCacheDto = DailyRecommendationCacheDto(),
    val programRootsHighest: List<HierarchyAnalyticsNode> = emptyList(),
    val programRootsLowest: List<HierarchyAnalyticsNode> = emptyList()
)

object AnalyticsEngine {

    const val MIN_REVIEWS_FOR_PERFORMANCE = 3
    const val HIERARCHY_PROGRAM_BATCH_SIZE = 5
    const val HIERARCHY_BATCH_SIZE = 10
    const val MAX_DAILY_RECOMMENDATIONS = 5
    const val DAILY_RECOMMENDATIONS_SETTINGS_KEY = "daily_review_recommendations_v1"

    private val recommendationJson = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    fun encodeDailyRecommendationCache(state: DailyRecommendationCacheDto): String =
        recommendationJson.encodeToString(state)

    fun decodeDailyRecommendationCache(raw: String?): DailyRecommendationCacheDto? {
        if (raw.isNullOrBlank()) return null
        return runCatching {
            recommendationJson.decodeFromString<DailyRecommendationCacheDto>(raw)
        }.getOrNull()
    }

    fun buildDashboard(
        decks: List<DeckEntity>,
        cards: List<CardEntity>,
        history: List<ReviewHistoryEntity>,
        today: LocalDate = LocalDate.now(),
        zoneId: ZoneId = ZoneId.systemDefault(),
        categories: List<CategoryEntity> = emptyList(),
        categorizationMetadata: HierarchicalCategorizationMetadataDto? = null,
        dailyRecommendationCache: DailyRecommendationCacheDto? = null
    ): StudyAnalyticsDashboard {
        val nowMs = today.plusDays(1).atStartOfDay(zoneId).toInstant().toEpochMilli() - 1L
        val resolvedMeta = HierarchyCategorizer.reconcileMetadata(
            decks = decks,
            cards = cards,
            categories = categories,
            existing = categorizationMetadata,
            now = nowMs
        )
        val activeDecks = decks.filter { it.deletedAt == null && !it.isArchived }
        val activeDeckIds = activeDecks.mapTo(HashSet()) { it.id }
        val activeCards = cards.filter { it.deletedAt == null && it.deckId in activeDeckIds }
        val scheduledHistory = history
            .asSequence()
            .filter { it.deletedAt == null && it.reviewType == ReviewType.SCHEDULED && it.deckId in activeDeckIds }
            .distinctBy { it.id }
            .toList()
        val cardsByDeck = activeCards.groupBy { it.deckId }
        val historyByDeck = scheduledHistory.groupBy { it.deckId }
        val historyByCard = scheduledHistory.groupBy { it.cardId }
        val parentIdsWithChildren = activeDecks.mapNotNull { it.parentDeckId }.toSet()

        fun attachHierarchy(summary: DeckAnalyticsSummary): DeckAnalyticsSummary {
            val rec = resolvedMeta.records[summary.deck.id] ?: return summary
            return summary.copy(
                hierarchyLevel = HierarchyCategorizer.getAssignedLevel(rec),
                hierarchyPath = HierarchyCategorizer.formatHierarchyPath(rec),
                hierarchySource = rec.source,
                hierarchyConfidence = rec.confidence
            )
        }

        val majorDeckEntities = activeDecks.filter { it.isMainDeck || it.parentDeckId == null }
        val subdeckEntities = activeDecks.filter { !it.isMainDeck && it.parentDeckId != null }

        val rawMajorSummaries = majorDeckEntities.map {
            attachHierarchy(
                buildDeckSummary(it, activeDecks, cardsByDeck, historyByDeck, historyByCard, includeDescendants = true, nowMs = nowMs)
            )
        }
        val maxMajorActivity = rawMajorSummaries.maxOfOrNull { it.totalActivityCount } ?: 0
        val majorSummaries = rawMajorSummaries
            .map { summary ->
                summary.copy(activityPercent = computeActivityPercent(summary.totalActivityCount, maxMajorActivity))
            }
            .sortedWith(
                compareByDescending<DeckAnalyticsSummary> { it.totalActivityCount }
                    .thenByDescending { it.totalReviews }
                    .thenBy { it.deck.title.lowercase() }
            )

        val rawSubdeckSummaries = subdeckEntities.map {
            attachHierarchy(
                buildDeckSummary(it, activeDecks, cardsByDeck, historyByDeck, historyByCard, includeDescendants = false, nowMs = nowMs)
            )
        }
        val maxSubdeckActivity = rawSubdeckSummaries.maxOfOrNull { it.totalActivityCount } ?: 0
        val subdeckSummaries = rawSubdeckSummaries
            .map { summary ->
                summary.copy(activityPercent = computeActivityPercent(summary.totalActivityCount, maxSubdeckActivity))
            }
            .sortedWith(
                compareByDescending<DeckAnalyticsSummary> { it.totalActivityCount }
                    .thenByDescending { it.totalReviews }
                    .thenBy { it.deck.title.lowercase() }
            )

        val leastReviewedComparator = compareBy<DeckAnalyticsSummary> { it.availableCards == 0 }
            .thenBy { it.coveragePercent }
            .thenBy { it.attemptedCards }
            .thenBy { it.totalActivityCount }
            .thenByDescending { it.availableCards }
            .thenBy { it.deck.title.lowercase() }

        val leastReviewedMajorDecks = majorSummaries.sortedWith(leastReviewedComparator)
        val leastReviewedSubdecks = subdeckSummaries.sortedWith(leastReviewedComparator)

        val mostRepeatedMajorDecks = majorSummaries.filter { it.totalActivityCount > 0 }
        val mostRepeatedSubdecks = subdeckSummaries.filter { it.totalActivityCount > 0 }

        val dailyTrends = buildDailyTrends(scheduledHistory, days = 14, today = today, zoneId = zoneId)
        val overallTrend = buildPerformanceTrend(scheduledHistory)

        val allDecksDistinct = (subdeckSummaries + majorSummaries).distinctBy { it.deck.id }
        val attentionDecks = allDecksDistinct
            .filter { !it.hasInsufficientData && it.category == DeckPerformanceCategory.NEEDS_ATTENTION }
            .sortedWith(compareByDescending<DeckAnalyticsSummary> { it.failedAttempts }.thenByDescending { it.avgFsrsDifficulty })

        val strongDecks = allDecksDistinct
            .filter {
                !it.hasInsufficientData && (
                    it.category == DeckPerformanceCategory.PERFORMING_WELL ||
                        it.category == DeckPerformanceCategory.HIGH_REP_SOLID
                    )
            }
            .sortedByDescending { it.accuracyPercent }

        val insufficientDataDecks = allDecksDistinct
            .filter { it.hasInsufficientData && it.availableCards > 0 }
            .sortedWith(compareBy<DeckAnalyticsSummary> { it.coveragePercent }.thenBy { it.deck.title.lowercase() })

        val maxAllActivity = allDecksDistinct.maxOfOrNull { it.totalActivityCount } ?: 0
        val normalizedDecks = allDecksDistinct.map {
            it.copy(activityPercent = computeActivityPercent(it.totalActivityCount, maxAllActivity))
        }

        val classifiedCourseDecks = normalizedDecks.filter {
            it.hierarchyLevel == HierarchyLevel.COURSE
        }.ifEmpty {
            normalizedDecks.filter { it.hierarchyLevel == HierarchyLevel.PROGRAM }.ifEmpty { majorSummaries }
        }
        val classifiedTopicDecks = normalizedDecks.filter {
            it.hierarchyLevel == HierarchyLevel.MAJOR_TOPIC ||
                it.hierarchyLevel == HierarchyLevel.SUBTOPIC ||
                it.hierarchyLevel == HierarchyLevel.SPECIFIC_LEARNING_AREA
        }.ifEmpty { subdeckSummaries }

        // Build lightweight lazy hierarchy index ONCE using single-pass per-deck numeric rollups
        val hierarchyIndex = buildLazyHierarchyIndex(
            decks = activeDecks,
            categories = categories,
            cardsByDeck = cardsByDeck,
            historyByDeck = historyByDeck,
            historyByCard = historyByCard,
            metadata = resolvedMeta,
            deckSummariesById = normalizedDecks.associateBy { it.deck.id },
            nowMs = nowMs
        )
        // Materialize ONLY top-level roots initially (children are computed lazily on expand in batches of 20)
        val hierarchyRoots = hierarchyIndex.rootIds.mapNotNull { rootId ->
            materializeHierarchyNode(hierarchyIndex, rootId)
        }

        val dailyRecResult = buildDailyRecommendations(
            decks = activeDecks,
            cards = activeCards,
            history = scheduledHistory,
            nowMs = nowMs,
            today = today,
            categorizationMetadata = resolvedMeta,
            cachedState = dailyRecommendationCache
        )
        val (coursesNeedingAttention, majorTopicsNeedingAttention) = buildStudyAttentionGroups(
            hierarchyIndex = hierarchyIndex,
            decks = activeDecks,
            cardsByDeck = cardsByDeck,
            historyByDeck = historyByDeck,
            historyByCard = historyByCard
        )
        val programOnlyRoots = hierarchyRoots.filter { it.level == HierarchyLevel.PROGRAM }
        val programRootsHighest = programOnlyRoots.sortedWith(
            compareByDescending<HierarchyAnalyticsNode> { it.isPinned }
                .thenByDescending { it.masteryPercent }
                .thenBy { it.name.lowercase() }
        )
        val programRootsLowest = programOnlyRoots.sortedWith(
            compareByDescending<HierarchyAnalyticsNode> { it.isPinned }
                .thenBy { it.masteryPercent }
                .thenBy { it.name.lowercase() }
        )
        val categoryProgress = buildCategoryProgress(categories, activeDecks, activeCards, scheduledHistory)
        val overview = buildCollectionOverview(activeCards, historyByCard)

        return StudyAnalyticsDashboard(
            majorDecks = majorSummaries,
            subdecks = subdeckSummaries,
            dailyTrends = dailyTrends,
            performanceTrend = overallTrend,
            attentionDecks = attentionDecks,
            strongDecks = strongDecks,
            recommendations = dailyRecResult.recommendations,
            categoryProgress = categoryProgress,
            collectionOverview = overview,
            leastReviewedMajorDecks = leastReviewedMajorDecks,
            leastReviewedSubdecks = leastReviewedSubdecks,
            mostRepeatedMajorDecks = mostRepeatedMajorDecks,
            mostRepeatedSubdecks = mostRepeatedSubdecks,
            insufficientDataDecks = insufficientDataDecks,
            courseMasteryDecks = classifiedCourseDecks,
            topicMasteryDecks = classifiedTopicDecks,
            categorizationMetadata = resolvedMeta,
            hierarchyTree = hierarchyRoots,
            hierarchyIndex = hierarchyIndex,
            coursesNeedingAttention = coursesNeedingAttention,
            majorTopicsNeedingAttention = majorTopicsNeedingAttention,
            dailyRecommendationCache = dailyRecResult.cacheState,
            programRootsHighest = programRootsHighest,
            programRootsLowest = programRootsLowest
        )
    }

    fun buildDeckDetailAnalytics(
        deckId: String,
        decks: List<DeckEntity>,
        cards: List<CardEntity>,
        history: List<ReviewHistoryEntity>
    ): DeckDetailAnalytics? {
        val deck = decks.firstOrNull { it.id == deckId } ?: return null
        val visibleDecks = decks.filter { it.deletedAt == null && (!it.isArchived || it.id == deckId) }
        val includeDescendants = deck.isMainDeck || visibleDecks.any { it.parentDeckId == deck.id }
        val scheduledHistory = history
            .asSequence()
            .filter { it.deletedAt == null && it.reviewType == ReviewType.SCHEDULED }
            .distinctBy { it.id }
            .toList()
        val cardsByDeck = cards.groupBy { it.deckId }
        val historyByDeck = scheduledHistory.groupBy { it.deckId }
        val historyByCard = scheduledHistory.groupBy { it.cardId }
        val summary = buildDeckSummary(deck, visibleDecks, cardsByDeck, historyByDeck, historyByCard, includeDescendants = includeDescendants)

        val scopeIds = if (includeDescendants) {
            DeckOrganizer.collectDescendantDeckIds(deck.id, visibleDecks, includeArchived = false).toSet()
        } else {
            setOf(deck.id)
        }
        val scopedCards = cards.filter { it.deckId in scopeIds }
        val scopedHistory = scheduledHistory.filter { it.deckId in scopeIds }
        val scopedHistoryByCard = scopedHistory.groupBy { it.cardId }

        val scheduledWithStability = scopedCards.filter { it.stability > 0.0 }
        val avgStability = if (scheduledWithStability.isNotEmpty()) {
            scheduledWithStability.map { it.stability }.average()
        } else 0.0

        val challenging = scopedCards
            .map { c ->
                val cardHist = scopedHistoryByCard[c.id].orEmpty()
                val fails = cardHist.count { it.rating == ReviewRating.AGAIN }.coerceAtLeast(c.lapses)
                CardChallengeItem(
                    card = c,
                    reviewCount = cardHist.size.coerceAtLeast(c.reviewCount),
                    failedCount = fails,
                    fsrsDifficulty = c.difficulty
                )
            }
            .filter { it.failedCount > 0 || it.fsrsDifficulty >= 5.5 }
            .sortedWith(compareByDescending<CardChallengeItem> { it.failedCount }.thenByDescending { it.fsrsDifficulty })
            .take(5)

        return DeckDetailAnalytics(
            summary = summary,
            avgStabilityDays = avgStability,
            newCount = scopedCards.count { it.status == CardStatus.NEW },
            learningCount = scopedCards.count { it.status == CardStatus.LEARNING },
            reviewCount = scopedCards.count { it.status == CardStatus.REVIEW },
            relearningCount = scopedCards.count { it.status == CardStatus.RELEARNING },
            challengingCards = challenging
        )
    }

    private fun computeRetentionPercent(
        cards: List<CardEntity>,
        nowMs: Long,
        fallbackPercent: Int
    ): Int {
        val scheduled = cards.filter { it.reviewCount > 0 && it.stability > 0.0 && it.lastReviewedAt != null }
        if (scheduled.isEmpty()) return fallbackPercent
        val avgRetrievability = scheduled.map { card ->
            val elapsedDays = ((nowMs - (card.lastReviewedAt ?: nowMs)).coerceAtLeast(0L)).toDouble() / 86_400_000.0
            FsrsScheduler.forgettingCurve(elapsedDays, card.stability.coerceAtLeast(0.1)).coerceIn(0.0, 1.0)
        }.average()
        return (avgRetrievability * 100.0).roundToInt().coerceIn(0, 100)
    }

    private fun computeMasteryPercent(cards: List<CardEntity>): Int {
        if (cards.isEmpty()) return 0
        val totalScore = cards.sumOf { card ->
            if (card.reviewCount == 0 && card.status == CardStatus.NEW) {
                0.0
            } else {
                val statusWeight = when (card.status) {
                    CardStatus.REVIEW -> 0.55
                    CardStatus.LEARNING -> 0.25
                    CardStatus.RELEARNING -> 0.20
                    CardStatus.NEW -> 0.0
                }
                val stabilityWeight = (kotlin.math.ln(1.0 + card.stability.coerceAtLeast(0.0)) / kotlin.math.ln(31.0)).coerceIn(0.0, 1.0) * 0.30
                val difficultyEase = ((10.0 - card.difficulty.coerceIn(1.0, 10.0)) / 9.0).coerceIn(0.0, 1.0) * 0.15
                val lapsePenalty = (card.lapses * 0.06).coerceAtMost(0.28)
                (statusWeight + stabilityWeight + difficultyEase - lapsePenalty).coerceIn(0.05, 1.0)
            }
        }
        return ((totalScore / cards.size.toDouble()) * 100.0).roundToInt().coerceIn(0, 100)
    }

    /**
     * Computes a paginated batch of child hierarchy nodes on demand when a parent node is expanded.
     * Uses precomputed O(1)-additive deck rollups so expanding any Course/Topic is instant even
     * on 10,000+ card libraries.
     */
    fun computeHierarchyChildren(
        index: LazyHierarchyIndex,
        parentId: String?,
        offset: Int = 0,
        limit: Int = HIERARCHY_BATCH_SIZE
    ): HierarchyChildrenBatch {
        val childIds = if (parentId == null) {
            index.rootIds
        } else {
            index.entriesById[parentId]?.childIds.orEmpty()
        }
        if (childIds.isEmpty() || offset >= childIds.size) {
            return HierarchyChildrenBatch(items = emptyList(), totalCount = childIds.size, hasMore = false)
        }
        val safeLimit = limit.coerceIn(1, HIERARCHY_BATCH_SIZE)
        val end = (offset + safeLimit).coerceAtMost(childIds.size)
        val slice = childIds.subList(offset, end).mapNotNull { id ->
            materializeHierarchyNode(index, id)
        }
        return HierarchyChildrenBatch(
            items = slice,
            totalCount = childIds.size,
            hasMore = end < childIds.size
        )
    }

    /**
     * Re-materializes a single node from the precomputed LazyHierarchyIndex in O(descendants)
     * without recomputing the full dashboard or touching the database.
     */
    fun findHierarchyNode(
        index: LazyHierarchyIndex,
        nodeId: String
    ): HierarchyAnalyticsNode? = materializeHierarchyNode(index, nodeId)

    /** Returns the expected child HierarchyLevel one step deeper than [parentLevel]. */
    fun nextHierarchyChildLevel(parentLevel: HierarchyLevel): HierarchyLevel = when (parentLevel) {
        HierarchyLevel.PROGRAM -> HierarchyLevel.COURSE
        HierarchyLevel.COURSE -> HierarchyLevel.MAJOR_TOPIC
        HierarchyLevel.MAJOR_TOPIC -> HierarchyLevel.SUBTOPIC
        HierarchyLevel.SUBTOPIC -> HierarchyLevel.SPECIFIC_LEARNING_AREA
        HierarchyLevel.SPECIFIC_LEARNING_AREA -> HierarchyLevel.SPECIFIC_LEARNING_AREA
    }

    /** Plural title used as the header of each nested drill-down modal. */
    fun hierarchyLevelPluralTitle(level: HierarchyLevel): String = when (level) {
        HierarchyLevel.PROGRAM -> "Programs"
        HierarchyLevel.COURSE -> "Courses"
        HierarchyLevel.MAJOR_TOPIC -> "Major Topics"
        HierarchyLevel.SUBTOPIC -> "Subtopics"
        HierarchyLevel.SPECIFIC_LEARNING_AREA -> "Specific Learning Areas"
    }

    /**
     * Pushes a node onto the nested modal stack safely without duplicates or cycles.
     * If [node] already exists in [stack], truncates back to that level cleanly.
     */
    fun pushHierarchyModalNode(
        stack: List<HierarchyAnalyticsNode>,
        node: HierarchyAnalyticsNode
    ): List<HierarchyAnalyticsNode> {
        val existingIdx = stack.indexOfFirst { it.id == node.id }
        if (existingIdx >= 0) {
            return stack.subList(0, existingIdx) + node
        }
        return stack + node
    }

    /** Pops the top modal level, returning an empty list when dismissing the root modal. */
    fun popHierarchyModalNode(
        stack: List<HierarchyAnalyticsNode>
    ): List<HierarchyAnalyticsNode> = if (stack.size <= 1) emptyList() else stack.dropLast(1)

    /**
     * Reconciles an open modal stack against a refreshed [LazyHierarchyIndex] so live edits
     * (pins, category overrides, reviews) update immediately without losing modal position.
     */
    fun reconcileHierarchyModalStack(
        stack: List<HierarchyAnalyticsNode>,
        index: LazyHierarchyIndex
    ): List<HierarchyAnalyticsNode> {
        if (stack.isEmpty()) return emptyList()
        val updated = ArrayList<HierarchyAnalyticsNode>(stack.size)
        for (node in stack) {
            val fresh = materializeHierarchyNode(index, node.id) ?: break
            updated.add(fresh)
        }
        return updated
    }

    private fun materializeHierarchyNode(
        index: LazyHierarchyIndex,
        nodeId: String
    ): HierarchyAnalyticsNode? {
        val entry = index.entriesById[nodeId] ?: return null
        var totalCards = 0
        var newCards = 0
        var learningCards = 0
        var reviewCards = 0
        var attemptedCards = 0
        var learnedCards = 0
        var eligibleCards = 0
        var masteryScoreSum = 0.0
        var retentionSum = 0.0
        var retentionCount = 0
        var totalReviews = 0
        var failedAttempts = 0
        var recentReviews = 0
        var recentPassed = 0
        var earlierReviews = 0
        var earlierPassed = 0
        var strengths = 0
        var weaknesses = 0

        entry.expandedDeckIds.forEach { did ->
            val r = index.deckRollups[did] ?: return@forEach
            totalCards += r.totalCards
            newCards += r.newCards
            learningCards += r.learningCards
            reviewCards += r.reviewCards
            attemptedCards += r.attemptedCards
            learnedCards += r.learnedCards
            eligibleCards += r.eligibleCards
            masteryScoreSum += r.masteryScoreSum
            retentionSum += r.retentionSum
            retentionCount += r.retentionCount
            totalReviews += r.totalReviews
            failedAttempts += r.failedAttempts
            recentReviews += r.recentReviews
            recentPassed += r.recentPassed
            earlierReviews += r.earlierReviews
            earlierPassed += r.earlierPassed
            if (r.isStrong) strengths++
            if (r.isWeak) weaknesses++
        }

        val coveragePercent = if (totalCards > 0) {
            ((attemptedCards.toDouble() / totalCards.toDouble()) * 100.0).roundToInt().coerceIn(0, 100)
        } else 0
        val reviewProgressPercent = if (eligibleCards > 0) {
            ((learnedCards.toDouble() / eligibleCards.toDouble()) * 100.0).roundToInt().coerceIn(0, 100)
        } else coveragePercent
        val accuracyPercent = if (totalReviews > 0) {
            (((totalReviews - failedAttempts).toDouble() / totalReviews.toDouble()) * 100.0).roundToInt().coerceIn(0, 100)
        } else 0
        val masteryPercent = if (totalCards > 0) {
            ((masteryScoreSum / totalCards.toDouble()) * 100.0).roundToInt().coerceIn(0, 100)
        } else 0
        val retentionPercent = if (retentionCount > 0) {
            ((retentionSum / retentionCount.toDouble()) * 100.0).roundToInt().coerceIn(0, 100)
        } else if (totalReviews > 0) {
            accuracyPercent
        } else {
            masteryPercent
        }
        val improvementDelta = if (recentReviews > 0 && earlierReviews > 0) {
            val recentAcc = (recentPassed.toDouble() / recentReviews.toDouble()) * 100.0
            val earlierAcc = (earlierPassed.toDouble() / earlierReviews.toDouble()) * 100.0
            (recentAcc - earlierAcc).roundToInt()
        } else 0

        return HierarchyAnalyticsNode(
            id = entry.id,
            level = entry.level,
            name = entry.name,
            parentId = entry.parentId,
            deckIds = entry.expandedDeckIds,
            primaryDeckId = entry.primaryDeckId ?: entry.directDeckIds.firstOrNull(),
            categoryId = entry.categoryId,
            isPinned = entry.isPinned,
            totalCards = totalCards,
            newCards = newCards,
            learningCards = learningCards,
            reviewCards = reviewCards,
            learnedCards = learnedCards,
            attemptedCards = attemptedCards,
            reviewProgressPercent = reviewProgressPercent,
            masteryPercent = masteryPercent,
            accuracyPercent = accuracyPercent,
            retentionPercent = retentionPercent,
            coveragePercent = coveragePercent,
            totalReviews = totalReviews,
            improvementDelta = improvementDelta,
            strengthsCount = strengths,
            weaknessesCount = weaknesses,
            children = emptyList(),
            childCount = entry.childIds.size
        )
    }

    private fun buildLazyHierarchyIndex(
        decks: List<DeckEntity>,
        categories: List<CategoryEntity>,
        cardsByDeck: Map<String, List<CardEntity>>,
        historyByDeck: Map<String, List<ReviewHistoryEntity>>,
        historyByCard: Map<String, List<ReviewHistoryEntity>>,
        metadata: HierarchicalCategorizationMetadataDto,
        deckSummariesById: Map<String, DeckAnalyticsSummary>,
        nowMs: Long
    ): LazyHierarchyIndex {
        val activeDecks = decks.filter { it.deletedAt == null }
        val activeCategories = categories.filter { it.deletedAt == null }
        if (activeDecks.isEmpty() && activeCategories.isEmpty()) return LazyHierarchyIndex()
        val decksById = activeDecks.associateBy { it.id }
        val categoriesById = activeCategories.associateBy { it.id }
        val categoryByLevelAndName = LinkedHashMap<String, CategoryEntity>()
        activeCategories.forEach { cat ->
            val key = "${cat.level.name}::${cat.name.trim().lowercase()}"
            if (key !in categoryByLevelAndName) categoryByLevelAndName[key] = cat
        }

        // 1. Precompute deck descendants ONCE in O(D)
        val childrenByParentDeck = activeDecks.groupBy { it.parentDeckId }
        val descendantsMemo = HashMap<String, Set<String>>(activeDecks.size)
        fun collectDescendantsFast(deckId: String, visiting: MutableSet<String>): Set<String> {
            descendantsMemo[deckId]?.let { return it }
            if (!visiting.add(deckId)) return setOf(deckId)
            val result = LinkedHashSet<String>()
            result.add(deckId)
            childrenByParentDeck[deckId]?.forEach { child ->
                result.addAll(collectDescendantsFast(child.id, visiting))
            }
            visiting.remove(deckId)
            descendantsMemo[deckId] = result
            return result
        }
        activeDecks.forEach { collectDescendantsFast(it.id, HashSet()) }

        // 2. Single O(C + H) pass to compute additive per-deck rollups
        val recentCutoffMs = nowMs - 7L * 86_400_000L
        val ln31 = kotlin.math.ln(31.0)
        val deckRollups = HashMap<String, DeckNumericRollup>(activeDecks.size)

        activeDecks.forEach { deck ->
            val dCards = cardsByDeck[deck.id].orEmpty().filter { it.deletedAt == null }
            val dHist = historyByDeck[deck.id].orEmpty().filter { it.deletedAt == null }
            var newCount = 0
            var learningCount = 0
            var reviewCount = 0
            var attempted = 0
            var learned = 0
            var eligible = 0
            var masterySum = 0.0
            var retSum = 0.0
            var retCount = 0

            dCards.forEach { c ->
                when (c.status) {
                    CardStatus.NEW -> newCount++
                    CardStatus.REVIEW -> reviewCount++
                    CardStatus.LEARNING, CardStatus.RELEARNING -> learningCount++
                }
                val cHist = historyByCard[c.id].orEmpty()
                if (isCardAttempted(c, cHist)) attempted++
                if (!(c.reviewCount == 0 && c.status == CardStatus.NEW)) {
                    eligible++
                    if (classifyCardBucket(c, cHist) == CardMasteryBucket.LEARNED) {
                        learned++
                    }
                    val statusWeight = when (c.status) {
                        CardStatus.REVIEW -> 0.55
                        CardStatus.LEARNING -> 0.25
                        CardStatus.RELEARNING -> 0.20
                        CardStatus.NEW -> 0.0
                    }
                    val stabilityWeight = (kotlin.math.ln(1.0 + c.stability.coerceAtLeast(0.0)) / ln31).coerceIn(0.0, 1.0) * 0.30
                    val difficultyEase = ((10.0 - c.difficulty.coerceIn(1.0, 10.0)) / 9.0).coerceIn(0.0, 1.0) * 0.15
                    val lapsePenalty = (c.lapses * 0.06).coerceAtMost(0.28)
                    masterySum += (statusWeight + stabilityWeight + difficultyEase - lapsePenalty).coerceIn(0.05, 1.0)
                }
                if (c.reviewCount > 0 && c.stability > 0.0 && c.lastReviewedAt != null) {
                    val elapsedDays = ((nowMs - c.lastReviewedAt).coerceAtLeast(0L)).toDouble() / 86_400_000.0
                    retSum += FsrsScheduler.forgettingCurve(elapsedDays, c.stability.coerceAtLeast(0.1)).coerceIn(0.0, 1.0)
                    retCount++
                }
            }

            var failed = 0
            var recentTotal = 0
            var recentPass = 0
            var earlierTotal = 0
            var earlierPass = 0
            dHist.forEach { h ->
                val passed = h.rating != ReviewRating.AGAIN
                if (!passed) failed++
                if (h.reviewedAt >= recentCutoffMs) {
                    recentTotal++
                    if (passed) recentPass++
                } else {
                    earlierTotal++
                    if (passed) earlierPass++
                }
            }

            val summary = deckSummariesById[deck.id]
            val isStrong = summary != null && !summary.hasInsufficientData && (
                summary.category == DeckPerformanceCategory.PERFORMING_WELL ||
                    summary.category == DeckPerformanceCategory.HIGH_REP_SOLID
                )
            val isWeak = summary != null && !summary.hasInsufficientData &&
                summary.category == DeckPerformanceCategory.NEEDS_ATTENTION

            deckRollups[deck.id] = DeckNumericRollup(
                deckId = deck.id,
                totalCards = dCards.size,
                newCards = newCount,
                learningCards = learningCount,
                reviewCards = reviewCount,
                attemptedCards = attempted,
                learnedCards = learned,
                eligibleCards = eligible,
                masteryScoreSum = masterySum,
                retentionSum = retSum,
                retentionCount = retCount,
                totalReviews = dHist.size,
                failedAttempts = failed,
                recentReviews = recentTotal,
                recentPassed = recentPass,
                earlierReviews = earlierTotal,
                earlierPassed = earlierPass,
                isStrong = isStrong,
                isWeak = isWeak
            )
        }

        // 3. Build lightweight hierarchy structure graph
        // Strict hierarchy invariant for Categorical Learning Progress:
        //   Program -> Course -> Major Topic -> Subtopic -> Specific Learning Area -> Decks
        // ONLY HierarchyLevel.PROGRAM nodes may appear in rootIds at the top level.
        data class MutableNode(
            val id: String,
            val level: HierarchyLevel,
            val name: String,
            var parentId: String? = null,
            val deckIds: LinkedHashSet<String> = LinkedHashSet(),
            var primaryDeckId: String? = null,
            val childIds: LinkedHashSet<String> = LinkedHashSet()
        )

        val nodesById = LinkedHashMap<String, MutableNode>()
        // Canonical lookup: (parentId, level, normalizedName) -> nodeId to prevent duplicate nodes
        val nodeIdByParentLevelName = HashMap<String, String>()
        // Secondary lookup: (level, normalizedName) -> list of nodeIds (used to merge orphaned topics under their existing course/program)
        val nodeIdsByLevelName = HashMap<String, LinkedHashSet<String>>()

        fun canonicalKey(parentId: String?, level: HierarchyLevel, name: String): String =
            "${parentId ?: "ROOT"}::${level.name}::${name.trim().lowercase()}"

        fun levelNameKey(level: HierarchyLevel, name: String): String =
            "${level.name}::${name.trim().lowercase()}"

        fun registerNode(
            preferredId: String,
            level: HierarchyLevel,
            rawName: String,
            parentId: String?
        ): MutableNode {
            val cleanName = rawName.trim()
            val cKey = canonicalKey(parentId, level, cleanName)
            nodeIdByParentLevelName[cKey]?.let { existingId ->
                nodesById[existingId]?.let { return it }
            }
            val existingById = nodesById[preferredId]
            if (existingById != null && existingById.level == level) {
                if (existingById.parentId == null && parentId != null && parentId != existingById.id) {
                    existingById.parentId = parentId
                    nodesById[parentId]?.childIds?.add(existingById.id)
                    nodeIdByParentLevelName[cKey] = existingById.id
                }
                return existingById
            }
            val finalId = if (preferredId !in nodesById) {
                preferredId
            } else {
                HierarchyCategorizer.slugId(level, "${parentId ?: "root"}:$cleanName")
            }
            val created = MutableNode(
                id = finalId,
                level = level,
                name = cleanName,
                parentId = parentId
            )
            nodesById[finalId] = created
            nodeIdByParentLevelName[cKey] = finalId
            nodeIdsByLevelName.getOrPut(levelNameKey(level, cleanName)) { LinkedHashSet() }.add(finalId)
            if (parentId != null && parentId != finalId) {
                nodesById[parentId]?.childIds?.add(finalId)
            }
            return created
        }

        // Helper: resolve CategoryEntity ancestor chain (Program -> Course -> Topic) for any categoryId
        fun resolveCategoryAncestors(startCatId: String?): Map<HierarchyLevel, CategoryEntity> {
            if (startCatId.isNullOrBlank()) return emptyMap()
            val result = LinkedHashMap<HierarchyLevel, CategoryEntity>()
            var cur = categoriesById[startCatId]
            val seen = HashSet<String>()
            while (cur != null && seen.add(cur.id)) {
                val mappedLevel = when (cur.level) {
                    CategoryLevel.PROGRAM -> HierarchyLevel.PROGRAM
                    CategoryLevel.COURSE -> HierarchyLevel.COURSE
                    CategoryLevel.TOPIC -> HierarchyLevel.MAJOR_TOPIC
                    CategoryLevel.GENERAL -> null
                }
                if (mappedLevel != null && mappedLevel !in result) {
                    result[mappedLevel] = cur
                }
                cur = cur.parentCategoryId?.let { categoriesById[it] }
            }
            return result
        }

        // Pass 1: Insert all decks that have a complete or resolvable Program ancestor first
        // so that canonical Program -> Course -> Major Topic paths are established before orphan reconciliation.
        data class ResolvedDeckChain(
            val deck: DeckEntity,
            val assignedLevel: HierarchyLevel,
            val chain: List<Pair<HierarchyLevel, HierarchyNodeRefDto>>
        )

        val resolvedDecksWithProgram = ArrayList<ResolvedDeckChain>(activeDecks.size)
        val resolvedDecksWithoutProgram = ArrayList<ResolvedDeckChain>()

        activeDecks.forEach { deck ->
            val rec: DeckCategorizationRecordDto = metadata.records[deck.id] ?: return@forEach
            val assignedLevel = HierarchyCategorizer.getAssignedLevel(rec) ?: return@forEach

            val mergedHierarchy = LinkedHashMap<HierarchyLevel, HierarchyNodeRefDto>()
            HierarchyLevel.ORDERED.forEach { lvl ->
                rec.hierarchy[lvl.key]?.takeIf { it.name.isNotBlank() }?.let { ref ->
                    mergedHierarchy[lvl] = ref
                }
            }

            // Backfill missing Program/Course/Topic ancestors from deck category columns & CategoryEntity parent chain
            val candidateCatIds = listOfNotNull(
                deck.topicCategoryId,
                deck.courseCategoryId,
                deck.programCategoryId,
                deck.categoryId
            )
            candidateCatIds.forEach { cid ->
                resolveCategoryAncestors(cid).forEach { (lvl, catEntity) ->
                    if (lvl !in mergedHierarchy && catEntity.name.isNotBlank()) {
                        mergedHierarchy[lvl] = HierarchyNodeRefDto(
                            id = HierarchyCategorizer.slugId(lvl, catEntity.name),
                            name = catEntity.name.trim(),
                            level = lvl.key
                        )
                    }
                }
            }

            // If a COURSE or MAJOR_TOPIC is present in mergedHierarchy without a PROGRAM, try matching by CategoryEntity name
            if (HierarchyLevel.PROGRAM !in mergedHierarchy) {
                val topicName = mergedHierarchy[HierarchyLevel.MAJOR_TOPIC]?.name?.trim()?.lowercase()
                val courseName = mergedHierarchy[HierarchyLevel.COURSE]?.name?.trim()?.lowercase()
                val matchedCourse = courseName?.let { categoryByLevelAndName["${CategoryLevel.COURSE.name}::$it"] }
                val matchedTopic = topicName?.let { categoryByLevelAndName["${CategoryLevel.TOPIC.name}::$it"] }
                val inferredAncestors = resolveCategoryAncestors(matchedCourse?.id ?: matchedTopic?.id)
                inferredAncestors.forEach { (lvl, catEntity) ->
                    if (lvl !in mergedHierarchy && catEntity.name.isNotBlank()) {
                        mergedHierarchy[lvl] = HierarchyNodeRefDto(
                            id = HierarchyCategorizer.slugId(lvl, catEntity.name),
                            name = catEntity.name.trim(),
                            level = lvl.key
                        )
                    }
                }
            }

            val orderedChain = HierarchyLevel.ORDERED.mapNotNull { lvl ->
                mergedHierarchy[lvl]?.let { lvl to it }
            }
            if (orderedChain.isEmpty()) return@forEach

            val item = ResolvedDeckChain(deck, assignedLevel, orderedChain)
            if (HierarchyLevel.PROGRAM in mergedHierarchy) {
                resolvedDecksWithProgram.add(item)
            } else {
                resolvedDecksWithoutProgram.add(item)
            }
        }

        fun attachDeckChain(item: ResolvedDeckChain) {
            var prevNodeId: String? = null
            item.chain.forEach { (lvl, ref) ->
                // If this is a non-Program node with no parent yet, check if an identical node
                // already exists nested under a Program/Course so we never duplicate it as an orphan.
                val resolvedNode = if (prevNodeId == null && lvl != HierarchyLevel.PROGRAM) {
                    val existingNestedId = nodeIdsByLevelName[levelNameKey(lvl, ref.name)]
                        ?.firstOrNull { candidateId -> nodesById[candidateId]?.parentId != null }
                    if (existingNestedId != null) {
                        nodesById[existingNestedId]!!
                    } else {
                        registerNode(
                            preferredId = ref.id.ifBlank { HierarchyCategorizer.slugId(lvl, ref.name) },
                            level = lvl,
                            rawName = ref.name,
                            parentId = null
                        )
                    }
                } else {
                    registerNode(
                        preferredId = ref.id.ifBlank { HierarchyCategorizer.slugId(lvl, ref.name) },
                        level = lvl,
                        rawName = ref.name,
                        parentId = prevNodeId
                    )
                }
                resolvedNode.deckIds.add(item.deck.id)
                if (lvl == item.assignedLevel && resolvedNode.primaryDeckId == null) {
                    resolvedNode.primaryDeckId = item.deck.id
                }
                prevNodeId = resolvedNode.id
            }
        }

        resolvedDecksWithProgram.forEach(::attachDeckChain)
        resolvedDecksWithoutProgram.forEach(::attachDeckChain)

        // Include active categories (including user-created categories with 0 decks yet)
        // strictly preserving their Program -> Course -> Major Topic parent chain.
        fun catDepth(c: CategoryEntity): Int {
            var d = 0
            var cur = c.parentCategoryId
            val seen = HashSet<String>().apply { add(c.id) }
            while (cur != null && cur in categoriesById && seen.add(cur)) {
                d += 1
                cur = categoriesById[cur]?.parentCategoryId
            }
            return d
        }
        val categoryNodeIdByCatId = HashMap<String, String>()
        activeCategories.sortedBy { catDepth(it) }.forEach { cat ->
            val cleanName = cat.name.trim()
            if (cleanName.isBlank()) return@forEach
            val depth = catDepth(cat)
            val catLevel = when (cat.level) {
                CategoryLevel.PROGRAM -> HierarchyLevel.PROGRAM
                CategoryLevel.COURSE -> HierarchyLevel.COURSE
                CategoryLevel.TOPIC -> HierarchyLevel.MAJOR_TOPIC
                CategoryLevel.GENERAL -> when (depth) {
                    0 -> HierarchyLevel.PROGRAM
                    1 -> HierarchyLevel.COURSE
                    2 -> HierarchyLevel.MAJOR_TOPIC
                    3 -> HierarchyLevel.SUBTOPIC
                    else -> HierarchyLevel.SPECIFIC_LEARNING_AREA
                }
            }
            val parentNodeId = cat.parentCategoryId?.let { categoryNodeIdByCatId[it] }
            // Skip orphan auto-generated non-Program categories so they never leak to top level
            if (cat.id.startsWith("auto-cat") && catLevel != HierarchyLevel.PROGRAM && parentNodeId == null) {
                val existingNested = nodeIdsByLevelName[levelNameKey(catLevel, cleanName)]
                    ?.firstOrNull { nodesById[it]?.parentId != null }
                if (existingNested != null) {
                    categoryNodeIdByCatId[cat.id] = existingNested
                }
                return@forEach
            }
            val existingMatch = nodesById[nodeIdByParentLevelName[canonicalKey(parentNodeId, catLevel, cleanName)]]
                ?: if (parentNodeId == null && catLevel != HierarchyLevel.PROGRAM) {
                    nodeIdsByLevelName[levelNameKey(catLevel, cleanName)]
                        ?.firstOrNull { nodesById[it]?.parentId != null }
                        ?.let { nodesById[it] }
                } else {
                    null
                }
            if (existingMatch != null) {
                categoryNodeIdByCatId[cat.id] = existingMatch.id
                return@forEach
            }
            val created = registerNode(
                preferredId = "cat:${cat.id}",
                level = catLevel,
                rawName = cleanName,
                parentId = parentNodeId
            )
            categoryNodeIdByCatId[cat.id] = created.id
        }

        val expandedMemo = HashMap<String, Set<String>>(nodesById.size)
        fun resolveExpandedDeckIds(nodeId: String, visiting: MutableSet<String>): Set<String> {
            expandedMemo[nodeId]?.let { return it }
            val raw = nodesById[nodeId] ?: return emptySet()
            if (!visiting.add(nodeId)) return emptySet()
            val out = LinkedHashSet<String>()
            raw.deckIds.forEach { did ->
                out.addAll(descendantsMemo[did] ?: setOf(did))
            }
            raw.childIds.forEach { cid ->
                out.addAll(resolveExpandedDeckIds(cid, visiting))
            }
            visiting.remove(nodeId)
            expandedMemo[nodeId] = out
            return out
        }

        val entriesById = LinkedHashMap<String, HierarchyIndexEntry>(nodesById.size)
        nodesById.keys.forEach { nodeId ->
            val raw = nodesById[nodeId] ?: return@forEach
            val expanded = resolveExpandedDeckIds(nodeId, HashSet())
            val totalCardsHint = expanded.sumOf { deckRollups[it]?.totalCards ?: 0 }
            val resolvedPrimaryDeckId = raw.primaryDeckId ?: raw.deckIds.firstOrNull()
            val explicitCatId = when {
                raw.id.startsWith("cat:") -> raw.id.removePrefix("cat:")
                raw.id.startsWith("category:") -> raw.id.removePrefix("category:")
                else -> null
            }
            val expectedCatLevel = when (raw.level) {
                HierarchyLevel.PROGRAM -> CategoryLevel.PROGRAM
                HierarchyLevel.COURSE -> CategoryLevel.COURSE
                HierarchyLevel.MAJOR_TOPIC -> CategoryLevel.TOPIC
                else -> null
            }
            val matchedCategory = explicitCatId?.let { categoriesById[it] }
                ?: expectedCatLevel?.let { categoryByLevelAndName["${it.name}::${raw.name.trim().lowercase()}"] }
            val isPinned = (resolvedPrimaryDeckId != null && decksById[resolvedPrimaryDeckId]?.isPinned == true) ||
                (matchedCategory?.isPinned == true)
            entriesById[nodeId] = HierarchyIndexEntry(
                id = raw.id,
                level = raw.level,
                name = raw.name,
                parentId = raw.parentId,
                primaryDeckId = resolvedPrimaryDeckId,
                categoryId = matchedCategory?.id ?: explicitCatId,
                isPinned = isPinned,
                directDeckIds = raw.deckIds.toSet(),
                expandedDeckIds = expanded,
                childIds = raw.childIds.toList(),
                totalCardsHint = totalCardsHint
            )
        }

        // Sort child IDs deterministically: pinned first, then total cards descending, then name
        val sortedEntries = LinkedHashMap<String, HierarchyIndexEntry>(entriesById.size)
        entriesById.forEach { (id, entry) ->
            val sortedChildIds = entry.childIds.sortedWith(
                compareByDescending<String> { entriesById[it]?.isPinned == true }
                    .thenByDescending { entriesById[it]?.totalCardsHint ?: 0 }
                    .thenBy { entriesById[it]?.name?.lowercase() ?: "" }
            )
            sortedEntries[id] = entry.copy(childIds = sortedChildIds)
        }

        // STRICT INVARIANT: Only HierarchyLevel.PROGRAM nodes appear at the top level of
        // Categorical Learning Progress. Courses and Major Topics stay strictly nested underneath.
        val rootIds = sortedEntries.values
            .filter { it.level == HierarchyLevel.PROGRAM && (it.parentId == null || it.parentId !in sortedEntries) }
            .sortedWith(
                compareByDescending<HierarchyIndexEntry> { it.isPinned }
                    .thenByDescending { it.totalCardsHint }
                    .thenBy { it.name.lowercase() }
            )
            .map { it.id }

        return LazyHierarchyIndex(
            entriesById = sortedEntries,
            deckRollups = deckRollups,
            rootIds = rootIds
        )
    }

    private fun buildDeckSummary(
        deck: DeckEntity,
        allDecks: List<DeckEntity>,
        cardsByDeck: Map<String, List<CardEntity>>,
        historyByDeck: Map<String, List<ReviewHistoryEntity>>,
        historyByCard: Map<String, List<ReviewHistoryEntity>>,
        includeDescendants: Boolean,
        nowMs: Long = System.currentTimeMillis()
    ): DeckAnalyticsSummary {
        val scopeIds = if (includeDescendants) {
            DeckOrganizer.collectDescendantDeckIds(deck.id, allDecks)
        } else {
            listOf(deck.id)
        }
        val seenCardIds = HashSet<String>()
        val scopedCards = ArrayList<CardEntity>()
        val scopedHistory = ArrayList<ReviewHistoryEntity>()
        for (did in scopeIds) {
            cardsByDeck[did]?.forEach { c ->
                if (seenCardIds.add(c.id)) scopedCards.add(c)
            }
            historyByDeck[did]?.let { scopedHistory.addAll(it) }
        }
        scopedHistory.sortBy { it.reviewedAt }

        val totalReviews = scopedHistory.size
        val failedAttempts = scopedHistory.count { it.rating == ReviewRating.AGAIN }
        val accuracyPercent = if (totalReviews > 0) {
            (((totalReviews - failedAttempts).toDouble() / totalReviews.toDouble()) * 100.0).roundToInt()
        } else 0

        val reviewedCards = scopedCards.filter { it.reviewCount > 0 }
        val avgDifficulty = if (reviewedCards.isNotEmpty()) {
            reviewedCards.map { it.difficulty }.average()
        } else if (scopedHistory.isNotEmpty()) {
            scopedHistory.map { it.difficultyAfter }.average()
        } else 5.0

        val trend = buildPerformanceTrend(scopedHistory)

        val availableCards = scopedCards.size
        val attemptedCards = scopedCards.count { card ->
            isCardAttempted(card, historyByCard[card.id].orEmpty())
        }
        val unstudiedCards = (availableCards - attemptedCards).coerceAtLeast(0)
        val coveragePercent = if (availableCards > 0) {
            ((attemptedCards.toDouble() / availableCards.toDouble()) * 100.0).roundToInt().coerceIn(0, 100)
        } else 0
        val cramActivityCount = scopedCards.sumOf { card ->
            card.cramReviewCount.coerceAtLeast(if (card.lastCramStudiedAt != null) 1 else 0)
        }
        val totalActivityCount = totalReviews + cramActivityCount
        val hasInsufficientData = totalReviews < MIN_REVIEWS_FOR_PERFORMANCE

        val failRate = if (totalReviews > 0) failedAttempts.toDouble() / totalReviews.toDouble() else 0.0
        val category = when {
            attemptedCards == 0 && totalActivityCount == 0 ->
                DeckPerformanceCategory.UNSTUDIED
            hasInsufficientData ->
                DeckPerformanceCategory.INSUFFICIENT_DATA
            failRate >= 0.25 || (avgDifficulty >= 5.8 && failRate >= 0.12) ->
                DeckPerformanceCategory.NEEDS_ATTENTION
            totalReviews >= 15 && accuracyPercent >= 80 && avgDifficulty < 5.5 ->
                DeckPerformanceCategory.HIGH_REP_SOLID
            accuracyPercent >= 80 && avgDifficulty < 5.5 ->
                DeckPerformanceCategory.PERFORMING_WELL
            else ->
                DeckPerformanceCategory.MODERATE
        }

        var learnedCount = 0
        var difficultCount = 0
        var newCount = 0
        var needsReviewCount = 0
        scopedCards.forEach { card ->
            if (card.reviewCount == 0 && card.status == CardStatus.NEW) {
                newCount++
            } else {
                when (classifyCardBucket(card, historyByCard[card.id].orEmpty())) {
                    CardMasteryBucket.LEARNED -> learnedCount++
                    CardMasteryBucket.DIFFICULT -> difficultCount++
                    CardMasteryBucket.NEEDS_REVIEW -> needsReviewCount++
                }
            }
        }
        val eligible = (scopedCards.size - newCount).coerceAtLeast(0)
        val learnedPct = if (eligible > 0) {
            ((learnedCount.toDouble() / eligible.toDouble()) * 100.0).roundToInt().coerceIn(0, 100)
        } else 0

        val masteryPercent = computeMasteryPercent(scopedCards)
        val retentionPercent = computeRetentionPercent(
            cards = scopedCards,
            nowMs = nowMs,
            fallbackPercent = if (totalReviews > 0) accuracyPercent else masteryPercent
        )

        return DeckAnalyticsSummary(
            deck = deck,
            pathLabel = DeckOrganizer.buildDeckPathLabel(deck.id, allDecks),
            totalReviews = totalReviews,
            failedAttempts = failedAttempts,
            accuracyPercent = accuracyPercent,
            avgFsrsDifficulty = avgDifficulty,
            difficultyDelta = trend.difficultyDelta,
            accuracyTrendDelta = trend.accuracyDeltaPercent,
            cardCount = scopedCards.size,
            category = category,
            learnedCount = learnedCount,
            difficultCount = difficultCount,
            needsReviewCount = needsReviewCount,
            newCount = newCount,
            learnedPercent = learnedPct,
            availableCards = availableCards,
            attemptedCards = attemptedCards,
            unstudiedCards = unstudiedCards,
            coveragePercent = coveragePercent,
            cramActivityCount = cramActivityCount,
            totalActivityCount = totalActivityCount,
            activityPercent = 0,
            hasInsufficientData = hasInsufficientData,
            masteryPercent = masteryPercent,
            retentionPercent = retentionPercent
        )
    }

    private fun isCardAttempted(
        card: CardEntity,
        cardHistory: List<ReviewHistoryEntity>
    ): Boolean {
        return card.reviewCount > 0 ||
            card.status != CardStatus.NEW ||
            card.lastReviewedAt != null ||
            card.cramReviewCount > 0 ||
            card.lastCramStudiedAt != null ||
            card.cramDifficulty != CramDifficulty.NONE ||
            cardHistory.isNotEmpty()
    }

    private fun computeActivityPercent(activityCount: Int, maxGroupActivity: Int): Int {
        if (activityCount <= 0 || maxGroupActivity <= 0) return 0
        return ((activityCount.toDouble() / maxGroupActivity.toDouble()) * 100.0)
            .roundToInt()
            .coerceIn(1, 100)
    }

    fun buildDailyTrends(
        history: List<ReviewHistoryEntity>,
        days: Int = 14,
        today: LocalDate = LocalDate.now(),
        zoneId: ZoneId = ZoneId.systemDefault()
    ): List<DailyReviewTrend> {
        val startDate = today.minusDays((days - 1).toLong())
        val byDate = history
            .asSequence()
            .filter { it.deletedAt == null }
            .distinctBy { it.id }
            .groupBy { entry ->
                val stored = entry.reviewedLocalDate?.trim()
                if (!stored.isNullOrEmpty()) {
                    runCatching { LocalDate.parse(stored) }.getOrNull()
                } else {
                    null
                } ?: Instant.ofEpochMilli(entry.reviewedAt).atZone(zoneId).toLocalDate()
            }
        return (0 until days).map { offset ->
            val d = startDate.plusDays(offset.toLong())
            val entries = byDate[d].orEmpty()
            val again = entries.count { it.rating == ReviewRating.AGAIN }
            val correct = entries.size - again
            DailyReviewTrend(date = d, correctCount = correct, againCount = again)
        }
    }

    fun buildPerformanceTrend(history: List<ReviewHistoryEntity>): PerformanceTrendSummary {
        if (history.isEmpty()) {
            return PerformanceTrendSummary(
                totalReviews = 0,
                correctCount = 0,
                againCount = 0,
                accuracyPercent = 0,
                earlyAccuracyPercent = 0,
                recentAccuracyPercent = 0,
                accuracyDeltaPercent = 0,
                earlyAvgDifficulty = 5.0,
                recentAvgDifficulty = 5.0,
                difficultyDelta = 0.0
            )
        }

        val sorted = history.sortedBy { it.reviewedAt }
        val total = sorted.size
        val again = sorted.count { it.rating == ReviewRating.AGAIN }
        val correct = total - again
        val overallAcc = ((correct.toDouble() / total.toDouble()) * 100.0).roundToInt()

        val splitIdx = (total / 2).coerceAtLeast(1)
        val early = if (total >= 2) sorted.subList(0, splitIdx) else sorted
        val recent = if (total >= 2) sorted.subList(splitIdx, total) else sorted

        val earlyAcc = (((early.count { it.rating != ReviewRating.AGAIN }).toDouble() / early.size) * 100.0).roundToInt()
        val recentAcc = (((recent.count { it.rating != ReviewRating.AGAIN }).toDouble() / recent.size) * 100.0).roundToInt()
        val earlyDiff = early.map { it.difficultyAfter }.average()
        val recentDiff = recent.map { it.difficultyAfter }.average()

        return PerformanceTrendSummary(
            totalReviews = total,
            correctCount = correct,
            againCount = again,
            accuracyPercent = overallAcc,
            earlyAccuracyPercent = earlyAcc,
            recentAccuracyPercent = recentAcc,
            accuracyDeltaPercent = recentAcc - earlyAcc,
            earlyAvgDifficulty = earlyDiff,
            recentAvgDifficulty = recentDiff,
            difficultyDelta = recentDiff - earlyDiff
        )
    }

    private data class ScoredSubtopicCandidate(
        val item: ReviewRecommendation,
        val baseScore: Double,
        val isCriticallyUrgent: Boolean
    )

    private fun stableHash32(input: String): Long {
        var h = 2166136261L
        for (ch in input) {
            h = (h xor ch.code.toLong()) * 16777619L and 0xFFFFFFFFL
        }
        return h
    }

    private fun pruneRecommendationHistory(
        historyByDate: Map<String, List<String>>,
        todayKey: String,
        maxDays: Int = 7
    ): Map<String, List<String>> {
        val keptKeys = historyByDate.keys
            .filter { it <= todayKey }
            .sorted()
            .takeLast(maxDays)
        val out = LinkedHashMap<String, List<String>>(keptKeys.size)
        for (k in keptKeys) {
            historyByDate[k]?.let { out[k] = it }
        }
        return out
    }

    private fun evaluateSubtopicForRecommendation(
        deck: DeckEntity,
        deckCards: List<CardEntity>,
        deckHistoryRaw: List<ReviewHistoryEntity>,
        nowMs: Long,
        forceInclude: Boolean
    ): ScoredSubtopicCandidate? {
        if (deckCards.isEmpty()) return null
        val deckHistory = deckHistoryRaw.sortedBy { it.reviewedAt }
        val historyByCard = deckHistory.groupBy { it.cardId }
        val sevenDaysMs = 7L * 24L * 60L * 60L * 1000L

        var dueCards = 0
        var overdueCards = 0
        var reviewedCount = 0
        var difficultySum = 0.0
        var lowStabilityCount = 0
        var repeatedMistakeCount = 0
        var learnedCount = 0
        var difficultCount = 0

        deckCards.forEach { card ->
            val cardHist = historyByCard[card.id].orEmpty()
            val cardAgainCount = cardHist.count { it.rating == ReviewRating.AGAIN }
            val isDue = card.status == CardStatus.NEW || (card.dueAt != null && card.dueAt <= nowMs)
            val isOverdue = card.status != CardStatus.NEW && card.dueAt != null && card.dueAt <= nowMs
            if (isDue) dueCards++
            if (isOverdue) overdueCards++

            if (card.reviewCount > 0 || cardHist.isNotEmpty()) {
                reviewedCount++
                difficultySum += card.difficulty
                if (card.stability < 3.0) lowStabilityCount++
            }

            if (cardAgainCount >= 2 || card.lapses >= 2 || card.status == CardStatus.RELEARNING) {
                repeatedMistakeCount++
            }

            when (classifyCardBucket(card, cardHist)) {
                CardMasteryBucket.LEARNED -> learnedCount++
                CardMasteryBucket.DIFFICULT -> difficultCount++
                CardMasteryBucket.NEEDS_REVIEW -> Unit
            }
        }

        val totalReviews = deckHistory.size
        val failedAttempts = deckHistory.count { it.rating == ReviewRating.AGAIN }
        val failRate = if (totalReviews > 0) failedAttempts.toDouble() / totalReviews.toDouble() else 0.0
        val accuracyPercent = if (totalReviews > 0) {
            (((totalReviews - failedAttempts).toDouble() / totalReviews.toDouble()) * 100.0).roundToInt()
        } else 100
        val avgDifficulty = if (reviewedCount > 0) difficultySum / reviewedCount.toDouble() else 5.0

        val trend = buildPerformanceTrend(deckHistory)
        val decliningAccuracy = totalReviews >= 4 && trend.accuracyDeltaPercent <= -10
        val lastReviewedAt = deckHistory.maxOfOrNull { it.reviewedAt } ?: deck.lastStudiedAt
        val daysSinceReview = lastReviewedAt?.let { ((nowMs - it).coerceAtLeast(0L) / 86_400_000L).toInt() }
        val isStale = lastReviewedAt != null && (nowMs - lastReviewedAt) >= sevenDaysMs

        // Guard: avoid recommending subtopics already performing consistently well unless overdue
        val isConsistentlyStrong = totalReviews >= 4 &&
            accuracyPercent >= 85 &&
            avgDifficulty < 5.2 &&
            repeatedMistakeCount == 0 &&
            overdueCards == 0 &&
            !decliningAccuracy
        if (isConsistentlyStrong && !forceInclude) return null

        var score = 0.0
        val reasons = mutableListOf<String>()

        if (repeatedMistakeCount > 0) {
            score += (repeatedMistakeCount * 8.0 + failedAttempts * 1.2).coerceAtMost(32.0)
            reasons.add("$repeatedMistakeCount repeated mistake${if (repeatedMistakeCount == 1) "" else "s"}")
        }
        if (totalReviews > 0 && failRate >= 0.20) {
            score += failRate * 34.0 + (failedAttempts * 1.0).coerceAtMost(10.0)
            reasons.add("$accuracyPercent% accuracy")
        }
        if (overdueCards > 0) {
            score += (overdueCards * 3.5).coerceAtMost(26.0)
            reasons.add("$overdueCards overdue")
        } else if (dueCards > 0 && (totalReviews == 0 || failRate >= 0.12 || isStale)) {
            score += (dueCards * 1.1).coerceAtMost(9.0)
            reasons.add("$dueCards due")
        }
        if (reviewedCount > 0 && avgDifficulty >= 5.5 && (failRate >= 0.10 || repeatedMistakeCount > 0)) {
            score += ((avgDifficulty - 4.5) * 3.8).coerceAtMost(16.0)
            if (reasons.size < 3) {
                reasons.add("Difficulty ${String.format("%.1f", avgDifficulty)}")
            }
        }
        if (decliningAccuracy) {
            score += 12.0
            if (reasons.size < 3) {
                reasons.add("Accuracy ${trend.accuracyDeltaPercent}%")
            }
        }
        if (lowStabilityCount > 0 && !isConsistentlyStrong) {
            score += (lowStabilityCount * 1.5).coerceAtMost(10.0)
        }
        if (isStale && daysSinceReview != null && (overdueCards > 0 || avgDifficulty >= 5.2 || dueCards > 0)) {
            score += (daysSinceReview.toDouble() * 0.8).coerceAtMost(10.0)
            if (reasons.size < 3) {
                reasons.add("${daysSinceReview}d since review")
            }
        }

        if (!forceInclude && (score <= 0.5 || reasons.isEmpty())) return null

        val totalDeckCards = deckCards.size.coerceAtLeast(1)
        val learnedPct = ((learnedCount.toDouble() / totalDeckCards) * 100.0).roundToInt()
        val difficultPct = ((difficultCount.toDouble() / totalDeckCards) * 100.0).roundToInt()
        val cleanTitle = deck.title.trim()
        val isCriticallyUrgent = repeatedMistakeCount >= 2 || failRate >= 0.45 || overdueCards >= 5

        return ScoredSubtopicCandidate(
            baseScore = score,
            isCriticallyUrgent = isCriticallyUrgent,
            item = ReviewRecommendation(
                deck = deck,
                // Exact subtopic title only — never parent deck names or category navigation hierarchies
                pathLabel = cleanTitle,
                priorityScore = score,
                reason = if (reasons.isNotEmpty()) {
                    reasons.take(3).joinToString(" • ")
                } else if (overdueCards > 0) {
                    "$overdueCards overdue"
                } else {
                    "Scheduled review"
                },
                dueCount = dueCards,
                avgFsrsDifficulty = avgDifficulty,
                accuracyPercent = accuracyPercent,
                totalCards = deckCards.size,
                learnedCount = learnedCount,
                difficultCount = difficultCount,
                learnedPercent = learnedPct,
                difficultPercent = difficultPct,
                subtopicTitle = cleanTitle,
                overdueCount = overdueCards,
                repeatedMistakeCount = repeatedMistakeCount,
                failedAttempts = failedAttempts,
                totalReviews = totalReviews
            )
        )
    }

    fun buildDailyRecommendations(
        decks: List<DeckEntity>,
        cards: List<CardEntity>,
        history: List<ReviewHistoryEntity>,
        nowMs: Long = System.currentTimeMillis(),
        today: LocalDate = LocalDate.now(),
        categorizationMetadata: HierarchicalCategorizationMetadataDto? = null,
        cachedState: DailyRecommendationCacheDto? = null,
        maxRecommendations: Int = MAX_DAILY_RECOMMENDATIONS
    ): DailyRecommendationResult {
        val todayKey = today.toString()
        val activeDecks = decks.filter { it.deletedAt == null && !it.isArchived }
        val activeDecksById = activeDecks.associateBy { it.id }
        val cardsByDeck = cards.filter { it.deletedAt == null }.groupBy { it.deckId }
        val historyByDeck = history.filter { it.deletedAt == null }.groupBy { it.deckId }

        val childrenByParent = activeDecks.groupBy { it.parentDeckId }
        val subtreeHasCardsMemo = HashMap<String, Boolean>(activeDecks.size)
        fun hasCardsInSubtree(deckId: String, visiting: MutableSet<String>): Boolean {
            subtreeHasCardsMemo[deckId]?.let { return it }
            if (!visiting.add(deckId)) return false
            var result = cardsByDeck[deckId].orEmpty().isNotEmpty()
            if (!result) {
                for (child in childrenByParent[deckId].orEmpty()) {
                    if (hasCardsInSubtree(child.id, visiting)) {
                        result = true
                        break
                    }
                }
            }
            visiting.remove(deckId)
            subtreeHasCardsMemo[deckId] = result
            return result
        }
        val parentsWithCardBearingChildren = HashSet<String>()
        activeDecks.forEach { d ->
            if (childrenByParent[d.id].orEmpty().any { hasCardsInSubtree(it.id, HashSet()) }) {
                parentsWithCardBearingChildren.add(d.id)
            }
        }

        val decksWithDirectCards = activeDecks.filter { cardsByDeck[it.id].orEmpty().isNotEmpty() }
        val specificSubtopicDecks = decksWithDirectCards.filter { d ->
            if (d.id in parentsWithCardBearingChildren) return@filter false
            val rec = categorizationMetadata?.records?.get(d.id)
            val lvl = rec?.let { HierarchyCategorizer.getAssignedLevel(it) }
            if (lvl == HierarchyLevel.PROGRAM || lvl == HierarchyLevel.COURSE) return@filter false
            if (lvl == HierarchyLevel.SUBTOPIC || lvl == HierarchyLevel.SPECIFIC_LEARNING_AREA || lvl == HierarchyLevel.MAJOR_TOPIC) {
                return@filter true
            }
            !d.isMainDeck
        }
        val eligibleDecks = if (specificSubtopicDecks.isNotEmpty()) {
            specificSubtopicDecks
        } else {
            decksWithDirectCards.filter { it.id !in parentsWithCardBearingChildren }
        }
        val eligibleIdSet = eligibleDecks.mapTo(HashSet()) { it.id }

        // Fast path: reuse today's persisted daily recommendations so they remain stable all day without re-scoring
        if (cachedState != null && cachedState.dateKey == todayKey && cachedState.recommendedDeckIds.isNotEmpty()) {
            val validIds = cachedState.recommendedDeckIds.filter { it in eligibleIdSet }
            if (validIds.isNotEmpty()) {
                val hydrated = validIds.take(maxRecommendations).mapNotNull { deckId ->
                    val deck = activeDecksById[deckId] ?: return@mapNotNull null
                    evaluateSubtopicForRecommendation(
                        deck = deck,
                        deckCards = cardsByDeck[deckId].orEmpty(),
                        deckHistoryRaw = historyByDeck[deckId].orEmpty(),
                        nowMs = nowMs,
                        forceInclude = true
                    )?.item
                }
                if (hydrated.isNotEmpty()) {
                    val chosenIds = hydrated.map { it.deck.id }
                    val updatedHistory = pruneRecommendationHistory(
                        cachedState.historyByDate + (todayKey to chosenIds),
                        todayKey
                    )
                    return DailyRecommendationResult(
                        recommendations = hydrated,
                        cacheState = DailyRecommendationCacheDto(
                            dateKey = todayKey,
                            recommendedDeckIds = chosenIds,
                            historyByDate = updatedHistory
                        )
                    )
                }
            }
        }

        // Recalculate once per day using latest performance data + anti-repetition cooldown
        val candidates = eligibleDecks.mapNotNull { deck ->
            evaluateSubtopicForRecommendation(
                deck = deck,
                deckCards = cardsByDeck[deck.id].orEmpty(),
                deckHistoryRaw = historyByDeck[deck.id].orEmpty(),
                nowMs = nowMs,
                forceInclude = false
            )
        }

        val priorHistory = cachedState?.historyByDate.orEmpty()
        val priorDayKeys = priorHistory.keys
            .filter { it < todayKey }
            .sorted()
            .takeLast(3)
        val yesterdayKey = priorDayKeys.lastOrNull()
        val recentAppearances = HashMap<String, Int>()
        val shownMostRecently = HashSet<String>()
        priorDayKeys.forEach { dayKey ->
            priorHistory[dayKey].orEmpty().forEach { id ->
                recentAppearances[id] = (recentAppearances[id] ?: 0) + 1
                if (dayKey == yesterdayKey) shownMostRecently.add(id)
            }
        }

        val hasAlternativePool = candidates.size > maxRecommendations
        val ranked = candidates
            .map { cand ->
                val id = cand.item.deck.id
                val recentCount = recentAppearances[id] ?: 0
                val wasMostRecent = id in shownMostRecently
                val rotationFactor = if (hasAlternativePool && recentCount > 0) {
                    if (cand.isCriticallyUrgent) {
                        when {
                            recentCount >= 2 -> 0.72
                            wasMostRecent -> 0.86
                            else -> 0.94
                        }
                    } else {
                        if (wasMostRecent) 0.52 else (1.0 - recentCount * 0.22).coerceAtLeast(0.58)
                    }
                } else {
                    1.0
                }
                val hashUnit = (stableHash32("$todayKey::$id") % 1000L).toDouble() / 1000.0
                val tieNudge = 0.985 + hashUnit * 0.03
                val adjustedScore = cand.baseScore * rotationFactor * tieNudge
                adjustedScore to cand.item.copy(priorityScore = adjustedScore)
            }
            .sortedWith(
                compareByDescending<Pair<Double, ReviewRecommendation>> { it.first }
                    .thenBy { it.second.subtopicTitle.lowercase() }
            )
            .take(maxRecommendations)
            .map { it.second }

        val chosenIds = ranked.map { it.deck.id }
        val nextHistory = pruneRecommendationHistory(priorHistory + (todayKey to chosenIds), todayKey)
        return DailyRecommendationResult(
            recommendations = ranked,
            cacheState = DailyRecommendationCacheDto(
                dateKey = todayKey,
                recommendedDeckIds = chosenIds,
                historyByDate = nextHistory
            )
        )
    }

    fun buildRecommendations(
        decks: List<DeckEntity>,
        cards: List<CardEntity>,
        history: List<ReviewHistoryEntity>,
        nowMs: Long = System.currentTimeMillis()
    ): List<ReviewRecommendation> = buildDailyRecommendations(
        decks = decks,
        cards = cards,
        history = history,
        nowMs = nowMs
    ).recommendations

    private fun buildStudyAttentionGroups(
        hierarchyIndex: LazyHierarchyIndex,
        decks: List<DeckEntity>,
        cardsByDeck: Map<String, List<CardEntity>>,
        historyByDeck: Map<String, List<ReviewHistoryEntity>>,
        historyByCard: Map<String, List<ReviewHistoryEntity>>
    ): Pair<List<CourseAttentionItem>, List<MajorTopicAttentionItem>> {
        val activeDeckIds = decks.filter { it.deletedAt == null && !it.isArchived }.mapTo(HashSet()) { it.id }
        val courses = mutableListOf<CourseAttentionItem>()
        val majorTopics = mutableListOf<MajorTopicAttentionItem>()
        val seenCourseKeys = HashSet<String>()
        val seenTopicKeys = HashSet<String>()

        fun findAncestorName(entry: HierarchyIndexEntry, targetLevel: HierarchyLevel): String? {
            var curParentId = entry.parentId
            val visited = HashSet<String>()
            while (curParentId != null && visited.add(curParentId)) {
                val parent = hierarchyIndex.entriesById[curParentId] ?: break
                if (parent.level == targetLevel) return parent.name
                curParentId = parent.parentId
            }
            return null
        }

        fun countDifficultAndRepeated(deckIds: Set<String>): Pair<Int, Int> {
            var difficult = 0
            var repeated = 0
            deckIds.forEach { did ->
                cardsByDeck[did].orEmpty().forEach { card ->
                    if (card.deletedAt != null) return@forEach
                    val cHist = historyByCard[card.id].orEmpty()
                    val agains = cHist.count { it.rating == ReviewRating.AGAIN }
                    if (agains >= 2 || card.lapses >= 2 || card.status == CardStatus.RELEARNING) {
                        repeated++
                    }
                    if (classifyCardBucket(card, cHist) == CardMasteryBucket.DIFFICULT) {
                        difficult++
                    }
                }
            }
            return difficult to repeated
        }

        hierarchyIndex.entriesById.values.forEach { entry ->
            if (entry.level != HierarchyLevel.COURSE && entry.level != HierarchyLevel.MAJOR_TOPIC) return@forEach
            val node = materializeHierarchyNode(hierarchyIndex, entry.id) ?: return@forEach
            if (node.totalReviews < MIN_REVIEWS_FOR_PERFORMANCE) return@forEach

            var failedAttempts = 0
            entry.expandedDeckIds.forEach { did ->
                failedAttempts += hierarchyIndex.deckRollups[did]?.failedAttempts ?: 0
            }
            val failRate = if (node.totalReviews > 0) failedAttempts.toDouble() / node.totalReviews.toDouble() else 0.0
            val (difficultCards, repeatedMistakes) = countDifficultAndRepeated(entry.expandedDeckIds)
            val learnedPct = if (node.totalCards > 0) {
                ((node.learnedCards.toDouble() / node.totalCards.toDouble()) * 100.0).roundToInt().coerceIn(0, 100)
            } else 0
            val resolvedDeckId = node.primaryDeckId?.takeIf { it in activeDeckIds }
                ?: entry.directDeckIds.firstOrNull { it in activeDeckIds }
                ?: entry.expandedDeckIds.firstOrNull { it in activeDeckIds }

            if (entry.level == HierarchyLevel.COURSE) {
                val programName = findAncestorName(entry, HierarchyLevel.PROGRAM)
                val dedupeKey = "${entry.name.trim().lowercase()}::${programName?.lowercase().orEmpty()}"
                if (!seenCourseKeys.add(dedupeKey)) return@forEach

                val needsAttention = node.accuracyPercent < 78 ||
                    (node.masteryPercent < 45 && node.accuracyPercent < 85) ||
                    (failedAttempts >= 3 && failRate >= 0.22) ||
                    (difficultCards >= 2 && node.accuracyPercent < 85) ||
                    (node.improvementDelta <= -10 && node.accuracyPercent < 85)
                if (!needsAttention) return@forEach

                val severity = (100 - node.accuracyPercent) * 1.15 +
                    (100 - node.masteryPercent) * 0.65 +
                    (failedAttempts * 2.2).coerceAtMost(30.0) +
                    (difficultCards * 3.0).coerceAtMost(20.0) +
                    if (node.improvementDelta < 0) (abs(node.improvementDelta) * 0.5).coerceAtMost(15.0) else 0.0

                val reasonParts = mutableListOf("${node.accuracyPercent}% accuracy")
                if (failedAttempts > 0) reasonParts.add("$failedAttempts incorrect")
                if (difficultCards > 0) reasonParts.add("$difficultCards difficult")
                else reasonParts.add("$learnedPct% learned")

                courses.add(
                    CourseAttentionItem(
                        id = "course-attn:${entry.id}",
                        nodeId = entry.id,
                        deckId = resolvedDeckId,
                        courseTitle = entry.name,
                        programTitle = programName,
                        totalCards = node.totalCards,
                        learnedCards = node.learnedCards,
                        learnedPercent = learnedPct,
                        masteryPercent = node.masteryPercent,
                        accuracyPercent = node.accuracyPercent,
                        totalReviews = node.totalReviews,
                        failedAttempts = failedAttempts,
                        difficultCards = difficultCards,
                        improvementDelta = node.improvementDelta,
                        severityScore = severity,
                        reason = reasonParts.take(3).joinToString(" • ")
                    )
                )
            } else {
                val courseName = findAncestorName(entry, HierarchyLevel.COURSE)
                val dedupeKey = "${courseName?.lowercase().orEmpty()}::${entry.name.trim().lowercase()}"
                if (!seenTopicKeys.add(dedupeKey)) return@forEach

                val needsAttention = node.accuracyPercent < 78 ||
                    repeatedMistakes >= 1 ||
                    (difficultCards >= 1 && node.accuracyPercent < 85) ||
                    (failedAttempts >= 2 && failRate >= 0.20) ||
                    (node.improvementDelta <= -10 && node.accuracyPercent < 85)
                if (!needsAttention) return@forEach

                val severity = (100 - node.accuracyPercent) * 1.2 +
                    (repeatedMistakes * 8.0).coerceAtMost(32.0) +
                    (failedAttempts * 2.0).coerceAtMost(24.0) +
                    (100 - node.masteryPercent) * 0.5 +
                    if (node.improvementDelta < 0) (abs(node.improvementDelta) * 0.5).coerceAtMost(15.0) else 0.0

                val reasonParts = mutableListOf("${node.accuracyPercent}% accuracy")
                if (repeatedMistakes > 0) {
                    reasonParts.add("$repeatedMistakes recurring mistake${if (repeatedMistakes == 1) "" else "s"}")
                } else if (failedAttempts > 0) {
                    reasonParts.add("$failedAttempts incorrect")
                }
                reasonParts.add("${node.totalReviews} reviews")

                majorTopics.add(
                    MajorTopicAttentionItem(
                        id = "topic-attn:${entry.id}",
                        nodeId = entry.id,
                        deckId = resolvedDeckId,
                        majorTopicTitle = entry.name,
                        courseTitle = courseName,
                        totalCards = node.totalCards,
                        learnedCards = node.learnedCards,
                        learnedPercent = learnedPct,
                        masteryPercent = node.masteryPercent,
                        accuracyPercent = node.accuracyPercent,
                        totalReviews = node.totalReviews,
                        failedAttempts = failedAttempts,
                        repeatedMistakeCards = repeatedMistakes,
                        difficultCards = difficultCards,
                        improvementDelta = node.improvementDelta,
                        severityScore = severity,
                        reason = reasonParts.take(3).joinToString(" • ")
                    )
                )
            }
        }

        val sortedCourses = courses
            .sortedWith(
                compareByDescending<CourseAttentionItem> { it.severityScore }
                    .thenBy { it.accuracyPercent }
                    .thenBy { it.courseTitle.lowercase() }
            )
            .take(8)
        val sortedTopics = majorTopics
            .sortedWith(
                compareByDescending<MajorTopicAttentionItem> { it.severityScore }
                    .thenByDescending { it.repeatedMistakeCards }
                    .thenBy { it.majorTopicTitle.lowercase() }
            )
            .take(8)
        return sortedCourses to sortedTopics
    }

    fun classifyCardBucket(
        card: CardEntity,
        cardHistory: List<ReviewHistoryEntity>
    ): CardMasteryBucket {
        val againCount = cardHistory.count { it.rating == ReviewRating.AGAIN }
        return when {
            againCount >= 2 || (card.lapses >= 2 && card.difficulty >= 5.5) -> CardMasteryBucket.DIFFICULT
            card.reviewCount > 0 && card.status == CardStatus.REVIEW && (card.stability >= 3.0 || card.intervalDays >= 3.0) && againCount < 2 ->
                CardMasteryBucket.LEARNED
            else -> CardMasteryBucket.NEEDS_REVIEW
        }
    }

    fun buildCategoryProgress(
        categories: List<CategoryEntity>,
        decks: List<DeckEntity>,
        cards: List<CardEntity>,
        history: List<ReviewHistoryEntity>
    ): List<CategoryLearningProgress> {
        if (decks.isEmpty() || cards.isEmpty()) return emptyList()
        val decksById = decks.associateBy { it.id }
        val catById = categories.associateBy { it.id }
        val historyByCard = history.groupBy { it.cardId }

        data class EffectiveDeckCategoryInfo(
            val allCategoryIds: Set<String>,
            val courseCategoryId: String?,
            val topicCategoryId: String?,
            val legacyCategoryId: String?
        )

        fun effectiveCategoryInfo(deckId: String): EffectiveDeckCategoryInfo {
            val result = LinkedHashSet<String>()
            var cur: DeckEntity? = decksById[deckId]
            val visited = HashSet<String>()
            var inheritedLegacy: String? = null
            var inheritedProgram: String? = null
            var inheritedCourse: String? = null
            var inheritedTopic: String? = null
            while (cur != null && visited.add(cur.id)) {
                if (inheritedTopic == null && cur.topicCategoryId != null) inheritedTopic = cur.topicCategoryId
                if (inheritedCourse == null && cur.courseCategoryId != null) inheritedCourse = cur.courseCategoryId
                if (inheritedProgram == null && cur.programCategoryId != null) inheritedProgram = cur.programCategoryId
                if (inheritedLegacy == null && cur.categoryId != null) inheritedLegacy = cur.categoryId
                cur = cur.parentDeckId?.let { decksById[it] }
            }
            inheritedProgram?.let { result.add(it) }
            inheritedCourse?.let { result.add(it) }
            inheritedTopic?.let { result.add(it) }
            inheritedLegacy?.let { result.add(it) }
            // Also include parent categories if a child category links to a parent
            val queue = ArrayDeque(result)
            val seenCats = HashSet<String>(result)
            while (queue.isNotEmpty()) {
                val cid = queue.removeFirst()
                val parentId = catById[cid]?.parentCategoryId
                if (parentId != null && seenCats.add(parentId)) {
                    result.add(parentId)
                    queue.add(parentId)
                }
            }
            return EffectiveDeckCategoryInfo(
                allCategoryIds = result,
                courseCategoryId = inheritedCourse,
                topicCategoryId = inheritedTopic,
                legacyCategoryId = inheritedLegacy
            )
        }

        val cardsByCatId = LinkedHashMap<String, MutableList<CardEntity>>()
        val decksByCatId = LinkedHashMap<String, MutableSet<String>>()
        val courseIdsByTopicId = LinkedHashMap<String, MutableSet<String>>()
        val infoByDeckId = HashMap<String, EffectiveDeckCategoryInfo>(decks.size)

        decks.forEach { deck ->
            val info = effectiveCategoryInfo(deck.id)
            infoByDeckId[deck.id] = info
            info.allCategoryIds.forEach { catId ->
                decksByCatId.getOrPut(catId) { LinkedHashSet() }.add(deck.id)
            }
            val effectiveCourseId = info.courseCategoryId
            val candidateTopicId = info.topicCategoryId
                ?: info.legacyCategoryId?.takeIf { it != effectiveCourseId }
            if (effectiveCourseId != null && candidateTopicId != null && candidateTopicId != effectiveCourseId) {
                courseIdsByTopicId.getOrPut(candidateTopicId) { LinkedHashSet() }.add(effectiveCourseId)
            }
        }
        cards.forEach { card ->
            val info = infoByDeckId[card.deckId] ?: effectiveCategoryInfo(card.deckId)
            info.allCategoryIds.forEach { catId ->
                cardsByCatId.getOrPut(catId) { ArrayList() }.add(card)
            }
        }

        return cardsByCatId.entries.mapNotNull { (catId, rawCards) ->
            val catEntity = catById[catId] ?: return@mapNotNull null
            val catCards = rawCards.distinctBy { it.id }
            if (catCards.isEmpty()) return@mapNotNull null
            var learned = 0
            var difficult = 0
            var needsReview = 0
            var studied = 0
            catCards.forEach { card ->
                val cardHist = historyByCard[card.id].orEmpty()
                if (isCardAttempted(card, cardHist)) studied++
                when (classifyCardBucket(card, cardHist)) {
                    CardMasteryBucket.LEARNED -> learned++
                    CardMasteryBucket.DIFFICULT -> difficult++
                    CardMasteryBucket.NEEDS_REVIEW -> needsReview++
                }
            }
            val total = catCards.size
            val learnedPct = ((learned.toDouble() / total) * 100.0).roundToInt()
            val difficultPct = ((difficult.toDouble() / total) * 100.0).roundToInt()
            val needsReviewPct = (100 - learnedPct - difficultPct).coerceAtLeast(0)

            val resolvedDeckIds = decksByCatId[catId]?.toSet().orEmpty()
            val resolvedTopLevelDeckIds = resolvedDeckIds.filterTo(LinkedHashSet()) { did ->
                val deck = decksById[did]
                deck != null &&
                    deck.deletedAt == null &&
                    (deck.parentDeckId == null || deck.parentDeckId !in resolvedDeckIds)
            }
            val explicitParentCourse = catEntity.parentCategoryId?.takeIf {
                catById[it]?.level == CategoryLevel.COURSE
            }
            val isTopicOrLegacyChild = catEntity.level == CategoryLevel.TOPIC ||
                (catEntity.level == CategoryLevel.GENERAL && (explicitParentCourse != null || !courseIdsByTopicId[catId].isNullOrEmpty()))
            val resolvedCourseIds = if (isTopicOrLegacyChild) {
                when {
                    explicitParentCourse != null -> setOf(explicitParentCourse)
                    else -> courseIdsByTopicId[catId]
                        ?.filter { cid -> cid != catId && catById[cid]?.level == CategoryLevel.COURSE }
                        ?.toSet()
                        .orEmpty()
                }
            } else {
                emptySet()
            }

            CategoryLearningProgress(
                categoryId = catId,
                categoryName = catEntity.name,
                totalCards = total,
                learnedCards = learned,
                difficultCards = difficult,
                needsReviewCards = needsReview,
                learnedPercent = learnedPct,
                difficultPercent = difficultPct,
                needsReviewPercent = needsReviewPct,
                overallPercent = learnedPct,
                deckCount = resolvedDeckIds.size,
                level = catEntity.level,
                studiedCards = studied,
                parentCategoryId = catEntity.parentCategoryId,
                deckIds = resolvedDeckIds,
                courseCategoryIds = resolvedCourseIds,
                topLevelDeckIds = resolvedTopLevelDeckIds
            )
        }.sortedWith(compareBy<CategoryLearningProgress> {
            when (it.level) {
                CategoryLevel.PROGRAM -> 0
                CategoryLevel.COURSE -> 1
                CategoryLevel.TOPIC -> 2
                CategoryLevel.GENERAL -> 3
            }
        }.thenByDescending { it.totalCards })
    }

    /**
     * Sorts categorical learning progress strictly by actual calculated [CategoryLearningProgress.learnedPercent]
     * with deterministic tie-breakers (total cards descending, then name ascending).
     */
    fun sortCategoryProgress(
        items: List<CategoryLearningProgress>,
        sortOrder: ProgressSortOrder
    ): List<CategoryLearningProgress> {
        val comparator = when (sortOrder) {
            ProgressSortOrder.HIGHEST_FIRST ->
                compareByDescending<CategoryLearningProgress> { it.learnedPercent }
                    .thenByDescending { it.totalCards }
                    .thenBy { it.categoryName.lowercase() }
            ProgressSortOrder.LOWEST_FIRST ->
                compareBy<CategoryLearningProgress> { it.learnedPercent }
                    .thenByDescending { it.totalCards }
                    .thenBy { it.categoryName.lowercase() }
        }
        return items.sortedWith(comparator)
    }

    /**
     * Sorts deck summaries strictly by actual calculated [DeckAnalyticsSummary.learnedPercent]
     * with deterministic tie-breakers (card count descending, then title ascending).
     */
    fun sortDeckSummariesByProgress(
        items: List<DeckAnalyticsSummary>,
        sortOrder: ProgressSortOrder
    ): List<DeckAnalyticsSummary> {
        val comparator = when (sortOrder) {
            ProgressSortOrder.HIGHEST_FIRST ->
                compareByDescending<DeckAnalyticsSummary> { it.learnedPercent }
                    .thenByDescending { it.cardCount }
                    .thenBy { it.deck.title.lowercase() }
            ProgressSortOrder.LOWEST_FIRST ->
                compareBy<DeckAnalyticsSummary> { it.learnedPercent }
                    .thenByDescending { it.cardCount }
                    .thenBy { it.deck.title.lowercase() }
        }
        return items.sortedWith(comparator)
    }

    fun toggleDeckMasterySortDirection(mode: DeckMasterySortMode): DeckMasterySortMode = when (mode) {
        DeckMasterySortMode.MOST_REVIEWED -> DeckMasterySortMode.LEAST_REVIEWED
        DeckMasterySortMode.LEAST_REVIEWED -> DeckMasterySortMode.MOST_REVIEWED
        DeckMasterySortMode.HIGHEST_MASTERY -> DeckMasterySortMode.LOWEST_MASTERY
        DeckMasterySortMode.LOWEST_MASTERY -> DeckMasterySortMode.HIGHEST_MASTERY
        DeckMasterySortMode.HIGHEST_ACCURACY -> DeckMasterySortMode.LOWEST_ACCURACY
        DeckMasterySortMode.LOWEST_ACCURACY -> DeckMasterySortMode.HIGHEST_ACCURACY
        DeckMasterySortMode.MOST_IMPROVED -> DeckMasterySortMode.LEAST_IMPROVED
        DeckMasterySortMode.LEAST_IMPROVED -> DeckMasterySortMode.MOST_IMPROVED
    }

    /**
     * Sorts unified Deck Mastery Overview items across all 8 interactive sort modes without
     * conflating review frequency with mastery.
     */
    fun sortDeckMasteryItems(
        items: List<DeckAnalyticsSummary>,
        sortMode: DeckMasterySortMode
    ): List<DeckAnalyticsSummary> {
        val comparator = when (sortMode) {
            DeckMasterySortMode.MOST_REVIEWED ->
                compareByDescending<DeckAnalyticsSummary> { it.totalActivityCount }
                    .thenByDescending { it.totalReviews }
                    .thenBy { it.deck.title.lowercase() }
            DeckMasterySortMode.LEAST_REVIEWED ->
                compareBy<DeckAnalyticsSummary> { it.totalActivityCount }
                    .thenBy { it.coveragePercent }
                    .thenBy { it.deck.title.lowercase() }
            DeckMasterySortMode.HIGHEST_MASTERY ->
                compareByDescending<DeckAnalyticsSummary> { it.masteryPercent }
                    .thenByDescending { it.accuracyPercent }
                    .thenBy { it.deck.title.lowercase() }
            DeckMasterySortMode.LOWEST_MASTERY ->
                compareBy<DeckAnalyticsSummary> { it.masteryPercent }
                    .thenBy { it.accuracyPercent }
                    .thenBy { it.deck.title.lowercase() }
            DeckMasterySortMode.HIGHEST_ACCURACY ->
                compareByDescending<DeckAnalyticsSummary> { it.totalReviews > 0 }
                    .thenByDescending { it.accuracyPercent }
                    .thenByDescending { it.totalReviews }
                    .thenBy { it.deck.title.lowercase() }
            DeckMasterySortMode.LOWEST_ACCURACY ->
                compareByDescending<DeckAnalyticsSummary> { it.totalReviews > 0 }
                    .thenBy { it.accuracyPercent }
                    .thenByDescending { it.failedAttempts }
                    .thenBy { it.deck.title.lowercase() }
            DeckMasterySortMode.MOST_IMPROVED ->
                compareByDescending<DeckAnalyticsSummary> { it.totalReviews >= 2 }
                    .thenByDescending { it.accuracyTrendDelta }
                    .thenByDescending { it.masteryPercent }
                    .thenBy { it.deck.title.lowercase() }
            DeckMasterySortMode.LEAST_IMPROVED ->
                compareByDescending<DeckAnalyticsSummary> { it.totalReviews >= 2 }
                    .thenBy { it.accuracyTrendDelta }
                    .thenBy { it.masteryPercent }
                    .thenBy { it.deck.title.lowercase() }
        }
        return items.sortedWith(comparator)
    }

    /**
     * Resolves the strictly scoped list of Course categories belonging to [programId]
     * using real category `parentCategoryId` and deck `programCategoryId`/`courseCategoryId` relationships.
     * Never mixes courses from other Programs.
     */
    fun resolveCourseEntitiesForProgram(
        programId: String,
        categories: List<CategoryEntity>,
        decks: List<DeckEntity>
    ): List<CategoryEntity> {
        val activeCats = categories.filter { it.deletedAt == null }
        val catsById = activeCats.associateBy { it.id }
        val decksById = decks.associateBy { it.id }
        val result = LinkedHashMap<String, CategoryEntity>()

        fun isValidSubordinateCourse(cat: CategoryEntity): Boolean {
            if (cat.id == programId) return false
            return cat.level == CategoryLevel.COURSE
        }

        // 1. Direct database parent-child relationship: categories.parentCategoryId == programId
        activeCats.forEach { cat ->
            if (cat.parentCategoryId == programId && isValidSubordinateCourse(cat)) {
                result[cat.id] = cat
            }
        }

        // 2. Deck-level academic relationship (including subdeck inheritance)
        decks.forEach { deck ->
            if (deck.deletedAt != null) return@forEach
            var cur: DeckEntity? = deck
            val visited = HashSet<String>()
            var effectiveProgramId: String? = null
            var effectiveCourseId: String? = null
            while (cur != null && visited.add(cur.id)) {
                if (effectiveCourseId == null && cur.courseCategoryId != null) effectiveCourseId = cur.courseCategoryId
                if (effectiveProgramId == null && cur.programCategoryId != null) effectiveProgramId = cur.programCategoryId
                cur = cur.parentDeckId?.let { decksById[it] }
            }
            if (effectiveProgramId == programId) {
                val candidate = effectiveCourseId?.let { catsById[it] }
                if (candidate != null && isValidSubordinateCourse(candidate)) {
                    val parentCat = candidate.parentCategoryId?.let { catsById[it] }
                    val belongsToDifferentProgram = candidate.parentCategoryId != null &&
                        candidate.parentCategoryId != programId &&
                        parentCat?.level == CategoryLevel.PROGRAM
                    if (!belongsToDifferentProgram) {
                        result[candidate.id] = candidate
                    }
                }
            }
        }

        return result.values.sortedWith(
            compareBy<CategoryEntity> { it.sortOrder }.thenBy { it.name.lowercase() }
        )
    }

    /**
     * Merges a Program's scoped Course entities (including empty courses at 0%) with their
     * stored [CategoryLearningProgress] rows, scoping deck counts to top-level decks only
     * so subdecks are never counted separately beneath their parent deck.
     */
    fun buildProgramCourseProgressItems(
        programId: String,
        scopedCourses: List<CategoryEntity>,
        categoryProgress: List<CategoryLearningProgress>,
        decks: List<DeckEntity> = emptyList()
    ): List<CategoryLearningProgress> {
        val progressById = categoryProgress.mapNotNull { item ->
            item.categoryId?.let { it to item }
        }.toMap()
        val decksById = decks.associateBy { it.id }

        fun deckMatchesCourseAndProgram(deck: DeckEntity, courseId: String): Boolean {
            if (deck.deletedAt != null) return false
            var cur: DeckEntity? = deck
            val visited = HashSet<String>()
            var effProgram: String? = null
            var effCourse: String? = null
            var effLegacy: String? = null
            while (cur != null && visited.add(cur.id)) {
                if (effCourse == null && cur.courseCategoryId != null) effCourse = cur.courseCategoryId
                if (effProgram == null && cur.programCategoryId != null) effProgram = cur.programCategoryId
                if (effLegacy == null && cur.categoryId != null) effLegacy = cur.categoryId
                cur = cur.parentDeckId?.let { decksById[it] }
            }
            val matchesCourse = effCourse == courseId || effLegacy == courseId
            val matchesProgram = effProgram == null || effProgram == programId
            return matchesCourse && matchesProgram
        }

        return scopedCourses
            .distinctBy { it.id }
            .filter { it.id != programId && it.level == CategoryLevel.COURSE }
            .map { course ->
                val scopedDeckIds = if (decks.isNotEmpty()) {
                    decks
                        .filter { deckMatchesCourseAndProgram(it, course.id) }
                        .map { it.id }
                        .toSet()
                } else {
                    emptySet()
                }
                val scopedTopLevelDeckIds = scopedDeckIds.filterTo(LinkedHashSet()) { did ->
                    val d = decksById[did]
                    d != null && d.deletedAt == null && (d.parentDeckId == null || d.parentDeckId !in scopedDeckIds)
                }
                val existing = progressById[course.id]
                if (existing != null) {
                    if (decks.isNotEmpty()) {
                        val effectiveDeckIds = if (scopedDeckIds.isNotEmpty()) scopedDeckIds else existing.deckIds
                        val effectiveTopLevelIds = if (scopedDeckIds.isNotEmpty()) scopedTopLevelDeckIds else existing.topLevelDeckIds
                        existing.copy(
                            parentCategoryId = existing.parentCategoryId ?: programId,
                            deckIds = effectiveDeckIds,
                            topLevelDeckIds = effectiveTopLevelIds
                        )
                    } else {
                        existing
                    }
                } else {
                    CategoryLearningProgress(
                        categoryId = course.id,
                        categoryName = course.name,
                        totalCards = 0,
                        learnedCards = 0,
                        difficultCards = 0,
                        needsReviewCards = 0,
                        learnedPercent = 0,
                        difficultPercent = 0,
                        needsReviewPercent = 0,
                        overallPercent = 0,
                        deckCount = scopedDeckIds.size,
                        level = course.level,
                        studiedCards = 0,
                        parentCategoryId = course.parentCategoryId ?: programId,
                        deckIds = scopedDeckIds,
                        topLevelDeckIds = scopedTopLevelDeckIds
                    )
                }
            }
    }

    /**
     * Resolves how decks directly assigned to a Course (or Program) should be displayed without
     * duplicating a category's single representative main deck or flattening deeper descendants.
     *
     * Rules (based strictly on database hierarchy, never fragile name matching):
     * - Only active decks whose effective category chain matches [categoryId] (and [programId] when set)
     *   are considered directly matched.
     * - Subdecks whose parent deck is also in the matched set are excluded from the top-level list.
     * - If exactly one top-level deck exists and it is marked `isMainDeck` or has active direct child decks,
     *   that deck is returned once as [CategoryDeckHierarchy.representativeMainDeck], with ONLY its direct
     *   children (`parentDeckId == mainDeck.id`) in [CategoryDeckHierarchy.directChildDecks] (no grandchildren).
     * - Otherwise, [CategoryDeckHierarchy.topLevelDecks] returns the directly assigned top-level decks only.
     */
    fun resolveCategoryDeckHierarchy(
        categoryId: String,
        decks: List<DeckEntity>,
        programId: String? = null,
        categories: List<CategoryEntity> = emptyList()
    ): CategoryDeckHierarchy {
        val activeDecks = decks.filter { it.deletedAt == null }
        if (activeDecks.isEmpty()) return CategoryDeckHierarchy()
        val decksById = decks.associateBy { it.id }
        val catsById = categories.filter { it.deletedAt == null }.associateBy { it.id }

        fun deckMatchesCategory(deck: DeckEntity): Boolean {
            var cur: DeckEntity? = deck
            val visited = HashSet<String>()
            var effProgram: String? = null
            var effCourse: String? = null
            var effTopic: String? = null
            var effLegacy: String? = null
            while (cur != null && visited.add(cur.id)) {
                if (effTopic == null && cur.topicCategoryId != null) effTopic = cur.topicCategoryId
                if (effCourse == null && cur.courseCategoryId != null) effCourse = cur.courseCategoryId
                if (effProgram == null && cur.programCategoryId != null) effProgram = cur.programCategoryId
                if (effLegacy == null && cur.categoryId != null) effLegacy = cur.categoryId
                cur = cur.parentDeckId?.let { decksById[it] }
            }
            if (programId != null && effProgram != null && effProgram != programId) {
                return false
            }
            if (effCourse == categoryId || effProgram == categoryId || effLegacy == categoryId) {
                return true
            }
            // Also match decks assigned to a Topic/child category whose DB parentCategoryId is categoryId
            var catCursor = effTopic ?: effLegacy
            val seenCats = HashSet<String>()
            while (catCursor != null && seenCats.add(catCursor)) {
                val parentId = catsById[catCursor]?.parentCategoryId ?: break
                if (parentId == categoryId) return true
                catCursor = parentId
            }
            return false
        }

        val matchedDecks = activeDecks.filter { deckMatchesCategory(it) }
        if (matchedDecks.isEmpty()) return CategoryDeckHierarchy()
        val matchedIds = matchedDecks.mapTo(HashSet()) { it.id }

        val topLevelDecks = matchedDecks
            .filter { it.parentDeckId == null || it.parentDeckId !in matchedIds }
            .sortedWith(compareBy<DeckEntity> { it.sortOrder }.thenBy { it.title.lowercase() })

        val singleTop = topLevelDecks.singleOrNull()
        if (singleTop != null) {
            val directChildren = activeDecks
                .filter { child ->
                    if (child.parentDeckId != singleTop.id) return@filter false
                    val assignedToOtherCourse = child.courseCategoryId != null && child.courseCategoryId != categoryId
                    val assignedToOtherProgram = programId != null &&
                        child.programCategoryId != null &&
                        child.programCategoryId != programId
                    !assignedToOtherCourse && !assignedToOtherProgram
                }
                .sortedWith(compareBy<DeckEntity> { it.sortOrder }.thenBy { it.title.lowercase() })

            if (singleTop.isMainDeck || directChildren.isNotEmpty()) {
                return CategoryDeckHierarchy(
                    representativeMainDeck = singleTop,
                    directChildDecks = directChildren,
                    topLevelDecks = emptyList()
                )
            }
        }

        return CategoryDeckHierarchy(
            representativeMainDeck = null,
            directChildDecks = emptyList(),
            topLevelDecks = topLevelDecks
        )
    }

    /**
     * Resolves the strictly scoped list of Topic (or legacy GENERAL child) categories belonging to [courseId]
     * using real category `parentCategoryId` and deck `courseCategoryId`/`topicCategoryId` relationships.
     * Never mixes topics from other Courses.
     */
    fun resolveTopicEntitiesForCourse(
        courseId: String,
        categories: List<CategoryEntity>,
        decks: List<DeckEntity>
    ): List<CategoryEntity> {
        val activeCats = categories.filter { it.deletedAt == null }
        val catsById = activeCats.associateBy { it.id }
        val normalizedCourseName = catsById[courseId]?.name?.trim()?.lowercase()
        val decksById = decks.associateBy { it.id }
        val result = LinkedHashMap<String, CategoryEntity>()

        fun isValidSubordinateTopic(cat: CategoryEntity): Boolean {
            if (cat.id == courseId) return false
            if (cat.level != CategoryLevel.TOPIC && cat.level != CategoryLevel.GENERAL) return false
            if (
                cat.level == CategoryLevel.GENERAL &&
                cat.parentCategoryId == courseId &&
                normalizedCourseName != null &&
                cat.name.trim().lowercase() == normalizedCourseName
            ) {
                return false
            }
            return true
        }

        // 1. Direct database parent-child relationship: categories.parentCategoryId == courseId
        activeCats.forEach { cat ->
            if (cat.parentCategoryId == courseId && isValidSubordinateTopic(cat)) {
                result[cat.id] = cat
            }
        }

        // 2. Deck-level academic relationship (including subdeck inheritance)
        decks.forEach { deck ->
            if (deck.deletedAt != null) return@forEach
            var cur: DeckEntity? = deck
            val visited = HashSet<String>()
            var effectiveCourseId: String? = null
            var effectiveTopicId: String? = null
            var effectiveLegacyId: String? = null
            while (cur != null && visited.add(cur.id)) {
                if (effectiveTopicId == null && cur.topicCategoryId != null) effectiveTopicId = cur.topicCategoryId
                if (effectiveCourseId == null && cur.courseCategoryId != null) effectiveCourseId = cur.courseCategoryId
                if (effectiveLegacyId == null && cur.categoryId != null) effectiveLegacyId = cur.categoryId
                cur = cur.parentDeckId?.let { decksById[it] }
            }
            if (effectiveCourseId == courseId) {
                val candidateId = effectiveTopicId ?: effectiveLegacyId?.takeIf { it != courseId }
                val candidate = candidateId?.let { catsById[it] }
                if (candidate != null && isValidSubordinateTopic(candidate)) {
                    val parentCat = candidate.parentCategoryId?.let { catsById[it] }
                    val belongsToDifferentCourse = candidate.parentCategoryId != null &&
                        candidate.parentCategoryId != courseId &&
                        parentCat?.level == CategoryLevel.COURSE
                    if (!belongsToDifferentCourse) {
                        result[candidate.id] = candidate
                    }
                }
            }
        }

        return result.values.sortedWith(
            compareBy<CategoryEntity> { it.sortOrder }.thenBy { it.name.lowercase() }
        )
    }

    /**
     * Merges a Course's scoped Topic entities (including empty topics with 0 cards) with their
     * stored [CategoryLearningProgress] rows so the Course Topic Organizer shows accurate progress
     * without dropping empty topics or mixing topics from other Courses.
     */
    fun buildCourseTopicProgressItems(
        courseId: String,
        scopedTopics: List<CategoryEntity>,
        categoryProgress: List<CategoryLearningProgress>,
        decks: List<DeckEntity> = emptyList()
    ): List<CategoryLearningProgress> {
        val progressById = categoryProgress.mapNotNull { item ->
            item.categoryId?.let { it to item }
        }.toMap()
        val decksById = decks.associateBy { it.id }

        fun deckMatchesTopicAndCourse(deck: DeckEntity, topicId: String): Boolean {
            if (deck.deletedAt != null) return false
            var cur: DeckEntity? = deck
            val visited = HashSet<String>()
            var effCourse: String? = null
            var effTopic: String? = null
            var effLegacy: String? = null
            while (cur != null && visited.add(cur.id)) {
                if (effTopic == null && cur.topicCategoryId != null) effTopic = cur.topicCategoryId
                if (effCourse == null && cur.courseCategoryId != null) effCourse = cur.courseCategoryId
                if (effLegacy == null && cur.categoryId != null) effLegacy = cur.categoryId
                cur = cur.parentDeckId?.let { decksById[it] }
            }
            val matchesTopic = effTopic == topicId || effLegacy == topicId
            val matchesCourse = effCourse == null || effCourse == courseId
            return matchesTopic && matchesCourse
        }

        return scopedTopics
            .distinctBy { it.id }
            .filter { it.id != courseId }
            .map { topic ->
                val scopedDeckIds = if (decks.isNotEmpty()) {
                    decks
                        .filter { deckMatchesTopicAndCourse(it, topic.id) }
                        .map { it.id }
                        .toSet()
                } else {
                    emptySet()
                }
                val existing = progressById[topic.id]
                if (existing != null) {
                    if (decks.isNotEmpty() && existing.courseCategoryIds.size > 1) {
                        existing.copy(
                            deckIds = scopedDeckIds,
                            deckCount = scopedDeckIds.size,
                            courseCategoryIds = setOf(courseId)
                        )
                    } else {
                        existing
                    }
                } else {
                    val emptyTopicDeckIds = scopedDeckIds
                    CategoryLearningProgress(
                        categoryId = topic.id,
                        categoryName = topic.name,
                        totalCards = 0,
                        learnedCards = 0,
                        difficultCards = 0,
                        needsReviewCards = 0,
                        learnedPercent = 0,
                        difficultPercent = 0,
                        needsReviewPercent = 0,
                        overallPercent = 0,
                        deckCount = emptyTopicDeckIds.size,
                        level = topic.level,
                        studiedCards = 0,
                        parentCategoryId = topic.parentCategoryId,
                        deckIds = emptyTopicDeckIds,
                        courseCategoryIds = setOf(courseId)
                    )
                }
            }
    }

    fun buildCollectionOverview(
        cards: List<CardEntity>,
        historyByCard: Map<String, List<ReviewHistoryEntity>>
    ): CollectionLearningOverview {
        var learned = 0
        var difficult = 0
        var needsReview = 0
        var newCards = 0
        cards.forEach { card ->
            if (card.reviewCount == 0 && card.status == CardStatus.NEW) {
                newCards++
            } else {
                when (classifyCardBucket(card, historyByCard[card.id].orEmpty())) {
                    CardMasteryBucket.LEARNED -> learned++
                    CardMasteryBucket.DIFFICULT -> difficult++
                    CardMasteryBucket.NEEDS_REVIEW -> needsReview++
                }
            }
        }
        val total = cards.size
        val eligible = (total - newCards).coerceAtLeast(0)
        val pct = if (eligible > 0) {
            ((learned.toDouble() / eligible.toDouble()) * 100.0).roundToInt().coerceIn(0, 100)
        } else 0
        return CollectionLearningOverview(
            totalCards = total,
            eligibleCards = eligible,
            learnedCards = learned,
            difficultCards = difficult,
            needsReviewCards = needsReview,
            newCards = newCards,
            overallLearningPercent = pct
        )
    }
}
