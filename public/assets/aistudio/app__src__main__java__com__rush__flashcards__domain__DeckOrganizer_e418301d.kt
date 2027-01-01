package com.rush.flashcards.domain

import com.rush.flashcards.data.local.dao.CardStatProjection
import com.rush.flashcards.data.local.dao.DeckCardAggregate
import com.rush.flashcards.data.local.dao.DeckWithStats
import com.rush.flashcards.data.local.entity.CardEntity
import com.rush.flashcards.data.local.entity.CardStatus
import com.rush.flashcards.data.local.entity.CardType
import com.rush.flashcards.data.local.entity.CategoryEntity
import com.rush.flashcards.data.local.entity.CramDifficulty
import com.rush.flashcards.data.local.entity.DeckEntity
import com.rush.flashcards.data.local.entity.StudyCardFilter
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import kotlin.random.Random

data class YearlyHeatmapStats(
    val year: Int,
    val totalCardsInCollection: Int,
    val activeStudyDays: Int,
    val currentStreak: Int,
    val cardsStudiedInYear: Int
)

data class DeckModeStats(
    val childDeckCount: Int = 0,
    val totalDescendantDecks: Int = 0,
    val totalCards: Int = 0,
    val dueCards: Int = 0,
    val newCards: Int = 0,
    val easyCount: Int = 0,
    val moderateCount: Int = 0,
    val difficultCount: Int = 0,
    val unassignedCount: Int = 0,
    val flashcardCount: Int = 0,
    val flashcardDueCards: Int = 0,
    val flashcardNewCards: Int = 0,
    val flashcardEasyCount: Int = 0,
    val flashcardModerateCount: Int = 0,
    val flashcardDifficultCount: Int = 0,
    val mcqCount: Int = 0,
    val mcqDueCards: Int = 0,
    val mcqNewCards: Int = 0,
    val mcqEasyCount: Int = 0,
    val mcqModerateCount: Int = 0,
    val mcqDifficultCount: Int = 0,
    val learningCards: Int = 0,
    val reviewCards: Int = 0,
    val flashcardLearningCards: Int = 0,
    val flashcardReviewCards: Int = 0,
    val mcqLearningCards: Int = 0,
    val mcqReviewCards: Int = 0
) {
    val hasFlashcards: Boolean get() = flashcardCount > 0
    val hasMcq: Boolean get() = mcqCount > 0

    fun totalCardsFor(filter: StudyCardFilter?): Int = when (filter) {
        null -> totalCards
        StudyCardFilter.FLASHCARDS -> flashcardCount
        StudyCardFilter.MCQ -> mcqCount
    }

    fun dueCardsFor(filter: StudyCardFilter?): Int = when (filter) {
        null -> dueCards
        StudyCardFilter.FLASHCARDS -> flashcardDueCards
        StudyCardFilter.MCQ -> mcqDueCards
    }

    fun newCardsFor(filter: StudyCardFilter?): Int = when (filter) {
        null -> newCards
        StudyCardFilter.FLASHCARDS -> flashcardNewCards
        StudyCardFilter.MCQ -> mcqNewCards
    }

    fun learningCardsFor(filter: StudyCardFilter?): Int = when (filter) {
        null -> learningCards
        StudyCardFilter.FLASHCARDS -> flashcardLearningCards
        StudyCardFilter.MCQ -> mcqLearningCards
    }

    fun reviewCardsFor(filter: StudyCardFilter?): Int = when (filter) {
        null -> reviewCards
        StudyCardFilter.FLASHCARDS -> flashcardReviewCards
        StudyCardFilter.MCQ -> mcqReviewCards
    }

    fun easyCountFor(filter: StudyCardFilter?): Int = when (filter) {
        null -> easyCount
        StudyCardFilter.FLASHCARDS -> flashcardEasyCount
        StudyCardFilter.MCQ -> mcqEasyCount
    }

    fun moderateCountFor(filter: StudyCardFilter?): Int = when (filter) {
        null -> moderateCount
        StudyCardFilter.FLASHCARDS -> flashcardModerateCount
        StudyCardFilter.MCQ -> mcqModerateCount
    }

    fun difficultCountFor(filter: StudyCardFilter?): Int = when (filter) {
        null -> difficultCount
        StudyCardFilter.FLASHCARDS -> flashcardDifficultCount
        StudyCardFilter.MCQ -> mcqDifficultCount
    }
}

object DeckOrganizer {

    enum class DeckSortMode {
        RECENTLY_STUDIED,
        ALPHABETICAL,
        PINNED_AND_FAVORITES,
        COMPLETION_DESC
    }

    fun sortDecks(decks: List<DeckWithStats>, mode: DeckSortMode): List<DeckWithStats> {
        return when (mode) {
            DeckSortMode.RECENTLY_STUDIED -> decks.sortedWith(
                compareByDescending<DeckWithStats> { it.deck.lastStudiedAt ?: 0L }
                    .thenBy { it.deck.title.lowercase() }
            )
            DeckSortMode.ALPHABETICAL -> decks.sortedBy { it.deck.title.lowercase() }
            DeckSortMode.PINNED_AND_FAVORITES -> decks.sortedWith(
                compareByDescending<DeckWithStats> { it.deck.isPinned }
                    .thenByDescending { it.deck.isFavorite }
                    .thenByDescending { it.deck.updatedAt }
            )
            DeckSortMode.COMPLETION_DESC -> decks.sortedByDescending {
                completionPercent(it.totalCards, it.knownCards)
            }
        }
    }

    fun filterCardsByStudyType(
        cards: List<CardEntity>,
        cardFilter: StudyCardFilter?
    ): List<CardEntity> {
        if (cardFilter == null) return cards
        return cards.filter { CardTypeDetector.matchesStudyFilter(it, cardFilter) }
    }

    /**
     * Short minute-based learning/relearning steps (sub-day interval < 1.0 day) remain
     * accessible before their countdown finishes so learners are not locked out on
     * 1m/5m/10m steps. Day-based intervals (REVIEW or intervalDays >= 1.0) remain strictly
     * enforced by [dueAt].
     */
    fun isMinuteBasedLearningCard(card: CardEntity): Boolean {
        return (card.status == CardStatus.LEARNING || card.status == CardStatus.RELEARNING) &&
            card.intervalDays < 1.0
    }

    fun isPendingMinuteLearningCard(card: CardEntity, nowMs: Long = System.currentTimeMillis()): Boolean {
        return isMinuteBasedLearningCard(card) && card.dueAt != null && card.dueAt > nowMs
    }

    fun isEarlyMinuteLearningCard(card: CardEntity, nowMs: Long = System.currentTimeMillis()): Boolean {
        return isPendingMinuteLearningCard(card, nowMs)
    }

    fun isCardDueForRecall(card: CardEntity, nowMs: Long = System.currentTimeMillis()): Boolean {
        return card.status == CardStatus.NEW ||
            (card.dueAt != null && card.dueAt <= nowMs)
    }

    fun isCardAvailableForRecall(card: CardEntity, nowMs: Long = System.currentTimeMillis()): Boolean {
        return isCardDueForRecall(card, nowMs) || isMinuteBasedLearningCard(card)
    }

    /**
     * Collects future minute-based learning/relearning cards (`dueAt > nowMs`) that belong to
     * an active continuous Recall session and must wait until their actual `dueAt` timestamp.
     */
    fun collectPendingMinuteCards(
        cards: List<CardEntity>,
        nowMs: Long = System.currentTimeMillis(),
        cardFilter: StudyCardFilter? = null
    ): List<CardEntity> {
        val seen = HashSet<String>()
        return filterCardsByStudyType(cards, cardFilter)
            .asSequence()
            .filter { isPendingMinuteLearningCard(it, nowMs) }
            .sortedWith(compareBy<CardEntity>({ it.dueAt ?: Long.MAX_VALUE }, { it.id }))
            .filter { seen.add(it.id) }
            .toList()
    }

