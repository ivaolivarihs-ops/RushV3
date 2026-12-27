import assert from 'node:assert/strict';
import test from 'node:test';
import type { DeckEntity } from '../types/rush';
import {
  buildUniqueQuickDeckTitle,
  createQuickDeckEntity,
  formatQuickDeckTimestamp,
} from './quickDeck';

function makeDeck(overrides: Partial<DeckEntity> = {}): DeckEntity {
  return {
    id: overrides.id ?? 'd-1',
    title: overrides.title ?? 'Sample Deck',
    description: '',
    categoryId: null,
    parentDeckId: null,
    isMainDeck: true,
    coverIcon: 'style',
    sourceType: 'LOCAL',
    sourceUrl: null,
    isPinned: false,
    isFavorite: false,
    isArchived: false,
    sortOrder: 0,
    createdAt: 0,
    updatedAt: 0,
    lastStudiedAt: null,
    deletedAt: null,
    ...overrides,
  };
}

test('formatQuickDeckTimestamp formats local date and 24-hour military time as M/D/YY HHmm', () => {
  assert.equal(formatQuickDeckTimestamp(new Date(2026, 0, 12, 8, 30)), '1/12/26 0830');
  assert.equal(formatQuickDeckTimestamp(new Date(2026, 0, 12, 14, 35)), '1/12/26 1435');
  assert.equal(formatQuickDeckTimestamp(new Date(2026, 11, 27, 21, 45)), '12/27/26 2145');
  assert.equal(formatQuickDeckTimestamp(new Date(2026, 2, 5, 0, 5)), '3/5/26 0005');
});

test('buildUniqueQuickDeckTitle adds minimal numeric suffix only when same timestamp exists', () => {
  const now = new Date(2026, 0, 12, 8, 30);
  assert.equal(buildUniqueQuickDeckTitle([], now), '1/12/26 0830');

  const withFirst = [makeDeck({ id: '1', title: '1/12/26 0830' })];
  assert.equal(buildUniqueQuickDeckTitle(withFirst, now), '1/12/26 0830 2');

  const withTwo = [...withFirst, makeDeck({ id: '2', title: '1/12/26 0830 2' })];
  assert.equal(buildUniqueQuickDeckTitle(withTwo, now), '1/12/26 0830 3');

  const withDeleted = [makeDeck({ id: '3', title: '1/12/26 0830', deletedAt: 123 })];
  assert.equal(buildUniqueQuickDeckTitle(withDeleted, now), '1/12/26 0830');
});

test('createQuickDeckEntity creates a non-favorite local deck with the exact timestamp title', () => {
  const now = new Date(2026, 11, 27, 21, 45);
  const deck = createQuickDeckEntity([], now);
  assert.equal(deck.title, '12/27/26 2145');
  assert.equal(deck.isFavorite, false);
  assert.equal(deck.isPinned, false);
  assert.equal(deck.sourceType, 'LOCAL');
  assert.equal(deck.isMainDeck, true);
  assert.equal(deck.parentDeckId, null);
  assert.equal(deck.createdAt, now.getTime());
});
