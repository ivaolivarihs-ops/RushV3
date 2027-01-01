package com.rush.flashcards.data.local.dao

import androidx.room.*
import com.rush.flashcards.data.local.entity.CardEntity
import com.rush.flashcards.data.local.entity.CardStatus
import com.rush.flashcards.data.local.entity.CardType
import com.rush.flashcards.data.local.entity.CramDifficulty
import kotlinx.coroutines.flow.Flow

data class CardStatProjection(
    val id: String,
    val deckId: String,
    val status: CardStatus,
    val cramDifficulty: CramDifficulty,
    val dueAt: Long?,
    val cardType: CardType = CardType.BASIC
)

data class CardFrontBackProjection(
    val front: String,
    val back: String
)

data class CardAnalyticsProjection(
    val id: String,
    val deckId: String,
    val categoryId: String?,
    val cardType: CardType,
    val isFavorite: Boolean,
    val cramDifficulty: CramDifficulty,
    val cramReviewCount: Int,
    val lastCramStudiedAt: Long?,
    val status: CardStatus,
    val difficulty: Double,
    val stability: Double,
    val intervalDays: Double,
    val reviewCount: Int,
    val correctCount: Int,
    val lapses: Int,
    val lastReviewedAt: Long?,
    val dueAt: Long?,
    val createdAt: Long,
    val updatedAt: Long
) {
    fun toAnalyticsCardEntity(front: String = "", back: String = ""): CardEntity = CardEntity(
        id = id,
        deckId = deckId,
        front = front,
        back = back,
        notes = "",
        categoryId = categoryId,
        cardType = cardType,
        typeMetadataJson = null,
        isFavorite = isFavorite,
        cramDifficulty = cramDifficulty,
        cramReviewCount = cramReviewCount,
        lastCramStudiedAt = lastCramStudiedAt,
        status = status,
        difficulty = difficulty,
        stability = stability,
        intervalDays = intervalDays,
        reviewCount = reviewCount,
        correctCount = correctCount,
        lapses = lapses,
        lastReviewedAt = lastReviewedAt,
        dueAt = dueAt,
        createdAt = createdAt,
        updatedAt = updatedAt
    )
}

data class DeckCardAggregate(
    val deckId: String,
    val totalCount: Int,
    val knownCount: Int,
    val difficultCount: Int,
    val newCount: Int,
    val dueCount: Int,
    val cramEasyCount: Int,
    val cramModerateCount: Int,
    val cramDifficultCount: Int,
    val flashcardCount: Int = 0,
    val flashcardNewCount: Int = 0,
    val flashcardDueCount: Int = 0,
    val flashcardCramEasyCount: Int = 0,
    val flashcardCramModerateCount: Int = 0,
    val flashcardCramDifficultCount: Int = 0,
    val mcqCount: Int = 0,
    val mcqNewCount: Int = 0,
    val mcqDueCount: Int = 0,
    val mcqCramEasyCount: Int = 0,
    val mcqCramModerateCount: Int = 0,
    val mcqCramDifficultCount: Int = 0,
    val learningCount: Int = 0,
    val reviewCount: Int = 0,
    val flashcardLearningCount: Int = 0,
    val mcqLearningCount: Int = 0,
    val flashcardReviewCount: Int = 0,
    val mcqReviewCount: Int = 0
)

data class CardSearchHit(
    @Embedded val card: CardEntity,
    val deckTitle: String
)

@Dao
interface CardDao {
    @Query("SELECT * FROM cards WHERE deletedAt IS NULL ORDER BY createdAt DESC LIMIT :limit")
    fun observeRecentlyAdded(limit: Int = 200): Flow<List<CardEntity>>

    @Query("UPDATE cards SET deckId = :newDeckId, updatedAt = :updatedAt, contentUpdatedAt = MAX(contentUpdatedAt, :updatedAt) WHERE id IN (:cardIds)")
    suspend fun moveCardsToDeck(cardIds: List<String>, newDeckId: String, updatedAt: Long = System.currentTimeMillis())