    data class RecallSessionSeed(
        val immediateQueue: List<CardEntity>,
        val pendingMinuteCards: List<CardEntity>,
        val nextDayDueAtMs: Long?
    )

    /**
     * Returns the earliest future due timestamp among strictly locked day-based cards.
     * Minute-based learning/relearning cards are excluded so they never trigger a lockout screen.
     */
    fun nextDueTimestamp(
        cards: List<CardEntity>,
        nowMs: Long = System.currentTimeMillis(),
        cardFilter: StudyCardFilter? = null
    ): Long? {
        return filterCardsByStudyType(cards, cardFilter)
            .filter { !isMinuteBasedLearningCard(it) }
            .mapNotNull { it.dueAt }
            .filter { it > nowMs }
            .minOrNull()
    }

    /**
     * Computes remaining whole seconds until [targetDueAtMs] from [nowMs], rounding up
     * while positive so sub-second remainders never flash 0s before the card becomes due.
     */
    fun remainingSecondsUntil(targetDueAtMs: Long, nowMs: Long = System.currentTimeMillis()): Long {
        val diffMs = targetDueAtMs - nowMs
        if (diffMs <= 0L) return 0L
        return (diffMs + 999L) / 1000L
    }

    /**
     * Snapshot of pending minute-based learning/relearning cards vs strictly locked
     * future day-based cards for continuous study sessions.
     */
    data class RecallSessionStatus(
        val dueMinuteCards: List<CardEntity>,
        val upcomingMinuteCards: List<CardEntity>,
        val nextMinuteDueAtMs: Long?,
        val nextDayDueAtMs: Long?
    ) {
        val pendingMinuteCount: Int get() = upcomingMinuteCards.size
        val hasPendingMinuteCards: Boolean get() = upcomingMinuteCards.isNotEmpty()
    }

    /**
     * Evaluates card states against [nowMs] strictly separating:
     * - minute-based learning/relearning cards (`intervalDays < 1.0`) that are now due
     * - pending minute-based learning/relearning cards (`intervalDays < 1.0`) still counting down
     * - future day-based review/learning cards (`REVIEW` or `intervalDays >= 1.0`) locked until `dueAt`
     */
    fun computeRecallSessionStatus(
        cards: List<CardEntity>,
        nowMs: Long = System.currentTimeMillis(),
        cardFilter: StudyCardFilter? = null
    ): RecallSessionStatus {
        val typed = filterCardsByStudyType(cards, cardFilter)
        val dueMinute = mutableListOf<CardEntity>()
        val upcomingMinute = mutableListOf<CardEntity>()
        var nextDayDue: Long? = null

        for (card in typed) {
            val dueAt = card.dueAt ?: continue
            if (isMinuteBasedLearningCard(card)) {
                if (dueAt <= nowMs) {
                    dueMinute.add(card)
                } else {
                    upcomingMinute.add(card)
                }
            } else if (dueAt > nowMs) {
                if (nextDayDue == null || dueAt < nextDayDue) {
                    nextDayDue = dueAt
                }
            }
        }

        val dueComparator = compareBy<CardEntity>({ it.dueAt ?: Long.MAX_VALUE }, { it.id })
        dueMinute.sortWith(dueComparator)
        upcomingMinute.sortWith(dueComparator)

        return RecallSessionStatus(
            dueMinuteCards = dueMinute,
            upcomingMinuteCards = upcomingMinute,
            nextMinuteDueAtMs = upcomingMinute.firstOrNull()?.dueAt,
            nextDayDueAtMs = nextDayDue
        )
    }

    /**
     * Collects all minute-based learning/relearning cards (`intervalDays < 1.0`) not already
     * sitting unreviewed in the active queue, sorted chronologically by `(dueAt, id)`, so
     * Recall sessions can continue seamlessly without waiting for minute-based timers.
     */
    fun collectContinuousMinuteCards(
        pendingMinuteCards: Collection<CardEntity>,
        queuedUnreviewedCardIds: Set<String>
    ): List<CardEntity> {
        val seen = HashSet<String>()
        return pendingMinuteCards
            .asSequence()
            .filter { isMinuteBasedLearningCard(it) }
            .filter { it.id !in queuedUnreviewedCardIds }
            .sortedWith(compareBy<CardEntity>({ it.dueAt ?: Long.MAX_VALUE }, { it.id }))
            .filter { seen.add(it.id) }
            .toList()
    }

    /**
     * Builds the list of newly eligible cards for continuous study promotion while
     * excluding any card IDs already sitting unreviewed in the active queue.
     */
    fun collectNewlyDueMinuteCards(
        pendingMinuteCards: Collection<CardEntity>,
        queuedUnreviewedCardIds: Set<String>,
        nowMs: Long = System.currentTimeMillis()
    ): List<CardEntity> {
        val seen = HashSet<String>()
        return pendingMinuteCards
            .asSequence()
            .filter { isMinuteBasedLearningCard(it) }
            .filter { it.dueAt != null && it.dueAt <= nowMs }
            .filter { it.id !in queuedUnreviewedCardIds }
            .sortedWith(compareBy<CardEntity>({ it.dueAt ?: Long.MAX_VALUE }, { it.id }))
            .filter { seen.add(it.id) }
            .toList()
    }

    private fun applyQueueOrderAndLimits(
        dueReviews: List<CardEntity>,
        dueLearning: List<CardEntity>,
        minuteLearning: List<CardEntity>,
        newCards: List<CardEntity>,
        settings: SchedulingSettings?,
        alreadyNewToday: Int = 0,
        alreadyReviewsToday: Int = 0
    ): List<CardEntity> {
        // S-03: Only REVIEW cards are subject to maxReviewsPerDay; overdue LEARNING/RELEARNING
        // steps (dueLearning) and learn-ahead minute steps (minuteLearning) are never starved.
        val cappedReviews = if (settings != null) {
            val remainingReviews = (settings.maxReviewsPerDay - alreadyReviewsToday).coerceAtLeast(0)
            dueReviews.take(remainingReviews)
        } else {
            dueReviews
        }
        val cappedNew = if (settings != null) {
            val remainingNew = (settings.newCardsPerDay - alreadyNewToday).coerceAtLeast(0)
            newCards.take(remainingNew)
        } else {
            newCards
        }
        val combined = when (settings?.reviewOrder ?: ReviewOrder.DUE_FIRST) {
            ReviewOrder.DUE_FIRST -> dueLearning + cappedReviews + minuteLearning + cappedNew
            ReviewOrder.NEW_FIRST -> cappedNew + dueLearning + minuteLearning + cappedReviews
            ReviewOrder.MIXED -> {
                val interleaved = ArrayList<CardEntity>(
                    dueLearning.size + cappedReviews.size + cappedNew.size + minuteLearning.size
                )
                interleaved.addAll(dueLearning)
                interleaved.addAll(minuteLearning)
                val maxLen = maxOf(cappedReviews.size, cappedNew.size)
                for (i in 0 until maxLen) {
                    if (i < cappedReviews.size) interleaved.add(cappedReviews[i])
                    if (i < cappedNew.size) interleaved.add(cappedNew[i])
                }
                interleaved
            }
        }
        val seen = HashSet<String>()
        return combined.filter { seen.add(it.id) }
    }

