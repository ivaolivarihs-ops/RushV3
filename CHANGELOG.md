# CHANGELOG.md — RUSH Project Change Log

## Entry Format
Use the following structure when recording future updates:
```markdown
## [YYYY-MM-DD] — <Short Feature / Fix Title>
- **Summary:** Concise description of what changed and why.
- **Affected Files:** List of created, modified, or deleted paths under `app/src/`.
- **Database / Migration Impact:** None, or describe schema version bump and `Migration(x, y)`.
- **CI Build Fix:** Fixed raw multiline string literal at `NoteComponents.kt:1082` (replaced unescaped newline in empty-outline message with `\n\n`) and audited all 19 modified/created `.kt` files for zero unescaped single-line string newlines.
- **Verification:** Unit tests added/updated and build checks performed.
```

---

## [2026-12-31] — Comprehensive 20-Finding Critical Bug Fix, Data Integrity & Cross-Platform Stabilization
- **Summary:**
  1. **Android Packaging, Pre-Migration Backup & Sync Hardening (#1, #2, #3, #5, #6, #9, #10, #14, #20):**
     - Deleted duplicate Glossy Black launcher XMLs (`_9399d11b.xml`, `_5aa4fbb6.xml`), all 28 orphaned raster PNG icons, and stray third-party `README_15f5a838.md`; mapped `RushDatabaseMigrationTest.kt` in `PATH-MAP`.
     - Wired verified pre-migration SQLite safety backups (`ensurePreMigrationBackupIfNeeded` + `readExistingSchemaVersion`) directly inside `RushDatabase.getInstance` before `Room.databaseBuilder` opens an older schema.
     - Enforced `undoRedoMutex -> cramWriteMutex` lock ordering and sequence-guarded `mergePersistedCramSession` in `RushViewModel`; stamped `contentUpdatedAt`/`lastCramStudiedAt` across metadata/image/cram mutations; preserved `contentUpdatedAt`/`fsrsStateUpdatedAt` and stable `CardImageEntity` IDs in `importRushArchive`; persisted Drive sync checkpoint keys in `GoogleDriveBackupCoordinator.confirmRestoreConflict`.
  2. **Monotonic Undo/Redo & Cross-Platform Sync Parity (#2, #7, #8):**
     - Stripped `fsrsStateUpdatedAt` (`0`) when `includeProgress = false` on both Android and Web.
     - Made Web `applyReversibleReviewRollback` always tombstone `ReviewHistoryEntity` rows (regardless of `synced`), decoupled Cram (`lastCramStudiedAt`) vs Recall (`fsrsStateUpdatedAt`) timestamps on both platforms, and made Redo keep tombstoned review rows deleted while minting fresh active review UUIDs so cross-device tombstone-wins sync converges cleanly.
  3. **Due Counts, Archived Deck Isolation & Web Reviewer/Import Fixes (#4, #11, #12, #13, #15, #16, #17, #18, #19):**
     - Fixed due-count SQL (`CardDao`) and Web `DeckDetailView` to exclude non-NEW `dueAt == null` cards; excluded archived decks/subdecks from rollups, analytics, study scopes, and global search on both platforms (while preserving `{ includeArchived: true }` for cycle detection, export selection, and deletion).
     - Fixed selective Web `.rush` export orphan `cramQuestionStates` (`&&`), `KEEP_BOTH` Cram UUID collision remapping, durable `persistCollectionDurably` + transactional attachment overwrite snapshot/rollback (`persistImportAttachmentsTransactionally`), Recall Redo minute-learning re-queue (`applyCardRedoToQueue`), Cram `sessionPassId` isolation on "Study Again", and unique `choiceId` tracking in `reconcileChoicesAndEvidence`.
- **Affected Files:**
  - Web: `src/utils/storage.ts`, `src/utils/mcqAdaptive.ts`, `src/utils/rushfileEngine.ts`, `src/utils/deckOrganizer.ts`, `src/components/DeckDetailView.tsx`, `src/components/ExportImportViews.tsx`, `src/components/SecondaryViews.tsx`, `src/components/ReviewerView.tsx`, `src/App.tsx`, `src/utils/mcqAdaptive.test.ts`, `src/utils/stabilization20Fixes.test.ts` (NEW)
  - Android: `RushDatabase.kt`, `CardDao.kt`, `DeckDao.kt`, `ApkjBackupManager.kt`, `GoogleDriveBackupCoordinator.kt`, `RushRepository.kt`, `UndoRedoManager.kt`, `AnalyticsEngine.kt`, `DeckOrganizer.kt`, `RushViewModel.kt`, `PATH-MAP`, `ApkjBackupManagerTest.kt`, `UndoRedoManagerTest.kt`, `AnalyticsEngineTest.kt`, `DeckOrganizerTest.kt`, `RushDatabaseMigrationTest.kt`
  - Docs: `CHANGELOG.md`, `public/assets/aistudio/CHANGELOG_6cd580f7.md`, `public/assets/aistudio/ARCHITECTURE_901b00d5.md`, `public/assets/aistudio/FEATURE_STATUS_a189dc00.md`
- **Database / Migration Impact:** None (Android Room remains **Version 18** with verified pre-migration safety backup wired; Web IndexedDB remains **v2**).
- **Verification:** Web `node:test` suites (**123 / 123**), Vite build (`compile_applet`), TypeScript strict check (`lint_applet`), live Chromium verification, and Python static Kotlin + `PATH-MAP` audit passed. Android Gradle build (`:app:assembleDebug`) and JVM JUnit (`:app:testDebugUnitTest`) were **NOT RUN** in this container (no JDK, Gradle, or Android SDK installed).

---

## [2026-12-31] — Comprehensive 23-Issue Cross-Platform Data Integrity, Room v18, Incremental IndexedDB, Analytics Performance & App Icon XML Repair
- **Summary:**
  1. **Critical Data Protection (`P-01`, `P-02`, `P-03`, `M-01`, `M-02`, `IE-01`, `IE-02`):**
     - **Android:** Removed `.fallbackToDestructiveMigration()` from `RushDatabase`, enabled `exportSchema = true`, added `MIGRATION_1_2` & fixed `MIGRATION_8_9` (complete `ALL_MIGRATIONS` 1→18), added 5-snapshot pre-migration DB safety backups, enforced remote signature checks before Drive upload (download+merge before overwrite), chunked SQLite `IN (:ids)` queries at 500 IDs, switched `exportAllToRush` to single-pass streaming, and added `StagedMediaSession` (`deferMediaCommit = true`) with rollback on failed import transactions.
     - **Web:** Replaced destructive `store.clear()`-before-write IndexedDB persistence with diff-based incremental sync (`syncStoreIncremental`: upsert incoming keys first, delete obsolete keys only after all upserts succeed, write metadata last), serialized overlapping writes with coalesced save queue + `flushPendingCollectionSaves()` on `visibilitychange`/`pagehide`, surfaced explicit dismissible storage/quota warnings (`role="alert"`), and ordered `.rush` import to compute in-memory merge first and persist binary attachments via `persistImportAttachmentsWithRollback` (rolling back only newly created attachments on failure while preserving pre-existing blobs).
  2. **Metadata, Merge & Sync (`M-03`, `M-04`, `M-05`, `M-06`, `C-01`, `S-01`):**
     - Bumped Android Room to **Version 18** (`MIGRATION_17_18`) adding `cards.contentUpdatedAt` and `cards.fsrsStateUpdatedAt` (mirrored on Web `CardEntity` and `CardEditorModal` / `App.tsx`) for independent content vs FSRS vs Cram sync merges.
     - Namespaced `.rush` archive attachment paths (`images/` vs `note_attachments/`) preventing same-filename collisions across note and card media; normalized legacy `cramQuestionStates` `deckId` -> `sourceDeckId` with `deckIdMap` remapping; unified Android `restoreFullBackup` non-destructive merge; skipped MCQs during front/back swap (`SwapCardsResult`); restored `newSelectedChoiceLabel` on Cram redo and advanced `updatedAt`/`fsrsStateUpdatedAt` on Undo/Redo on both platforms.
  3. **Reviewer, FSRS, Analytics & Performance (`S-02`..`S-04`, `F-01`..`F-06`, `A-01`..`A-03`, `P-04`):**
     - Fixed non-NEW (`LEARNING`/`RELEARNING`) due checks (`dueAt != null && dueAt <= nowMs`), excluded archived decks from Home/Categories/Analytics counts, hardened daily review/new queue caps and FSRS scheduling consistency, and eliminated O(D*H) and O(D²) scans in `analyticsEngine.ts` via hoisted `historyByDeck` + memoized `getDescendantDeckIdsIndexed` (**1726.9 ms** measured on 500 decks / 10,000 cards / 50,000 reviews).
  4. **Android Glossy Black XML App Icon Consistency:**
     - Deleted conflicting dark-R Glossy Black XML duplicates and all 28 legacy raster PNG launcher/in-app icons; unified `ic_adaptive_launcher_dark_glassy_gloss.xml` to reference white-R vector `@drawable/ic_launcher_{background,foreground,monochrome}_dark_glossy_black` across all themes.
- **Affected Files:**
  - Web: `src/types/rush.ts`, `src/utils/storage.ts`, `src/utils/analyticsEngine.ts`, `src/utils/mcqAdaptive.ts`, `src/utils/rushfileEngine.ts`, `src/utils/recallScheduler.ts`, `src/utils/deckOrganizer.ts`, `src/components/ExportImportViews.tsx`, `src/components/DeckDetailView.tsx`, `src/components/SecondaryViews.tsx`, `src/App.tsx`, `src/utils/auditRepairRegression.test.ts` (NEW), `src/utils/rushfileEngine.test.ts`, `src/utils/mcqAdaptive.test.ts`
  - Android: `app/build.gradle.kts`, `gradle/libs.versions.toml`, `RushDatabase.kt`, `CardEntity.kt`, `CardDao.kt`, `DeckDao.kt`, `ApkjFormat.kt`, `ApkjBackupManager.kt`, `GoogleDriveBackupCoordinator.kt`, `RushRepository.kt`, `FsrsScheduler.kt`, `DeckOrganizer.kt`, `AnalyticsEngine.kt`, `UndoRedoManager.kt`, `RushViewModel.kt`, `ReviewerScreen.kt`, `MainActivity.kt`, `RushLauncherIconManager.kt`, `ic_adaptive_launcher_dark_glassy_gloss.xml`, `PATH-MAP`, `RushDatabaseMigrationTest.kt` (NEW), `FsrsSchedulerTest.kt`, `DeckOrganizerTest.kt`, `UndoRedoManagerTest.kt`, `AnalyticsEngineTest.kt`, `ThemeTest.kt`, `ApkjBackupManagerTest.kt`
  - Docs: `CHANGELOG.md`, `public/assets/aistudio/CHANGELOG_6cd580f7.md`, `public/assets/aistudio/ARCHITECTURE_901b00d5.md`, `public/assets/aistudio/FEATURE_STATUS_a189dc00.md`
- **Database / Migration Impact:** Android Room schema bumped from **Version 17 to Version 18** (`MIGRATION_17_18`, `MIGRATION_1_2`, fixed `MIGRATION_8_9`, `exportSchema = true`, `.fallbackToDestructiveMigration()` removed). Web IndexedDB remains **v2** with non-destructive diff-based incremental sync.
- **Verification:** Web `node:test` suites passed (**112 / 112**, 0 fail); real measured `P-04` Node benchmark passed (**1726.9 ms** on 500 decks / 10,000 cards / 50,000 reviews); Vite production build (`compile_applet`), TypeScript strict check (`lint_applet`), and live Chromium browser verification passed. Android Gradle build (`:app:assembleDebug`), JVM JUnit (`:app:testDebugUnitTest`), and instrumented Room migration tests were **NOT RUN** in this container (no JDK, Gradle, or Android SDK installed).

---

## [2026-12-30] — Comprehensive `.rush` Metadata, Cross-Platform Backup/Sync, Room v17, IndexedDB v2 & FSRS Integrity Repair
- **Summary:**
  1. **Canonical Cross-Platform `.rush` v4 Contract (`ApkjFormat.kt`, `ApkjBackupManager.kt`, `rushfileEngine.ts`, `ExportImportViews.tsx`):**
     - Fixed Android→Web import crash when `manifest.cardTypeBreakdown` is omitted by emitting `cardTypeBreakdown`, `reviewHistoryCount`, and Cram/Diagnostic counts on Android and computing safe fallback breakdowns on Web.
     - Canonicalized media ZIP prefixes to `images/` and `note_attachments/` on both platforms while accepting legacy Web `media/card_images/` and `media/note_attachments/` paths on read with SHA-256 verification and unlisted media extraction.
     - Normalized dual categorization formats (Web flat `program`/`course`/`majorTopic`/`subtopic`/`specificArea` + Android `hierarchy` map + `categoryId`) and dual MCQ answer keys (`correctAnswer` + `correctLabel`, safe `question` fallback, zero silent answer guessing) across both platforms.
  2. **Portable Settings Isolation & Strict `includeProgress=false` Stripping (`ApkjFormat.kt`, `ApkjBackupManager.kt`, `RushRepository.kt`, `rushfileEngine.ts`, `App.tsx`):**
     - Enforced strict `PortableSettingsPolicy` allowlist (`rush_scheduling_settings_v1`, `rush_scheduling_settings_updated_at`, `diagnostic_last_completed_at`, with legacy alias normalization for `scheduling_settings_v1`/`scheduling_settings_updated_at`) so device-local settings (theme, text scale, timer prefs, Google Drive tokens/folder IDs, undo state) never leak across devices.
     - Hardened `includeProgress=false` exports on both platforms to strip `deck.lastStudiedAt`, card FSRS/Cram state (`difficulty=5.0`, `cramDifficulty=NONE`, `cramReviewCount=0`, `lastCramStudiedAt=null`), `mcq.studentEvidence`, `reviewHistory`, `cramSessions`, `cramQuestionStates`, `diagnosticAssessments`, `diagnosticQuestionResults`, `activityLogs`, and `diagnostic_last_completed_at`.
  3. **Monotonic Tombstone Sync, Non-Destructive Merge & Full Entity Portability (`RushRepository.kt`, `ReviewHistoryDao.kt`, `CardDao.kt`, `HierarchyCategorizer.kt`, `rushfileEngine.ts`, `storage.ts`, `rush.ts`):**
     - Exported soft-deleted `reviewHistory` tombstones (`deletedAt != null`) when `includeProgress=true` and enforced monotonic tombstone-wins deduplication on import/Drive sync, preventing deleted/reverted review resurrection and duplication.
     - Fixed Web `cardIdMap` remapping on content-matched duplicates, preserved `DeckEntity.isFavorite`, and implemented independent freshness merging for card content (`updatedAt`), FSRS state (`lastReviewedAt`), and Cram state (`lastCramStudiedAt`) on both Android and Web.
     - Updated `CardDao.recordCramPractice` and Web `handleTagCram` to stamp `updatedAt`; passed `deckIdRemap` through `HierarchyCategorizer.remapForImport`; preserved `categorizationMetadata` through Android Drive sync (`validateAndInspectApkgBackup` / `restoreFromApkgSyncBackup`); upgraded Web IndexedDB to **v2** adding `cram_sessions`, `cram_question_states`, `diagnostic_assessments`, `diagnostic_question_results`, and `activity_logs` stores.
  4. **Timezone-Safe Heatmaps, Analytics Deduplication & Bit-for-Bit Cross-Platform FSRS Fuzzing (`RushDatabase.kt` v17, `ReviewHistoryEntity.kt`, `ReviewHistoryDao.kt`, `DeckOrganizer.kt`, `AnalyticsEngine.kt`, `RushViewModel.kt`, `FsrsScheduler.kt`, `deckOrganizer.ts`, `analyticsEngine.ts`, `recallScheduler.ts`, `App.tsx`):**
     - Added additive `reviewedLocalDate` (`YYYY-MM-DD`) on `ReviewHistoryEntity` (Room **v17**, `MIGRATION_16_17`) and Web `ReviewHistoryEntity`, plus per-session UUID `sessionId` and bounded `durationMs` on Web; updated heatmaps and daily trends to honor `reviewedLocalDate` (with legacy `reviewedAt` fallback) and exclude `CRAM` and `deletedAt` records while deduplicating by `id`.
     - Unified `deterministicFuzzFactor(cardId, reviewCount)` on both Android and Web using identical 32-bit FNV-1a hashing over UTF-16 code units (verified bit-for-bit against vectors `0.909543`, `0.089382`, `0.323865`). Personalized FSRS weights remain intentionally disabled globally by design.
- **Affected Files:**
  - Web: `src/types/rush.ts`, `src/utils/storage.ts`, `src/utils/noteCodec.ts`, `src/utils/mcqAdaptive.ts`, `src/utils/rushfileEngine.ts`, `src/utils/deckOrganizer.ts`, `src/utils/analyticsEngine.ts`, `src/utils/recallScheduler.ts`, `src/components/ExportImportViews.tsx`, `src/App.tsx`, `src/utils/rushIntegrityRepair.test.ts` (NEW)
  - Android: `ApkjFormat.kt`, `ApkjBackupManager.kt`, `ReviewHistoryEntity.kt`, `ReviewHistoryDao.kt`, `CardDao.kt`, `RushDatabase.kt`, `CardTypeDetector.kt`, `FsrsScheduler.kt`, `DeckOrganizer.kt`, `HierarchyCategorizer.kt`, `AnalyticsEngine.kt`, `RushRepository.kt`, `RushViewModel.kt`, `ApkjBackupManagerTest.kt`, `FsrsSchedulerTest.kt`
  - Docs: `CHANGELOG.md`, `ARCHITECTURE.md`, `FEATURE_STATUS.md`
- **Database / Migration Impact:** Android Room schema bumped from **Version 16 to Version 17** (`MIGRATION_16_17`: `ALTER TABLE review_history ADD COLUMN reviewedLocalDate TEXT`). Web IndexedDB bumped from **Version 1 to Version 2** (5 additive stores for Cram, Diagnostics, and Activity Logs). `.rush` stays **formatVersion = 4** (`minReaderVersion = 1`, 100% additive/backward-compatible with v1–v4 and `.apkg`).
- **Verification:** Web `node:test` passed (**103 / 103**, including 11 new cross-platform integrity tests); Vite production build (`compile_applet`) and TypeScript strict check (`lint_applet`) passed; live Playwright browser test verified Android→Web `.rush` import (omitted `cardTypeBreakdown`, favorite preservation, heatmap/stats update, 0 console errors); Python Kotlin static audit passed across all 15 modified `.kt` files. Android Gradle build, JVM JUnit tests, and instrumented Room migration tests were **blocked by environment limitations** (no JDK, Gradle, or Android SDK installed in container).

---

## [2026-12-27] — Large Dataset Scalability (>100 MB), Normalized Category Persistence, Streaming Imports, Strict Programs-Only CLP Hierarchy & Category Batch Delete/Restore
- **Summary:**
  1. **Eliminated 2 MB SQLite `CursorWindow` & Single-Blob Storage Bottleneck (`DeckCategorizationEntity.kt`, `DeckCategorizationDao.kt`, `RushDatabase.kt` v16, `SettingsDao.kt`, `storage.ts`):**
     - **Android:** Replaced the monolithic `app_settings` JSON blob (`rush_hierarchy_categorization_v1`) with a normalized, indexed Room table `deck_categorization` (1 row per deck with composite indexes on `assignedLevel`, `programId`, `courseId`, `majorTopicId`, `source`, `updatedAt`). Added `MIGRATION_15_16` which safely reads legacy >2 MB blobs via 512 KB SQLite `SUBSTR` chunks (`SettingsDao.getValueLength` + `getValueSlice`) without triggering `SQLiteBlobTooBigException`, migrates rows into `deck_categorization`, and deletes the legacy monolithic blob.
     - **Web:** Replaced monolithic `localStorage` serialization with normalized IndexedDB v2 (`rush_web_collection_db_v2`) containing 8 dedicated object stores (including per-deck `deck_categorization`), 500-row chunked transactional writes, paginated reads, and automatic legacy migration.
  2. **Large File Import Optimization (`ApkjBackupManager.kt`, `RushRepository.kt`, `rushfileEngine.ts`, `ExportImportViews.tsx`):**
     - Replaced `ByteArrayOutputStream` full-ZIP buffering with direct streaming ZIP read/write (`ZipInputStream` / `ZipOutputStream` + `BufferedOutputStream`), chunked Room upserts (`<= 500` items per batch), O(1) `HashMap` / `Map` index lookups (eliminating O(N²) duplicate scans), periodic main-thread yields on Web, cancellation safety, idempotent retry without duplicates, and clear stage progress labels (`Reading file`, `Validating data`, `Saving categories`, `Processing decks`, `Processing cards`, `Finalizing import`).
  3. **Strict Programs-Only Categorical Learning Progress Hierarchy (`AnalyticsEngine.kt`, `HierarchyCategorizer.kt`, `analyticsEngine.ts`, `hierarchyCategorizer.ts`, `StatisticsView.tsx`):**
     - Enforced strict `Program -> Course -> Major Topic -> Subtopic -> Specific Learning Area -> Decks` tree assembly with ancestor backfilling, orphan re-attachment, `(parent, level, name)` deduplication, and strict `level == PROGRAM` root filtering so Major Topics and Courses never leak alongside Programs at the top level or duplicate across levels.
  4. **Categories Multi-Select Delete & Working Restore Arrow (`CategoriesScreen.kt`, `UndoRedoManager.kt`, `RushRepository.kt`, `RushViewModel.kt`, `MainActivity.kt`, `SecondaryViews.tsx`, `hierarchyCategorizer.ts`, `App.tsx`):**
     - Added individual and multi-select mode with **Select All / Deselect All**, **Cancel**, confirmation dialog, transactional batch deletion (preserving all decks, flashcards, and review history while promoting surviving child categories), and a working **Restore** arrow button (`Icons.AutoMirrored.Rounded.Undo` / `Undo2`) restoring single or batch-deleted categories with exact original IDs, hierarchy, deck/card links, and categorization metadata plus toast feedback.
  5. **Categorical Learning Progress Lazy Scrolling (`LearningHistoryScreen.kt`, `StatisticsView.tsx`):**
     - Replaced eager `.forEach` rendering of top-level Program rows with lazy `LazyColumn` items keyed by stable node IDs on Android and memoized `ProgramProgressCard` + 30-item incremental pagination on Web.
- **Affected Files:**
  - Android: `DeckCategorizationEntity.kt` (NEW), `DeckCategorizationDao.kt` (NEW), `LargeDatasetScalabilityTest.kt` (NEW), `RushDatabase.kt`, `SettingsDao.kt`, `CategoryEntity.kt`, `CategoryDao.kt`, `DeckDao.kt`, `CardDao.kt`, `UndoRedoManager.kt`, `ApkjBackupManager.kt`, `RushRepository.kt`, `AnalyticsEngine.kt`, `HierarchyCategorizer.kt`, `RushViewModel.kt`, `MainActivity.kt`, `CategoriesScreen.kt`, `LearningHistoryScreen.kt`, `PATH-MAP`
  - Web: `src/utils/storage.ts`, `src/utils/analyticsEngine.ts`, `src/utils/hierarchyCategorizer.ts`, `src/utils/rushfileEngine.ts`, `src/App.tsx`, `src/components/SecondaryViews.tsx`, `src/components/StatisticsView.tsx`, `src/components/ExportImportViews.tsx`, `src/utils/scalabilityAndCategories.test.ts` (NEW)
  - Docs: `CHANGELOG.md`, `ARCHITECTURE.md`, `FEATURE_STATUS.md`
- **Database / Migration Impact:** Room schema bumped to **Version 16** (`MIGRATION_15_16`) adding normalized `deck_categorization` table + 6 indexes and chunked `SUBSTR` legacy blob migration. Web IndexedDB upgraded to `rush_web_collection_db_v2` with automatic migration from legacy `localStorage`.
- **Verification:** All 48 Web `node:test` unit tests (including >100 MB chunked persistence, 10k-card idempotent import, strict Programs-only CLP hierarchy, and multi-select delete/restore), Vite build, TypeScript lint, headless Chromium desktop (`1440x900`) & mobile (`390x844`) visual/interactive tests, and Python Kotlin static delimiter/PATH-MAP/wiring audits passed. Android Gradle build/JUnit were not run in this container (no JDK/Gradle/Android SDK installed).

---

## [2026-12-25] — Adaptive Box Text Sizing, Unified Deck Mastery Overview, 5-Tier Automatic Hierarchical Categorization & Portable `.rush` Metadata
- **Summary:**
  1. **Adaptive Text Sizing in Boxes (`AdaptiveFitText.tsx`, `DeckGridTile.tsx`, `DeckCard.kt`):** Added dynamic container-aware font-size fitting (`ResizeObserver` binary search on Web; `onTextLayout` auto-shrinking in Compose) across fixed-height deck tiles, KPI metric boxes, Deck Mastery Overview cards, drill-down nodes, and quick-action tiles so long titles gradually scale down cleanly without clipping, overflow, or uneven box stretching while shorter titles retain normal font size.
  2. **Statistics Dashboard Redesign — Unified Deck Mastery Overview (`StatisticsView.tsx`, `analyticsEngine.ts`, `AnalyticsEngine.kt`, `LearningHistoryScreen.kt`):** Replaced separate static **Most Reviewed / Most Repeated** and **Least Reviewed** lists with a single unified **Deck Mastery Overview** divided into **Courses** and **Topics**, featuring an interactive sort-direction arrow button and 8-mode sort selector (**Most reviewed**, **Least reviewed**, **Highest mastery**, **Lowest mastery**, **Highest accuracy**, **Lowest accuracy**, **Most improved**, **Least improved**) strictly grounded in FSRS stability/difficulty/lapses without confusing review frequency with mastery.
  3. **Automatic 5-Tier Hierarchical Categorization (`hierarchyCategorizer.ts`, `DeckModals.tsx`, `SecondaryViews.tsx`, `App.tsx`):** Implemented dynamic classification across **Program → Course → Major Topic → Subtopic → Specific Learning Area** using multi-signal inference (deck titles, subject diversity/counts, parent-child structure, card content, and existing categories) rather than fixed folder depth alone. Skips unsupported levels cleanly, guards against misclassifying diseases as courses or learning areas as major topics, works automatically on existing decks without rebuilding structures, and supports manual confirmation, reassignment, and reset to auto.
  4. **Portable Categorization Metadata in `.rush` Files (`rushfileEngine.ts`, `ApkjFormat.kt`, `ApkjBackupManager.kt`, `ExportImportViews.tsx`):** Stored complete hierarchical categorization metadata (`schemaVersion`, `records` with assigned level, parent-child links, 5-tier path associations, and `AUTO`/`CONFIRMED`/`MANUAL` override provenance) inside `.rush` `payload.json` with additive summary counts in `manifest.json` (zero extra sidecar JSON files; full v1–v4 backward compatibility). Imports restore saved metadata directly and preserve manual overrides, falling back to auto-detection only when metadata is missing.
  5. **Hierarchical Analytics Drill-Down (`StatisticsView.tsx`, `analyticsEngine.ts`):** Added interactive multi-level drill-down (`Program → Course → Major Topic → Subtopic → Specific Learning Area`) surfacing **Review Progress**, **Deck Mastery**, **Accuracy**, **Retention**, **Coverage**, **Improvement over time**, and **Strengths & Weaknesses** across every applicable level.
- **Affected Files:**
  - `src/types/rush.ts`, `src/utils/hierarchyCategorizer.ts`, `src/utils/analyticsEngine.ts`, `src/utils/rushfileEngine.ts`, `src/utils/storage.ts`, `src/data/seedData.ts`
  - `src/components/AdaptiveFitText.tsx`, `src/components/StatisticsView.tsx`, `src/components/DeckGridTile.tsx`, `src/components/DeckModals.tsx`, `src/components/SecondaryViews.tsx`, `src/components/DeckDetailView.tsx`, `src/components/ExportImportViews.tsx`, `src/App.tsx`
  - `src/utils/hierarchyCategorizer.test.ts`, `src/utils/analyticsEngine.test.ts`
  - `app/src/main/java/com/rush/flashcards/data/backup/{ApkjFormat.kt,ApkjBackupManager.kt}`
  - `app/src/main/java/com/rush/flashcards/domain/AnalyticsEngine.kt`
  - `app/src/main/java/com/rush/flashcards/ui/components/DeckCard.kt`
  - `app/src/main/java/com/rush/flashcards/ui/screens/LearningHistoryScreen.kt`
  - `CHANGELOG.md`, `ARCHITECTURE.md`, `FEATURE_STATUS.md`
- **Database / Migration Impact:** None (Room schema v14 unchanged; `.rush` format remains v4 with additive optional fields).
- **Verification:** Web `node:test` unit suites, TypeScript lint, production Vite build, and headless Chromium visual/interactive verification completed; Android Gradle build/JUnit not run in this container (no JDK/Gradle installed).

## [2026-12-20] — Global Reverse Navigation Controller & Exact Two-Column Topic Organizer Grid
- **Root Causes Fixed:**
  1. **Session Reset & Stale Reverse Ownership (`ReviewerScreen.kt`, `MainActivity.kt`):** Recall/non-persistent Cram previously keyed `sessionId`, `activeQueue`, `index`, and `promptStates` on raw `cards` list equality, so Room emitting updated FSRS fields could reset the active session and clear state. Global `onClearPreviousAction` lacked owner scoping, allowing a disposing reviewer route to clear a newly registered route's Reverse button. `PersistentMcqCramReviewer` depended on async Room `currentIndex` round-trips, causing rapid double-Reverse to read a stale index.
  2. **Duplicated Practice Writes on Revisit (`ReviewerScreen.kt`):** Reversing back and tapping Next re-invoked `onRecordCramPractice`. Added per-session `practicedCardIds` deduplication and kept Reverse strictly side-effect-free (no FSRS write, score update, or skip flag).
  3. **3-Column Tablet Layout & Multi-Course Legacy Topic Counts (`LearningHistoryScreen.kt`, `AnalyticsEngine.kt`):** `CourseTopicsOrganizerDialog` switched to 3 columns when `maxWidth >= 560.dp`. Replaced with a real two-column `LazyVerticalGrid(columns = GridCells.Fixed(2))` inside a `RoundedCornerShape(24.dp)` popup with `BackHandler` dismissal, and scoped `deckIds`/`deckCount` strictly to `courseId` in `buildCourseTopicProgressItems` even for legacy shared topics.
- **Affected Files:**
  - `app/src/main/java/com/rush/flashcards/domain/SessionNavigationController.kt` (NEW)
  - `app/src/test/java/com/rush/flashcards/SessionNavigationControllerTest.kt` (NEW)
  - `app/src/main/java/com/rush/flashcards/MainActivity.kt`
  - `app/src/main/java/com/rush/flashcards/ui/screens/ReviewerScreen.kt`
  - `app/src/main/java/com/rush/flashcards/ui/screens/LearningHistoryScreen.kt`
  - `app/src/main/java/com/rush/flashcards/domain/AnalyticsEngine.kt`
  - `CHANGELOG.md`
- **Database / Migration Impact:** None (uses existing Room schema v14 relationships).
- **Verification:** Python static Kotlin delimiter/string-literal/import/wiring checks passed on all modified/created `.kt` files; Android Gradle build and JVM unit tests were **not** executed in this container (JDK, Gradle, and Android SDK are not installed).

## [2026-12-20] — Fix Course Long-Press Topic Organizer (Room Wiring, Legacy Topics, Press Feedback & Packaging Sync)
- **Root Causes Fixed:**
  1. **Stale `rush-android-project.zip`:** Verified that `rush-android-project.zip` did not include the previous `LearningHistoryScreen.kt` organizer changes (`has_organizer=False`), causing pushed builds from that archive to lack the feature entirely. Synced all updated files into both `rush-changes-only.zip` and `rush-android-project.zip`.
  2. **Cross-Course Deck Fallback Bug (`LearningHistoryScreen.kt`):** Removed `.ifEmpty { categoryMatches }` from `matchingDecksForCategory` so a Course-scoped Topic lookup can never leak decks from another Course.
  3. **Dropped Legacy / Empty Topics (`AnalyticsEngine.kt`, `CategoryDao.kt`, `RushRepository.kt`, `RushViewModel.kt`):** Added `CategoryDao.observeTopicsByCourse` / `getTopicsByCourseOnce` querying Room `categories.parentCategoryId = :courseId` (including `GENERAL`-level legacy child topics allowed by `DeckDetailScreen`), exposed `RushRepository.getTopicsForCourse` + `RushViewModel.selectedCourseTopics` keyed by `courseId`, and added shared `AnalyticsEngine.resolveTopicEntitiesForCourse` + `buildCourseTopicProgressItems` so empty topics show `0%` progress and legacy `categoryId` fallback links are preserved without cross-course mixing.
  4. **Press & Long-Press Gesture Feedback (`LearningHistoryScreen.kt`):** Added explicit `MutableInteractionSource`, `LocalIndication.current`, `highlighted` border/fill, and subtle press scale across the entire Course card surface and Topic organizer tiles, keyed `CourseTopicsOrganizerDialog` by `course.categoryId` to prevent flashing another Course's topics/scroll state, and enabled explicit `dismissOnBackPress` / `dismissOnClickOutside`.
- **Affected Files:**
  - `app/src/main/java/com/rush/flashcards/data/local/dao/CategoryDao.kt`
  - `app/src/main/java/com/rush/flashcards/data/repository/RushRepository.kt`
  - `app/src/main/java/com/rush/flashcards/domain/AnalyticsEngine.kt`
  - `app/src/main/java/com/rush/flashcards/ui/RushViewModel.kt`
  - `app/src/main/java/com/rush/flashcards/MainActivity.kt`
  - `app/src/main/java/com/rush/flashcards/ui/screens/LearningHistoryScreen.kt`
  - `app/src/test/java/com/rush/flashcards/AnalyticsEngineTest.kt`
  - `CHANGELOG.md`
- **Database / Migration Impact:** None (uses existing Room schema v14 `categories.parentCategoryId` and `decks.{courseCategoryId, topicCategoryId, categoryId}` columns).
- **Verification:** Python static Kotlin delimiter/string-literal/import/wiring checks passed on all modified `.kt` files; Android Gradle build and JVM unit tests were **not** executed in this container (JDK, Gradle, and Android SDK are not installed).

## [2026-12-20] — Top-Bar Reverse Button Reuse & Course Long-Press Topic Grid Organizer
- **Summary:**
  1. **Original Top-Bar Reverse Button (`MainActivity.kt`, `ReviewerScreen.kt`):** Reused the existing `TopAppBar` Undo/Reverse `IconButton` (`Icons.AutoMirrored.Rounded.Undo`) on `REVIEWER`, `REVIEW_MAIN_DECK`, and `REVIEW_CRAM` routes to return to the immediately preceding card in Recall and Cram (Flashcards + MCQ) while preserving card state, answer visibility, selection, evaluation, and `StudyTimerBar` timer state. Removed the duplicate bottom `"Previous"` / `"Previous Card"` buttons across Recall, non-persistent Cram, persistent Cram, and the Recall completion screen. Stopped Recall completion from immediately triggering `onRefreshDue()` (which could wipe the queue before reversing back from the last card), serialized rapid Recall re-ratings with a `Mutex` + `latestHistoryIdByPrompt`, and kept global `vm::undo` unchanged on all non-reviewer routes.
  2. **Long-Press Course Topic Grid Organizer (`AnalyticsEngine.kt`, `LearningHistoryScreen.kt`, `AnalyticsEngineTest.kt`):** Added backward-compatible `deckIds` and `courseCategoryIds` fields to `CategoryLearningProgress` so Topics stay strictly scoped to their owning Course (including inherited subdecks). In `Categorical Learning Progress`, hid course-owned Topics from the default `All` view (keeping `Programs`, `Courses`, and `Topics` filter chips intact), added long-press (`combinedClickable`) on Course items with a subtle `"Hold for N topics"` hint, and built a lightweight responsive `CourseTopicsOrganizerDialog` grid showing each Topic's segmented progress bar, studied count, mastery breakdown, and deck count. Tapping a Topic linked to a single deck dismisses the organizer and navigates straight to that deck; multi-deck or long-pressed Topics open the scoped Topic deck breakdown dialog.
- **Affected Files:**
  - `app/src/main/java/com/rush/flashcards/MainActivity.kt`
  - `app/src/main/java/com/rush/flashcards/ui/screens/ReviewerScreen.kt`
  - `app/src/main/java/com/rush/flashcards/domain/AnalyticsEngine.kt`
  - `app/src/main/java/com/rush/flashcards/ui/screens/LearningHistoryScreen.kt`
  - `app/src/test/java/com/rush/flashcards/AnalyticsEngineTest.kt`
  - `CHANGELOG.md`
- **Database / Migration Impact:** None (reuses existing Room schema v14 and relationships).
- **Verification:** Python static Kotlin delimiter/string-literal/import checks run on all modified `.kt` files; Android Gradle build and JVM unit tests were **not** executed in this container (JDK, Gradle, and Android SDK are unavailable).

## [2026-12-20] — Cram Scoring, Reversible Navigation, Timer Auto-Reveal, 3-Tier Categorization, Study Indicators & `.rush` v4 Compatibility
- **Summary:**
  1. **Unified Flashcard & MCQ Cram Scoring (`CramSessionEngine`, `ReviewerScreen`, `RushViewModel`, `RushRepository`, `DeckDetailScreen`, `MainActivity`):** Fixed Cram scoring remaining zero by routing both Flashcard and Multiple Choice Cram through persistent `CramSessionEntity` (`cardFilterKey`) and `CramQuestionStateEntity` (`isSkipped`), scoring MCQ selections immediately via `applyChoiceSelection`, supporting Flashcard & MCQ RIGHT/WRONG grading via `applyManualEvaluation`, tracking skipped/unanswered items separately via `markQuestionSkippedIfUnevaluated`, deduplicating by `cardId` on revisits/edits, and presenting `CramResultsScreen` for both formats.
  2. **Reversible Previous-Question Navigation (`ReviewerScreen`, `RushRepository`, `RushViewModel`):** Added snapshot-backed Previous/Next navigation (`SessionCardUiSnapshot`) across Recall and Cram (Flashcards + MCQ) restoring card, answer visibility, selected choice, rationale reveal, FSRS rating (`recordOrReplaceReview`), and Cram evaluation without duplicating cards, advancing the queue accidentally, or crashing at `index == 0`.
  3. **Cram Timer Expiration & Automatic Answer Reveal (`StudyTimerBar`, `ReviewerScreen`):** Paused countdown on answer/rationale reveal and triggered automatic answer/rationale reveal once when the per-question timer reaches `0` without auto-skipping (`onTimeExpired`), allowing full review before advancing or skipping.
  4. **3-Tier Deck Categorization (`Program -> Course/Subject -> Topic -> Deck`):** Added `CategoryLevel` (`PROGRAM`, `COURSE`, `TOPIC`, `GENERAL`), duplicate prevention per `(parentCategoryId, level)`, deck tier links (`programCategoryId`, `courseCategoryId`, `topicCategoryId` with legacy `categoryId` fallback), `DeckOrganizer.buildDeckCategorizationLabel`, `AnalyticsEngine.buildCategoryProgress` level rollups (`studiedCards`, `learnedCards`, `difficultCards`, `needsReviewCards`), and UI selectors/filters in `CategoriesScreen`, `CreateScreen`, `AllDecksScreen`, `DeckDetailScreen`, `DeckCard`, and `LearningHistoryScreen`.
  5. **Study Indicators (`New / Learning / Review`):** Tracked `newCards`, `learningCards` (`LEARNING` + `RELEARNING`), and `reviewCards` (`REVIEW`) across `DeckWithStats` and `DeckModeStats`, displayed cleanly alongside Due on `DeckCard`, `MainDeckGridTile`, and `DeckDetailScreen`.
  6. **`.rush` v4 Compatibility & Staged Google Drive Sync Validation:** Bumped `ApkjManifest` to `CURRENT_VERSION = 4` (`MIN_SUPPORTED_VERSION = 1`, `programCount`, `courseCount`, `topicCount`) with full backward-compatible reading of legacy v1–v3 `.rush`/`.apkj`/`.rushfile` packages, added pre-upload archive validation (`RushRepository.validateRushArchiveFile`), and staged `RUSH/Sync` uploads through a hidden temp file with size/MD5 verification and atomic promotion to `rush_sync_latest.rush` isolated from `RUSH/Backups`.
- **Follow-Up Audit Hardening:**
  - `RushViewModel.kt`: Serialized all persistent Cram Room writes through `cramWriteMutex` (`Mutex`) and prevented stale `IN_PROGRESS` write-backs from reverting a `COMPLETED` session (eliminating finish-vs-skip race on the final card).
  - `CramSessionEngine.kt`: Cleared `evaluation`/`evaluatedAt` when `selectedChoiceLabel` is explicitly set to `null` while preserving manual evaluations when `autoEvaluation == null`.
  - `StudyTimerBar.kt`: Preserved per-card remaining seconds and expired status per `sessionKey` so revisiting a timed-out or manually stopped card shows `"Time's up"` or the stopped second count instead of resetting to full `durationSec`, and never re-fires expiration.
  - `ReviewerScreen.kt`: Broke down `"Skipped / Unanswered"` into separate skipped and unanswered counts in the `CramResultsScreen` summary banner.
  - `RushRepository.kt`: Excluded soft-deleted categories (`deletedAt != null`) from duplicate checks in `createCategory` and `renameCategory`.
  - `DeckDetailScreen.kt`: Cleared conflicting child Course/Topic selections when switching to a different Program or Course in the Categorize Deck dialog.
  - `CramSessionEngineTest.kt`: Added test verifying null-choice clearing and unkeyed MCQ manual evaluation preservation.
- **Database / Migration Impact:** Bumped `RushDatabase` `version = 13` -> `14` (`MIGRATION_13_14` adding `categories.level`, `decks.{programCategoryId, courseCategoryId, topicCategoryId}` + indexes, and `cram_question_states.isSkipped`).
- **Verification:** Extended unit tests (`CramSessionEngineTest`, `AnalyticsEngineTest`, `DeckOrganizerTest`, `ApkjBackupManagerTest`, `GoogleDriveBackupCoordinatorTest`) and ran Python static delimiter/string-literal/import audits across modified Kotlin files; **no Gradle build or JVM test execution was run** in this container (JDK, Gradle, and Android SDK are not installed).

## [2026-12-19] — Separate Google Drive Sync & Manual Backup Folders (`RUSH/Sync` & `RUSH/Backups`)
- **Summary:** Separated Google Drive automatic sync and manual snapshot backups into dedicated `RUSH/Sync` and `RUSH/Backups` subfolders with persisted reusable folder IDs (`KEY_ROOT_FOLDER_ID`, `KEY_SYNC_FOLDER_ID`, `KEY_BACKUPS_FOLDER_ID`) while keeping single-file self-contained `.rush` v3 sync (embedded categories, FSRS metadata, notes, and media with zero `.rushmeta.json` sidecar). Automatic sync (`syncNow(isAuto = true)`) updates `RUSH/Sync/rush_sync_latest.rush` in place using `computeSyncContentDigest` deduplication (ignoring volatile ZIP timestamps and `BACKUP_SYNCED` activity logs), migrates stale legacy `KEY_SYNC_FILE_ID` values on upgrade, and isolates sync discovery strictly to `RUSH/Sync` + legacy rolling sync files. Manual Backup (`backupNow()`) creates timestamped `.rush` snapshots inside `RUSH/Backups` using exact `HH-mm-ss_DD-MM-YYYY RUSH Backup.rush` naming with collision suffixes, never overwriting previous backups. Added session-level folder verification (`hierarchyVerifiedThisSession`), trashed/missing folder recovery, writable duplicate-folder preference, and parent validation while preserving legacy root backup discovery, restore, mass import, and account selection.
- **Affected Files:**
  - `app/src/main/java/com/rush/flashcards/data/drive/{GoogleDriveModels.kt,GoogleDriveApiClient.kt,GoogleDriveBackupCoordinator.kt}`
  - `app/src/main/java/com/rush/flashcards/ui/screens/SettingsScreen.kt`
  - `app/src/test/java/com/rush/flashcards/GoogleDriveBackupCoordinatorTest.kt`
  - `FEATURE_STATUS.md`, `CHANGELOG.md`
- **Database / Migration Impact:** None (`RushDatabase` version unchanged; settings keys persisted via `app_settings`).
- **Verification:** Python static `PATH-MAP` reconstruction, Kotlin delimiter/call-site checks, and updated web unit tests/lint/build; **no Android Gradle build or JUnit execution run** in this container (no JDK/Gradle/Android SDK installed).

## [2026-12-19] — Self-Contained `.rush` Sync with Embedded Deck Categories (No Sidecar JSON)
- **Summary:** Eliminated the separate `.rushmeta.json` sidecar upload during `.rush` Google Drive sync/backup and embedded complete deck category counts (`categoryCount`, `categorizedDeckCount`) directly in `.rush` `manifest.json` alongside the existing full `CategoryEntity` definitions and deck/card `categoryId` links in `payload.json` (no payload duplication, no DB migration, format stays v3). Unified category merging across `importRushArchive`, `restoreFromPayload`, `restoreFromRushSyncPayload`, and `restoreFullBackup` via `mergeCategoriesInTransaction(...)` (topological parent-first ordering, sibling same-name preservation across distinct parents, in-place restoration of soft-deleted local categories via `CategoryDao.getAllIncludingDeletedOnce()`, deck/card `categoryId` remapping, and missing-category backfill for existing active decks) and fixed `restoreFromApkgSyncBackup`/`validateAndInspectApkgBackup` to always treat `.rush`'s embedded `payload.json` as authoritative so Categorical Learning Progress / Statistics always reflects imported decks. Applied matching manifest, legacy-archive fallback, and topological category-merge hardening on Web (`src/utils/rushfileEngine.ts`, `src/components/ExportImportViews.tsx`).
- **Affected Files:**
  - `app/src/main/java/com/rush/flashcards/data/backup/{ApkjFormat.kt,ApkjBackupManager.kt}`
  - `app/src/main/java/com/rush/flashcards/data/local/dao/CategoryDao.kt`
  - `app/src/main/java/com/rush/flashcards/data/drive/{RushSyncMetadata.kt,GoogleDriveBackupCoordinator.kt}`
  - `app/src/main/java/com/rush/flashcards/data/repository/RushRepository.kt`
  - `app/src/test/java/com/rush/flashcards/{ApkjBackupManagerTest.kt,RushSyncMetadataTest.kt,AnalyticsEngineTest.kt}`
  - `src/utils/{rushfileEngine.ts,rushfileEngine.test.ts}`, `src/components/ExportImportViews.tsx`
  - `ARCHITECTURE.md`, `FEATURE_STATUS.md`, `CHANGELOG.md`
- **Database / Migration Impact:** None (`RushDatabase` version unchanged; `.rush` `CURRENT_VERSION = 3`, `MIN_SUPPORTED_VERSION = 1`).
- **Verification:** Web `node:test` suite, TypeScript lint, production build, and Python static Kotlin delimiter/call-site audits run; **no Android Gradle build or JUnit execution run** in this container (no JDK/Gradle/Android SDK installed).

## [2026-12-19] — Global Black Glossy Icon, Branding & Default Theme Update
- **Summary:** Adopted the attached **Black Glossy** (`dark_glassy_gloss`) adaptive vector XML (`ic_launcher_*_dark_glossy_black`) as the official default icon and theme for RUSH and `.rush` files across Android and web, replacing Soft Apricot as the default. Updated `AndroidManifest.xml` (`.MainActivityDarkGlassyGloss` enabled by default), `mipmap-anydpi-v26/{ic_launcher.xml,ic_launcher_round.xml}`, `res/drawable/ic_rush_file_icon.xml`, `res/drawable/ic_launcher_background.xml`, all 7 Compose-compatible `res/drawable-anydpi-v26/ic_rush_icon_*.xml` vectors, `res/values/themes.xml`, `RushLauncherIconManager`, `Theme.kt` (`Black Glossy`, default fallback `DARK_GLASSY_GLOSS`), `RushThemePreferences`, `MainActivity`, `RushSurface`, and `ThemeTest`.
- **Affected Files:**
  - `app/src/main/AndroidManifest.xml`
  - `app/src/main/res/mipmap-anydpi-v26/{ic_launcher.xml,ic_launcher_round.xml}`
  - `app/src/main/res/drawable/{ic_rush_file_icon.xml,ic_launcher_background.xml,ic_adaptive_bg_dark_glassy_gloss.xml}`
  - `app/src/main/res/drawable-anydpi-v26/{ic_adaptive_fg_dark_glassy_gloss.xml,ic_rush_icon_*.xml}`
  - `app/src/main/res/values/themes.xml`
  - `app/src/main/java/com/rush/flashcards/MainActivity.kt`
  - `app/src/main/java/com/rush/flashcards/ui/components/RushSurface.kt`
  - `app/src/main/java/com/rush/flashcards/ui/theme/{Theme.kt,RushLauncherIconManager.kt,RushThemePreferences.kt}`
  - `app/src/test/java/com/rush/flashcards/ThemeTest.kt`
- **Database / Migration Impact:** None.
- **Verification:** Web SVG/vector generation, unit tests, lint, build, and headless Chromium visual checks run; **no Android Gradle build or JUnit execution run** in this container.

## [2026-12-19] — Native `.rush` Default Format, 35 Adaptive Launcher Icon XMLs & `.rush` File Icon
- **Summary:**
  - **Native `.rush` Default Format (`RUSH_NATIVE_ARCHIVE` v3):** Replaced `.apkg` / `.apkj` as the default native RUSH file format for exports, backups, sharing, and Google Drive sync (`rush_sync_latest.rush` rolling sync + `YYYY-MM-DD hh-mm-ss AM/PM RUSH.rush` dated backups). Reused and extended `ApkjFormat` (`FORMAT_ID = "RUSH_NATIVE_ARCHIVE"`, `CURRENT_VERSION = 3`), `ApkjBackupManager` (metadata flags including `includeProgress`, SHA-256 `RushAttachmentDigest` entries, binary note attachments, decks/subdecks, `BASIC`/`CLOZE`/`MULTIPLE_CHOICE` cards, categories + hierarchy + assignments, FSRS/cram progress + `reviewHistory`, `cardImages`, `deckNotes`, diagnostic sessions, cram sessions, activity logs, and non-sync settings), `DeckExporter` (`ExportFormat.RUSH` first), `ApkgPackageManager` (`DetectedPackageType.RUSH`), `RushSyncMetadata`, and `GoogleDriveBackupCoordinator`.
  - **Preserved `.apkg` & Legacy Compatibility:** Kept `.apkg` import/export (including Anki SQLite `collection.anki2`, Zstd `collection.anki21b`, `rush_categories_meta.json`, and `rush_notes_meta.json`) alongside legacy `.apkj` (`RUSH_APKJ_ARCHIVE`) and `.rushfile` (`RUSH_FULL_ARCHIVE`) archive imports.
  - **35 Adaptive Launcher Icon XMLs & Vector `.rush` File Badge:** Mapped all 35 attached XML adaptive launcher assets (foreground, background, monochrome, and round/standard mipmap configs across all 7 RUSH themes) into `PATH-MAP`, updated `AndroidManifest.xml`, added `res/drawable/ic_rush_file_icon.xml`, and added `RushFileIconBadge` in `RushSurface.kt` across `ExportScreen`, `ImportScreen`, `DeckDetailScreen`, `SettingsScreen`, and `RecentlyStudiedScreen`.
- **Affected Files:**
  - `app/src/main/AndroidManifest.xml`, `app/src/main/res/drawable/ic_rush_file_icon.xml`, `app/src/main/res/mipmap-anydpi-v26/{ic_launcher.xml,ic_launcher_round.xml}`, 35 theme adaptive launcher XMLs (`ic_launcher_*`), and `PATH-MAP_b789603b.txt`
  - `app/src/main/java/com/rush/flashcards/data/backup/{ApkjFormat.kt,ApkjBackupManager.kt}`
  - `app/src/main/java/com/rush/flashcards/data/export/{ApkgPackageManager.kt,DeckExporter.kt}`
  - `app/src/main/java/com/rush/flashcards/data/drive/{GoogleDriveModels.kt,GoogleDriveApiClient.kt,RushSyncMetadata.kt,GoogleDriveBackupCoordinator.kt}`
  - `app/src/main/java/com/rush/flashcards/data/repository/RushRepository.kt`
  - `app/src/main/java/com/rush/flashcards/ui/RushViewModel.kt`
  - `app/src/main/java/com/rush/flashcards/ui/components/{RushIcons.kt,RushSurface.kt}`
  - `app/src/main/java/com/rush/flashcards/ui/screens/{ExportScreen.kt,ImportScreen.kt,DeckDetailScreen.kt,SettingsScreen.kt,RecentlyStudiedScreen.kt}`
  - `app/src/test/java/com/rush/flashcards/{ApkjBackupManagerTest.kt,ApkgPackageManagerTest.kt,DeckExporterTest.kt,RushSyncMetadataTest.kt,GoogleDriveBackupCoordinatorTest.kt}`
  - `ARCHITECTURE.md`, `FEATURE_STATUS.md`, `README.md`, `CHANGELOG.md`
- **Database / Migration Impact:** None (`RushDatabase` remains at `version = 12`).
- **Verification:** Reconstructed full Android workspace via `.github/workflows/build-android-apk.yml` `PATH-MAP` script (241 files), validated all 69 XML resources and 129 Kotlin files with 0 missing imports/resources; verified web app `.rush` unit tests (`14/14` passing), Vite build + `tsc --noEmit`, and Playwright Chromium export/import round-trips. **Android Gradle build (`assembleDebug`) and JUnit suite (`testDebugUnitTest`) were not run locally** because JDK, Gradle, and the Android SDK are not installed in this container (CI runs via `.github/workflows/build-android-apk.yml`).

---

## [2026-12-17] — MCQ Cram White Selection, Manual RIGHT/WRONG Evaluation, Session Recovery & Results; Read-Only Deck Notes & Word-Style Navigation Pane
- **Summary:**
  - **MCQ Cram Selection & Manual Evaluation:** Removed automatic green/red highlighting when selecting an answer or revealing rationale in Multiple Choice Cram; selected options now display a crisp white outline, white outer glow, and selection dot that remain visible after revealing rationale. Added **WRONG** (left, red) and **RIGHT** (right, green) manual evaluation buttons after rationale reveal, applying red/green evaluation styling only after manual evaluation and allowing evaluation changes without duplicate scoring records.
  - **Persistent MCQ Cram Session Recovery & Results:** Added Room persistence (`cram_sessions` and `cram_question_states` with `UNIQUE(sessionId, cardId)`), `CramSessionEngine`, backup/sync payload support (`ApkjPayload`, `RushSyncPayload`), and a **CONTINUE** / **RESET** recovery popup when starting Multiple Choice Cram with an unfinished session for that deck/difficulty filter scope. **CONTINUE** restores exact queue order, index, selected answer, rationale visibility, prior evaluations, and score; **RESET** starts fresh from 0; completed sessions never trigger recovery. Added the Cram Results screen showing Total Questions, Correct, Wrong, Final Score (`X/100`), and Accuracy percentage (counting only manually evaluated answers), with **REVIEW ANSWERS** (including inline RIGHT/WRONG re-evaluation), **RESTART**, and **BACK TO DECK**.
  - **Deck Notes Read-Only Editing & Word-Style Navigation Pane:** Switched Deck Notes to open in read-only mode by default (`isPreviewMode = true`), removed 350ms debounced/dispose auto-save overwrites, locked title/captions/tables/attachment deletions in read-only mode, added explicit **Edit** and **Save** actions (returning to read-only after saving), and added an Unsaved Changes (**Save** / **Discard** / **Cancel**) guard on exit. Added `NoteOutlineManager` and a collapsible right-docked `DeckNotesNavigationPane` (hidden by default, toggled from the right side of the Notes top bar) with strict Markdown `# ` / `## ` / `### ` heading detection on typing or pasting (never misclassifying ordinary paragraphs or `#hashtags`), hierarchical H1–H3 indentation, duplicate-heading safety via `NoteBlock.id`, click-to-scroll, live outline updates, and active-section highlighting.
- **Affected Files (Created / Modified / Deleted):**
  - **Created:**
    - `app/src/main/java/com/rush/flashcards/data/local/entity/CramSessionEntity.kt`
    - `app/src/main/java/com/rush/flashcards/data/local/dao/CramSessionDao.kt`
    - `app/src/main/java/com/rush/flashcards/domain/CramSessionEngine.kt`
    - `app/src/main/java/com/rush/flashcards/domain/NoteOutlineManager.kt`
    - `app/src/test/java/com/rush/flashcards/CramSessionEngineTest.kt`
    - `app/src/test/java/com/rush/flashcards/NoteOutlineManagerTest.kt`
  - **Modified:**
    - `app/src/main/java/com/rush/flashcards/MainActivity.kt`
    - `app/src/main/java/com/rush/flashcards/data/backup/ApkjBackupManager.kt`
    - `app/src/main/java/com/rush/flashcards/data/backup/ApkjFormat.kt`
    - `app/src/main/java/com/rush/flashcards/data/drive/RushSyncMetadata.kt`
    - `app/src/main/java/com/rush/flashcards/data/local/RushDatabase.kt`
    - `app/src/main/java/com/rush/flashcards/data/local/entity/Converters.kt`
    - `app/src/main/java/com/rush/flashcards/data/repository/RushRepository.kt`
    - `app/src/main/java/com/rush/flashcards/ui/RushViewModel.kt`
    - `app/src/main/java/com/rush/flashcards/ui/components/NoteComponents.kt`
    - `app/src/main/java/com/rush/flashcards/ui/navigation/RushRoutes.kt`
    - `app/src/main/java/com/rush/flashcards/ui/screens/DeckDetailScreen.kt`
    - `app/src/main/java/com/rush/flashcards/ui/screens/DeckNotesScreen.kt`
    - `app/src/main/java/com/rush/flashcards/ui/screens/ReviewerScreen.kt`
    - `CHANGELOG.md`
  - **Deleted:** None
- **Database / Migration Impact:** Bumped `RushDatabase` `version = 11` -> `12` with `MIGRATION_11_12` creating `cram_sessions` and `cram_question_states` (`CASCADE` foreign keys and `UNIQUE` index on `(sessionId, cardId)`).
- **Verification:** Added JVM unit tests (`CramSessionEngineTest`, `NoteOutlineManagerTest`) and verified delimiter balance, Room `MIGRATION_11_12` schema parity, route/ViewModel/screen signatures, and ZIP archive integrity via Python static checks; **Android Gradle build and JUnit test execution were not run** because JDK, Gradle, and the Android SDK are not installed in this container.

---

## [2026-12-17] — Rounded App Icons, APKG Icon & Categorization/Notes Packaging, Full MCQ Answer Reveal & Offline Deck Notes
- **Summary:** Standardized Material icons across all screens and UI components to crisp `Icons.Rounded.*` and `Icons.AutoMirrored.Rounded.*` alongside uniform `2.0f`-stroke `RushIcons`. Integrated exact APKG icon asset (`app/src/main/assets/rush_apkg_icon.webp`) via `RushApkgIconBadge` and `.apkg` archive bundling; upgraded APKG export/backup to automatically include RUSH categorization (`rush_categories_meta.json`: category hierarchy, decks, cards) and deck-scoped notes + `rush_notes_media/*` without prompting on export, while showing `Include Categorization` vs `Skip Categorization` on APKG import only when categorization metadata is detected. Enhanced `ReviewerScreen` post-answer MCQ reveal (`buildMcqBackRevealSections`) to show distinct `Answer Details`, `Rationale`, `Notes`, and back-side images cleanly below unchanged green/red option highlights. Added Offline Notes Per Deck (`RushDatabase` v11 `deck_notes`, `MIGRATION_10_11`, `NoteDao`, `NoteAttachmentStorage` SHA-256 deduplication, `NoteDocumentParser` DOCX/DOC/PDF extraction, `NoteComponents` with lazy `PdfRenderer` + bounded `LruCache` viewer and editable tables/images, `DeckNotesScreen`, and `Icons.Rounded.MenuBook` entry point directly below `MoreVert` on `DeckDetailScreen`).
- **Affected Files:**
  - `app/src/main/assets/rush_apkg_icon.webp`, `app/src/main/res/xml/file_paths.xml`
  - `app/src/main/java/com/rush/flashcards/RushApplication.kt`, `MainActivity.kt`, `ui/RushViewModel.kt`, `ui/navigation/RushRoutes.kt`
  - `app/src/main/java/com/rush/flashcards/data/local/{RushDatabase.kt,NoteAttachmentStorage.kt,dao/NoteDao.kt,entity/DeckNoteEntity.kt}`
  - `app/src/main/java/com/rush/flashcards/data/{export/ApkgPackageManager.kt,importer/NoteDocumentParser.kt,backup/ApkjFormat.kt,backup/ApkjBackupManager.kt,drive/RushSyncMetadata.kt,repository/RushRepository.kt}`
  - `app/src/main/java/com/rush/flashcards/ui/components/{RushIcons.kt,RushSurface.kt,NoteComponents.kt,CardEditorDialog.kt,DeckCard.kt,FormattedCardText.kt,InteractiveMoveBar.kt,LightweightDestinationPicker.kt,MoveListItems.kt,MoveModeContainer.kt,QuizletWebViewDialog.kt,StudyHeatmap.kt,StudyTimerBar.kt}`
  - `app/src/main/java/com/rush/flashcards/ui/screens/{DeckDetailScreen.kt,DeckNotesScreen.kt,ReviewerScreen.kt,ImportScreen.kt,ExportScreen.kt,AllDecksScreen.kt,CategoriesScreen.kt,CreateScreen.kt,FavoritesScreen.kt,HomeScreen.kt,LearningHistoryScreen.kt,RecentlyStudiedScreen.kt,SettingsScreen.kt,TrashScreen.kt}`
  - `app/src/test/java/com/rush/flashcards/{ApkgCategoryAndDuplicateTest.kt,DeckNotesAndApkgTest.kt}`
  - `ARCHITECTURE.md`, `FEATURE_STATUS.md`, `CHANGELOG.md`
- **Database / Migration Impact:** Bumped `RushDatabase` `version = 10` -> `11` with `MIGRATION_10_11` creating `deck_notes` (`CASCADE` FK to `decks.id` and `deckId`, `deletedAt`, `contentHash` indexes).
- **Verification:** Static Kotlin/XML checks, asset SHA-256 verification, and Vite/TypeScript build & lint verification completed; **no Android Gradle build (`assembleDebug`) or JUnit test execution (`testDebugUnitTest`) was run** in this Node-only environment.

---

## [2026-12-16] — Smart Weekly Diagnostic Assessment, Isolated 60s Timer, Offline Category Classifier & Home Red Due Border
- **Summary:** Implemented the end-to-end Smart Weekly Diagnostic Assessment reusing existing Multiple Choice flashcards (`CardTypeDetector.resolveEffectiveCardType`). Added Room v10 tables (`diagnostic_assessments`, `diagnostic_question_results`) + `MIGRATION_9_10`, `DiagnosticEngine` (45% Difficult / 30% Moderate / 25% Never Taken adaptive mix with dynamic shortfall redistribution, Easy exclusion, <20 handling, pool rotation, `OfflineCategoryClassifier` keyword matcher without duplicate categories, `MIN_CATEGORY_SAMPLE = 3` category performance scoring separated from uncategorized misses, week-over-week trends, recurring mistakes, and deck recommendations), an isolated timestamp-persisted 60s countdown timer (`01:00` -> `00:01`) that marks expired questions Unanswered on resume without altering `StudyTimerBar`/RECALL/CRAM, the `HomeScreen` `Smart Weekly Diagnostic Assessment` card directly beneath `StudyHeatmap` with an outer-only red due border cleared solely upon completion, three diagnostic Compose screens (`DiagnosticIntroScreen`, `DiagnosticAssessmentScreen`, `DiagnosticResultsScreen` with one-tap uncategorized assignment and Open Deck review links), `.apkj` + Google Drive sync support (`RushSyncMetadata`, `ApkjFormat`), and JVM unit tests (`DiagnosticEngineTest`).
- **Affected Files:**
  - `app/src/main/java/com/rush/flashcards/data/local/RushDatabase.kt` (v10, `MIGRATION_9_10`)
  - `app/src/main/java/com/rush/flashcards/data/local/entity/{Converters.kt,DiagnosticEntity.kt}`
  - `app/src/main/java/com/rush/flashcards/data/local/dao/{CardDao.kt,DiagnosticDao.kt}`
  - `app/src/main/java/com/rush/flashcards/data/backup/{ApkjFormat.kt,ApkjBackupManager.kt}`
  - `app/src/main/java/com/rush/flashcards/data/drive/RushSyncMetadata.kt`
  - `app/src/main/java/com/rush/flashcards/data/repository/RushRepository.kt`
  - `app/src/main/java/com/rush/flashcards/domain/DiagnosticEngine.kt`
  - `app/src/main/java/com/rush/flashcards/ui/{RushViewModel.kt,navigation/RushRoutes.kt}`
  - `app/src/main/java/com/rush/flashcards/ui/screens/{HomeScreen.kt,DiagnosticIntroScreen.kt,DiagnosticAssessmentScreen.kt,DiagnosticResultsScreen.kt}`
  - `app/src/main/java/com/rush/flashcards/MainActivity.kt`
  - `app/src/test/java/com/rush/flashcards/DiagnosticEngineTest.kt`
  - `ARCHITECTURE.md`, `FEATURE_STATUS.md`, `CHANGELOG.md`
- **Database / Migration Impact:** Bumped `RushDatabase` `version = 9` -> `10` with `MIGRATION_9_10` (ensures `categories.parentCategoryId` if missing, adds `diagnostic_assessments` and `diagnostic_question_results` with indexes and `CASCADE` on `assessmentId`).
- **Verification:** Static Kotlin syntax, import/signature checks, and JSZip bundle verification completed; **no Android Gradle build (`assembleDebug`) or JUnit test execution (`testDebugUnitTest`) was run** in this environment.

---

## [2026-12-16] — Zero-Flash Saved Theme Startup, Updated Exterior/Soft Apricot Icons, Adaptive Launcher Sizing & Dark Theme White Typography
- **Summary:** Eliminated the brief Soft Apricot flash on cold start by adding synchronous SharedPreferences persistence (`RushThemePreferences`) alongside Room `app_settings`, gating `MainActivity`'s first Compose render via `RushViewModel.isThemeReady`, and setting the window background & status bar contrast in `MainActivity.onCreate` before `setContent` using the cached theme. Replaced the old foreground icon (`media_a582fc72...`) completely across all launcher and adaptive resources: `ic_rush_icon_soft_apricot.png` now uses the specified Soft Apricot artwork (`step_341_media_6.webp`), and exterior launcher assets (`mipmap-{mdpi..xxxhdpi}/{ic_launcher,ic_launcher_round,ic_launcher_foreground}.png` + seamless warm-apricot `ic_launcher_background.xml`) now use `media_4ad7c7f61e0ae8e9c19ef41af5adea4b.png` filling the launcher aperture cleanly with no white borders. Also preserved full dark-theme white typography contrast, `RushGlassSubSurface` styling across Statistics/DeckDetail/Reviewer/Settings/Import, and an empty overwrite stub at `ui/components/MoveListItems.kt` alongside `ui/move/MoveListItems.kt`.
- **Affected Files:**
  - `app/src/main/AndroidManifest.xml`
  - `app/src/main/java/com/rush/flashcards/MainActivity.kt`
  - `app/src/main/java/com/rush/flashcards/ui/RushViewModel.kt`
  - `app/src/main/java/com/rush/flashcards/ui/theme/{Theme.kt,RushThemePreferences.kt}`
  - `app/src/main/java/com/rush/flashcards/ui/components/{RushSurface.kt,CardEditorDialog.kt,DeckCard.kt,DifficultyIndicatorBar.kt,InteractiveMoveBar.kt,LightweightDestinationPicker.kt,QuizletWebViewDialog.kt,StudyHeatmap.kt,StudyTimerBar.kt}`
  - `app/src/main/java/com/rush/flashcards/ui/move/MoveListItems.kt`
  - `app/src/main/java/com/rush/flashcards/ui/screens/{DeckDetailScreen.kt,LearningHistoryScreen.kt,ReviewerScreen.kt,ImportScreen.kt,SettingsScreen.kt,CreateScreen.kt,ExportScreen.kt}`
  - `app/src/main/res/mipmap-anydpi-v26/{ic_launcher.xml,ic_launcher_round.xml}`
  - `app/src/main/res/mipmap-{mdpi,hdpi,xhdpi,xxhdpi,xxxhdpi}/{ic_launcher,ic_launcher_round,ic_launcher_foreground}.png`
  - `app/src/main/res/drawable/{ic_adaptive_launcher_*.xml,ic_adaptive_bg_*.xml}`
  - `app/src/main/res/drawable-nodpi/ic_adaptive_fg_*.png`
  - `app/src/test/java/com/rush/flashcards/ThemeTest.kt`
  - `ARCHITECTURE.md`, `FEATURE_STATUS.md`, `CHANGELOG.md`
- **Database / Migration Impact:** None (`RushDatabase` remains at `version = 9`).
- **Verification:** Static Kotlin bracket/import checks, XML parsing on manifest and adaptive icon resources, `identify` PNG verification, and JSZip archive tests completed; **no Android Gradle build or JUnit test execution was run** in this environment.

---

## [2026-12-15] — Themes, Per-Theme Bespoke Icons, Dynamic Launcher Switching, Collapsible Panel, and Dark Glassy White Hierarchy
- **Summary:** Replaced the legacy violet launcher icons with the light Soft Apricot icon as default (`ic_rush_icon_soft_apricot.png` + `mipmap-*`), added all 7 custom theme-matched rounded squircle icons (`ic_rush_icon_{soft_apricot,light_glossy_pink,platinum_slate,deep_burgundy,muted_violet,dark_amethyst,dark_glassy_gloss}.png`), updated `RushIconStyle` and `RushBrandIcon` across the Theme Gallery, live preview card, navigation drawer, and Home bar, added `<activity-alias>` launcher switching in `AndroidManifest.xml` + `RushLauncherIconManager` wired into `RushViewModel.setThemeMode`, added 4 new themes including a monochrome smoked-glass `Dark Glassy Gloss` theme with bright/soft/muted white typography & icon hierarchy (zero blue/violet tint), made `SettingsScreen` Theme Customization smoothly collapsible via a `Hide` / `Show Themes` button, and modernized cards, transparent screen `Scaffold`s, backdrops, and rounded shapes using `RushAmbientBackdrop` and `RushModernCard`.
- **Affected Files:**
  - `app/src/main/AndroidManifest.xml`
  - `app/src/main/java/com/rush/flashcards/ui/theme/{Color.kt,Theme.kt,RushLauncherIconManager.kt}`
  - `app/src/main/java/com/rush/flashcards/ui/RushViewModel.kt`
  - `app/src/main/java/com/rush/flashcards/ui/components/{RushSurface.kt,DeckCard.kt}`
  - `app/src/main/java/com/rush/flashcards/MainActivity.kt`
  - `app/src/main/java/com/rush/flashcards/ui/screens/{HomeScreen,SettingsScreen,DeckDetailScreen,ReviewerScreen,AllDecksScreen,CategoriesScreen,CreateScreen,ExportScreen,ImportScreen,RecentlyStudiedScreen,SearchScreen,TrashScreen}.kt`
  - `app/src/main/res/drawable/{ic_rush_icon_soft_apricot.png,ic_rush_icon_light_glossy_pink.png,ic_rush_icon_platinum_slate.png,ic_rush_icon_deep_burgundy.png,ic_rush_icon_muted_violet.png,ic_rush_icon_dark_amethyst.png,ic_rush_icon_dark_glassy_gloss.png,ic_launcher_background.xml}`
  - `app/src/main/res/mipmap-{mdpi,hdpi,xhdpi,xxhdpi,xxxhdpi}/{ic_launcher,ic_launcher_round,ic_launcher_foreground}.png`
  - `app/src/test/java/com/rush/flashcards/ThemeTest.kt`
  - `ARCHITECTURE.md`, `FEATURE_STATUS.md`, `CHANGELOG.md`
- **Database / Migration Impact:** None (`RushDatabase` remains at `version = 9`).
- **Verification:** Static Kotlin/XML inspection across all modified files and visual/transparency inspection of all generated PNG icon assets completed; **no Gradle build or unit test execution was run** in this environment.

---

## [2026-12-15] — RUSH Statistics Targeted Upgrade (Coverage, Frequency & Battery-Health Grid Cards)
- **Summary:** Upgraded `AnalyticsEngine` and `LearningHistoryScreen` while keeping `StudyHeatmap`, `Learning Progress`, `Recommended to Review`, and `Categorical Learning Progress` completely untouched. Added zero-activity deck retention, explicit `availableCards`/`attemptedCards`/`unstudiedCards` tracking across Recall and Cram, separate study coverage (`coveragePercent`) for `Least Reviewed Major Decks` / `Least Reviewed Subdecks`, peer-normalized study frequency (`activityPercent`) for `Most Repeated Major Decks` / `Most Repeated Subdecks`, minimum Recall attempt threshold (`MIN_REVIEWS_FOR_PERFORMANCE = 3`) with `INSUFFICIENT_DATA`/`UNSTUDIED` categories so low-attempt or unstudied decks are never misclassified as strong or weak, and responsive battery-health rounded card grids displaying short `deck.title` names with direct navigation to `deck.id`.
- **Affected Files:**
  - `app/src/main/java/com/rush/flashcards/domain/AnalyticsEngine.kt`
  - `app/src/main/java/com/rush/flashcards/ui/screens/LearningHistoryScreen.kt`
  - `app/src/test/java/com/rush/flashcards/AnalyticsEngineTest.kt`
  - `ARCHITECTURE.md`, `FEATURE_STATUS.md`, `CHANGELOG.md`
- **Database / Migration Impact:** None (`RushDatabase` remains at `version = 9`).
- **Verification:** Static source inspection completed across modified files; **no Gradle build (`assembleDebug`) or unit test execution (`testDebugUnitTest`) was run** in this environment (`java`/`gradle` are not installed).

---

## [2026-12-15] — Interactive MCQ Reviewer Classification Guard, Rounded Icons & Two-Step Study Format Documentation
- **Summary:** Hardened `ReviewerScreen` MCQ classification via `resolveReviewerMcqMetadata(card)` -> `CardTypeDetector.resolveEffectiveCardType(card)` so explicit MCQs and un-overridden legacy `BASIC` MCQs render interactively while manually overridden `BASIC` or `CLOZE` cards (`manualOverride = true`) cannot render as MCQs; updated `StudyCardFilterNavigationTest` with format-filter and legacy/override MCQ classification tests; switched `MainActivity` drawer, top app bar, and sync status icons to `Icons.Rounded.*` / `Icons.AutoMirrored.Rounded.*`; and synchronized project documentation with the active `:app` codebase (including two-step `StudyFormatSelector`, `RushIcons`, interactive `ReviewerScreen` MCQ UI, and explicit missing wrapper/CI file reporting).
- **Affected Files:**
  - `app/src/main/java/com/rush/flashcards/ui/screens/ReviewerScreen.kt` (added `resolveReviewerMcqMetadata(card)` backed by `CardTypeDetector.resolveEffectiveCardType(card)` so manually overridden `BASIC`/`CLOZE` cards never render as MCQs)
  - `app/src/test/java/com/rush/flashcards/StudyCardFilterNavigationTest.kt` (updated `resolveEffectiveStudyCardFilter` assertions for non-null `StudyCardFilter` preservation and added `resolveReviewerMcqMetadata` / `CardTypeDetector.resolveEffectiveCardType` tests for legacy MCQs and manual `BASIC`/`CLOZE` overrides)
  - `app/src/main/java/com/rush/flashcards/MainActivity.kt` (replaced `Icons.Filled.*` / `Icons.AutoMirrored.Filled.*` imports and call sites with `Icons.Rounded.*` / `Icons.AutoMirrored.Rounded.*`)
  - `GEMINI.md`, `ARCHITECTURE.md`, `FEATURE_STATUS.md`, `CHANGELOG.md` (synchronized documentation with active implementation and repository inventory)
- **Database / Migration Impact:** None (`RushDatabase` remains at `version = 9`; known `MIGRATION_8_9` concern preserved as documented).
- **Verification:** Static source inspection completed across `ReviewerScreen.kt`, `CardTypeDetector.kt`, `StudyCardFilterNavigationTest.kt`, `MainActivity.kt`, `DeckOrganizer.kt`, `DeckDetailScreen.kt`, `RushIcons.kt`, and `app/build.gradle.kts`. Updated unit tests in `StudyCardFilterNavigationTest.kt` (21 total test files in `app/src/test/java/com/rush/flashcards/`) were verified statically but **no Gradle build or unit test execution was run** in this environment.

---

## [2026-12-15] — Documentation Synchronization for Expanded Undo/Redo & Flashcards/MCQ Study Filtering
- **Summary:** Synchronized `GEMINI.md`, `ARCHITECTURE.md`, `FEATURE_STATUS.md`, and `CHANGELOG.md` with the current workspace (`RUSH-ede889b92500ddaf5d4e6a2954b6336708466abe`), documenting the expanded `UndoRedoManager` action set, grouped recording, and transactional undo/redo wiring alongside `StudyCardFilter` (`FLASHCARDS` / `MCQ`) deck stats, route query filtering, and queue filtering. Explicitly recorded that these features are present in the codebase but not build/runtime-verified, that Undo/Redo persistence across app restarts is incomplete, and that the `MIGRATION_8_9` index/column concern remains preserved.
- **Affected Files:**
  - `GEMINI.md`
  - `ARCHITECTURE.md`
  - `FEATURE_STATUS.md`
  - `CHANGELOG.md`
- **Database / Migration Impact:** None (`RushDatabase` remains at `version = 9`); known `MIGRATION_8_9` concern (`index_categories_parentCategoryId` without preceding `ALTER TABLE categories ADD COLUMN parentCategoryId`) preserved as documented.
- **Verification:** Static source inspection completed; **no tests were executed and no Gradle build was run** in this environment.

---

## [Baseline: Commit `ede889b92500ddaf5d4e6a2954b6336708466abe`] — Persistent Project Reference & Consolidated `:app` Baseline
- **Summary:** Established the persistent project documentation system (`GEMINI.md`, `ARCHITECTURE.md`, `FEATURE_STATUS.md`, `CHANGELOG.md`) at the repository root after auditing the `ede889b9` Android Studio archive. Recorded the consolidated `:app` module architecture, Room v9 schema, Card Type Detection system, and Interactive Move Mode implementation without altering application source code.
- **Affected Files (Documentation Added/Updated):**
  - `GEMINI.md`
  - `ARCHITECTURE.md`
  - `FEATURE_STATUS.md`
  - `CHANGELOG.md`
- **Database / Migration Impact:** Baseline documented at `RushDatabase` `version = 9` (`MIGRATION_2_3` through `MIGRATION_8_9`); no schema changes introduced in this documentation update.
- **Verification:** Archive structure and active `:app` sources verified via static inspection; **no Gradle build or test execution was run** in this environment.