    @Query("UPDATE cards SET deletedAt = :deletedAt, updatedAt = MAX(updatedAt, :deletedAt) WHERE id IN (:cardIds)")
    suspend fun softDeleteCards(cardIds: List<String>, deletedAt: Long = System.currentTimeMillis())

    @Query("SELECT id, deckId, status, cramDifficulty, dueAt, cardType FROM cards WHERE deletedAt IS NULL")
    fun observeStatProjections(): Flow<List<CardStatProjection>>

    @Query("""
        SELECT deckId,
               COUNT(*) AS totalCount,
               COALESCE(SUM(CASE WHEN status = 'REVIEW' THEN 1 ELSE 0 END), 0) AS knownCount,
               COALESCE(SUM(CASE WHEN cramDifficulty = 'DIFFICULT' OR (cramDifficulty = 'NONE' AND (status = 'RELEARNING' OR status = 'LEARNING')) THEN 1 ELSE 0 END), 0) AS difficultCount,
               COALESCE(SUM(CASE WHEN status = 'NEW' THEN 1 ELSE 0 END), 0) AS newCount,
               COALESCE(SUM(CASE WHEN status != 'NEW' AND dueAt IS NOT NULL AND dueAt <= (CAST(strftime('%s','now') AS INTEGER) * 1000) THEN 1 ELSE 0 END), 0) AS dueCount,
               COALESCE(SUM(CASE WHEN cramDifficulty = 'EASY' THEN 1 ELSE 0 END), 0) AS cramEasyCount,
               COALESCE(SUM(CASE WHEN cramDifficulty = 'MODERATE' THEN 1 ELSE 0 END), 0) AS cramModerateCount,
               COALESCE(SUM(CASE WHEN cramDifficulty = 'DIFFICULT' THEN 1 ELSE 0 END), 0) AS cramDifficultCount,
               COALESCE(SUM(CASE WHEN cardType != 'MULTIPLE_CHOICE' THEN 1 ELSE 0 END), 0) AS flashcardCount,
               COALESCE(SUM(CASE WHEN cardType != 'MULTIPLE_CHOICE' AND status = 'NEW' THEN 1 ELSE 0 END), 0) AS flashcardNewCount,
               COALESCE(SUM(CASE WHEN cardType != 'MULTIPLE_CHOICE' AND status != 'NEW' AND dueAt IS NOT NULL AND dueAt <= (CAST(strftime('%s','now') AS INTEGER) * 1000) THEN 1 ELSE 0 END), 0) AS flashcardDueCount,
               COALESCE(SUM(CASE WHEN cardType != 'MULTIPLE_CHOICE' AND cramDifficulty = 'EASY' THEN 1 ELSE 0 END), 0) AS flashcardCramEasyCount,
               COALESCE(SUM(CASE WHEN cardType != 'MULTIPLE_CHOICE' AND cramDifficulty = 'MODERATE' THEN 1 ELSE 0 END), 0) AS flashcardCramModerateCount,
               COALESCE(SUM(CASE WHEN cardType != 'MULTIPLE_CHOICE' AND cramDifficulty = 'DIFFICULT' THEN 1 ELSE 0 END), 0) AS flashcardCramDifficultCount,
               COALESCE(SUM(CASE WHEN cardType = 'MULTIPLE_CHOICE' THEN 1 ELSE 0 END), 0) AS mcqCount,
               COALESCE(SUM(CASE WHEN cardType = 'MULTIPLE_CHOICE' AND status = 'NEW' THEN 1 ELSE 0 END), 0) AS mcqNewCount,
               COALESCE(SUM(CASE WHEN cardType = 'MULTIPLE_CHOICE' AND status != 'NEW' AND dueAt IS NOT NULL AND dueAt <= (CAST(strftime('%s','now') AS INTEGER) * 1000) THEN 1 ELSE 0 END), 0) AS mcqDueCount,
               COALESCE(SUM(CASE WHEN cardType = 'MULTIPLE_CHOICE' AND cramDifficulty = 'EASY' THEN 1 ELSE 0 END), 0) AS mcqCramEasyCount,
               COALESCE(SUM(CASE WHEN cardType = 'MULTIPLE_CHOICE' AND cramDifficulty = 'MODERATE' THEN 1 ELSE 0 END), 0) AS mcqCramModerateCount,
               COALESCE(SUM(CASE WHEN cardType = 'MULTIPLE_CHOICE' AND cramDifficulty = 'DIFFICULT' THEN 1 ELSE 0 END), 0) AS mcqCramDifficultCount,
               COALESCE(SUM(CASE WHEN status IN ('LEARNING', 'RELEARNING') THEN 1 ELSE 0 END), 0) AS learningCount,
               COALESCE(SUM(CASE WHEN status = 'REVIEW' THEN 1 ELSE 0 END), 0) AS reviewCount,
               COALESCE(SUM(CASE WHEN cardType != 'MULTIPLE_CHOICE' AND status IN ('LEARNING', 'RELEARNING') THEN 1 ELSE 0 END), 0) AS flashcardLearningCount,
               COALESCE(SUM(CASE WHEN cardType = 'MULTIPLE_CHOICE' AND status IN ('LEARNING', 'RELEARNING') THEN 1 ELSE 0 END), 0) AS mcqLearningCount,
               COALESCE(SUM(CASE WHEN cardType != 'MULTIPLE_CHOICE' AND status = 'REVIEW' THEN 1 ELSE 0 END), 0) AS flashcardReviewCount,
               COALESCE(SUM(CASE WHEN cardType = 'MULTIPLE_CHOICE' AND status = 'REVIEW' THEN 1 ELSE 0 END), 0) AS mcqReviewCount
        FROM cards
        WHERE deletedAt IS NULL
        GROUP BY deckId
    """)
    fun observeDeckCardAggregates(): Flow<List<DeckCardAggregate>>

