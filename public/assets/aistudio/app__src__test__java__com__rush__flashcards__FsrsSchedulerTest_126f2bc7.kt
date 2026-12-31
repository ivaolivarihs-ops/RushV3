package com.rush.flashcards

import com.rush.flashcards.data.local.entity.CardEntity
import com.rush.flashcards.data.local.entity.CardStatus
import com.rush.flashcards.data.local.entity.CramDifficulty
import com.rush.flashcards.data.local.entity.ReviewRating
import com.rush.flashcards.domain.FsrsScheduler
import com.rush.flashcards.domain.SchedulingSettings
import org.junit.Assert.*
import org.junit.Test

class FsrsSchedulerTest {
    private val settings = SchedulingSettings()

    @Test
    fun `new card produces ascending intervals across Again, Hard, Good, Easy`() {
        val card = CardEntity(id = "c1", deckId = "d1", front = "Q", back = "A", status = CardStatus.NEW)
        val previews = FsrsScheduler.previewAll(card, settings, nowMs = 1_000_000L)

        val again = previews[ReviewRating.AGAIN]!!.intervalDays
        val hard = previews[ReviewRating.HARD]!!.intervalDays
        val good = previews[ReviewRating.GOOD]!!.intervalDays
        val easy = previews[ReviewRating.EASY]!!.intervalDays

        assertTrue(again <= hard)
        assertTrue(hard <= good)
        assertTrue(good < easy)
    }

    @Test
    fun `graduated card adapts stability and increases interval on Good`() {
        val card = CardEntity(
            id = "c1",
            deckId = "d1",
            front = "Q",
            back = "A",
            status = CardStatus.REVIEW,
            difficulty = 5.0,
            stability = 4.0,
            intervalDays = 4.0,
            reviewCount = 3,
            lastReviewedAt = 0L
        )
        val fourDaysMs = 4L * 86_400_000L
        val goodOutcome = FsrsScheduler.schedule(card, ReviewRating.GOOD, settings, nowMs = fourDaysMs)
        assertTrue(goodOutcome.intervalDays > card.intervalDays)
        assertTrue(goodOutcome.updatedCard.stability > card.stability)
    }

    @Test
    fun `lapsing on a review card moves it to relearning`() {
        val card = CardEntity(
            id = "c1",
            deckId = "d1",
            front = "Q",
            back = "A",
            status = CardStatus.REVIEW,
            difficulty = 5.0,
            stability = 10.0,
            intervalDays = 10.0,
            reviewCount = 4,
            lastReviewedAt = 0L
        )
        val outcome = FsrsScheduler.schedule(card, ReviewRating.AGAIN, settings, nowMs = 10L * 86_400_000L)
        assertEquals(CardStatus.RELEARNING, outcome.updatedCard.status)
        assertEquals(1, outcome.updatedCard.lapses)
    }

    @Test
    fun `again during learning or relearning does not increment lapses`() {
        val fresh = CardEntity(id = "c-learn", deckId = "d1", front = "Q", back = "A", status = CardStatus.NEW)
        val step1 = FsrsScheduler.schedule(fresh, ReviewRating.GOOD, settings, nowMs = 0L).updatedCard
        val learnAgain = FsrsScheduler.schedule(step1, ReviewRating.AGAIN, settings, nowMs = 60_000L).updatedCard
        assertEquals(CardStatus.LEARNING, learnAgain.status)
        assertEquals(0, learnAgain.lapses)

        val graduated = FsrsScheduler.schedule(step1, ReviewRating.GOOD, settings, nowMs = 600_000L).updatedCard
        val lapsed = FsrsScheduler.schedule(graduated, ReviewRating.AGAIN, settings, nowMs = graduated.dueAt!!).updatedCard
        assertEquals(CardStatus.RELEARNING, lapsed.status)
        assertEquals(1, lapsed.lapses)

        val relearnAgain = FsrsScheduler.schedule(lapsed, ReviewRating.AGAIN, settings, nowMs = lapsed.dueAt!!).updatedCard
        assertEquals(1, relearnAgain.lapses)
    }

    @Test
    fun `deterministic interval fuzzing respects enableFuzz and stays repeatable`() {
        val card = CardEntity(
            id = "c-fuzz",
            deckId = "d1",
            front = "Q",
            back = "A",
            status = CardStatus.REVIEW,
            difficulty = 4.0,
            stability = 15.0,
            intervalDays = 15.0,
            reviewCount = 4,
            lastReviewedAt = 0L
        )
        val fuzzSettings = settings.copy(enableFuzz = true)
        val first = FsrsScheduler.schedule(card, ReviewRating.GOOD, fuzzSettings, nowMs = 15L * 86_400_000L)
        val second = FsrsScheduler.schedule(card, ReviewRating.GOOD, fuzzSettings, nowMs = 15L * 86_400_000L)
        assertEquals(first.intervalDays, second.intervalDays, 0.0)
        assertTrue(first.intervalDays > 15.0)
    }

