package com.rush.flashcards.data.local.entity

import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey
import kotlinx.serialization.Serializable

@Serializable
@Entity(
    tableName = "categories",
    indices = [
        Index("isPinned"),
        Index("parentCategoryId"),
        Index(value = ["parentCategoryId", "deletedAt", "level"]),
        Index(value = ["deletedAt", "level", "isPinned", "sortOrder", "name"])
    ]
)
data class CategoryEntity(
    @PrimaryKey val id: String,
    val name: String,
    val parentCategoryId: String? = null,
    val level: CategoryLevel = CategoryLevel.GENERAL,
    val description: String = "",
    val colorHex: String = "#7C4DFF",
    val isPinned: Boolean = false,
    val sortOrder: Int = 0,
    val createdAt: Long = System.currentTimeMillis(),
    val updatedAt: Long = System.currentTimeMillis(),
    val deletedAt: Long? = null
)
