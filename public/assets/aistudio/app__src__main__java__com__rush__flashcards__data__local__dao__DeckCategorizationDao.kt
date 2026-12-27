package com.rush.flashcards.data.local.dao

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import androidx.room.Upsert
import com.rush.flashcards.data.local.entity.DeckCategorizationEntity

data class ProgramCategorizationSummary(
    val programNodeId: String,
    val programName: String,
    val programCategoryId: String?,
    val deckCount: Int
)

@Dao
interface DeckCategorizationDao {
    @Query("SELECT * FROM deck_categorization WHERE deckId = :deckId")
    suspend fun getByDeckId(deckId: String): DeckCategorizationEntity?

    @Query("SELECT * FROM deck_categorization WHERE deckId IN (:deckIds)")
    suspend fun getByDeckIds(deckIds: List<String>): List<DeckCategorizationEntity>

    @Query("SELECT * FROM deck_categorization ORDER BY deckId ASC LIMIT :limit OFFSET :offset")
    suspend fun getPage(limit: Int, offset: Int): List<DeckCategorizationEntity>

    @Query("SELECT COUNT(*) FROM deck_categorization")
    suspend fun getCount(): Int

    @Query("SELECT * FROM deck_categorization WHERE programNodeId = :programNodeId ORDER BY deckId ASC LIMIT :limit OFFSET :offset")
    suspend fun getByProgramNodeIdPaged(programNodeId: String, limit: Int, offset: Int): List<DeckCategorizationEntity>

    @Query("SELECT * FROM deck_categorization WHERE courseNodeId = :courseNodeId ORDER BY deckId ASC LIMIT :limit OFFSET :offset")
    suspend fun getByCourseNodeIdPaged(courseNodeId: String, limit: Int, offset: Int): List<DeckCategorizationEntity>

    @Query("SELECT * FROM deck_categorization WHERE majorTopicNodeId = :majorTopicNodeId ORDER BY deckId ASC LIMIT :limit OFFSET :offset")
    suspend fun getByMajorTopicNodeIdPaged(majorTopicNodeId: String, limit: Int, offset: Int): List<DeckCategorizationEntity>

    @Query(
        """
        SELECT programNodeId AS programNodeId,
               MAX(programName) AS programName,
               MAX(programCategoryId) AS programCategoryId,
               COUNT(*) AS deckCount
        FROM deck_categorization
        WHERE programNodeId IS NOT NULL
          AND programName IS NOT NULL
          AND source NOT IN ('UNCATEGORIZED', 'NORMAL')
          AND assignedLevel != 'UNCLASSIFIED'
        GROUP BY programNodeId
        ORDER BY programName ASC
        """
    )
    suspend fun getProgramSummariesOnce(): List<ProgramCategorizationSummary>

    @Query("SELECT MAX(schemaVersion) FROM deck_categorization")
    suspend fun getMaxSchemaVersion(): Int?

    @Query("SELECT MAX(updatedAt) FROM deck_categorization")
    suspend fun getLatestUpdatedAt(): Long?

    @Upsert
    suspend fun upsert(record: DeckCategorizationEntity)

    @Upsert
    suspend fun upsertAll(records: List<DeckCategorizationEntity>)

    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insertIgnore(records: List<DeckCategorizationEntity>)

    @Query("DELETE FROM deck_categorization WHERE deckId IN (:deckIds)")
    suspend fun deleteByDeckIds(deckIds: List<String>)

    @Query("DELETE FROM deck_categorization WHERE deckId NOT IN (SELECT id FROM decks WHERE deletedAt IS NULL)")
    suspend fun pruneOrphanedRecords()

    @Query("DELETE FROM deck_categorization")
    suspend fun deleteAll()
}