    @Test
    fun `desiredRetention 0_99 produces shorter interval than 0_95 and hard step 0 averages`() {
        val fresh = CardEntity(id = "c-hard", deckId = "d1", front = "Q", back = "A", status = CardStatus.NEW)
        val hardOutcome = FsrsScheduler.schedule(fresh, ReviewRating.HARD, settings, nowMs = 0L)
        assertEquals("6m", hardOutcome.previewLabel)

        val rev = CardEntity(
            id = "c-ret",
            deckId = "d1",
            front = "Q",
            back = "A",
            status = CardStatus.REVIEW,
            difficulty = 2.12,
            stability = 2.31,
            intervalDays = 2.0,
            reviewCount = 2,
            lastReviewedAt = 0L
        )
        val r95 = FsrsScheduler.schedule(rev, ReviewRating.GOOD, settings.copy(desiredRetention = 0.95), nowMs = 2L * 86_400_000L).intervalDays
        val r99 = FsrsScheduler.schedule(rev, ReviewRating.GOOD, settings.copy(desiredRetention = 0.99), nowMs = 2L * 86_400_000L).intervalDays
        assertTrue(r99 < r95)
    }

    @Test
    fun `unrounded FSRS-6 keeps exact reference precision and respects maxIntervalDays`() {
        val now = 1_750_000_000_000L
        val card = CardEntity(
            id = "prec-card",
            deckId = "deck",
            front = "Q",
            back = "A",
            status = CardStatus.NEW
        )
        val firstGood = FsrsScheduler.schedule(
            card = card,
            rating = ReviewRating.GOOD,
            settings = SchedulingSettings(enableFuzz = false),
            nowMs = now
        )
        assertEquals(2.3065, firstGood.updatedCard.stability, 1e-12)
        assertEquals(2.118103970459015, firstGood.updatedCard.difficulty, 1e-12)

        val longReview = CardEntity(
            id = "cap-card",
            deckId = "deck",
            front = "Q",
            back = "A",
            status = CardStatus.REVIEW,
            difficulty = 2.0,
            stability = 120.0,
            intervalDays = 120.0,
            reviewCount = 10,
            lastReviewedAt = now
        )
        val capped = FsrsScheduler.schedule(
            card = longReview,
            rating = ReviewRating.EASY,
            settings = SchedulingSettings(maxIntervalDays = 30, enableFuzz = false),
            nowMs = now + 120L * 86_400_000L
        )
        assertEquals(30.0, capped.intervalDays, 0.0)
    }

    @Test
    fun `shared 32-bit FNV-1a deterministicFuzzFactor matches Web TypeScript vectors bit-for-bit`() {
        assertEquals(0.909543, FsrsScheduler.deterministicFuzzFactor("card-1", 0), 1e-12)
        assertEquals(0.089382, FsrsScheduler.deterministicFuzzFactor("c-fuzz", 4), 1e-12)
        assertEquals(0.323865, FsrsScheduler.deterministicFuzzFactor("neuro-42", 17), 1e-12)
    }

    @Test
    fun `S-02 and M-05 Recall scheduling preserves manual cramDifficulty and bumps fsrsStateUpdatedAt independently of contentUpdatedAt`() {
        val now = 1_760_000_000_000L
        val manualCard = CardEntity(
            id = "manual-cram",
            deckId = "deck",
            front = "Q",
            back = "A",
            status = CardStatus.NEW,
            cramDifficulty = CramDifficulty.EASY,
            contentUpdatedAt = now - 50_000L,
            fsrsStateUpdatedAt = 0L
        )
        val afterAgain = FsrsScheduler.schedule(manualCard, ReviewRating.AGAIN, SchedulingSettings(), nowMs = now)
        assertEquals(CramDifficulty.EASY, afterAgain.updatedCard.cramDifficulty)
        assertEquals(now, afterAgain.updatedCard.fsrsStateUpdatedAt)
        assertEquals(now - 50_000L, afterAgain.updatedCard.contentUpdatedAt)

        val autoCard = manualCard.copy(id = "auto-cram", cramDifficulty = CramDifficulty.NONE)
        val autoAfterAgain = FsrsScheduler.schedule(autoCard, ReviewRating.AGAIN, SchedulingSettings(), nowMs = now)
        assertEquals(CramDifficulty.DIFFICULT, autoAfterAgain.updatedCard.cramDifficulty)
    }

    @Test
    fun `S-04 single learning step graduates NEW card on GOOD and clamps negative learningStepIndex`() {
        val now = 1_760_000_000_000L
        val card = CardEntity(
            id = "single-step",
            deckId = "deck",
            front = "Q",
            back = "A",
            status = CardStatus.NEW,
            learningStepIndex = -2
        )
        val settings = SchedulingSettings(learningStepsMinutes = listOf(10), enableFuzz = false)
        val outcome = FsrsScheduler.schedule(card, ReviewRating.GOOD, settings, nowMs = now)
        assertEquals(CardStatus.REVIEW, outcome.updatedCard.status)
        assertTrue(outcome.intervalDays >= 1.0)
        assertEquals(0, outcome.updatedCard.learningStepIndex)
    }
}