    fun buildStudyQueue(
        cards: List<CardEntity>,
        nowMs: Long = System.currentTimeMillis(),
        cardFilter: StudyCardFilter? = null,
        settings: SchedulingSettings? = null,
        alreadyNewToday: Int = 0,
        alreadyReviewsToday: Int = 0
    ): List<CardEntity> {
        val typed = filterCardsByStudyType(cards, cardFilter)
        val learnAheadCutoff = if (settings != null) {
            nowMs + settings.learnAheadMinutes.coerceAtLeast(0) * 60_000L
        } else {
            Long.MAX_VALUE
        }
        val dueLearning = typed
            .filter {
                (it.status == CardStatus.LEARNING || it.status == CardStatus.RELEARNING) &&
                    it.dueAt != null && it.dueAt <= nowMs
            }
            .sortedWith(compareBy<CardEntity>({ it.dueAt ?: Long.MAX_VALUE }, { it.id }))
        val dueReviews = typed
            .filter { it.status == CardStatus.REVIEW && it.dueAt != null && it.dueAt <= nowMs }
            .sortedWith(compareBy<CardEntity>({ it.dueAt ?: Long.MAX_VALUE }, { it.id }))
        val minuteLearning = typed
            .filter { isPendingMinuteLearningCard(it, nowMs) && (it.dueAt ?: Long.MAX_VALUE) <= learnAheadCutoff }
            .sortedWith(compareBy<CardEntity>({ it.dueAt ?: Long.MAX_VALUE }, { it.id }))
        val newCards = typed.filter { it.status == CardStatus.NEW }
        return applyQueueOrderAndLimits(
            dueReviews = dueReviews,
            dueLearning = dueLearning,
            minuteLearning = minuteLearning,
            newCards = newCards,
            settings = settings,
            alreadyNewToday = alreadyNewToday,
            alreadyReviewsToday = alreadyReviewsToday
        )
    }

    /**
     * Collects [rootDeckId] and all descendant deck IDs across arbitrary nesting levels,
     * with cycle protection.
     */
    fun collectDescendantDeckIds(
        rootDeckId: String,
        allDecks: List<DeckEntity>,
        includeArchived: Boolean = true
    ): List<String> {
        val eligibleDecks = if (includeArchived) {
            allDecks.filter { it.deletedAt == null }
        } else {
            allDecks.filter { it.deletedAt == null && !it.isArchived }
        }
        val childrenByParent = eligibleDecks.groupBy { it.parentDeckId }
        val result = mutableListOf<String>()
        val visited = HashSet<String>()
        val queue = ArrayDeque<String>()
        queue.add(rootDeckId)
        visited.add(rootDeckId)

        while (queue.isNotEmpty()) {
            val current = queue.removeFirst()
            result.add(current)
            childrenByParent[current].orEmpty().forEach { child ->
                if (visited.add(child.id)) {
                    queue.add(child.id)
                }
            }
        }
        return result
    }

    /**
     * Builds breadcrumb path from top-level ancestor down to [deckId].
     */
    fun buildBreadcrumbs(
        deckId: String,
        allDecks: List<DeckEntity>,
        byId: Map<String, DeckEntity> = allDecks.associateBy { it.id }
    ): List<DeckEntity> {
        val path = mutableListOf<DeckEntity>()
        val visited = HashSet<String>()
        var current = byId[deckId]
        while (current != null && visited.add(current.id)) {
            path.add(current)
            current = current.parentDeckId?.let { byId[it] }
        }
        return path.reversed()
    }

    fun collectDescendantDeckIdsIndexed(
        rootDeckId: String,
        childrenByParent: Map<String?, List<DeckEntity>>
    ): HashSet<String> {
        val visited = HashSet<String>()
        val queue = ArrayDeque<String>()
        queue.add(rootDeckId)
        visited.add(rootDeckId)
        while (queue.isNotEmpty()) {
            val current = queue.removeFirst()
            childrenByParent[current].orEmpty().forEach { child ->
                if (visited.add(child.id)) {
                    queue.add(child.id)
                }
            }
        }
        return visited
    }

    /**
     * Returns true if moving [movingDeckId] under [targetParentId] would create a cycle.
     */
    fun wouldCreateCycle(
        movingDeckId: String,
        targetParentId: String?,
        allDecks: List<DeckEntity>
    ): Boolean {
        if (targetParentId == null) return false
        if (movingDeckId == targetParentId) return true
        val descendants = collectDescendantDeckIds(movingDeckId, allDecks).toSet()
        return targetParentId in descendants
    }

    /**
     * Builds a combined RECALL queue from [rootDeckId] and all descendant decks.
     * Prioritizes due/new cards, interleaves across decks, respects [cardFilter],
     * and guarantees zero duplicate cards.
     */
    fun buildCombinedRecursiveQueue(
        rootDeckId: String,
        allDecks: List<DeckEntity>,
        cardsByDeck: Map<String, List<CardEntity>>,
        nowMs: Long = System.currentTimeMillis(),
        random: Random = Random.Default,
        cardFilter: StudyCardFilter? = null,
        settings: SchedulingSettings? = null,
        alreadyNewToday: Int = 0,
        alreadyReviewsToday: Int = 0
    ): List<CardEntity> {
        val scopeIds = collectDescendantDeckIds(rootDeckId, allDecks, includeArchived = false)
        val scopedMap = scopeIds.associateWith { cardsByDeck[it].orEmpty() }
        return buildCombinedMainDeckQueue(
            scopedMap,
            nowMs,
            random,
            cardFilter,
            settings = settings,
            alreadyNewToday = alreadyNewToday,
            alreadyReviewsToday = alreadyReviewsToday
        )
    }

    /**
     * Builds a combined study queue across subdecks: prioritizes due/new cards, interleaves
     * round-robin so all subdecks are represented, enforces [cardFilter], and prevents duplicate cards.
     */
    fun buildCombinedMainDeckQueue(
        cardsBySubdeck: Map<String, List<CardEntity>>,
        nowMs: Long = System.currentTimeMillis(),
        random: Random = Random.Default,
        cardFilter: StudyCardFilter? = null,
        settings: SchedulingSettings? = null,
        alreadyNewToday: Int = 0,
        alreadyReviewsToday: Int = 0
    ): List<CardEntity> {
        val learnAheadCutoff = if (settings != null) {
            nowMs + settings.learnAheadMinutes.coerceAtLeast(0) * 60_000L
        } else {
            Long.MAX_VALUE
        }
        val buckets = cardsBySubdeck.values
            .filter { it.isNotEmpty() }
            .map { subCards ->
                val typed = filterCardsByStudyType(subCards, cardFilter)
                    .filter { card ->
                        card.status == CardStatus.NEW ||
                            (card.dueAt != null && card.dueAt <= nowMs) ||
                            (isPendingMinuteLearningCard(card, nowMs) && (card.dueAt ?: Long.MAX_VALUE) <= learnAheadCutoff)
                    }
                    .sortedWith(
                        compareBy<CardEntity>(
                            {
                                when {
                                    it.status != CardStatus.NEW && it.dueAt != null && it.dueAt <= nowMs -> 0
                                    isPendingMinuteLearningCard(it, nowMs) -> 1
                                    else -> 2
                                }
                            },
                            { it.dueAt ?: Long.MAX_VALUE },
                            { it.id }
                        )
                    )
                ArrayDeque(typed)
            }
            .filter { it.isNotEmpty() }
            .shuffled(random)

        val interleaved = mutableListOf<CardEntity>()
        val seenIds = HashSet<String>()
        var anyRemaining = true
        while (anyRemaining) {
            anyRemaining = false
            for (q in buckets) {
                if (q.isNotEmpty()) {
                    anyRemaining = true
                    val card = q.removeFirst()
                    if (seenIds.add(card.id)) {
                        interleaved.add(card)
                    }
                }
            }
        }
        if (settings == null) return interleaved
        val dueLearning = interleaved.filter {
            (it.status == CardStatus.LEARNING || it.status == CardStatus.RELEARNING) &&
                it.dueAt != null && it.dueAt <= nowMs
        }
        val dueReviews = interleaved.filter {
            it.status == CardStatus.REVIEW && it.dueAt != null && it.dueAt <= nowMs
        }
        val minuteLearning = interleaved.filter { isPendingMinuteLearningCard(it, nowMs) }
        val newCards = interleaved.filter { it.status == CardStatus.NEW }
        return applyQueueOrderAndLimits(
            dueReviews = dueReviews,
            dueLearning = dueLearning,
            minuteLearning = minuteLearning,
            newCards = newCards,
            settings = settings,
            alreadyNewToday = alreadyNewToday,
            alreadyReviewsToday = alreadyReviewsToday
        )
    }

