import type { DeckEntity } from '../types/rush';
import { createUuid } from './sha256';

/**
 * Formats a local Date into the exact quick-deck title format: `M/D/YY HHmm`.
 * Uses numeric date components only and 24-hour military time without AM/PM.
 */
export function formatQuickDeckTimestamp(date: Date): string {
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const year = String(date.getFullYear() % 100).padStart(2, '0');
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${month}/${day}/${year} ${hours}${minutes}`;
}

/**
 * Returns a unique quick-deck name for the given timestamp.
 * Appends a minimal numeric suffix (` 2`, ` 3`, ...) only when an existing
 * deck already uses the same timestamp name. Never mutates or overwrites
 * existing decks.
 */
export function buildUniqueQuickDeckTitle(
  existingDecks: readonly Pick<DeckEntity, 'title' | 'deletedAt'>[],
  now: Date = new Date(),
): string {
  const base = formatQuickDeckTimestamp(now);
  const usedTitles = new Set(
    existingDecks
      .filter((d) => !d.deletedAt)
      .map((d) => d.title.trim().toLowerCase()),
  );

  if (!usedTitles.has(base.toLowerCase())) {
    return base;
  }

  let suffix = 2;
  while (usedTitles.has(`${base} ${suffix}`.toLowerCase())) {
    suffix += 1;
  }
  return `${base} ${suffix}`;
}

/**
 * Constructs a new local non-favorite destination deck for quick flashcard creation.
 */
export function createQuickDeckEntity(
  existingDecks: readonly DeckEntity[],
  now: Date = new Date(),
): DeckEntity {
  const nowMs = now.getTime();
  return {
    id: createUuid(),
    title: buildUniqueQuickDeckTitle(existingDecks, now),
    description: '',
    categoryId: null,
    programCategoryId: null,
    courseCategoryId: null,
    topicCategoryId: null,
    parentDeckId: null,
    isMainDeck: true,
    coverIcon: 'style',
    sourceType: 'LOCAL',
    sourceUrl: null,
    isPinned: false,
    isFavorite: false,
    isArchived: false,
    sortOrder: existingDecks.length,
    createdAt: nowMs,
    updatedAt: nowMs,
    lastStudiedAt: null,
    deletedAt: null,
  };
}