    @Query("""
        SELECT deckId,
               COUNT(*) AS totalCount,
               COALESCE(SUM(CASE WHEN status = 'REVIEW' THEN 1 ELSE 0 END), 0) AS knownCount,
               COALESCE(SUM(CASE WHEN cramDifficulty = 'DIFFICULT' OR (cramDifficulty = 'NONE' AND (status = 'RELEARNING' OR status = 'LEARNING')) THEN 1 ELSE 0 END), 0) AS difficultCount,
               COALESCE(SUM(CASE WHEN status = 'NEW' THEN 1 ELSE 0 END), 0) AS newCount,
               COALESCE(SUM(CASE WHEN status != 'NEW' AND dueAt IS NOT NULL AND dueAt <= :nowMs THEN 1 ELSE 0 END), 0) AS dueCount,
               COALESCE(SUM(CASE WHEN cramDifficulty = 'EASY' THEN 1 ELSE 0 END), 0) AS cramEasyCount,
               COALESCE(SUM(CASE WHEN cramDifficulty = 'MODERATE' THEN 1 ELSE 0 END), 0) AS cramModerateCount,
               COALESCE(SUM(CASE WHEN cramDifficulty = 'DIFFICULT' THEN 1 ELSE 0 END), 0) AS cramDifficultCount,
               COALESCE(SUM(CASE WHEN cardType != 'MULTIPLE_CHOICE' THEN 1 ELSE 0 END), 0) AS flashcardCount,
               COALESCE(SUM(CASE WHEN cardType != 'MULTIPLE_CHOICE' AND status = 'NEW' THEN 1 ELSE 0 END), 0) AS flashcardNewCount,
               COALESCE(SUM(CASE WHEN cardType != 'MULTIPLE_CHOICE' AND status != 'NEW' AND dueAt IS NOT NULL AND dueAt <= :nowMs THEN 1 ELSE 0 END), 0) AS flashcardDueCount,
               COALESCE(SUM(CASE WHEN cardType != 'MULTIPLE_CHOICE' AND cramDifficulty = 'EASY' THEN 1 ELSE 0 END), 0) AS flashcardCramEasyCount,
               COALESCE(SUM(CASE WHEN cardType != 'MULTIPLE_CHOICE' AND cramDifficulty = 'MODERATE' THEN 1 ELSE 0 END), 0) AS flashcardCramModerateCount,
               COALESCE(SUM(CASE WHEN cardType != 'MULTIPLE_CHOICE' AND cramDifficulty = 'DIFFICULT' THEN 1 ELSE 0 END), 0) AS flashcardCramDifficultCount,
               COALESCE(SUM(CASE WHEN cardType = 'MULTIPLE_CHOICE' THEN 1 ELSE 0 END), 0) AS mcqCount,
               COALESCE(SUM(CASE WHEN cardType = 'MULTIPLE_CHOICE' AND status = 'NEW' THEN 1 ELSE 0 END), 0) AS mcqNewCount,
               COALESCE(SUM(CASE WHEN cardType = 'MULTIPLE_CHOICE' AND status != 'NEW' AND dueAt IS NOT NULL AND dueAt <= :nowMs THEN 1 ELSE 0 END), 0) AS mcqDueCount,
               COALESCE(SUM(CASE WHEN cardType = 'MULTIPLE_CHOICE' AND cramDifficulty = 'EASY' THEN 1 ELSE 0 END), 0) AS mcqCramEasyCount,
               COALESCE(SUM(CASE WHEN cardType = 'MULTIPLE_CHOICE' AND cramDifficulty = 'MODERATE' THEN 1 ELSE 0 END), 0) AS mcqCramModerateCount,
               COALESCE(SUM(CASE WHEN cardType = 'MULTIPLE_CHOICE' AND cramDifficulty = 'DIFFICULT' THEN 1 ELSE 0 END), 0) AS mcqCramDifficultCount,
               COALESCE(SUM(CASE WHEN status IN ('LEARNING', 'RELEARNING') THEN 1 ELSE 0 END), 0) AS learningCount,
               COALESCE(SUM(CASE WHEN status = 'REVIEW' THEN 1 ELSE 0 END), 0) AS reviewCount,
               COALESCE(SUM(CASE WHEN cardType != 'MULTIPLE_CHOICE' AND status IN ('LEARNING', 'RELEARNING') THEN 1 ELSE 0 END), 0) AS flashcardLearningCount,
               COALESCE(SUM(CASE WHEN cardType = 'MULTIPLE_CHOICE' AND status IN ('LEARNING', 'RELEARNING') THEN 1 ELSE 0 END), 0) AS mcqLearningCount,
               COALESCE(SUM(CASE WHEN cardType != 'MULTIPLE_CHOICE' AND status = 'REVIEW' THEN 1 ELSE 0 END), 0) AS flashcardReviewCount,
               COALESCE(SUM(CASE WHEN cardType = 'MULTIPLE_CHOICE' AND status = 'REVIEW' THEN 1 ELSE 0 END), 0) AS mcqReviewCount
        FROM cards
        WHERE deletedAt IS NULL
        GROUP BY deckId
    """)
    suspend fun getDeckCardAggregatesOnce(nowMs: Long = System.currentTimeMillis()): List<DeckCardAggregate>