    /**
     * Builds a CRAM study queue for a deck (and optional descendants).
     * Strictly enforces [cardFilter] (FLASHCARDS = BASIC/CLOZE only, MCQ = MULTIPLE_CHOICE only).
     */
    fun buildCramQueue(
        cards: List<CardEntity>,
        filterDifficulty: CramDifficulty? = null,
        random: Random = Random.Default,
        cardFilter: StudyCardFilter? = null
    ): List<CardEntity> = buildCramQueue(
        cards = cards,
        filterDifficulties = if (filterDifficulty != null) setOf(filterDifficulty) else emptySet(),
        random = random,
        cardFilter = cardFilter
    )

    fun buildCramQueue(
        cards: List<CardEntity>,
        filterDifficulties: Set<CramDifficulty>,
        random: Random = Random.Default,
        cardFilter: StudyCardFilter? = null
    ): List<CardEntity> {
        val seen = HashSet<String>()
        val unique = filterCardsByStudyType(cards, cardFilter).filter { seen.add(it.id) }
        return if (filterDifficulties.isNotEmpty()) {
            val filtered = unique.filter { it.cramDifficulty in filterDifficulties }
            if (filterDifficulties.size == 1) {
                filtered.shuffled(random)
            } else {
                val difficult = filtered.filter { it.cramDifficulty == CramDifficulty.DIFFICULT }
                    .sortedByDescending { it.difficulty }
                val moderate = filtered.filter { it.cramDifficulty == CramDifficulty.MODERATE }
                    .sortedByDescending { it.difficulty }
                val easy = filtered.filter { it.cramDifficulty == CramDifficulty.EASY }
                    .sortedByDescending { it.difficulty }
                difficult + moderate + easy
            }
        } else {
            val difficult = unique.filter { it.cramDifficulty == CramDifficulty.DIFFICULT }
                .sortedByDescending { it.difficulty }
            val moderate = unique.filter { it.cramDifficulty == CramDifficulty.MODERATE }
                .sortedByDescending { it.difficulty }
            val unassigned = unique.filter { it.cramDifficulty == CramDifficulty.NONE }.shuffled(random)
            val easy = unique.filter { it.cramDifficulty == CramDifficulty.EASY }
                .sortedByDescending { it.difficulty }
            difficult + moderate + unassigned + easy
        }
    }

    fun computeDeckModeStats(
        rootDeckId: String,
        allDecks: List<DeckEntity>,
        allCards: List<CardEntity>,
        nowMs: Long = System.currentTimeMillis()
    ): DeckModeStats {
        val descendantIds = collectDescendantDeckIds(rootDeckId, allDecks, includeArchived = false)
        val scopeSet = descendantIds.toSet()
        val directChildren = allDecks.count { it.parentDeckId == rootDeckId && it.deletedAt == null && !it.isArchived }
        val scopedCards = allCards.filter { it.deckId in scopeSet }
        val seen = HashSet<String>()
        val uniqueCards = scopedCards.filter { seen.add(it.id) }

        var due = 0
        var newCount = 0
        var learning = 0
        var review = 0
        var easy = 0
        var moderate = 0
        var difficult = 0
        var unassigned = 0

        var fcTotal = 0
        var fcDue = 0
        var fcNew = 0
        var fcLearning = 0
        var fcReview = 0
        var fcEasy = 0
        var fcModerate = 0
        var fcDifficult = 0

        var mcqTotal = 0
        var mcqDue = 0
        var mcqNew = 0
        var mcqLearning = 0
        var mcqReview = 0
        var mcqEasy = 0
        var mcqModerate = 0
        var mcqDifficult = 0

        for (c in uniqueCards) {
            val isNew = c.status == CardStatus.NEW
            val isLearning = c.status == CardStatus.LEARNING || c.status == CardStatus.RELEARNING
            val isReview = c.status == CardStatus.REVIEW
            val isDue = !isNew && (c.dueAt != null && c.dueAt <= nowMs)
            if (isNew) newCount++ else if (isDue) due++
            if (isLearning) learning++
            if (isReview) review++

            when (c.cramDifficulty) {
                CramDifficulty.EASY -> easy++
                CramDifficulty.MODERATE -> moderate++
                CramDifficulty.DIFFICULT -> difficult++
                CramDifficulty.NONE -> unassigned++
            }

            val isMcq = CardTypeDetector.resolveEffectiveCardType(c) == CardType.MULTIPLE_CHOICE
            if (isMcq) {
                mcqTotal++
                if (isNew) mcqNew++ else if (isDue) mcqDue++
                if (isLearning) mcqLearning++
                if (isReview) mcqReview++
                when (c.cramDifficulty) {
                    CramDifficulty.EASY -> mcqEasy++
                    CramDifficulty.MODERATE -> mcqModerate++
                    CramDifficulty.DIFFICULT -> mcqDifficult++
                    CramDifficulty.NONE -> Unit
                }
            } else {
                fcTotal++
                if (isNew) fcNew++ else if (isDue) fcDue++
                if (isLearning) fcLearning++
                if (isReview) fcReview++
                when (c.cramDifficulty) {
                    CramDifficulty.EASY -> fcEasy++
                    CramDifficulty.MODERATE -> fcModerate++
                    CramDifficulty.DIFFICULT -> fcDifficult++
                    CramDifficulty.NONE -> Unit
                }
            }
        }

        return DeckModeStats(
            childDeckCount = directChildren,
            totalDescendantDecks = (descendantIds.size - 1).coerceAtLeast(0),
            totalCards = uniqueCards.size,
            dueCards = due,
            newCards = newCount,
            easyCount = easy,
            moderateCount = moderate,
            difficultCount = difficult,
            unassignedCount = unassigned,
            flashcardCount = fcTotal,
            flashcardDueCards = fcDue,
            flashcardNewCards = fcNew,
            flashcardEasyCount = fcEasy,
            flashcardModerateCount = fcModerate,
            flashcardDifficultCount = fcDifficult,
            mcqCount = mcqTotal,
            mcqDueCards = mcqDue,
            mcqNewCards = mcqNew,
            mcqEasyCount = mcqEasy,
            mcqModerateCount = mcqModerate,
            mcqDifficultCount = mcqDifficult,
            learningCards = learning,
            reviewCards = review,
            flashcardLearningCards = fcLearning,
            flashcardReviewCards = fcReview,
            mcqLearningCards = mcqLearning,
            mcqReviewCards = mcqReview
        )
    }

    fun buildDeckPathLabel(
        deckId: String,
        allDecks: List<DeckEntity>,
        byId: Map<String, DeckEntity> = allDecks.associateBy { it.id }
    ): String {
        val crumbs = buildBreadcrumbs(deckId, allDecks, byId)
        return crumbs.joinToString(" / ") { it.title }
    }

    fun buildHeatmapCounts(
        timestamps: List<Long>,
        zoneId: ZoneId = ZoneId.systemDefault()
    ): Map<LocalDate, Int> {
        val counts = HashMap<LocalDate, Int>()
        for (ts in timestamps) {
            val date = Instant.ofEpochMilli(ts).atZone(zoneId).toLocalDate()
            counts[date] = (counts[date] ?: 0) + 1
        }
        return counts
    }

    /**
     * Timezone-stable Study Heatmap builder: prefers the stored ISO-8601 local date captured
     * when the review occurred (`reviewedLocalDate`), falling back to local conversion of
     * `reviewedAt` for legacy rows created prior to Room v17.
     */
    fun buildHeatmapCountsFromStamps(
        stamps: List<com.rush.flashcards.data.local.dao.HeatmapReviewStamp>,
        zoneId: ZoneId = ZoneId.systemDefault()
    ): Map<LocalDate, Int> {
        val counts = HashMap<LocalDate, Int>()
        for (stamp in stamps) {
            val explicitDate = stamp.reviewedLocalDate
                ?.takeIf { it.length == 10 }
                ?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
            val date = explicitDate ?: Instant.ofEpochMilli(stamp.reviewedAt).atZone(zoneId).toLocalDate()
            counts[date] = (counts[date] ?: 0) + 1
        }
        return counts
    }

