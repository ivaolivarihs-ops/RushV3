package com.rush.flashcards.data.local

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.TypeConverters
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase
import com.rush.flashcards.data.local.dao.*
import com.rush.flashcards.data.local.entity.*
import com.rush.flashcards.domain.HierarchyCategorizer

@Database(
    entities = [
        CategoryEntity::class,
        DeckEntity::class,
        CardEntity::class,
        CardImageEntity::class,
        ReviewHistoryEntity::class,
        AppSettingsEntity::class,
        ActivityLogEntity::class,
        DiagnosticAssessmentEntity::class,
        DiagnosticQuestionResultEntity::class,
        DeckNoteEntity::class,
        CramSessionEntity::class,
        CramQuestionStateEntity::class,
        FsrsParameterSetEntity::class,
        DeckCategorizationEntity::class
    ],
    version = 18,
    exportSchema = true
)
@TypeConverters(Converters::class)
abstract class RushDatabase : RoomDatabase() {
    abstract fun categoryDao(): CategoryDao
    abstract fun deckDao(): DeckDao
    abstract fun cardDao(): CardDao
    abstract fun cardImageDao(): CardImageDao
    abstract fun reviewHistoryDao(): ReviewHistoryDao
    abstract fun settingsDao(): SettingsDao
    abstract fun activityLogDao(): ActivityLogDao
    abstract fun diagnosticDao(): DiagnosticDao
    abstract fun noteDao(): NoteDao
    abstract fun cramSessionDao(): CramSessionDao
    abstract fun fsrsParameterSetDao(): FsrsParameterSetDao
    abstract fun deckCategorizationDao(): DeckCategorizationDao