    @Query("SELECT id, deckId, status, cramDifficulty, dueAt, cardType FROM cards WHERE deletedAt IS NULL")
    suspend fun getStatProjectionsOnce(): List<CardStatProjection>

    @Query("SELECT * FROM cards WHERE deletedAt IS NULL AND cardType = 'BASIC' AND front LIKE '%A.%'")
    fun observeLegacyBasicMcqCandidates(): Flow<List<CardEntity>>

    @Query("SELECT * FROM cards WHERE deletedAt IS NULL AND cardType = 'BASIC' AND front LIKE '%A.%'")
    suspend fun getLegacyBasicMcqCandidatesOnce(): List<CardEntity>

    @Query("SELECT * FROM cards WHERE deckId = :deckId AND deletedAt IS NULL ORDER BY sortOrder ASC, createdAt ASC LIMIT :limit OFFSET :offset")
    suspend fun getByDeckPagedOnce(deckId: String, limit: Int, offset: Int): List<CardEntity>

    @Query("SELECT COUNT(*) FROM cards WHERE deckId = :deckId AND deletedAt IS NULL")
    fun observeCountByDeck(deckId: String): Flow<Int>

    @Query("SELECT COUNT(*) FROM cards WHERE deckId = :deckId AND deletedAt IS NULL")
    suspend fun getCountByDeckOnce(deckId: String): Int