    fun computeYearlyHeatmapStats(
        dailyCounts: Map<LocalDate, Int>,
        selectedYear: Int,
        totalCardsInCollection: Int,
        today: LocalDate = LocalDate.now()
    ): YearlyHeatmapStats {
        var activeDays = 0
        var totalStudiedInYear = 0
        for ((date, count) in dailyCounts) {
            if (date.year == selectedYear && count > 0) {
                activeDays++
                totalStudiedInYear += count
            }
        }

        var streak = 0
        var cursor = if ((dailyCounts[today] ?: 0) > 0) today else today.minusDays(1)
        while ((dailyCounts[cursor] ?: 0) > 0) {
            streak++
            cursor = cursor.minusDays(1)
        }

        return YearlyHeatmapStats(
            year = selectedYear,
            totalCardsInCollection = totalCardsInCollection,
            activeStudyDays = activeDays,
            currentStreak = streak,
            cardsStudiedInYear = totalStudiedInYear
        )
    }

    private data class DeckAggregateRollup(
        val total: Int,
        val known: Int,
        val difficult: Int,
        val newCards: Int,
        val learningCards: Int,
        val reviewCards: Int
    )

    fun buildDeckCategorizationLabel(
        deck: DeckEntity,
        categoriesById: Map<String, CategoryEntity>
    ): String? {
        val parts = listOfNotNull(
            deck.programCategoryId?.let { categoriesById[it]?.name?.trim() }?.takeIf { it.isNotEmpty() },
            deck.courseCategoryId?.let { categoriesById[it]?.name?.trim() }?.takeIf { it.isNotEmpty() },
            deck.topicCategoryId?.let { categoriesById[it]?.name?.trim() }?.takeIf { it.isNotEmpty() }
        ).distinct()
        if (parts.isNotEmpty()) return parts.joinToString(" › ")
        return deck.categoryId?.let { categoriesById[it]?.name?.trim() }?.takeIf { it.isNotEmpty() }
    }

    fun computeHierarchicalDeckStatsFromAggregates(
        allDecks: List<DeckEntity>,
        aggregates: List<DeckCardAggregate>,
        allCategories: List<CategoryEntity> = emptyList()
    ): Map<String, DeckWithStats> {
        val categoriesById = allCategories.associateBy { it.id }
        val aggByDeck = aggregates.associateBy { it.deckId }
        val childrenByParent = allDecks.groupBy { it.parentDeckId }
        val memo = HashMap<String, DeckAggregateRollup>(allDecks.size)
        val visiting = HashSet<String>()

        fun rollup(deckId: String): DeckAggregateRollup {
            memo[deckId]?.let { return it }
            if (!visiting.add(deckId)) return DeckAggregateRollup(0, 0, 0, 0, 0, 0)
            val own = aggByDeck[deckId]
            var total = own?.totalCount ?: 0
            var known = own?.knownCount ?: 0
            var difficult = own?.difficultCount ?: 0
            var newCards = own?.newCount ?: 0
            var learningCards = own?.learningCount ?: 0
            var reviewCards = own?.reviewCount ?: 0
            childrenByParent[deckId]?.forEach { child ->
                val childRoll = rollup(child.id)
                total += childRoll.total
                known += childRoll.known
                difficult += childRoll.difficult
                newCards += childRoll.newCards
                learningCards += childRoll.learningCards
                reviewCards += childRoll.reviewCards
            }
            visiting.remove(deckId)
            return DeckAggregateRollup(
                total = total,
                known = known,
                difficult = difficult,
                newCards = newCards,
                learningCards = learningCards,
                reviewCards = reviewCards
            ).also { memo[deckId] = it }
        }

        return allDecks.associate { deck ->
            val r = rollup(deck.id)
            val programName = deck.programCategoryId?.let { categoriesById[it]?.name }
            val courseName = deck.courseCategoryId?.let { categoriesById[it]?.name }
            val topicName = deck.topicCategoryId?.let { categoriesById[it]?.name }
            deck.id to DeckWithStats(
                deck = deck,
                totalCards = r.total,
                knownCards = r.known,
                difficultCards = r.difficult,
                categoryName = buildDeckCategorizationLabel(deck, categoriesById),
                subdeckCount = childrenByParent[deck.id]?.size ?: 0,
                newCards = r.newCards,
                learningCards = r.learningCards,
                reviewCards = r.reviewCards,
                programName = programName,
                courseName = courseName,
                topicName = topicName
            )
        }
    }

    fun resolveEffectiveStudyCardFilter(
        selectedFilter: StudyCardFilter?,
        modeStats: DeckModeStats
    ): StudyCardFilter = when {
        selectedFilter == StudyCardFilter.MCQ -> StudyCardFilter.MCQ
        selectedFilter == StudyCardFilter.FLASHCARDS -> StudyCardFilter.FLASHCARDS
        modeStats.hasFlashcards -> StudyCardFilter.FLASHCARDS
        modeStats.hasMcq -> StudyCardFilter.MCQ
        else -> StudyCardFilter.FLASHCARDS
    }

    fun computeDeckModeStatsFromAggregates(
        rootDeckId: String,
        allDecks: List<DeckEntity>,
        aggregates: List<DeckCardAggregate>,
        legacyBasicCards: List<CardEntity> = emptyList(),
        nowMs: Long = System.currentTimeMillis()
    ): DeckModeStats {
        val descendantIds = collectDescendantDeckIds(rootDeckId, allDecks, includeArchived = false)
        val aggByDeck = aggregates.associateBy { it.deckId }
        val directChildren = allDecks.count { it.parentDeckId == rootDeckId && it.deletedAt == null && !it.isArchived }

        var total = 0
        var due = 0
        var newCount = 0
        var learningCount = 0
        var reviewCount = 0
        var easy = 0
        var moderate = 0
        var difficult = 0

        var fcTotal = 0
        var fcDue = 0
        var fcNew = 0
        var fcLearning = 0
        var fcReview = 0
        var fcEasy = 0
        var fcModerate = 0
        var fcDifficult = 0

        var mcqTotal = 0
        var mcqDue = 0
        var mcqNew = 0
        var mcqLearning = 0
        var mcqReview = 0
        var mcqEasy = 0
        var mcqModerate = 0
        var mcqDifficult = 0

        for (did in descendantIds) {
            val agg = aggByDeck[did] ?: continue
            total += agg.totalCount
            due += agg.dueCount
            newCount += agg.newCount
            learningCount += agg.learningCount
            reviewCount += agg.reviewCount
            easy += agg.cramEasyCount
            moderate += agg.cramModerateCount
            difficult += agg.cramDifficultCount

            fcTotal += agg.flashcardCount
            fcDue += agg.flashcardDueCount
            fcNew += agg.flashcardNewCount
            fcLearning += agg.flashcardLearningCount
            fcReview += agg.flashcardReviewCount
            fcEasy += agg.flashcardCramEasyCount
            fcModerate += agg.flashcardCramModerateCount
            fcDifficult += agg.flashcardCramDifficultCount

            mcqTotal += agg.mcqCount
            mcqDue += agg.mcqDueCount
            mcqNew += agg.mcqNewCount
            mcqLearning += agg.mcqLearningCount
            mcqReview += agg.mcqReviewCount
            mcqEasy += agg.mcqCramEasyCount
            mcqModerate += agg.mcqCramModerateCount
            mcqDifficult += agg.mcqCramDifficultCount
        }

        if (legacyBasicCards.isNotEmpty()) {
            val seenIds = HashSet<String>(legacyBasicCards.size)
            for (card in legacyBasicCards) {
                if (card.deletedAt != null) continue
                if (card.deckId !in descendantIds) continue
                if (card.cardType != CardType.BASIC) continue
                if (!seenIds.add(card.id)) continue
                if (CardTypeDetector.resolveEffectiveCardType(card) != CardType.MULTIPLE_CHOICE) continue

                fcTotal = (fcTotal - 1).coerceAtLeast(0)
                mcqTotal += 1

                if (card.status == CardStatus.NEW) {
                    fcNew = (fcNew - 1).coerceAtLeast(0)
                    mcqNew += 1
                } else if (card.dueAt != null && card.dueAt <= nowMs) {
                    fcDue = (fcDue - 1).coerceAtLeast(0)
                    mcqDue += 1
                }

                if (card.status == CardStatus.LEARNING || card.status == CardStatus.RELEARNING) {
                    fcLearning = (fcLearning - 1).coerceAtLeast(0)
                    mcqLearning += 1
                } else if (card.status == CardStatus.REVIEW) {
                    fcReview = (fcReview - 1).coerceAtLeast(0)
                    mcqReview += 1
                }

                when (card.cramDifficulty) {
                    CramDifficulty.EASY -> {
                        fcEasy = (fcEasy - 1).coerceAtLeast(0)
                        mcqEasy += 1
                    }
                    CramDifficulty.MODERATE -> {
                        fcModerate = (fcModerate - 1).coerceAtLeast(0)
                        mcqModerate += 1
                    }
                    CramDifficulty.DIFFICULT -> {
                        fcDifficult = (fcDifficult - 1).coerceAtLeast(0)
                        mcqDifficult += 1
                    }
                    CramDifficulty.NONE -> Unit
                }
            }
        }
        val unassigned = (total - easy - moderate - difficult).coerceAtLeast(0)

        return DeckModeStats(
            childDeckCount = directChildren,
            totalDescendantDecks = (descendantIds.size - 1).coerceAtLeast(0),
            totalCards = total,
            dueCards = due,
            newCards = newCount,
            easyCount = easy,
            moderateCount = moderate,
            difficultCount = difficult,
            unassignedCount = unassigned,
            flashcardCount = fcTotal,
            flashcardDueCards = fcDue,
            flashcardNewCards = fcNew,
            flashcardEasyCount = fcEasy,
            flashcardModerateCount = fcModerate,
            flashcardDifficultCount = fcDifficult,
            mcqCount = mcqTotal,
            mcqDueCards = mcqDue,
            mcqNewCards = mcqNew,
            mcqEasyCount = mcqEasy,
            mcqModerateCount = mcqModerate,
            mcqDifficultCount = mcqDifficult,
            learningCards = learningCount,
            reviewCards = reviewCount,
            flashcardLearningCards = fcLearning,
            flashcardReviewCards = fcReview,
            mcqLearningCards = mcqLearning,
            mcqReviewCards = mcqReview
        )
    }

