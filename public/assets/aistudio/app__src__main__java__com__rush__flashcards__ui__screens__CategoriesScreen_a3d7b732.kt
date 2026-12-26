package com.rush.flashcards.ui.screens

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Delete
import androidx.compose.material.icons.rounded.DriveFileMove
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.Folder
import androidx.compose.material.icons.rounded.MoreVert
import androidx.compose.material.icons.rounded.PushPin
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.*
import androidx.compose.runtime.*
import kotlinx.coroutines.delay
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import com.rush.flashcards.data.local.dao.DeckWithStats
import com.rush.flashcards.data.local.entity.CategoryEntity
import com.rush.flashcards.data.local.entity.CategoryLevel
import com.rush.flashcards.ui.components.DeckCard
import com.rush.flashcards.ui.components.MainDeckGridTile
import com.rush.flashcards.domain.GuideTargets
import com.rush.flashcards.ui.components.RushModernCard
import com.rush.flashcards.ui.guide.guideTarget
import com.rush.flashcards.ui.components.RushDialog

private enum class CategoriesSectionTab(val label: String, val level: CategoryLevel) {
    PROGRAMS("Programs", CategoryLevel.PROGRAM),
    COURSES("Courses", CategoryLevel.COURSE),
    TOPICS("Topics", CategoryLevel.TOPIC)
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun CategoriesScreen(
    categories: List<CategoryEntity>,
    selectedCategoryDecks: List<DeckWithStats>,
    selectedCategoryId: String?,
    onSelectCategory: (String?) -> Unit,
    onCreateCategory: (String) -> Unit,
    onCreateCategoryWithLevel: ((String, String?, CategoryLevel) -> Unit)? = null,
    onRenameCategory: (String, String) -> Unit,
    onDeleteCategory: (CategoryEntity) -> Unit,
    onOpenDeck: (String) -> Unit,
    onStudyDeck: (String) -> Unit,
    onToggleFavorite: (String, Boolean) -> Unit,
    onTogglePinCategory: ((String, Boolean) -> Unit)? = null,
    onTogglePinDeck: ((String, Boolean) -> Unit)? = null,
    isMoveModeActive: Boolean = false,
    blockedDeckIds: Set<String> = emptySet(),
    onStartMoveDecks: ((Set<String>) -> Unit)? = null,
    onDeleteDecksBatch: (List<String>) -> Unit = {}
) {
    var showCreate by remember { mutableStateOf(false) }
    var renameTarget by remember { mutableStateOf<CategoryEntity?>(null) }
    var deleteTarget by remember { mutableStateOf<CategoryEntity?>(null) }
    var menuCategoryId by remember { mutableStateOf<String?>(null) }
    var searchInput by remember { mutableStateOf("") }
    var debouncedQuery by remember { mutableStateOf("") }
    // Default selected section is Programs per unified 3-section Categories structure
    var selectedSection by remember { mutableStateOf(CategoriesSectionTab.PROGRAMS) }
    var selectedDeckIds by remember { mutableStateOf<Set<String>>(emptySet()) }
    var showBulkDeleteDialog by remember { mutableStateOf(false) }
    val categoriesById = remember(categories) { categories.associateBy { it.id } }

    val categoryComparator = remember {
        compareByDescending<CategoryEntity> { it.isPinned }
            .thenBy { it.sortOrder }
            .thenBy { it.name.lowercase() }
    }

    LaunchedEffect(isMoveModeActive, selectedCategoryId) {
        if (isMoveModeActive || selectedCategoryId == null) {
            selectedDeckIds = emptySet()
        }
    }

    LaunchedEffect(searchInput) {
        delay(200)
        debouncedQuery = searchInput.trim()
    }

    val programCategories = remember(categories, debouncedQuery) {
        categories
            .filter {
                it.level == CategoryLevel.PROGRAM &&
                    (debouncedQuery.isBlank() || it.name.contains(debouncedQuery, ignoreCase = true))
            }
            .sortedWith(categoryComparator)
    }

    val courseCategories = remember(categories, debouncedQuery, categoriesById) {
        categories
            .filter { cat ->
                cat.level == CategoryLevel.COURSE &&
                    (debouncedQuery.isBlank() ||
                        cat.name.contains(debouncedQuery, ignoreCase = true) ||
                        (cat.parentCategoryId?.let { categoriesById[it]?.name }
                            ?.contains(debouncedQuery, ignoreCase = true) == true))
            }
            .sortedWith(categoryComparator)
    }

    // Group Topics (and legacy GENERAL categories safely) beneath their parent Course
    val groupedTopics = remember(categories, debouncedQuery, categoriesById) {
        val topicItems = categories.filter { cat ->
            (cat.level == CategoryLevel.TOPIC || cat.level == CategoryLevel.GENERAL) &&
                (debouncedQuery.isBlank() ||
                    cat.name.contains(debouncedQuery, ignoreCase = true) ||
                    (cat.parentCategoryId?.let { categoriesById[it]?.name }
                        ?.contains(debouncedQuery, ignoreCase = true) == true))
        }
        val byParentCourse = LinkedHashMap<String?, MutableList<CategoryEntity>>()
        topicItems.forEach { topic ->
            val parent = topic.parentCategoryId?.let { categoriesById[it] }
            val key = if (parent != null && parent.level == CategoryLevel.COURSE) parent.id else null
            byParentCourse.getOrPut(key) { mutableListOf() }.add(topic)
        }
        byParentCourse.entries
            .map { (courseId, list) ->
                val course = courseId?.let { categoriesById[it] }
                Triple(
                    course,
                    course?.name ?: "General / Unassigned",
                    list.sortedWith(categoryComparator)
                )
            }
            .sortedWith(
                compareByDescending<Triple<CategoryEntity?, String, List<CategoryEntity>>> { it.first?.isPinned == true }
                    .thenByDescending { it.third.any { t -> t.isPinned } }
                    .thenBy { it.first == null }
                    .thenBy { it.second.lowercase() }
            )
    }

    val totalProgramsCount = remember(categories) { categories.count { it.level == CategoryLevel.PROGRAM } }
    val totalCoursesCount = remember(categories) { categories.count { it.level == CategoryLevel.COURSE } }
    val totalTopicsCount = remember(categories) {
        categories.count { it.level == CategoryLevel.TOPIC || it.level == CategoryLevel.GENERAL }
    }

    val sortedCategoryDecks = remember(selectedCategoryDecks) {
        selectedCategoryDecks.sortedWith(
            compareByDescending<DeckWithStats> { it.deck.isPinned }
                .thenByDescending { it.deck.isFavorite }
                .thenBy { it.deck.sortOrder }
                .thenBy { it.deck.title.lowercase() }
        )
    }
    val isDeckSelectionMode = !isMoveModeActive && selectedCategoryId != null && selectedDeckIds.isNotEmpty()
    val catDeckRows = remember(sortedCategoryDecks) { sortedCategoryDecks.chunked(2) }

    Scaffold(
        containerColor = Color.Transparent,
        contentColor = MaterialTheme.colorScheme.onBackground,
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        floatingActionButton = {
            if (!isMoveModeActive) {
                FloatingActionButton(
                    onClick = { showCreate = true }
                ) {
                    Icon(Icons.Rounded.Add, contentDescription = "Add Category")
                }
            }
        }
    ) { padding ->
        Column(modifier = Modifier.fillMaxSize().padding(padding)) {
            if (isDeckSelectionMode) {
                Surface(
                    tonalElevation = 3.dp,
                    color = MaterialTheme.colorScheme.secondaryContainer,
                    contentColor = MaterialTheme.colorScheme.onSecondaryContainer,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 12.dp, vertical = 6.dp)
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            IconButton(onClick = { selectedDeckIds = emptySet() }) {
                                Icon(Icons.Rounded.Close, contentDescription = "Cancel Selection")
                            }
                            Text(
                                "${selectedDeckIds.size} selected",
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            IconButton(
                                onClick = {
                                    val chosen = selectedDeckIds
                                    selectedDeckIds = emptySet()
                                    onStartMoveDecks?.invoke(chosen)
                                },
                                enabled = onStartMoveDecks != null
                            ) {
                                Icon(Icons.Rounded.DriveFileMove, contentDescription = "Move Selected")
                            }
                            IconButton(onClick = { showBulkDeleteDialog = true }) {
                                Icon(Icons.Rounded.Delete, contentDescription = "Delete Selected", tint = MaterialTheme.colorScheme.error)
                            }
                        }
                    }
                }
            }
            LazyColumn(
                contentPadding = PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
                modifier = Modifier.weight(1f).fillMaxWidth()
            ) {
                if (selectedCategoryId != null) {
                    val activeCat = categories.firstOrNull { it.id == selectedCategoryId }
                    item {
                        OutlinedButton(onClick = { onSelectCategory(null) }) {
                            Icon(
                                imageVector = Icons.AutoMirrored.Rounded.ArrowBack,
                                contentDescription = null,
                                modifier = Modifier.size(18.dp)
                            )
                            Spacer(Modifier.width(6.dp))
                            Text("All Categories")
                        }
                        Spacer(Modifier.height(8.dp))
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    activeCat?.name ?: "Category",
                                    style = MaterialTheme.typography.titleLarge,
                                    color = MaterialTheme.colorScheme.onBackground
                                )
                                activeCat?.let { cat ->
                                    val parentName = cat.parentCategoryId?.let { categoriesById[it]?.name }
                                    val lvl = when (cat.level) {
                                        CategoryLevel.PROGRAM -> "Program"
                                        CategoryLevel.COURSE -> "Course"
                                        CategoryLevel.TOPIC -> "Topic"
                                        CategoryLevel.GENERAL -> "General"
                                    }
                                    Text(
                                        text = if (!parentName.isNullOrBlank()) "$lvl • Under $parentName" else lvl,
                                        style = MaterialTheme.typography.labelMedium,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                }
                            }
                            if (activeCat != null && !isMoveModeActive) {
                                if (onTogglePinCategory != null) {
                                    IconButton(onClick = { onTogglePinCategory(activeCat.id, activeCat.isPinned) }) {
                                        Icon(
                                            Icons.Rounded.PushPin,
                                            contentDescription = if (activeCat.isPinned) "Unpin Category" else "Pin Category",
                                            tint = if (activeCat.isPinned) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant
                                        )
                                    }
                                }
                                IconButton(onClick = { renameTarget = activeCat }) {
                                    Icon(
                                        Icons.Rounded.Edit,
                                        contentDescription = "Rename Category",
                                        tint = MaterialTheme.colorScheme.onBackground
                                    )
                                }
                                IconButton(onClick = { deleteTarget = activeCat }) {
                                    Icon(
                                        Icons.Rounded.Delete,
                                        contentDescription = "Delete Category",
                                        tint = MaterialTheme.colorScheme.error
                                    )
                                }
                            }
                        }
                    }
                    if (catDeckRows.isEmpty()) {
                        item {
                            RushModernCard(modifier = Modifier.fillMaxWidth()) {
                                Column(modifier = Modifier.padding(18.dp)) {
                                    Text(
                                        "No decks in this category yet",
                                        style = MaterialTheme.typography.titleSmall,
                                        color = MaterialTheme.colorScheme.onSurface
                                    )
                                    Spacer(Modifier.height(4.dp))
                                    Text(
                                        "Assign a deck to this category or import decks to see them here.",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                }
                            }
                        }
                    } else {
                        items(
                            count = catDeckRows.size,
                            key = { rowIdx -> catDeckRows[rowIdx].joinToString("_") { it.deck.id } }
                        ) { rowIdx ->
                            val rowItems = catDeckRows[rowIdx]
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(12.dp),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                rowItems.forEach { deck ->
                                    val isSelected = deck.deck.id in selectedDeckIds
                                    val isBlocked = isMoveModeActive && deck.deck.id in blockedDeckIds
                                    MainDeckGridTile(
                                        item = deck,
                                        onOpenDeck = {
                                            if (isDeckSelectionMode) {
                                                selectedDeckIds = if (isSelected) selectedDeckIds - deck.deck.id else selectedDeckIds + deck.deck.id
                                            } else {
                                                onOpenDeck(deck.deck.id)
                                            }
                                        },
                                        onStudyDeck = { onStudyDeck(deck.deck.id) },
                                        onToggleFavorite = { onToggleFavorite(deck.deck.id, deck.deck.isFavorite) },
                                        onTogglePin = onTogglePinDeck?.let { handler ->
                                            { handler(deck.deck.id, deck.deck.isPinned) }
                                        },
                                        onMoveDeck = if (!isMoveModeActive && onStartMoveDecks != null) {
                                            { onStartMoveDecks(setOf(deck.deck.id)) }
                                        } else null,
                                        isSelectionMode = isDeckSelectionMode,
                                        isSelected = isSelected,
                                        isMoveBlocked = isBlocked,
                                        onLongPress = if (isMoveModeActive) null else {
                                            { selectedDeckIds = if (isSelected) selectedDeckIds - deck.deck.id else selectedDeckIds + deck.deck.id }
                                        },
                                        modifier = Modifier.weight(1f)
                                    )
                                }
                                if (rowItems.size == 1) {
                                    Spacer(modifier = Modifier.weight(1f))
                                }
                            }
                        }
                    }
                } else {
                    item {
                        Column(
                            verticalArrangement = Arrangement.spacedBy(10.dp),
                            modifier = Modifier.guideTarget(GuideTargets.CATEGORIES_SECTION)
                        ) {
                            OutlinedTextField(
                                value = searchInput,
                                onValueChange = { searchInput = it },
                                placeholder = { Text("Search ${selectedSection.label.lowercase()}...") },
                                leadingIcon = { Icon(Icons.Rounded.Search, contentDescription = null) },
                                singleLine = true,
                                shape = RoundedCornerShape(14.dp),
                                modifier = Modifier.fillMaxWidth()
                            )
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())
                            ) {
                                FilterChip(
                                    selected = selectedSection == CategoriesSectionTab.PROGRAMS,
                                    onClick = { selectedSection = CategoriesSectionTab.PROGRAMS },
                                    label = { Text("Programs ($totalProgramsCount)") }
                                )
                                FilterChip(
                                    selected = selectedSection == CategoriesSectionTab.COURSES,
                                    onClick = { selectedSection = CategoriesSectionTab.COURSES },
                                    label = { Text("Courses ($totalCoursesCount)") }
                                )
                                FilterChip(
                                    selected = selectedSection == CategoriesSectionTab.TOPICS,
                                    onClick = { selectedSection = CategoriesSectionTab.TOPICS },
                                    label = { Text("Topics ($totalTopicsCount)") }
                                )
                            }
                        }
                    }

                    when (selectedSection) {
                        CategoriesSectionTab.PROGRAMS -> {
                            if (programCategories.isEmpty()) {
                                item(key = "empty_programs") {
                                    EmptyCategorySectionCard(
                                        title = "No Programs yet",
                                        subtitle = "Auto-detected or manually created Programs appear here."
                                    )
                                }
                            } else {
                                items(programCategories, key = { it.id }) { cat ->
                                    CategoryRowCard(
                                        cat = cat,
                                        subtitle = "Program",
                                        isMoveModeActive = isMoveModeActive,
                                        isMenuOpen = menuCategoryId == cat.id,
                                        onClick = { onSelectCategory(cat.id) },
                                        onOpenMenu = { menuCategoryId = cat.id },
                                        onDismissMenu = { menuCategoryId = null },
                                        onTogglePin = onTogglePinCategory?.let { h -> { h(cat.id, cat.isPinned) } },
                                        onRename = { renameTarget = cat },
                                        onDelete = { deleteTarget = cat }
                                    )
                                }
                            }
                        }

                        CategoriesSectionTab.COURSES -> {
                            if (courseCategories.isEmpty()) {
                                item(key = "empty_courses") {
                                    EmptyCategorySectionCard(
                                        title = "No Courses yet",
                                        subtitle = "Auto-detected or manually created Courses appear here."
                                    )
                                }
                            } else {
                                items(courseCategories, key = { it.id }) { cat ->
                                    val parentName = cat.parentCategoryId?.let { categoriesById[it]?.name }
                                    CategoryRowCard(
                                        cat = cat,
                                        subtitle = if (!parentName.isNullOrBlank()) "Course • Under $parentName" else "Course",
                                        isMoveModeActive = isMoveModeActive,
                                        isMenuOpen = menuCategoryId == cat.id,
                                        onClick = { onSelectCategory(cat.id) },
                                        onOpenMenu = { menuCategoryId = cat.id },
                                        onDismissMenu = { menuCategoryId = null },
                                        onTogglePin = onTogglePinCategory?.let { h -> { h(cat.id, cat.isPinned) } },
                                        onRename = { renameTarget = cat },
                                        onDelete = { deleteTarget = cat }
                                    )
                                }
                            }
                        }

                        CategoriesSectionTab.TOPICS -> {
                            if (groupedTopics.isEmpty()) {
                                item(key = "empty_topics") {
                                    EmptyCategorySectionCard(
                                        title = "No Topics yet",
                                        subtitle = "Topics are automatically grouped under their parent Course here."
                                    )
                                }
                            } else {
                                groupedTopics.forEach { (parentCourse, groupLabel, topicsInGroup) ->
                                    item(key = "topic_group_header_${parentCourse?.id ?: "unassigned"}") {
                                        Row(
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                                            modifier = Modifier
                                                .fillMaxWidth()
                                                .padding(top = 6.dp, bottom = 2.dp)
                                        ) {
                                            if (parentCourse?.isPinned == true) {
                                                Icon(
                                                    Icons.Rounded.PushPin,
                                                    contentDescription = "Pinned Course",
                                                    tint = MaterialTheme.colorScheme.primary,
                                                    modifier = Modifier.size(14.dp)
                                                )
                                            }
                                            Text(
                                                text = groupLabel,
                                                style = MaterialTheme.typography.labelLarge,
                                                fontWeight = FontWeight.Bold,
                                                color = MaterialTheme.colorScheme.primary,
                                                modifier = Modifier.weight(1f)
                                            )
                                            Text(
                                                text = "${topicsInGroup.size}",
                                                style = MaterialTheme.typography.labelSmall,
                                                color = MaterialTheme.colorScheme.onSurfaceVariant
                                            )
                                        }
                                    }
                                    items(topicsInGroup, key = { it.id }) { cat ->
                                        val subtitle = if (parentCourse != null) {
                                            "Topic • ${parentCourse.name}"
                                        } else if (cat.level == CategoryLevel.GENERAL) {
                                            "General"
                                        } else {
                                            "Topic • Unassigned"
                                        }
                                        CategoryRowCard(
                                            cat = cat,
                                            subtitle = subtitle,
                                            isMoveModeActive = isMoveModeActive,
                                            isMenuOpen = menuCategoryId == cat.id,
                                            onClick = { onSelectCategory(cat.id) },
                                            onOpenMenu = { menuCategoryId = cat.id },
                                            onDismissMenu = { menuCategoryId = null },
                                            onTogglePin = onTogglePinCategory?.let { h -> { h(cat.id, cat.isPinned) } },
                                            onRename = { renameTarget = cat },
                                            onDelete = { deleteTarget = cat }
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    if (showBulkDeleteDialog && selectedDeckIds.isNotEmpty()) {
        RushDialog(
            onDismissRequest = { showBulkDeleteDialog = false },
            title = { Text("Delete ${selectedDeckIds.size} Deck(s)?") },
            text = { Text("Selected decks, their subdecks, and their flashcards will be moved to Trash.") },
            confirmButton = {
                TextButton(
                    onClick = {
                        onDeleteDecksBatch(selectedDeckIds.toList())
                        selectedDeckIds = emptySet()
                        showBulkDeleteDialog = false
                    },
                    colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error)
                ) { Text("Delete") }
            },
            dismissButton = { TextButton(onClick = { showBulkDeleteDialog = false }) { Text("Cancel") } }
        )
    }

    if (showCreate) {
        var name by remember { mutableStateOf("") }
        var selectedLevel by remember(selectedSection) { mutableStateOf(selectedSection.level) }
        var selectedParentId by remember { mutableStateOf<String?>(null) }
        val eligibleParents = remember(categories, selectedLevel) {
            when (selectedLevel) {
                CategoryLevel.COURSE -> categories.filter { it.level == CategoryLevel.PROGRAM }.sortedWith(categoryComparator)
                CategoryLevel.TOPIC -> categories.filter { it.level == CategoryLevel.COURSE }.sortedWith(categoryComparator)
                else -> emptyList()
            }
        }
        val cleanName = name.trim()
        val isDuplicate = cleanName.isNotEmpty() && categories.any {
            it.level == selectedLevel &&
                it.parentCategoryId == selectedParentId &&
                it.name.trim().equals(cleanName, ignoreCase = true)
        }
        RushDialog(
            onDismissRequest = { showCreate = false },
            title = { Text("Create Study Category") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())
                    ) {
                        listOf(
                            CategoryLevel.PROGRAM to "Program",
                            CategoryLevel.COURSE to "Course",
                            CategoryLevel.TOPIC to "Topic"
                        ).forEach { (lvl, lbl) ->
                            FilterChip(
                                selected = selectedLevel == lvl,
                                onClick = {
                                    selectedLevel = lvl
                                    selectedParentId = null
                                },
                                label = { Text(lbl) }
                            )
                        }
                    }
                    if (eligibleParents.isNotEmpty()) {
                        Text(
                            text = if (selectedLevel == CategoryLevel.COURSE) "Parent Program (optional)" else "Parent Course (optional)",
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        Column(
                            modifier = Modifier.heightIn(max = 120.dp).verticalScroll(rememberScrollState())
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier.fillMaxWidth().clickable { selectedParentId = null }
                            ) {
                                RadioButton(selected = selectedParentId == null, onClick = { selectedParentId = null })
                                Text("None")
                            }
                            eligibleParents.forEach { p ->
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    modifier = Modifier.fillMaxWidth().clickable { selectedParentId = p.id }
                                ) {
                                    RadioButton(selected = selectedParentId == p.id, onClick = { selectedParentId = p.id })
                                    Text(p.name)
                                }
                            }
                        }
                    }
                    OutlinedTextField(
                        value = name,
                        onValueChange = { name = it },
                        label = { Text("Category Name") },
                        singleLine = true,
                        isError = isDuplicate,
                        modifier = Modifier.fillMaxWidth()
                    )
                    if (isDuplicate) {
                        Text(
                            text = "'$cleanName' already exists in this scope.",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.error
                        )
                    }
                }
            },
            confirmButton = {
                TextButton(
                    enabled = cleanName.isNotEmpty() && !isDuplicate,
                    onClick = {
                        if (onCreateCategoryWithLevel != null) {
                            onCreateCategoryWithLevel(cleanName, selectedParentId, selectedLevel)
                        } else {
                            onCreateCategory(cleanName)
                        }
                        showCreate = false
                    }
                ) { Text("Create") }
            },
            dismissButton = { TextButton(onClick = { showCreate = false }) { Text("Cancel") } }
        )
    }

    renameTarget?.let { target ->
        var newName by remember(target) { mutableStateOf(target.name) }
        RushDialog(
            onDismissRequest = { renameTarget = null },
            title = { Text("Rename Category") },
            text = { OutlinedTextField(value = newName, onValueChange = { newName = it }) },
            confirmButton = {
                TextButton(onClick = { onRenameCategory(target.id, newName); renameTarget = null }) { Text("Save") }
            },
            dismissButton = { TextButton(onClick = { renameTarget = null }) { Text("Cancel") } }
        )
    }

    deleteTarget?.let { target ->
        RushDialog(
            onDismissRequest = { deleteTarget = null },
            title = { Text("Delete Category?") },
            text = {
                Text(
                    "Delete \"${target.name}\"? Your decks, subdecks, flashcards, and review history will NOT be deleted — any decks in this category will remain intact with no category assigned."
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        onDeleteCategory(target)
                        deleteTarget = null
                    },
                    colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error)
                ) {
                    Text("Delete")
                }
            },
            dismissButton = {
                TextButton(onClick = { deleteTarget = null }) { Text("Cancel") }
            }
        )
    }
}