    @Query("SELECT id FROM cards WHERE deckId = :deckId AND deletedAt IS NULL ORDER BY sortOrder ASC, createdAt ASC")
    suspend fun getCardIdsByDeckOnce(deckId: String): List<String>

    @Query("SELECT COUNT(*) FROM cards WHERE deletedAt IS NULL")
    fun observeTotalCount(): Flow<Int>

    @Query("SELECT * FROM cards WHERE deletedAt IS NULL LIMIT :limit OFFSET :offset")
    suspend fun getPagedOnce(limit: Int, offset: Int): List<CardEntity>

    @Query("SELECT * FROM cards WHERE deletedAt IS NULL")
    fun observeAll(): Flow<List<CardEntity>>

    @Query("SELECT * FROM cards WHERE deckId = :deckId AND deletedAt IS NULL ORDER BY sortOrder ASC, createdAt ASC")
    fun observeByDeck(deckId: String): Flow<List<CardEntity>>

    @Query("SELECT * FROM cards WHERE deletedAt IS NOT NULL ORDER BY deletedAt DESC")
    fun observeDeleted(): Flow<List<CardEntity>>

    @Query("SELECT * FROM cards WHERE deckId = :deckId AND deletedAt IS NULL ORDER BY sortOrder ASC, createdAt ASC")
    suspend fun getByDeckOnce(deckId: String): List<CardEntity>

    @Query("SELECT * FROM cards WHERE deckId IN (:deckIds) AND deletedAt IS NULL")
    suspend fun getByDeckIdsOnce(deckIds: List<String>): List<CardEntity>

    @Query("SELECT * FROM cards WHERE id IN (:cardIds)")
    suspend fun getByIdsIncludingDeleted(cardIds: List<String>): List<CardEntity>

    @Query("SELECT * FROM cards WHERE deletedAt IS NULL")
    suspend fun getAllOnce(): List<CardEntity>

    @Query("SELECT * FROM cards")
    suspend fun getAllIncludingDeletedOnce(): List<CardEntity>

    @Query(
        """
        SELECT id, deckId, categoryId, cardType, isFavorite, cramDifficulty, cramReviewCount,
               lastCramStudiedAt, status, difficulty, stability, intervalDays, reviewCount,
               correctCount, lapses, lastReviewedAt, dueAt, createdAt, updatedAt
        FROM cards
        WHERE deletedAt IS NULL
        """
    )
    suspend fun getAnalyticsProjectionsOnce(): List<CardAnalyticsProjection>

    @Query("SELECT front, back FROM cards WHERE deletedAt IS NULL ORDER BY id LIMIT :limit OFFSET :offset")
    suspend fun getFrontBackPagedOnce(limit: Int, offset: Int): List<CardFrontBackProjection>

    @Query("SELECT MAX(updatedAt) FROM cards WHERE deletedAt IS NULL")
    suspend fun getLatestUpdatedAt(): Long?

    @Query("""
        SELECT c.*, d.title AS deckTitle
        FROM cards c
        INNER JOIN decks d ON d.id = c.deckId AND d.deletedAt IS NULL AND d.isArchived = 0
        WHERE c.deletedAt IS NULL AND c.isFavorite = 1
          AND (:query = '' OR c.front LIKE '%' || :query || '%' OR c.back LIKE '%' || :query || '%' OR d.title LIKE '%' || :query || '%')
        ORDER BY c.updatedAt DESC
    """)
    fun observeFavoriteHits(query: String): Flow<List<CardSearchHit>>