    fun computeHierarchicalDeckStatsFromProjections(
        allDecks: List<DeckEntity>,
        projections: List<CardStatProjection>,
        allCategories: List<CategoryEntity>
    ): Map<String, DeckWithStats> {
        val categoriesById = allCategories.associateBy { it.id }
        val cardsByDeck = projections.groupBy { it.deckId }
        val activeDecks = allDecks.filter { it.deletedAt == null && !it.isArchived }
        val directChildCountByParent = activeDecks.groupingBy { it.parentDeckId }.eachCount()

        return allDecks.associate { deck ->
            val scopeIds = collectDescendantDeckIds(deck.id, activeDecks, includeArchived = false)
            val seen = HashSet<String>()
            var total = 0
            var known = 0
            var difficult = 0
            var newCards = 0
            var learningCards = 0
            var reviewCards = 0
            for (did in scopeIds) {
                cardsByDeck[did]?.forEach { card ->
                    if (seen.add(card.id)) {
                        total++
                        when (card.status) {
                            CardStatus.REVIEW -> {
                                known++
                                reviewCards++
                            }
                            CardStatus.LEARNING, CardStatus.RELEARNING -> {
                                difficult++
                                learningCards++
                            }
                            CardStatus.NEW -> newCards++
                        }
                    }
                }
            }
            deck.id to DeckWithStats(
                deck = deck,
                totalCards = total,
                knownCards = known,
                difficultCards = difficult,
                categoryName = buildDeckCategorizationLabel(deck, categoriesById),
                subdeckCount = directChildCountByParent[deck.id] ?: 0,
                newCards = newCards,
                learningCards = learningCards,
                reviewCards = reviewCards,
                programName = deck.programCategoryId?.let { categoriesById[it]?.name },
                courseName = deck.courseCategoryId?.let { categoriesById[it]?.name },
                topicName = deck.topicCategoryId?.let { categoriesById[it]?.name }
            )
        }
    }

    fun computeDeckModeStatsFromProjections(
        rootDeckId: String,
        allDecks: List<DeckEntity>,
        projections: List<CardStatProjection>,
        nowMs: Long = System.currentTimeMillis()
    ): DeckModeStats {
        val descendantIds = collectDescendantDeckIds(rootDeckId, allDecks, includeArchived = false)
        val scopeSet = descendantIds.toSet()
        val directChildren = allDecks.count { it.parentDeckId == rootDeckId && it.deletedAt == null && !it.isArchived }
        val seen = HashSet<String>()

        var total = 0
        var due = 0
        var newCount = 0
        var learningCount = 0
        var reviewCount = 0
        var easy = 0
        var moderate = 0
        var difficult = 0
        var unassigned = 0

        var fcTotal = 0
        var fcDue = 0
        var fcNew = 0
        var fcLearning = 0
        var fcReview = 0
        var fcEasy = 0
        var fcModerate = 0
        var fcDifficult = 0

        var mcqTotal = 0
        var mcqDue = 0
        var mcqNew = 0
        var mcqLearning = 0
        var mcqReview = 0
        var mcqEasy = 0
        var mcqModerate = 0
        var mcqDifficult = 0

        for (c in projections) {
            if (c.deckId !in scopeSet || !seen.add(c.id)) continue
            total++
            val isNew = c.status == CardStatus.NEW
            val isLearning = c.status == CardStatus.LEARNING || c.status == CardStatus.RELEARNING
            val isReview = c.status == CardStatus.REVIEW
            val isDue = !isNew && (c.dueAt != null && c.dueAt <= nowMs)
            if (isNew) newCount++ else if (isDue) due++
            if (isLearning) learningCount++
            if (isReview) reviewCount++

            when (c.cramDifficulty) {
                CramDifficulty.EASY -> easy++
                CramDifficulty.MODERATE -> moderate++
                CramDifficulty.DIFFICULT -> difficult++
                CramDifficulty.NONE -> unassigned++
            }

            if (c.cardType == CardType.MULTIPLE_CHOICE) {
                mcqTotal++
                if (isNew) mcqNew++ else if (isDue) mcqDue++
                if (isLearning) mcqLearning++
                if (isReview) mcqReview++
                when (c.cramDifficulty) {
                    CramDifficulty.EASY -> mcqEasy++
                    CramDifficulty.MODERATE -> mcqModerate++
                    CramDifficulty.DIFFICULT -> mcqDifficult++
                    CramDifficulty.NONE -> Unit
                }
            } else {
                fcTotal++
                if (isNew) fcNew++ else if (isDue) fcDue++
                if (isLearning) fcLearning++
                if (isReview) fcReview++
                when (c.cramDifficulty) {
                    CramDifficulty.EASY -> fcEasy++
                    CramDifficulty.MODERATE -> fcModerate++
                    CramDifficulty.DIFFICULT -> fcDifficult++
                    CramDifficulty.NONE -> Unit
                }
            }
        }

        return DeckModeStats(
            childDeckCount = directChildren,
            totalDescendantDecks = (descendantIds.size - 1).coerceAtLeast(0),
            totalCards = total,
            dueCards = due,
            newCards = newCount,
            easyCount = easy,
            moderateCount = moderate,
            difficultCount = difficult,
            unassignedCount = unassigned,
            flashcardCount = fcTotal,
            flashcardDueCards = fcDue,
            flashcardNewCards = fcNew,
            flashcardEasyCount = fcEasy,
            flashcardModerateCount = fcModerate,
            flashcardDifficultCount = fcDifficult,
            mcqCount = mcqTotal,
            mcqDueCards = mcqDue,
            mcqNewCards = mcqNew,
            mcqEasyCount = mcqEasy,
            mcqModerateCount = mcqModerate,
            mcqDifficultCount = mcqDifficult,
            learningCards = learningCount,
            reviewCards = reviewCount,
            flashcardLearningCards = fcLearning,
            flashcardReviewCards = fcReview,
            mcqLearningCards = mcqLearning,
            mcqReviewCards = mcqReview
        )
    }

