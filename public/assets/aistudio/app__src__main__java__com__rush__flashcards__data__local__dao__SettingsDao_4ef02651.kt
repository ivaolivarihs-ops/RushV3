package com.rush.flashcards.data.local.dao

import androidx.room.*
import com.rush.flashcards.data.local.entity.AppSettingsEntity
import kotlinx.coroutines.flow.Flow

@Dao
interface SettingsDao {
    // Never load legacy oversized categorization blobs into CursorWindow during startup settings reads.
    @Query("SELECT * FROM app_settings WHERE key != 'rush_hierarchy_categorization_v1'")
    fun observeAll(): Flow<List<AppSettingsEntity>>

    @Query("SELECT * FROM app_settings WHERE key != 'rush_hierarchy_categorization_v1'")
    suspend fun getAllOnce(): List<AppSettingsEntity>

    @Query("SELECT value FROM app_settings WHERE key = :key")
    suspend fun getValue(key: String): String?

    @Query("SELECT LENGTH(value) FROM app_settings WHERE key = :key")
    suspend fun getValueLength(key: String): Int?

    @Query("SELECT SUBSTR(value, :startOneBased, :length) FROM app_settings WHERE key = :key")
    suspend fun getValueSlice(key: String, startOneBased: Int, length: Int): String?

    @Query("DELETE FROM app_settings WHERE key = :key")
    suspend fun deleteByKey(key: String)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun set(setting: AppSettingsEntity)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertAll(settings: List<AppSettingsEntity>)

    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insertIgnore(settings: List<AppSettingsEntity>)
}