    @Query("""
        SELECT c.*, d.title AS deckTitle
        FROM cards c
        INNER JOIN decks d ON d.id = c.deckId AND d.deletedAt IS NULL AND d.isArchived = 0
        WHERE c.deletedAt IS NULL
          AND (c.front LIKE '%' || :query || '%'
           OR c.back LIKE '%' || :query || '%'
           OR c.notes LIKE '%' || :query || '%')
        ORDER BY c.isFavorite DESC, c.updatedAt DESC
        LIMIT 100
    """)
    suspend fun searchCards(query: String): List<CardSearchHit>

    @Query("SELECT * FROM cards WHERE id = :id")
    suspend fun getById(id: String): CardEntity?

    // Use @Upsert instead of REPLACE so updating an existing card never triggers
    // FOREIGN KEY ON DELETE CASCADE on card_images or review_history.
    @Upsert
    suspend fun upsert(card: CardEntity)

    @Upsert
    suspend fun upsertAll(cards: List<CardEntity>)

    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insertIgnore(cards: List<CardEntity>)

    @Update
    suspend fun updateAll(cards: List<CardEntity>)

    @Query("UPDATE cards SET isFavorite = :isFavorite, updatedAt = :updatedAt, contentUpdatedAt = MAX(contentUpdatedAt, :updatedAt) WHERE id = :id")
    suspend fun setFavorite(id: String, isFavorite: Boolean, updatedAt: Long = System.currentTimeMillis())

    @Query("UPDATE cards SET cramDifficulty = :cramDifficulty, lastCramStudiedAt = MAX(COALESCE(lastCramStudiedAt, 0), :updatedAt), contentUpdatedAt = CASE WHEN contentUpdatedAt > 0 THEN contentUpdatedAt ELSE CASE WHEN updatedAt > 0 THEN updatedAt ELSE createdAt END END, updatedAt = :updatedAt WHERE id = :id")
    suspend fun setCramDifficulty(id: String, cramDifficulty: CramDifficulty, updatedAt: Long = System.currentTimeMillis())

    @Query("UPDATE cards SET cramReviewCount = cramReviewCount + 1, lastCramStudiedAt = :studiedAt, contentUpdatedAt = CASE WHEN contentUpdatedAt > 0 THEN contentUpdatedAt ELSE CASE WHEN updatedAt > 0 THEN updatedAt ELSE createdAt END END, updatedAt = :studiedAt WHERE id = :id")
    suspend fun recordCramPractice(id: String, studiedAt: Long = System.currentTimeMillis())

    @Query("UPDATE cards SET deckId = :newDeckId, updatedAt = :updatedAt, contentUpdatedAt = MAX(contentUpdatedAt, :updatedAt) WHERE id = :id")
    suspend fun moveToDeck(id: String, newDeckId: String, updatedAt: Long = System.currentTimeMillis())

    @Query("UPDATE cards SET categoryId = :categoryId, updatedAt = :updatedAt, contentUpdatedAt = MAX(contentUpdatedAt, :updatedAt) WHERE id = :id")
    suspend fun setCategory(id: String, categoryId: String?, updatedAt: Long = System.currentTimeMillis())

    @Query("UPDATE cards SET categoryId = NULL, updatedAt = :updatedAt, contentUpdatedAt = MAX(contentUpdatedAt, :updatedAt) WHERE categoryId = :categoryId")
    suspend fun clearCategoryFromCards(categoryId: String, updatedAt: Long = System.currentTimeMillis())

    @Query("UPDATE cards SET deletedAt = :deletedAt, updatedAt = MAX(updatedAt, :updatedAt), contentUpdatedAt = CASE WHEN :deletedAt IS NULL THEN MAX(contentUpdatedAt, :updatedAt) ELSE contentUpdatedAt END WHERE id = :id")
    suspend fun setDeletedAt(id: String, deletedAt: Long?, updatedAt: Long = System.currentTimeMillis())