    fun computeHierarchicalDeckStats(
        allDecks: List<DeckEntity>,
        allCards: List<CardEntity>,
        allCategories: List<CategoryEntity>
    ): Map<String, DeckWithStats> {
        val categoriesById = allCategories.associateBy { it.id }
        val cardsByDeck = allCards.groupBy { it.deckId }
        val activeDecks = allDecks.filter { it.deletedAt == null && !it.isArchived }
        val directChildCountByParent = activeDecks.groupingBy { it.parentDeckId }.eachCount()

        return activeDecks.associate { deck ->
            val scopeIds = collectDescendantDeckIds(deck.id, activeDecks, includeArchived = false)
            val seen = HashSet<String>()
            val uniqueCards = ArrayList<CardEntity>()
            for (did in scopeIds) {
                cardsByDeck[did]?.forEach { card ->
                    if (seen.add(card.id)) {
                        uniqueCards.add(card)
                    }
                }
            }
            val newCards = uniqueCards.count { it.status == CardStatus.NEW }
            val known = uniqueCards.count { it.status == CardStatus.REVIEW }
            val difficult = uniqueCards.count {
                it.status == CardStatus.LEARNING || it.status == CardStatus.RELEARNING
            }
            deck.id to DeckWithStats(
                deck = deck,
                totalCards = uniqueCards.size,
                knownCards = known,
                difficultCards = difficult,
                categoryName = buildDeckCategorizationLabel(deck, categoriesById),
                subdeckCount = directChildCountByParent[deck.id] ?: 0,
                newCards = newCards,
                learningCards = difficult,
                reviewCards = known,
                programName = deck.programCategoryId?.let { categoriesById[it]?.name },
                courseName = deck.courseCategoryId?.let { categoriesById[it]?.name },
                topicName = deck.topicCategoryId?.let { categoriesById[it]?.name }
            )
        }
    }

    fun completionPercent(totalCards: Int, knownCards: Int): Int {
        if (totalCards <= 0) return 0
        return ((knownCards.toFloat() / totalCards.toFloat()) * 100f).toInt().coerceIn(0, 100)
    }

    /**
     * Formats the local device date and 24-hour military time strictly as `M/D/YY HHmm`
     * (no AM/PM, no leading zeros on month/day, zero-padded hour/minute, no extra words).
     */
    fun formatQuickDeckTimestamp(localDateTime: LocalDateTime = LocalDateTime.now()): String {
        val month = localDateTime.monthValue
        val day = localDateTime.dayOfMonth
        val year = (localDateTime.year % 100).toString().padStart(2, '0')
        val hour = localDateTime.hour.toString().padStart(2, '0')
        val minute = localDateTime.minute.toString().padStart(2, '0')
        return "$month/$day/$year $hour$minute"
    }

    /**
     * Returns a unique quick-deck title for [now] against active (non-deleted) [existingDecks].
     * Appends a minimal numeric suffix (` 2`, ` 3`, ...) only when a collision exists.
     */
    fun buildUniqueQuickDeckTitle(
        existingDecks: List<DeckEntity>,
        now: LocalDateTime = LocalDateTime.now()
    ): String {
        val base = formatQuickDeckTimestamp(now)
        val taken = HashSet<String>(existingDecks.size)
        for (deck in existingDecks) {
            if (deck.deletedAt == null) {
                taken.add(deck.title.trim().lowercase())
            }
        }
        val baseLower = base.lowercase()
        if (baseLower !in taken) return base
        var suffix = 2
        while ("$baseLower $suffix" in taken) {
            suffix++
        }
        return "$base $suffix"
    }

    enum class TrashItemType {
        DECK,
        FLASHCARD,
        CATEGORY
    }

    data class TrashTimestampParts(
        val date: String,
        val time: String,
        val combined: String
    )

    sealed class TrashRecord(
        open val selectionKey: String,
        open val type: TrashItemType,
        open val deletedAt: Long
    ) {
        data class DeckRecord(
            val deck: DeckEntity,
            val totalCards: Int,
            val subdeckCount: Int,
            override val deletedAt: Long
        ) : TrashRecord(
            selectionKey = "deck:${deck.id}",
            type = TrashItemType.DECK,
            deletedAt = deletedAt
        )

        data class CardRecord(
            val card: CardEntity,
            val deckTitle: String,
            val parentDeckExists: Boolean,
            val parentDeckIsDeleted: Boolean,
            override val deletedAt: Long
        ) : TrashRecord(
            selectionKey = "card:${card.id}",
            type = TrashItemType.FLASHCARD,
            deletedAt = deletedAt
        )

        data class CategoryRecord(
            val category: CategoryEntity,
            override val deletedAt: Long
        ) : TrashRecord(
            selectionKey = "cat:${category.id}",
            type = TrashItemType.CATEGORY,
            deletedAt = deletedAt
        )
    }

    /**
     * Formats [epochMillis] in the device's local timezone as `M/D/YY` (numeric date, no leading zeros on month/day).
     */
    fun formatTrashDate(epochMillis: Long, zoneId: ZoneId = ZoneId.systemDefault()): String {
        val dt = Instant.ofEpochMilli(epochMillis).atZone(zoneId).toLocalDateTime()
        val year = (dt.year % 100).toString().padStart(2, '0')
        return "${dt.monthValue}/${dt.dayOfMonth}/$year"
    }

    /**
     * Formats [epochMillis] in the device's local timezone as 24-hour military time `HH:mm`.
     */
    fun formatTrashTime(epochMillis: Long, zoneId: ZoneId = ZoneId.systemDefault()): String {
        val dt = Instant.ofEpochMilli(epochMillis).atZone(zoneId).toLocalDateTime()
        val hour = dt.hour.toString().padStart(2, '0')
        val minute = dt.minute.toString().padStart(2, '0')
        return "$hour:$minute"
    }

    /**
     * Formats [epochMillis] in the device's local timezone strictly as `M/D/YY HH:mm`
     * (e.g. `12/27/26 09:45`, `12/27/26 14:32`, `12/27/26 21:08`).
     */
    fun formatTrashTimestamp(epochMillis: Long, zoneId: ZoneId = ZoneId.systemDefault()): String {
        return "${formatTrashDate(epochMillis, zoneId)} ${formatTrashTime(epochMillis, zoneId)}"
    }

    fun formatTrashTimestampParts(epochMillis: Long, zoneId: ZoneId = ZoneId.systemDefault()): TrashTimestampParts {
        val date = formatTrashDate(epochMillis, zoneId)
        val time = formatTrashTime(epochMillis, zoneId)
        return TrashTimestampParts(date = date, time = time, combined = "$date $time")
    }