    companion object {
        @Volatile
        private var INSTANCE: RushDatabase? = null

        const val DATABASE_NAME = "rush_flashcards.db"
        const val CURRENT_SCHEMA_VERSION = 18

        private fun hasColumn(db: SupportSQLiteDatabase, table: String, column: String): Boolean {
            return db.query("PRAGMA table_info($table)").use { cursor ->
                val nameIdx = cursor.getColumnIndex("name")
                var found = false
                while (cursor.moveToNext()) {
                    if (nameIdx >= 0 && cursor.getString(nameIdx) == column) {
                        found = true
                        break
                    }
                }
                found
            }
        }

        /**
         * v1 -> v2: Legacy bridge migration so version 1 installations can upgrade cleanly
         * through the full migration chain without hitting a missing migration path.
         */
        val MIGRATION_1_2 = object : Migration(1, 2) {
            override fun migrate(db: SupportSQLiteDatabase) {
                if (!hasColumn(db, "decks", "isArchived")) {
                    db.execSQL("ALTER TABLE decks ADD COLUMN isArchived INTEGER NOT NULL DEFAULT 0")
                }
                if (!hasColumn(db, "decks", "isPinned")) {
                    db.execSQL("ALTER TABLE decks ADD COLUMN isPinned INTEGER NOT NULL DEFAULT 0")
                }
                if (!hasColumn(db, "decks", "deletedAt")) {
                    db.execSQL("ALTER TABLE decks ADD COLUMN deletedAt INTEGER")
                }
                if (!hasColumn(db, "cards", "deletedAt")) {
                    db.execSQL("ALTER TABLE cards ADD COLUMN deletedAt INTEGER")
                }
                if (!hasColumn(db, "categories", "deletedAt")) {
                    db.execSQL("ALTER TABLE categories ADD COLUMN deletedAt INTEGER")
                }
                if (!hasColumn(db, "review_history", "deletedAt")) {
                    db.execSQL("ALTER TABLE review_history ADD COLUMN deletedAt INTEGER")
                }
            }
        }

        val MIGRATION_2_3 = object : Migration(2, 3) {
            override fun migrate(db: SupportSQLiteDatabase) {
                if (!hasColumn(db, "decks", "parentDeckId")) {
                    db.execSQL("ALTER TABLE decks ADD COLUMN parentDeckId TEXT")
                }
                if (!hasColumn(db, "decks", "isMainDeck")) {
                    db.execSQL("ALTER TABLE decks ADD COLUMN isMainDeck INTEGER NOT NULL DEFAULT 0")
                }
                db.execSQL("CREATE INDEX IF NOT EXISTS index_decks_parentDeckId ON decks(parentDeckId)")
            }
        }

        val MIGRATION_3_4 = object : Migration(3, 4) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL("ALTER TABLE cards ADD COLUMN cramDifficulty TEXT NOT NULL DEFAULT 'NONE'")
                db.execSQL("CREATE INDEX IF NOT EXISTS index_cards_cramDifficulty ON cards(cramDifficulty)")
            }
        }

        val MIGRATION_4_5 = object : Migration(4, 5) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL("ALTER TABLE cards ADD COLUMN cramReviewCount INTEGER NOT NULL DEFAULT 0")
                db.execSQL("ALTER TABLE cards ADD COLUMN lastCramStudiedAt INTEGER")
            }
        }

        val MIGRATION_5_6 = object : Migration(5, 6) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL("ALTER TABLE decks ADD COLUMN sortOrder INTEGER NOT NULL DEFAULT 0")
                db.execSQL("ALTER TABLE decks ADD COLUMN activityClearedAt INTEGER")
            }
        }

        val MIGRATION_6_7 = object : Migration(6, 7) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL(
                    "CREATE TABLE IF NOT EXISTS activity_logs (" +
                        "id TEXT NOT NULL PRIMARY KEY, " +
                        "type TEXT NOT NULL, " +
                        "itemName TEXT NOT NULL, " +
                        "deckId TEXT, " +
                        "deckPath TEXT, " +
                        "details TEXT NOT NULL DEFAULT '', " +
                        "timestamp INTEGER NOT NULL)"
                )
            }
        }

        val MIGRATION_7_8 = object : Migration(7, 8) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL("CREATE INDEX IF NOT EXISTS index_cards_deck_deleted_sort ON cards(deckId, deletedAt, sortOrder, createdAt)")
                db.execSQL("CREATE INDEX IF NOT EXISTS index_cards_deleted_status_due ON cards(deletedAt, status, dueAt)")
                db.execSQL("CREATE INDEX IF NOT EXISTS index_history_deleted_reviewed ON review_history(deletedAt, reviewedAt)")
                db.execSQL("CREATE INDEX IF NOT EXISTS index_categories_deleted_name ON categories(deletedAt, name)")
                db.execSQL("UPDATE decks SET categoryId = NULL WHERE categoryId IN (SELECT id FROM categories WHERE LOWER(TRIM(name)) = 'uncategorized')")
                db.execSQL("DELETE FROM categories WHERE LOWER(TRIM(name)) = 'uncategorized'")
            }
        }

        val MIGRATION_8_9 = object : Migration(8, 9) {
            override fun migrate(db: SupportSQLiteDatabase) {
                if (!hasColumn(db, "cards", "categoryId")) {
                    db.execSQL("ALTER TABLE cards ADD COLUMN categoryId TEXT REFERENCES categories(id) ON DELETE SET NULL")
                }
                if (!hasColumn(db, "cards", "cardType")) {
                    db.execSQL("ALTER TABLE cards ADD COLUMN cardType TEXT NOT NULL DEFAULT 'BASIC'")
                }
                if (!hasColumn(db, "cards", "typeMetadataJson")) {
                    db.execSQL("ALTER TABLE cards ADD COLUMN typeMetadataJson TEXT")
                }
                db.execSQL("CREATE INDEX IF NOT EXISTS index_cards_categoryId ON cards(categoryId)")
                db.execSQL("CREATE INDEX IF NOT EXISTS index_cards_cardType ON cards(cardType)")
                db.execSQL("CREATE INDEX IF NOT EXISTS index_cards_category_deleted ON cards(categoryId, deletedAt)")
                // Ensure categories.parentCategoryId exists BEFORE creating its index (fixes v8->v9 crash).
                if (!hasColumn(db, "categories", "parentCategoryId")) {
                    db.execSQL("ALTER TABLE categories ADD COLUMN parentCategoryId TEXT")
                }
                db.execSQL("CREATE INDEX IF NOT EXISTS index_categories_parentCategoryId ON categories(parentCategoryId)")
            }
        }

        val MIGRATION_9_10 = object : Migration(9, 10) {
            override fun migrate(db: SupportSQLiteDatabase) {
                // Ensure categories.parentCategoryId exists even on older DBs migrated through v8->v9
                val hasParentCategoryId = db.query("PRAGMA table_info(categories)").use { cursor ->
                    val nameIdx = cursor.getColumnIndex("name")
                    var found = false
                    while (cursor.moveToNext()) {
                        if (nameIdx >= 0 && cursor.getString(nameIdx) == "parentCategoryId") {
                            found = true
                            break
                        }
                    }
                    found
                }
                if (!hasParentCategoryId) {
                    db.execSQL("ALTER TABLE categories ADD COLUMN parentCategoryId TEXT")
                }
                db.execSQL("CREATE INDEX IF NOT EXISTS index_categories_parentCategoryId ON categories(parentCategoryId)")

                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS diagnostic_assessments (
                        id TEXT NOT NULL PRIMARY KEY,
                        startedAt INTEGER NOT NULL,
                        completedAt INTEGER,
                        status TEXT NOT NULL,
                        currentQuestionIndex INTEGER NOT NULL,
                        totalQuestions INTEGER NOT NULL,
                        correctCount INTEGER NOT NULL,
                        incorrectCount INTEGER NOT NULL,
                        unansweredCount INTEGER NOT NULL,
                        accuracyPercent INTEGER NOT NULL,
                        difficultCount INTEGER NOT NULL,
                        moderateCount INTEGER NOT NULL,
                        neverTakenCount INTEGER NOT NULL,
                        discoveredCategorizedCount INTEGER NOT NULL,
                        discoveredUncategorizedCount INTEGER NOT NULL,
                        totalDurationMs INTEGER NOT NULL,
                        updatedAt INTEGER NOT NULL
                    )
                    """.trimIndent()
                )
                db.execSQL("CREATE INDEX IF NOT EXISTS index_diagnostic_assessments_status ON diagnostic_assessments(status)")
                db.execSQL("CREATE INDEX IF NOT EXISTS index_diagnostic_assessments_completedAt ON diagnostic_assessments(completedAt)")
                db.execSQL("CREATE INDEX IF NOT EXISTS index_diagnostic_assessments_startedAt ON diagnostic_assessments(startedAt)")

                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS diagnostic_question_results (
                        id TEXT NOT NULL PRIMARY KEY,
                        assessmentId TEXT NOT NULL,
                        orderIndex INTEGER NOT NULL,
                        cardId TEXT NOT NULL,
                        sourceDeckId TEXT NOT NULL,
                        sourceDeckTitleSnapshot TEXT NOT NULL,
                        questionTextSnapshot TEXT NOT NULL,
                        choicesJsonSnapshot TEXT NOT NULL,
                        correctAnswerSnapshot TEXT NOT NULL,
                        rationaleSnapshot TEXT NOT NULL,
                        selectedAnswer TEXT,
                        isCorrect INTEGER NOT NULL,
                        isUnanswered INTEGER NOT NULL,
                        responseTimeMs INTEGER NOT NULL,
                        classificationSnapshot TEXT NOT NULL,
                        categoryIdSnapshot TEXT,
                        categoryNameSnapshot TEXT,
                        wasPreviouslyAttempted INTEGER NOT NULL,
                        previousDiagnosticAppearances INTEGER NOT NULL,
                        wasAutoCategorized INTEGER NOT NULL,
                        needsManualCategorization INTEGER NOT NULL,
                        questionStartedAt INTEGER,
                        questionDeadlineAt INTEGER,
                        answeredAt INTEGER,
                        FOREIGN KEY(assessmentId) REFERENCES diagnostic_assessments(id) ON DELETE CASCADE
                    )
                    """.trimIndent()
                )
                db.execSQL("CREATE INDEX IF NOT EXISTS index_diagnostic_question_results_assessmentId ON diagnostic_question_results(assessmentId)")
                db.execSQL("CREATE INDEX IF NOT EXISTS index_diagnostic_question_results_cardId ON diagnostic_question_results(cardId)")
                db.execSQL("CREATE INDEX IF NOT EXISTS index_diagnostic_question_results_sourceDeckId ON diagnostic_question_results(sourceDeckId)")
                db.execSQL("CREATE INDEX IF NOT EXISTS index_diagnostic_question_results_categoryIdSnapshot ON diagnostic_question_results(categoryIdSnapshot)")
                db.execSQL("CREATE INDEX IF NOT EXISTS index_diagnostic_question_results_assessmentId_orderIndex ON diagnostic_question_results(assessmentId, orderIndex)")
            }
        }

        val MIGRATION_10_11 = object : Migration(10, 11) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS deck_notes (
                        id TEXT NOT NULL PRIMARY KEY,
                        deckId TEXT NOT NULL,
                        title TEXT NOT NULL,
                        contentJson TEXT NOT NULL,
                        plainTextPreview TEXT NOT NULL DEFAULT '',
                        contentHash TEXT NOT NULL DEFAULT '',
                        sortOrder INTEGER NOT NULL DEFAULT 0,
                        createdAt INTEGER NOT NULL,
                        updatedAt INTEGER NOT NULL,
                        deletedAt INTEGER,
                        FOREIGN KEY(deckId) REFERENCES decks(id) ON DELETE CASCADE
                    )
                    """.trimIndent()
                )
                db.execSQL("CREATE INDEX IF NOT EXISTS index_deck_notes_deckId ON deck_notes(deckId)")
                db.execSQL("CREATE INDEX IF NOT EXISTS index_deck_notes_deckId_deletedAt ON deck_notes(deckId, deletedAt)")
                db.execSQL("CREATE INDEX IF NOT EXISTS index_deck_notes_contentHash ON deck_notes(contentHash)")
            }
        }

        val MIGRATION_11_12 = object : Migration(11, 12) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS cram_sessions (
                        id TEXT NOT NULL PRIMARY KEY,
                        deckId TEXT NOT NULL,
                        difficultyFilterKey TEXT NOT NULL DEFAULT 'ALL',
                        cardFilterKey TEXT NOT NULL DEFAULT 'MCQ',
                        status TEXT NOT NULL,
                        currentIndex INTEGER NOT NULL DEFAULT 0,
                        totalQuestions INTEGER NOT NULL DEFAULT 0,
                        evaluatedCount INTEGER NOT NULL DEFAULT 0,
                        correctCount INTEGER NOT NULL DEFAULT 0,
                        wrongCount INTEGER NOT NULL DEFAULT 0,
                        scoreOutOf100 INTEGER NOT NULL DEFAULT 0,
                        accuracyPercent INTEGER NOT NULL DEFAULT 0,
                        cardIdsOrderJson TEXT NOT NULL DEFAULT '[]',
                        startedAt INTEGER NOT NULL,
                        completedAt INTEGER,
                        updatedAt INTEGER NOT NULL,
                        FOREIGN KEY(deckId) REFERENCES decks(id) ON DELETE CASCADE
                    )
                    """.trimIndent()
                )
                db.execSQL("CREATE INDEX IF NOT EXISTS index_cram_sessions_deckId ON cram_sessions(deckId)")
                db.execSQL("CREATE INDEX IF NOT EXISTS index_cram_sessions_status ON cram_sessions(status)")
                db.execSQL("CREATE INDEX IF NOT EXISTS index_cram_sessions_completedAt ON cram_sessions(completedAt)")
                db.execSQL(
                    "CREATE INDEX IF NOT EXISTS index_cram_sessions_deckId_difficultyFilterKey_cardFilterKey_status " +
                        "ON cram_sessions(deckId, difficultyFilterKey, cardFilterKey, status)"
                )

                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS cram_question_states (
                        id TEXT NOT NULL PRIMARY KEY,
                        sessionId TEXT NOT NULL,
                        cardId TEXT NOT NULL,
                        orderIndex INTEGER NOT NULL DEFAULT 0,
                        selectedChoiceLabel TEXT,
                        isRationaleRevealed INTEGER NOT NULL DEFAULT 0,
                        evaluation TEXT,
                        evaluatedAt INTEGER,
                        updatedAt INTEGER NOT NULL,
                        FOREIGN KEY(sessionId) REFERENCES cram_sessions(id) ON DELETE CASCADE
                    )
                    """.trimIndent()
                )
                db.execSQL("CREATE INDEX IF NOT EXISTS index_cram_question_states_sessionId ON cram_question_states(sessionId)")
                db.execSQL("CREATE INDEX IF NOT EXISTS index_cram_question_states_cardId ON cram_question_states(cardId)")
                db.execSQL(
                    "CREATE UNIQUE INDEX IF NOT EXISTS index_cram_question_states_sessionId_cardId " +
                        "ON cram_question_states(sessionId, cardId)"
                )
            }
        }

        private fun seedDefaultFsrsParameterSet(db: SupportSQLiteDatabase) {
            db.execSQL(
                "INSERT OR IGNORE INTO fsrs_parameter_sets " +
                    "(parameterSetId, schedulerVersion, algorithmName, parameters, source, createdAt, activatedAt, isActive) " +
                    "VALUES ('default_fsrs6_v1', 'FSRS-6-v1', 'FSRS-6', " +
                    "'${FsrsParameterSetEntity.DEFAULT_PARAMETERS_JSON}', " +
                    "'DEFAULT', strftime('%s','now') * 1000, strftime('%s','now') * 1000, 1)"
            )
        }

        val MIGRATION_12_13 = object : Migration(12, 13) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL("ALTER TABLE review_history ADD COLUMN reviewType TEXT NOT NULL DEFAULT 'SCHEDULED'")
                db.execSQL("ALTER TABLE review_history ADD COLUMN schedulerVersion TEXT NOT NULL DEFAULT 'FSRS-6-v1'")
                db.execSQL("ALTER TABLE review_history ADD COLUMN parameterSetId TEXT NOT NULL DEFAULT 'default_fsrs6_v1'")
                db.execSQL("UPDATE review_history SET reviewType = 'SCHEDULED' WHERE UPPER(TRIM(reviewType)) = 'RECALL'")
                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS fsrs_parameter_sets (
                        parameterSetId TEXT NOT NULL PRIMARY KEY,
                        schedulerVersion TEXT NOT NULL,
                        algorithmName TEXT NOT NULL,
                        parameters TEXT NOT NULL,
                        source TEXT NOT NULL,
                        createdAt INTEGER NOT NULL,
                        activatedAt INTEGER,
                        isActive INTEGER NOT NULL
                    )
                    """.trimIndent()
                )
                db.execSQL("CREATE INDEX IF NOT EXISTS index_fsrs_parameter_sets_isActive ON fsrs_parameter_sets(isActive)")
                seedDefaultFsrsParameterSet(db)
            }
        }

        val MIGRATION_13_14 = object : Migration(13, 14) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL("ALTER TABLE categories ADD COLUMN level TEXT NOT NULL DEFAULT 'GENERAL'")
                db.execSQL("ALTER TABLE decks ADD COLUMN programCategoryId TEXT")
                db.execSQL("ALTER TABLE decks ADD COLUMN courseCategoryId TEXT")
                db.execSQL("ALTER TABLE decks ADD COLUMN topicCategoryId TEXT")
                db.execSQL("CREATE INDEX IF NOT EXISTS index_decks_programCategoryId ON decks(programCategoryId)")
                db.execSQL("CREATE INDEX IF NOT EXISTS index_decks_courseCategoryId ON decks(courseCategoryId)")
                db.execSQL("CREATE INDEX IF NOT EXISTS index_decks_topicCategoryId ON decks(topicCategoryId)")
                db.execSQL("ALTER TABLE cram_question_states ADD COLUMN isSkipped INTEGER NOT NULL DEFAULT 0")
            }
        }

        val MIGRATION_14_15 = object : Migration(14, 15) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL("ALTER TABLE categories ADD COLUMN isPinned INTEGER NOT NULL DEFAULT 0")
                db.execSQL("CREATE INDEX IF NOT EXISTS index_categories_isPinned ON categories(isPinned)")
            }
        }

        /**
         * v15 -> v16: Eliminates the single-row 2 MB CursorWindow crash by moving per-deck
         * categorization metadata out of `app_settings` into the normalized, indexed
         * `deck_categorization` table and adding composite category hierarchy indexes.
         *
         * Legacy `app_settings` values (even when already >2 MB, e.g. 3.5 MB–100 MB) are read
         * in 512 KB SQLite `SUBSTR()` slices so migration itself never overflows CursorWindow.
         */
        val MIGRATION_15_16 = object : Migration(15, 16) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL("CREATE INDEX IF NOT EXISTS index_categories_parentCategoryId ON categories(parentCategoryId)")
                db.execSQL(
                    "CREATE INDEX IF NOT EXISTS index_categories_parentCategoryId_deletedAt_level " +
                        "ON categories(parentCategoryId, deletedAt, level)"
                )
                db.execSQL(
                    "CREATE INDEX IF NOT EXISTS index_categories_deletedAt_level_isPinned_sortOrder_name " +
                        "ON categories(deletedAt, level, isPinned, sortOrder, name)"
                )

                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS deck_categorization (
                        deckId TEXT NOT NULL PRIMARY KEY,
                        schemaVersion INTEGER NOT NULL DEFAULT 2,
                        assignedLevel TEXT NOT NULL,
                        source TEXT NOT NULL DEFAULT 'AUTO',
                        confidence REAL NOT NULL DEFAULT 0.75,
                        reason TEXT NOT NULL DEFAULT '',
                        parentDeckId TEXT,
                        programNodeId TEXT,
                        programName TEXT,
                        programCategoryId TEXT,
                        courseNodeId TEXT,
                        courseName TEXT,
                        courseCategoryId TEXT,
                        majorTopicNodeId TEXT,
                        majorTopicName TEXT,
                        majorTopicCategoryId TEXT,
                        subtopicNodeId TEXT,
                        subtopicName TEXT,
                        subtopicCategoryId TEXT,
                        specificAreaNodeId TEXT,
                        specificAreaName TEXT,
                        specificAreaCategoryId TEXT,
                        updatedAt INTEGER NOT NULL,
                        confirmedAt INTEGER,
                        FOREIGN KEY(deckId) REFERENCES decks(id) ON DELETE CASCADE
                    )
                    """.trimIndent()
                )
                db.execSQL("CREATE INDEX IF NOT EXISTS index_deck_categorization_assignedLevel ON deck_categorization(assignedLevel)")
                db.execSQL("CREATE INDEX IF NOT EXISTS index_deck_categorization_source ON deck_categorization(source)")
                db.execSQL("CREATE INDEX IF NOT EXISTS index_deck_categorization_parentDeckId ON deck_categorization(parentDeckId)")
                db.execSQL(
                    "CREATE INDEX IF NOT EXISTS index_deck_categorization_programNodeId_courseNodeId " +
                        "ON deck_categorization(programNodeId, courseNodeId)"
                )
                db.execSQL(
                    "CREATE INDEX IF NOT EXISTS index_deck_categorization_courseNodeId_majorTopicNodeId " +
                        "ON deck_categorization(courseNodeId, majorTopicNodeId)"
                )
                db.execSQL(
                    "CREATE INDEX IF NOT EXISTS index_deck_categorization_majorTopicNodeId_subtopicNodeId " +
                        "ON deck_categorization(majorTopicNodeId, subtopicNodeId)"
                )
                db.execSQL("CREATE INDEX IF NOT EXISTS index_deck_categorization_programCategoryId ON deck_categorization(programCategoryId)")
                db.execSQL("CREATE INDEX IF NOT EXISTS index_deck_categorization_courseCategoryId ON deck_categorization(courseCategoryId)")
                db.execSQL("CREATE INDEX IF NOT EXISTS index_deck_categorization_majorTopicCategoryId ON deck_categorization(majorTopicCategoryId)")

                migrateLegacyCategorizationBlobInChunks(db)
            }
        }

        private fun migrateLegacyCategorizationBlobInChunks(db: SupportSQLiteDatabase) {
            val legacyKey = HierarchyCategorizer.SETTINGS_METADATA_KEY
            val totalLen = db.query(
                "SELECT LENGTH(value) FROM app_settings WHERE key = ?",
                arrayOf(legacyKey)
            ).use { cursor ->
                if (cursor.moveToFirst() && !cursor.isNull(0)) cursor.getInt(0) else 0
            }
            if (totalLen <= 0) {
                db.execSQL("DELETE FROM app_settings WHERE key = ?", arrayOf(legacyKey))
                return
            }

            // Read in 512 KB slices so even an already-oversized >2 MB legacy JSON blob never crashes CursorWindow.
            val chunkSize = 512 * 1024
            val sb = StringBuilder(totalLen.coerceAtMost(8 * 1024 * 1024))
            var offset = 1
            while (offset <= totalLen) {
                val slice = db.query(
                    "SELECT SUBSTR(value, ?, ?) FROM app_settings WHERE key = ?",
                    arrayOf<Any>(offset, chunkSize, legacyKey)
                ).use { cursor ->
                    if (cursor.moveToFirst() && !cursor.isNull(0)) cursor.getString(0) else ""
                }
                if (slice.isEmpty()) break
                sb.append(slice)
                offset += slice.length
            }

            val parsed = runCatching { HierarchyCategorizer.decodeMetadata(sb.toString()) }.getOrNull()
            if (parsed == null) {
                // Corrupt or unreadable legacy blob: remove it so startup can never crash; repository will re-reconcile from Room tables.
                db.execSQL("DELETE FROM app_settings WHERE key = ?", arrayOf(legacyKey))
                return
            }

            // Collect valid deck IDs so FK(deckId -> decks.id) never fails on orphaned legacy entries.
            val existingDeckIds = HashSet<String>()
            db.query("SELECT id FROM decks").use { cursor ->
                while (cursor.moveToNext()) {
                    if (!cursor.isNull(0)) existingDeckIds.add(cursor.getString(0))
                }
            }

            val insertStmt = db.compileStatement(
                """
                INSERT OR REPLACE INTO deck_categorization (
                    deckId, schemaVersion, assignedLevel, source, confidence, reason, parentDeckId,
                    programNodeId, programName, programCategoryId,
                    courseNodeId, courseName, courseCategoryId,
                    majorTopicNodeId, majorTopicName, majorTopicCategoryId,
                    subtopicNodeId, subtopicName, subtopicCategoryId,
                    specificAreaNodeId, specificAreaName, specificAreaCategoryId,
                    updatedAt, confirmedAt
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """.trimIndent()
            )

            fun bindNullableString(idx: Int, value: String?) {
                if (value == null) insertStmt.bindNull(idx) else insertStmt.bindString(idx, value)
            }

            try {
                for ((keyDeckId, rawDto) in parsed.records) {
                    val deckId = rawDto.deckId.ifBlank { keyDeckId }
                    if (deckId !in existingDeckIds) continue
                    val entity = DeckCategorizationEntity.fromDto(
                        dto = rawDto.copy(deckId = deckId),
                        schemaVersion = parsed.schemaVersion.coerceAtLeast(HierarchyCategorizer.CURRENT_SCHEMA_VERSION)
                    )
                    insertStmt.clearBindings()
                    insertStmt.bindString(1, entity.deckId)
                    insertStmt.bindLong(2, entity.schemaVersion.toLong())
                    insertStmt.bindString(3, entity.assignedLevel)
                    insertStmt.bindString(4, entity.source)
                    insertStmt.bindDouble(5, entity.confidence)
                    insertStmt.bindString(6, entity.reason)
                    bindNullableString(7, entity.parentDeckId)
                    bindNullableString(8, entity.programNodeId)
                    bindNullableString(9, entity.programName)
                    bindNullableString(10, entity.programCategoryId)
                    bindNullableString(11, entity.courseNodeId)
                    bindNullableString(12, entity.courseName)
                    bindNullableString(13, entity.courseCategoryId)
                    bindNullableString(14, entity.majorTopicNodeId)
                    bindNullableString(15, entity.majorTopicName)
                    bindNullableString(16, entity.majorTopicCategoryId)
                    bindNullableString(17, entity.subtopicNodeId)
                    bindNullableString(18, entity.subtopicName)
                    bindNullableString(19, entity.subtopicCategoryId)
                    bindNullableString(20, entity.specificAreaNodeId)
                    bindNullableString(21, entity.specificAreaName)
                    bindNullableString(22, entity.specificAreaCategoryId)
                    insertStmt.bindLong(23, entity.updatedAt)
                    val confirmedAt = entity.confirmedAt
                    if (confirmedAt == null) insertStmt.bindNull(24) else insertStmt.bindLong(24, confirmedAt)
                    insertStmt.executeInsert()
                }
            } finally {
                insertStmt.close()
            }

            // Migration succeeded — remove oversized legacy blob from app_settings.
            db.execSQL("DELETE FROM app_settings WHERE key = ?", arrayOf(legacyKey))
        }

        /**
         * v16 -> v17: Adds nullable `reviewedLocalDate` (ISO-8601 `YYYY-MM-DD`) to `review_history`
         * so Study Heatmap dates remain stable across timezone travel while legacy rows fall back
         * to local timezone conversion of `reviewedAt`.
         */
        val MIGRATION_16_17 = object : Migration(16, 17) {
            override fun migrate(db: SupportSQLiteDatabase) {
                if (!hasColumn(db, "review_history", "reviewedLocalDate")) {
                    db.execSQL("ALTER TABLE review_history ADD COLUMN reviewedLocalDate TEXT")
                }
            }
        }

        /**
         * v17 -> v18: Adds separate content (`contentUpdatedAt`) and FSRS (`fsrsStateUpdatedAt`)
         * modification timestamps to `cards` so Recall/Cram reviews never overwrite newer content
         * edits on another device and FSRS undo/revert propagates monotonically during sync.
         */
        val MIGRATION_17_18 = object : Migration(17, 18) {
            override fun migrate(db: SupportSQLiteDatabase) {
                if (!hasColumn(db, "cards", "contentUpdatedAt")) {
                    db.execSQL("ALTER TABLE cards ADD COLUMN contentUpdatedAt INTEGER NOT NULL DEFAULT 0")
                }
                if (!hasColumn(db, "cards", "fsrsStateUpdatedAt")) {
                    db.execSQL("ALTER TABLE cards ADD COLUMN fsrsStateUpdatedAt INTEGER NOT NULL DEFAULT 0")
                }
                db.execSQL("UPDATE cards SET contentUpdatedAt = updatedAt WHERE contentUpdatedAt = 0")
                db.execSQL(
                    "UPDATE cards SET fsrsStateUpdatedAt = COALESCE(lastReviewedAt, 0) " +
                        "WHERE fsrsStateUpdatedAt = 0 AND lastReviewedAt IS NOT NULL"
                )
            }
        }

        val ALL_MIGRATIONS: Array<Migration> = arrayOf(
            MIGRATION_1_2,
            MIGRATION_2_3,
            MIGRATION_3_4,
            MIGRATION_4_5,
            MIGRATION_5_6,
            MIGRATION_6_7,
            MIGRATION_7_8,
            MIGRATION_8_9,
            MIGRATION_9_10,
            MIGRATION_10_11,
            MIGRATION_11_12,
            MIGRATION_12_13,
            MIGRATION_13_14,
            MIGRATION_14_15,
            MIGRATION_15_16,
            MIGRATION_16_17,
            MIGRATION_17_18
        )

        private val DEFAULT_SEED_CALLBACK = object : Callback() {
            override fun onCreate(db: SupportSQLiteDatabase) {
                super.onCreate(db)
                seedDefaultFsrsParameterSet(db)
            }
        }

        /**
         * Reads the existing SQLite `PRAGMA user_version` of [dbFile] without opening Room.
         * Uses read-only [android.database.sqlite.SQLiteDatabase] first (so WAL-updated headers
         * are respected) and falls back to reading SQLite header bytes 60..63 directly.
         */
        internal fun readExistingSchemaVersion(dbFile: java.io.File): Int? {
            if (!dbFile.exists() || dbFile.length() < 100L) return null
            val fromSqlite = runCatching {
                android.database.sqlite.SQLiteDatabase.openDatabase(
                    dbFile.absolutePath,
                    null,
                    android.database.sqlite.SQLiteDatabase.OPEN_READONLY
                ).use { it.version }
            }.getOrNull()
            if (fromSqlite != null && fromSqlite > 0) return fromSqlite

            return runCatching {
                java.io.RandomAccessFile(dbFile, "r").use { raf ->
                    if (raf.length() >= 64L) {
                        raf.seek(60L)
                        val b0 = raf.read()
                        val b1 = raf.read()
                        val b2 = raf.read()
                        val b3 = raf.read()
                        if (b0 >= 0 && b1 >= 0 && b2 >= 0 && b3 >= 0) {
                            (b0 shl 24) or (b1 shl 16) or (b2 shl 8) or b3
                        } else null
                    } else null
                }
            }.getOrNull()
        }

        /**
         * Creates a verified immutable safety copy of the SQLite database (+ WAL/SHM journals) in
         * `filesDir/db_recovery_backups/` before schema migrations or manual recovery actions.
         * Never deletes or resets the live database. Returns null if the copy cannot be verified.
         */
        fun backupDatabaseForSafety(context: Context, reason: String = "migration_safety"): java.io.File? {
            return runCatching {
                val appCtx = context.applicationContext
                val dbFile = appCtx.getDatabasePath(DATABASE_NAME)
                if (!dbFile.exists() || dbFile.length() <= 0L) return null
                val backupDir = java.io.File(appCtx.filesDir, "db_recovery_backups").apply { mkdirs() }
                val safeReason = reason.replace(Regex("[^a-zA-Z0-9_-]"), "_").take(32)
                val stamp = System.currentTimeMillis()
                val destMain = java.io.File(backupDir, "${DATABASE_NAME}.${safeReason}.${stamp}.bak")
                val expectedMainLen = dbFile.length()
                dbFile.copyTo(destMain, overwrite = true)
                if (!destMain.exists() || destMain.length() != expectedMainLen) {
                    runCatching { destMain.delete() }
                    return@runCatching null
                }
                val copiedJournals = mutableListOf<java.io.File>()
                for (suffix in listOf("-wal", "-shm")) {
                    val journal = java.io.File("${dbFile.absolutePath}$suffix")
                    if (journal.exists() && journal.length() > 0L) {
                        val destJournal = java.io.File("${destMain.absolutePath}$suffix")
                        val expectedJournalLen = journal.length()
                        journal.copyTo(destJournal, overwrite = true)
                        if (!destJournal.exists() || destJournal.length() != expectedJournalLen) {
                            runCatching { destMain.delete() }
                            copiedJournals.forEach { runCatching { it.delete() } }
                            runCatching { destJournal.delete() }
                            return@runCatching null
                        }
                        copiedJournals.add(destJournal)
                    }
                }
                // Retain the 5 most recent safety snapshots to avoid unbounded disk growth.
                backupDir.listFiles { f -> f.isFile && f.name.endsWith(".bak") }
                    ?.sortedByDescending { it.lastModified() }
                    ?.drop(5)
                    ?.forEach { stale ->
                        runCatching { stale.delete() }
                        runCatching { java.io.File("${stale.absolutePath}-wal").delete() }
                        runCatching { java.io.File("${stale.absolutePath}-shm").delete() }
                    }
                destMain
            }.getOrNull()
        }

        /**
         * Ensures a verified safety backup exists on disk BEFORE Room opens and executes any
         * schema upgrade (`existingVersion < targetVersion`). Skips fresh installs and already
         * up-to-date databases so normal startup pays zero copy overhead.
         */
        internal fun ensurePreMigrationBackupIfNeeded(
            context: Context,
            targetVersion: Int = CURRENT_SCHEMA_VERSION
        ): java.io.File? {
            val appCtx = context.applicationContext
            val dbFile = appCtx.getDatabasePath(DATABASE_NAME)
            if (!dbFile.exists() || dbFile.length() <= 0L) return null
            val existingVersion = readExistingSchemaVersion(dbFile)
            if (existingVersion != null && existingVersion >= targetVersion) return null
            val fromLabel = existingVersion?.toString() ?: "unknown"
            val backup = backupDatabaseForSafety(
                appCtx,
                "pre_migration_v${fromLabel}_to_v${targetVersion}"
            )
            if (backup == null || !backup.exists() || backup.length() != dbFile.length()) {
                throw IllegalStateException(
                    "Aborted Room migration v$fromLabel -> v$targetVersion: failed to create verified safety backup of $DATABASE_NAME"
                )
            }
            return backup
        }

        fun getInstance(context: Context): RushDatabase {
            return INSTANCE ?: synchronized(this) {
                INSTANCE ?: run {
                    val appCtx = context.applicationContext
                    // Always create a verified recovery snapshot BEFORE Room runs any schema migration.
                    ensurePreMigrationBackupIfNeeded(appCtx, CURRENT_SCHEMA_VERSION)
                    // Never use fallbackToDestructiveMigration(): preserve existing user study data
                    // across all schema upgrades; if a schema mismatch ever occurs, fail safely
                    // with the pre-migration backup intact rather than silently wiping cards/history.
                    Room.databaseBuilder(
                        appCtx,
                        RushDatabase::class.java,
                        DATABASE_NAME
                    )
                        .addMigrations(*ALL_MIGRATIONS)
                        .addCallback(DEFAULT_SEED_CALLBACK)
                        .build()
                        .also { INSTANCE = it }
                }
            }
        }
    }
}
