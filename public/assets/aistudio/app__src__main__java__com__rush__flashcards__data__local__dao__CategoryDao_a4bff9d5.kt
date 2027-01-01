package com.rush.flashcards.data.local.dao

import androidx.room.*
import com.rush.flashcards.data.local.entity.CategoryEntity
import com.rush.flashcards.data.local.entity.CategoryLevel
import kotlinx.coroutines.flow.Flow

@Dao
interface CategoryDao {
    @Query("SELECT * FROM categories WHERE deletedAt IS NULL ORDER BY isPinned DESC, sortOrder ASC, name ASC")
    fun observeAll(): Flow<List<CategoryEntity>>

    @Query("SELECT * FROM categories WHERE deletedAt IS NULL AND level = :level ORDER BY isPinned DESC, sortOrder ASC, name ASC")
    fun observeByLevel(level: CategoryLevel): Flow<List<CategoryEntity>>

    @Query("SELECT * FROM categories WHERE deletedAt IS NOT NULL ORDER BY deletedAt DESC")
    fun observeDeleted(): Flow<List<CategoryEntity>>

    @Query("SELECT * FROM categories WHERE deletedAt IS NULL ORDER BY isPinned DESC, sortOrder ASC, name ASC")
    suspend fun getAllOnce(): List<CategoryEntity>

    @Query("SELECT * FROM categories WHERE deletedAt IS NULL AND level = :level ORDER BY isPinned DESC, sortOrder ASC, name ASC")
    suspend fun getByLevelOnce(level: CategoryLevel): List<CategoryEntity>

    @Query(
        """
        SELECT * FROM categories
        WHERE deletedAt IS NULL
          AND parentCategoryId = :courseId
          AND (level = 'TOPIC' OR level = 'GENERAL')
        ORDER BY sortOrder ASC, name ASC
        """
    )
    fun observeTopicsByCourse(courseId: String): Flow<List<CategoryEntity>>

    @Query(
        """
        SELECT * FROM categories
        WHERE deletedAt IS NULL
          AND parentCategoryId = :courseId
          AND (level = 'TOPIC' OR level = 'GENERAL')
        ORDER BY sortOrder ASC, name ASC
        """
    )
    suspend fun getTopicsByCourseOnce(courseId: String): List<CategoryEntity>

    @Query("SELECT * FROM categories ORDER BY sortOrder ASC, name ASC")
    suspend fun getAllIncludingDeletedOnce(): List<CategoryEntity>

    @Query("SELECT * FROM categories WHERE id = :id")
    suspend fun getById(id: String): CategoryEntity?

    @Query("SELECT * FROM categories WHERE deletedAt IS NULL AND name LIKE '%' || :query || '%' ORDER BY name ASC")
    suspend fun search(query: String): List<CategoryEntity>

    // Use @Upsert instead of REPLACE so updating an existing category never triggers
    // FOREIGN KEY ON DELETE SET_NULL on decks or cards.
    @Upsert
    suspend fun upsert(category: CategoryEntity)

    @Upsert
    suspend fun upsertAll(categories: List<CategoryEntity>)

    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insertIgnore(categories: List<CategoryEntity>)

    @Update
    suspend fun updateAll(categories: List<CategoryEntity>)

    @Query("UPDATE categories SET name = :name, updatedAt = :updatedAt WHERE id = :id")
    suspend fun rename(id: String, name: String, updatedAt: Long = System.currentTimeMillis())

    @Query("UPDATE categories SET isPinned = :isPinned, updatedAt = :updatedAt WHERE id = :id")
    suspend fun setPinned(id: String, isPinned: Boolean, updatedAt: Long = System.currentTimeMillis())

    @Query("UPDATE categories SET deletedAt = :deletedAt, updatedAt = MAX(updatedAt, :updatedAt) WHERE id = :id")
    suspend fun setDeletedAt(id: String, deletedAt: Long?, updatedAt: Long = System.currentTimeMillis())

    @Query("SELECT * FROM categories WHERE deletedAt IS NULL AND parentCategoryId = :parentId ORDER BY sortOrder ASC, name ASC")
    suspend fun getChildrenOnce(parentId: String): List<CategoryEntity>

    @Query("UPDATE categories SET parentCategoryId = :newParentId, updatedAt = :updatedAt WHERE parentCategoryId = :oldParentId")
    suspend fun reparentChildren(oldParentId: String, newParentId: String?, updatedAt: Long = System.currentTimeMillis())

    @Query("DELETE FROM categories WHERE id = :id")
    suspend fun permanentlyDelete(id: String)

    @Query("DELETE FROM categories WHERE deletedAt IS NOT NULL")
    suspend fun permanentlyDeleteAllTrashed(): Int

    @Query("DELETE FROM categories")
    suspend fun deleteAll()

    @Query("SELECT * FROM categories WHERE id IN (:ids)")
    suspend fun getByIds(ids: List<String>): List<CategoryEntity>

    @Query("SELECT * FROM categories WHERE deletedAt IS NULL AND parentCategoryId IN (:parentIds) ORDER BY sortOrder ASC, name ASC")
    suspend fun getChildrenByParentIdsOnce(parentIds: List<String>): List<CategoryEntity>

    @Query("UPDATE categories SET deletedAt = :deletedAt, updatedAt = :updatedAt WHERE id IN (:ids)")
    suspend fun setDeletedAtBatch(ids: List<String>, deletedAt: Long?, updatedAt: Long = System.currentTimeMillis())

    @Query("SELECT MAX(deletedAt) FROM categories WHERE deletedAt IS NOT NULL")
    suspend fun getLatestDeletedTimestamp(): Long?

    @Query("SELECT * FROM categories WHERE deletedAt = :deletedAt ORDER BY sortOrder ASC, name ASC")
    suspend fun getDeletedByTimestampOnce(deletedAt: Long): List<CategoryEntity>

    @Query("SELECT * FROM categories WHERE deletedAt IS NULL ORDER BY isPinned DESC, sortOrder ASC, name ASC LIMIT :limit OFFSET :offset")
    suspend fun getPagedOnce(limit: Int, offset: Int): List<CategoryEntity>

    @Query("SELECT * FROM categories WHERE deletedAt IS NULL AND level = :level ORDER BY isPinned DESC, sortOrder ASC, name ASC LIMIT :limit OFFSET :offset")
    suspend fun getByLevelPagedOnce(level: CategoryLevel, limit: Int, offset: Int): List<CategoryEntity>

    @Query("SELECT COUNT(*) FROM categories WHERE deletedAt IS NULL")
    suspend fun getActiveCountOnce(): Int

    @Query("SELECT * FROM categories WHERE deletedAt IS NOT NULL ORDER BY deletedAt DESC")
    suspend fun getDeletedOnce(): List<CategoryEntity>
}