    @Query("UPDATE cards SET deletedAt = :deletedAt, updatedAt = MAX(updatedAt, :updatedAt), contentUpdatedAt = CASE WHEN :deletedAt IS NULL THEN MAX(contentUpdatedAt, :updatedAt) ELSE contentUpdatedAt END WHERE deckId = :deckId")
    suspend fun setDeletedAtForDeck(deckId: String, deletedAt: Long?, updatedAt: Long = System.currentTimeMillis())

    @Query("DELETE FROM cards WHERE id = :id")
    suspend fun deleteById(id: String)

    @Query("DELETE FROM cards WHERE id IN (:cardIds)")
    suspend fun deleteByIds(cardIds: List<String>)

    @Query("DELETE FROM cards WHERE deletedAt IS NOT NULL")
    suspend fun permanentlyDeleteAllTrashed(): Int

    @Query("DELETE FROM cards")
    suspend fun deleteAll()

    @Query("UPDATE cards SET deletedAt = :deletedAt, updatedAt = MAX(updatedAt, :deletedAt) WHERE deckId = :deckId AND deletedAt IS NULL")
    suspend fun setDeletedAtForDeckIfActive(deckId: String, deletedAt: Long)

    @Query("UPDATE cards SET deletedAt = :newDeletedAt, updatedAt = MAX(updatedAt, :updatedAt), contentUpdatedAt = CASE WHEN :newDeletedAt IS NULL THEN MAX(contentUpdatedAt, :updatedAt) ELSE contentUpdatedAt END WHERE deckId IN (:deckIds) AND deletedAt = :expectedDeletedAt")
    suspend fun setDeletedAtForDecksMatchingBatch(deckIds: List<String>, expectedDeletedAt: Long, newDeletedAt: Long?, updatedAt: Long = System.currentTimeMillis())

    @Query("UPDATE cards SET deletedAt = NULL, updatedAt = MAX(updatedAt, :updatedAt), contentUpdatedAt = MAX(contentUpdatedAt, :updatedAt) WHERE id IN (:cardIds) AND deletedAt IS NOT NULL")
    suspend fun restoreCardsByIds(cardIds: List<String>, updatedAt: Long = System.currentTimeMillis()): Int

    @Query("UPDATE cards SET deckId = :newDeckId, deletedAt = NULL, updatedAt = :updatedAt, contentUpdatedAt = MAX(contentUpdatedAt, :updatedAt) WHERE id = :cardId AND deletedAt IS NOT NULL")
    suspend fun setDeckAndRestore(cardId: String, newDeckId: String, updatedAt: Long = System.currentTimeMillis()): Int

    @Query("DELETE FROM cards WHERE deckId IN (:deckIds) AND deletedAt IS NOT NULL")
    suspend fun deleteAllDeletedByDeckIds(deckIds: List<String>)

    @Query("SELECT * FROM cards WHERE deckId IN (:deckIds) AND deletedAt IS NOT NULL ORDER BY sortOrder ASC, createdAt ASC")
    suspend fun getDeletedByDeckIdsOnce(deckIds: List<String>): List<CardEntity>

    @Query("SELECT * FROM cards WHERE deletedAt IS NOT NULL ORDER BY deletedAt DESC")
    suspend fun getDeletedOnce(): List<CardEntity>

    @Query("SELECT id FROM cards")
    suspend fun getAllIdsOnce(): List<String>

    @Query("UPDATE cards SET categoryId = NULL, updatedAt = :updatedAt, contentUpdatedAt = MAX(contentUpdatedAt, :updatedAt) WHERE categoryId IN (:categoryIds)")
    suspend fun clearCategoryFromCardsBatch(categoryIds: List<String>, updatedAt: Long = System.currentTimeMillis())

    @Query("UPDATE cards SET updatedAt = :updatedAt, contentUpdatedAt = MAX(contentUpdatedAt, :updatedAt) WHERE id = :id")
    suspend fun touchContentUpdatedAt(id: String, updatedAt: Long = System.currentTimeMillis())
}