@Composable
private fun EmptyCategorySectionCard(
    title: String,
    subtitle: String
) {
    RushModernCard(modifier = Modifier.fillMaxWidth()) {
        Column(modifier = Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(
                text = title,
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.onSurface
            )
            Text(
                text = subtitle,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun CategoryRowCard(
    cat: CategoryEntity,
    subtitle: String,
    isMoveModeActive: Boolean,
    isMenuOpen: Boolean,
    onClick: () -> Unit,
    onOpenMenu: () -> Unit,
    onDismissMenu: () -> Unit,
    onTogglePin: (() -> Unit)?,
    onRename: () -> Unit,
    onDelete: () -> Unit
) {
    val cardShape = RoundedCornerShape(18.dp)
    RushModernCard(
        shape = cardShape,
        modifier = Modifier
            .fillMaxWidth()
            .clip(cardShape)
            .combinedClickable(
                onClick = onClick,
                onLongClick = { if (!isMoveModeActive) onOpenMenu() }
            )
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .padding(start = 16.dp, top = 12.dp, bottom = 12.dp, end = 8.dp)
                .fillMaxWidth()
        ) {
            Icon(
                imageVector = if (cat.isPinned) Icons.Rounded.PushPin else Icons.Rounded.Folder,
                contentDescription = if (cat.isPinned) "Pinned Category" else null,
                tint = MaterialTheme.colorScheme.primary
            )
            Spacer(Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    cat.name,
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = if (cat.isPinned) FontWeight.Bold else FontWeight.Medium,
                    color = MaterialTheme.colorScheme.onSurface
                )
                Text(
                    text = if (cat.isPinned) "Pinned • $subtitle" else subtitle,
                    style = MaterialTheme.typography.labelSmall,
                    color = if (cat.isPinned) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
            if (!isMoveModeActive) {
                if (onTogglePin != null) {
                    IconButton(onClick = onTogglePin) {
                        Icon(
                            Icons.Rounded.PushPin,
                            contentDescription = if (cat.isPinned) "Unpin" else "Pin",
                            tint = if (cat.isPinned) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
                Box {
                    IconButton(onClick = onOpenMenu) {
                        Icon(
                            Icons.Rounded.MoreVert,
                            contentDescription = "Category Options",
                            tint = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    DropdownMenu(
                        expanded = isMenuOpen,
                        onDismissRequest = onDismissMenu
                    ) {
                        if (onTogglePin != null) {
                            DropdownMenuItem(
                                text = { Text(if (cat.isPinned) "Unpin" else "Pin to Top") },
                                leadingIcon = { Icon(Icons.Rounded.PushPin, contentDescription = null) },
                                onClick = {
                                    onDismissMenu()
                                    onTogglePin()
                                }
                            )
                        }
                        DropdownMenuItem(
                            text = { Text("Rename Category") },
                            leadingIcon = { Icon(Icons.Rounded.Edit, contentDescription = null) },
                            onClick = {
                                onDismissMenu()
                                onRename()
                            }
                        )
                        DropdownMenuItem(
                            text = { Text("Delete Category", color = MaterialTheme.colorScheme.error) },
                            leadingIcon = {
                                Icon(
                                    Icons.Rounded.Delete,
                                    contentDescription = null,
                                    tint = MaterialTheme.colorScheme.error
                                )
                            },
                            onClick = {
                                onDismissMenu()
                                onDelete()
                            }
                        )
                    }
                }
            }
        }
    }
}