    /**
     * Builds unified Trash records distinguishing:
     * - Complete deleted decks (grouping subdecks + cards deleted in the same batch under the root deleted deck)
     * - Individually deleted flashcards (cards deleted separately from their parent deck, never duplicating deck-deleted cards)
     * - Deleted categories
     *
     * Sorted by most recently deleted (`deletedAt DESC`).
     */
    fun buildUnifiedTrashRecords(
        allDecksIncludingDeleted: List<DeckEntity>,
        deletedCards: List<CardEntity>,
        deletedCategories: List<CategoryEntity>
    ): List<TrashRecord> {
        val deckById = allDecksIncludingDeleted.associateBy { it.id }
        val childrenByParent = allDecksIncludingDeleted.groupBy { it.parentDeckId }
        val deletedCardsByDeck = deletedCards.filter { it.deletedAt != null }.groupBy { it.deckId }

        val deckRecords = ArrayList<TrashRecord.DeckRecord>()
        for (deck in allDecksIncludingDeleted) {
            val deckDelAt = deck.deletedAt ?: continue
            val parent = deck.parentDeckId?.let { deckById[it] }
            // Skip child decks that were deleted together with their parent in the same batch
            if (parent != null && parent.deletedAt == deckDelAt) {
                continue
            }

            // Collect all descendant decks deleted in the same batch (cycle-safe)
            val visited = HashSet<String>()
            val queue = ArrayDeque<String>()
            queue.add(deck.id)
            visited.add(deck.id)
            var totalCardsInBatch = 0
            var subdeckCount = 0

            while (queue.isNotEmpty()) {
                val curId = queue.removeFirst()
                val curCards = deletedCardsByDeck[curId].orEmpty()
                totalCardsInBatch += curCards.count { it.deletedAt == deckDelAt }
                childrenByParent[curId].orEmpty().forEach { child ->
                    if (child.deletedAt == deckDelAt && visited.add(child.id)) {
                        subdeckCount++
                        queue.add(child.id)
                    }
                }
            }

            deckRecords.add(
                TrashRecord.DeckRecord(
                    deck = deck,
                    totalCards = totalCardsInBatch,
                    subdeckCount = subdeckCount,
                    deletedAt = deckDelAt
                )
            )
        }

        val cardRecords = ArrayList<TrashRecord.CardRecord>()
        for (card in deletedCards) {
            val cardDelAt = card.deletedAt ?: continue
            val parentDeck = deckById[card.deckId]
            // Exclude cards that belong to a deck deletion batch with matching deletedAt
            if (parentDeck != null && parentDeck.deletedAt != null && parentDeck.deletedAt == cardDelAt) {
                continue
            }
            cardRecords.add(
                TrashRecord.CardRecord(
                    card = card,
                    deckTitle = parentDeck?.title?.takeIf { it.isNotBlank() } ?: "Deleted Deck",
                    parentDeckExists = parentDeck != null,
                    parentDeckIsDeleted = parentDeck?.deletedAt != null,
                    deletedAt = cardDelAt
                )
            )
        }

        val categoryRecords = deletedCategories.mapNotNull { cat ->
            val catDelAt = cat.deletedAt ?: return@mapNotNull null
            TrashRecord.CategoryRecord(category = cat, deletedAt = catDelAt)
        }

        return (deckRecords + cardRecords + categoryRecords).sortedWith(
            compareByDescending<TrashRecord> { it.deletedAt }
                .thenBy {
                    when (it) {
                        is TrashRecord.DeckRecord -> it.deck.title.lowercase()
                        is TrashRecord.CardRecord -> it.card.front.lowercase()
                        is TrashRecord.CategoryRecord -> it.category.name.lowercase()
                    }
                }
        )
    }

    /**
     * Collects [rootDeckId] and all descendant deck IDs that share [batchDeletedAt] (cycle-safe).
     */
    fun collectSameBatchDeletedDeckIds(
        rootDeckId: String,
        batchDeletedAt: Long,
        allDecksIncludingDeleted: List<DeckEntity>
    ): List<String> {
        val deckById = allDecksIncludingDeleted.associateBy { it.id }
        val root = deckById[rootDeckId] ?: return emptyList()
        if (root.deletedAt != batchDeletedAt) return emptyList()
        val childrenByParent = allDecksIncludingDeleted.groupBy { it.parentDeckId }
        val result = ArrayList<String>()
        val visited = HashSet<String>()
        val queue = ArrayDeque<String>()
        queue.add(rootDeckId)
        visited.add(rootDeckId)
        while (queue.isNotEmpty()) {
            val curId = queue.removeFirst()
            result.add(curId)
            childrenByParent[curId].orEmpty().forEach { child ->
                if (child.deletedAt == batchDeletedAt && visited.add(child.id)) {
                    queue.add(child.id)
                }
            }
        }
        return result
    }

    enum class TrashFilterMode(val label: String) {
        ALL("All"),
        DECKS("Decks"),
        FLASHCARDS("Flashcards"),
        CATEGORIES("Categories")
    }

    enum class TrashSortOrder(val label: String) {
        NEWEST_FIRST("Newest"),
        OLDEST_FIRST("Oldest"),
        NAME_ASC("Name"),
        CARD_COUNT_DESC("Most cards")
    }

    val TRASH_RETENTION_OPTIONS: List<Int> = listOf(0, 30, 60, 90)
    const val MS_PER_DAY: Long = 86_400_000L

    fun normalizeTrashRetentionDays(rawDays: Int): Int {
        return if (rawDays in TRASH_RETENTION_OPTIONS) rawDays else 0
    }

    fun formatTrashRetentionLabel(days: Int): String = when (days) {
        0 -> "Off"
        else -> "${days}d"
    }

    fun findExpiredTrashRecords(
        records: List<TrashRecord>,
        retentionDays: Int,
        nowMs: Long = System.currentTimeMillis()
    ): List<TrashRecord> {
        if (retentionDays <= 0) return emptyList()
        val cutoff = nowMs - (retentionDays.toLong() * MS_PER_DAY)
        return records.filter { it.deletedAt <= cutoff }
    }

    fun filterAndSortTrashRecords(
        records: List<TrashRecord>,
        filterMode: TrashFilterMode = TrashFilterMode.ALL,
        sortOrder: TrashSortOrder = TrashSortOrder.NEWEST_FIRST,
        searchQuery: String = ""
    ): List<TrashRecord> {
        val needle = searchQuery.trim().lowercase()
        val filtered = records.filter { rec ->
            val typeMatch = when (filterMode) {
                TrashFilterMode.ALL -> true
                TrashFilterMode.DECKS -> rec is TrashRecord.DeckRecord
                TrashFilterMode.FLASHCARDS -> rec is TrashRecord.CardRecord
                TrashFilterMode.CATEGORIES -> rec is TrashRecord.CategoryRecord
            }
            if (!typeMatch) return@filter false
            if (needle.isEmpty()) return@filter true
            when (rec) {
                is TrashRecord.DeckRecord ->
                    rec.deck.title.lowercase().contains(needle) ||
                        rec.deck.description.lowercase().contains(needle)
                is TrashRecord.CardRecord ->
                    rec.deckTitle.lowercase().contains(needle) ||
                        rec.card.front.lowercase().contains(needle) ||
                        rec.card.back.lowercase().contains(needle) ||
                        rec.card.notes.lowercase().contains(needle)
                is TrashRecord.CategoryRecord ->
                    rec.category.name.lowercase().contains(needle) ||
                        rec.category.description.lowercase().contains(needle)
            }
        }

        val nameOf: (TrashRecord) -> String = { rec ->
            when (rec) {
                is TrashRecord.DeckRecord -> rec.deck.title.lowercase()
                is TrashRecord.CardRecord -> "${rec.deckTitle.lowercase()} ${rec.card.front.lowercase()}"
                is TrashRecord.CategoryRecord -> rec.category.name.lowercase()
            }
        }
        val cardCountOf: (TrashRecord) -> Int = { rec ->
            when (rec) {
                is TrashRecord.DeckRecord -> rec.totalCards
                is TrashRecord.CardRecord -> 1
                is TrashRecord.CategoryRecord -> 0
            }
        }

        return when (sortOrder) {
            TrashSortOrder.NEWEST_FIRST -> filtered.sortedWith(
                compareByDescending<TrashRecord> { it.deletedAt }.thenBy(nameOf)
            )
            TrashSortOrder.OLDEST_FIRST -> filtered.sortedWith(
                compareBy<TrashRecord> { it.deletedAt }.thenBy(nameOf)
            )
            TrashSortOrder.NAME_ASC -> filtered.sortedWith(
                compareBy<TrashRecord>(nameOf).thenByDescending { it.deletedAt }
            )
            TrashSortOrder.CARD_COUNT_DESC -> filtered.sortedWith(
                compareByDescending<TrashRecord>(cardCountOf)
                    .thenByDescending { it.deletedAt }
                    .thenBy(nameOf)
            )
        }
    }
}
