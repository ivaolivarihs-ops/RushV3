import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronRight,
  FolderOpen,
  Layers,
  Tags,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  HIERARCHY_LEVEL_LABELS,
  type DeckEntity,
  type RushCollection,
} from '../types/rush';
import {
  DECK_MASTERY_SORT_OPTIONS,
  buildCollectionAnalyticsReport,
  sortDeckMasteryItems,
  toggleSortDirection,
  type DeckMasteryCategoryTab,
  type DeckMasteryOverviewItem,
  type DeckMasterySortMode,
  type HierarchyAnalyticsNode,
  type ScopeAnalyticsMetrics,
} from '../utils/analyticsEngine';
import { AdaptiveFitText } from './AdaptiveFitText';
import { StudyHeatmap } from './StudyHeatmap';

interface StatisticsViewProps {
  collection: RushCollection;
  onOpenDeck: (deckId: string) => void;
  onCategorizeDeck: (deck: DeckEntity) => void;
}

function formatPercent(val: number | null): string {
  return val === null ? '—' : `${val}%`;
}

function formatDelta(val: number | null): string {
  if (val === null) return '—';
  if (val > 0) return `+${val}%`;
  return `${val}%`;
}

function strengthLabel(status: ScopeAnalyticsMetrics['strengthStatus']): {
  text: string;
  colorClass: string;
} {
  switch (status) {
    case 'STRENGTH':
      return { text: 'Strong mastery', colorClass: 'text-emerald-600 dark:text-emerald-400' };
    case 'NEEDS_REVIEW':
      return { text: 'Needs review', colorClass: 'text-rose-600 dark:text-rose-400' };
    case 'IMPROVING':
      return { text: 'Progressing', colorClass: 'text-amber-600 dark:text-amber-400' };
    case 'INSUFFICIENT_DATA':
      return { text: 'Not enough reviews', colorClass: 'opacity-65' };
  }
}

function StatMetricBox({
  label,
  value,
  detail,
  accentClass = '',
  className = '',
}: {
  label: string;
  value: string;
  detail: string;
  accentClass?: string;
  className?: string;
}) {
  return (
    <div className={`rounded-2xl p-3.5 sm:p-4 rush-card h-[104px] flex flex-col justify-between min-w-0 overflow-hidden ${className}`}>
      <div className="h-4 flex items-center">
        <AdaptiveFitText
          text={label}
          maxFontSize={11.5}
          minFontSize={9.5}
          maxLines={1}
          className="font-semibold uppercase tracking-wide"
          style={{ color: 'var(--rush-on-muted)' }}
        />
      </div>
      <div className={`text-2xl font-bold tabular-nums leading-none tracking-tight ${accentClass}`}>
        {value}
      </div>
      <div className="h-4 flex items-center">
        <AdaptiveFitText
          text={detail}
          maxFontSize={11}
          minFontSize={9.5}
          maxLines={1}
          className="tabular-nums"
          style={{ color: 'var(--rush-on-muted)' }}
        />
      </div>
    </div>
  );
}

function MasteryOverviewCard({
  item,
  sortMode,
  onSelect,
}: {
  item: DeckMasteryOverviewItem;
  sortMode: DeckMasterySortMode;
  onSelect: () => void;
}) {
  const status = strengthLabel(item.metrics.strengthStatus);
  const isPositiveDelta = (item.metrics.improvementDeltaPercent ?? 0) > 0;
  const isNegativeDelta = (item.metrics.improvementDeltaPercent ?? 0) < 0;

  return (
    <button
      type="button"
      onClick={onSelect}
      data-testid={`mastery-card-${item.id}`}
      className="rounded-2xl p-4 rush-card h-[176px] w-full min-w-0 flex flex-col justify-between text-left transition-transform hover:-translate-y-[1px] focus:outline-none"
    >
      {/* Top meta row: hierarchy level + status (unboxed typography, zero static pill clutter) */}
      <div className="flex items-center justify-between gap-2 h-4 shrink-0 min-w-0">
        <div className="min-w-0 flex-1">
          <AdaptiveFitText
            text={
              item.subtitle && item.subtitle !== item.hierarchyLevelLabel
                ? `${item.hierarchyLevelLabel} · ${item.subtitle}`
                : item.hierarchyLevelLabel
            }
            maxFontSize={11}
            minFontSize={9.5}
            maxLines={1}
            className="font-medium"
            style={{ color: 'var(--rush-on-muted)' }}
          />
        </div>
        <span className={`text-[11px] font-semibold whitespace-nowrap shrink-0 ${status.colorClass}`}>
          {status.text}
        </span>
      </div>

      {/* Adaptive title slot */}
      <div className="h-[46px] flex items-center min-w-0 overflow-hidden">
        <AdaptiveFitText
          as="h3"
          text={item.title}
          maxFontSize={15}
          minFontSize={11}
          lineHeight={1.22}
          maxLines={2}
          className="font-bold tracking-tight"
        />
      </div>

      {/* Mastery progress hairline bar (clearly reflects mastery, never raw review count) */}
      <div className="space-y-1 shrink-0">
        <div className="flex items-center justify-between text-[11px] tabular-nums">
          <span style={{ color: 'var(--rush-on-muted)' }}>Mastery</span>
          <span
            className="font-bold"
            style={{
              color:
                sortMode === 'HIGHEST_MASTERY' || sortMode === 'LOWEST_MASTERY'
                  ? 'var(--rush-primary)'
                  : 'var(--rush-on-surface)',
            }}
          >
            {item.metrics.masteryPercent}%
          </span>
        </div>
        <div
          className="h-1.5 w-full rounded-full overflow-hidden"
          style={{ backgroundColor: 'color-mix(in srgb, var(--rush-on-surface) 12%, transparent)' }}
        >
          <div
            className="h-full rounded-full transition-all"
            style={{
              width: `${item.metrics.masteryPercent}%`,
              backgroundColor: 'var(--rush-primary)',
            }}
          />
        </div>
      </div>

      {/* Bottom structured metric grid: Reviews / Accuracy / Improvement / Coverage */}
      <div
        className="grid grid-cols-3 gap-2 pt-2 border-t text-xs tabular-nums shrink-0"
        style={{ borderColor: 'var(--rush-border)' }}
      >
        <div className="min-w-0">
          <div className="text-[10px]" style={{ color: 'var(--rush-on-muted)' }}>
            Reviews
          </div>
          <div
            className="font-semibold truncate"
            style={
              sortMode === 'MOST_REVIEWED' || sortMode === 'LEAST_REVIEWED'
                ? { color: 'var(--rush-primary)' }
                : undefined
            }
          >
            {item.metrics.totalReviews}
          </div>
        </div>
        <div className="min-w-0">
          <div className="text-[10px]" style={{ color: 'var(--rush-on-muted)' }}>
            Accuracy
          </div>
          <div
            className="font-semibold truncate"
            style={
              sortMode === 'HIGHEST_ACCURACY' || sortMode === 'LOWEST_ACCURACY'
                ? { color: 'var(--rush-primary)' }
                : undefined
            }
          >
            {formatPercent(item.metrics.accuracyPercent)}
          </div>
        </div>
        <div className="min-w-0 text-right">
          <div className="text-[10px]" style={{ color: 'var(--rush-on-muted)' }}>
            Improved
          </div>
          <div
            className={`font-semibold truncate ${
              isPositiveDelta
                ? 'text-emerald-600 dark:text-emerald-400'
                : isNegativeDelta
                  ? 'text-rose-600 dark:text-rose-400'
                  : ''
            }`}
          >
            {formatDelta(item.metrics.improvementDeltaPercent)}
          </div>
        </div>
      </div>
    </button>
  );
}

export function StatisticsView({
  collection,
  onOpenDeck,
  onCategorizeDeck,
}: StatisticsViewProps) {
  const [activeTab, setActiveTab] = useState<DeckMasteryCategoryTab>('COURSES');
  const [sortMode, setSortMode] = useState<DeckMasterySortMode>('HIGHEST_MASTERY');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const report = useMemo(() => buildCollectionAnalyticsReport(collection), [collection]);
  const decksById = useMemo(
    () => new Map(collection.decks.filter((d) => !d.deletedAt).map((d) => [d.id, d])),
    [collection.decks],
  );
  const activeCardsCount = useMemo(
    () => collection.cards.filter((c) => !c.deletedAt).length,
    [collection.cards],
  );

  const overviewItems = useMemo(() => {
    const raw = activeTab === 'COURSES' ? report.coursesOverview : report.topicsOverview;
    return sortDeckMasteryItems(raw, sortMode);
  }, [activeTab, report.coursesOverview, report.topicsOverview, sortMode]);

  const activeSortMeta = useMemo(
    () => DECK_MASTERY_SORT_OPTIONS.find((opt) => opt.mode === sortMode) ?? DECK_MASTERY_SORT_OPTIONS[0],
    [sortMode],
  );

  const selectedNode: HierarchyAnalyticsNode | null = useMemo(
    () => (selectedNodeId ? (report.nodeIndex.get(selectedNodeId) ?? null) : null),
    [report.nodeIndex, selectedNodeId],
  );

  const drilldownMetrics = selectedNode ? selectedNode.metrics : report.overall;
  const drilldownChildren = selectedNode ? selectedNode.children : report.hierarchyRoots;

  const handleOpenOverviewItem = (item: DeckMasteryOverviewItem) => {
    // If the item corresponds to a hierarchy node with children, focus it in drill-down or open deck directly
    if (item.deckId) {
      onOpenDeck(item.deckId);
      return;
    }
    const matchingNode = Array.from(report.nodeIndex.values()).find(
      (n) => n.label.toLowerCase() === item.title.toLowerCase() && n.level === item.hierarchyLevel,
    );
    if (matchingNode) {
      setSelectedNodeId(matchingNode.id);
    }
  };

  return (
    <div className="px-4 sm:px-6 py-6 max-w-5xl mx-auto space-y-6 pb-24">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">Statistics &amp; Mastery</h1>
          <p className="text-sm" style={{ color: 'var(--rush-on-muted)' }}>
            Real FSRS mastery, accuracy, retention, and hierarchical progress across your collection.
          </p>
        </div>
        <div className="text-xs tabular-nums" style={{ color: 'var(--rush-on-muted)' }}>
          {report.overall.totalReviews} reviews · {report.overall.studiedCards}/{report.overall.totalCards} cards covered
        </div>
      </div>

      {/* Top KPI Grid — strictly equal fixed-height boxes with adaptive text */}
      <section
        aria-label="Collection summary metrics"
        className="grid grid-cols-2 sm:grid-cols-5 gap-3"
      >
        <StatMetricBox
          label="Mastery"
          value={`${report.overall.masteryPercent}%`}
          detail={`${report.overall.learnedCards} in review stage`}
        />
        <StatMetricBox
          label="Accuracy"
          value={formatPercent(report.overall.accuracyPercent)}
          detail={`${report.overall.totalReviews} total reviews`}
        />
        <StatMetricBox
          label="Retention"
          value={formatPercent(report.overall.retentionPercent)}
          detail={
            report.overall.averageStabilityDays !== null
              ? `Avg ${report.overall.averageStabilityDays}d stability`
              : 'No scheduled stability'
          }
        />
        <StatMetricBox
          label="Coverage"
          value={`${report.overall.coveragePercent}%`}
          detail={`${report.overall.studiedCards}/${report.overall.totalCards} cards studied`}
        />
        <StatMetricBox
          label="Improvement"
          value={formatDelta(report.overall.improvementDeltaPercent)}
          detail="Recent vs earlier"
          className="col-span-2 sm:col-span-1"
          accentClass={
            (report.overall.improvementDeltaPercent ?? 0) > 0
              ? 'text-emerald-600 dark:text-emerald-400'
              : (report.overall.improvementDeltaPercent ?? 0) < 0
                ? 'text-rose-600 dark:text-rose-400'
                : ''
          }
        />
      </section>

      {/* Study Activity Heatmap */}
      <StudyHeatmap
        reviewHistory={collection.reviewHistory}
        totalCardsInCollection={activeCardsCount}
      />

      {/* Unified Deck Mastery Overview (replaces separate Most Reviewed / Least Reviewed lists) */}
      <section
        aria-label="Deck Mastery Overview"
        data-testid="deck-mastery-overview"
        className="space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <h2 className="text-lg font-bold tracking-tight">Deck Mastery Overview</h2>
            <p className="text-xs" style={{ color: 'var(--rush-on-muted)' }}>
              Unified view of courses and topics. Sort by reviews, mastery, accuracy, or improvement.
            </p>
          </div>

          {/* Controls: Courses | Topics + Interactive Sort with directional arrow */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div
              role="tablist"
              aria-label="Deck Mastery categories"
              className="inline-flex rounded-xl p-1 border"
              style={{
                backgroundColor: 'var(--rush-surface)',
                borderColor: 'var(--rush-border)',
              }}
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'COURSES'}
                data-testid="overview-tab-courses"
                onClick={() => setActiveTab('COURSES')}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold tabular-nums transition-colors"
                style={{
                  backgroundColor:
                    activeTab === 'COURSES' ? 'var(--rush-primary-container)' : 'transparent',
                  color:
                    activeTab === 'COURSES'
                      ? 'var(--rush-on-primary-container)'
                      : 'var(--rush-on-muted)',
                }}
              >
                Courses ({report.coursesOverview.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'TOPICS'}
                data-testid="overview-tab-topics"
                onClick={() => setActiveTab('TOPICS')}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold tabular-nums transition-colors"
                style={{
                  backgroundColor:
                    activeTab === 'TOPICS' ? 'var(--rush-primary-container)' : 'transparent',
                  color:
                    activeTab === 'TOPICS'
                      ? 'var(--rush-on-primary-container)'
                      : 'var(--rush-on-muted)',
                }}
              >
                Topics ({report.topicsOverview.length})
              </button>
            </div>

            {/* Interactive Sort Selector + Quick Direction Flip Arrow */}
            <div
              className="inline-flex items-center rounded-xl border overflow-hidden"
              style={{
                backgroundColor: 'var(--rush-surface)',
                borderColor: 'var(--rush-border)',
              }}
            >
              <button
                type="button"
                onClick={() => setSortMode((prev) => toggleSortDirection(prev))}
                data-testid="overview-sort-direction-toggle"
                aria-label={`Reverse sort order (currently ${activeSortMeta.label})`}
                title={`Flip sort direction (${activeSortMeta.label})`}
                className="h-9 px-2.5 inline-flex items-center justify-center border-r hover:opacity-80"
                style={{
                  borderColor: 'var(--rush-border)',
                  color: 'var(--rush-primary)',
                }}
              >
                {activeSortMeta.direction === 'DESC' ? (
                  <ArrowDown className="w-3.5 h-3.5" />
                ) : (
                  <ArrowUp className="w-3.5 h-3.5" />
                )}
              </button>

              <div className="relative flex items-center">
                <ArrowUpDown
                  className="w-3.5 h-3.5 ml-2.5 pointer-events-none shrink-0 opacity-60"
                  aria-hidden="true"
                />
                <select
                  aria-label="Sort Deck Mastery Overview"
                  data-testid="overview-sort-select"
                  value={sortMode}
                  onChange={(e) => setSortMode(e.target.value as DeckMasterySortMode)}
                  className="h-9 pl-1.5 pr-3 bg-transparent text-xs font-semibold outline-none cursor-pointer"
                  style={{ color: 'var(--rush-on-surface)' }}
                >
                  {DECK_MASTERY_SORT_OPTIONS.map((opt) => (
                    <option key={opt.mode} value={opt.mode}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        </div>

        {overviewItems.length === 0 ? (
          <div className="rounded-2xl p-8 text-center rush-card text-sm" style={{ color: 'var(--rush-on-muted)' }}>
            No {activeTab === 'COURSES' ? 'courses' : 'topics'} detected yet. Add decks or organize them under Categories.
          </div>
        ) : (
          <div
            data-testid="deck-mastery-grid"
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3"
          >
            {overviewItems.map((item) => (
              <MasteryOverviewCard
                key={item.id}
                item={item}
                sortMode={sortMode}
                onSelect={() => handleOpenOverviewItem(item)}
              />
            ))}
          </div>
        )}
      </section>

      {/* Strengths & Weaknesses */}
      {(report.strengths.length > 0 || report.weaknesses.length > 0) && (
        <section aria-label="Strengths and areas needing review" className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="rounded-2xl p-4 rush-card space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-bold">
                <TrendingUp className="w-4 h-4 text-emerald-500" />
                <span>Mastered Strengths</span>
              </div>
              <span className="text-xs tabular-nums" style={{ color: 'var(--rush-on-muted)' }}>
                {report.strengths.length} topic{report.strengths.length === 1 ? '' : 's'}
              </span>
            </div>
            {report.strengths.length === 0 ? (
              <p className="text-xs" style={{ color: 'var(--rush-on-muted)' }}>
                Complete at least 3 reviews with ≥70% mastery and ≥80% accuracy to surface strengths.
              </p>
            ) : (
              <div className="space-y-2">
                {report.strengths.slice(0, 4).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleOpenOverviewItem(item)}
                    className="w-full rounded-xl px-3 py-2.5 text-left flex items-center justify-between gap-3 transition-opacity hover:opacity-85"
                    style={{ backgroundColor: 'var(--rush-surface-2)' }}
                  >
                    <div className="min-w-0 flex-1">
                      <AdaptiveFitText
                        text={item.title}
                        maxFontSize={13}
                        minFontSize={10.5}
                        maxLines={1}
                        className="font-semibold"
                      />
                      <div className="text-[11px] truncate" style={{ color: 'var(--rush-on-muted)' }}>
                        {item.subtitle}
                      </div>
                    </div>
                    <div className="text-right shrink-0 tabular-nums">
                      <div className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                        {item.metrics.masteryPercent}% mastery
                      </div>
                      <div className="text-[11px]" style={{ color: 'var(--rush-on-muted)' }}>
                        {formatPercent(item.metrics.accuracyPercent)} acc · {item.metrics.totalReviews} rev
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl p-4 rush-card space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-bold">
                <TrendingDown className="w-4 h-4 text-rose-500" />
                <span>Needs Additional Review</span>
              </div>
              <span className="text-xs tabular-nums" style={{ color: 'var(--rush-on-muted)' }}>
                {report.weaknesses.length} topic{report.weaknesses.length === 1 ? '' : 's'}
              </span>
            </div>
            {report.weaknesses.length === 0 ? (
              <p className="text-xs" style={{ color: 'var(--rush-on-muted)' }}>
                No reviewed topics currently flagged as needing urgent review.
              </p>
            ) : (
              <div className="space-y-2">
                {report.weaknesses.slice(0, 4).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleOpenOverviewItem(item)}
                    className="w-full rounded-xl px-3 py-2.5 text-left flex items-center justify-between gap-3 transition-opacity hover:opacity-85"
                    style={{ backgroundColor: 'var(--rush-surface-2)' }}
                  >
                    <div className="min-w-0 flex-1">
                      <AdaptiveFitText
                        text={item.title}
                        maxFontSize={13}
                        minFontSize={10.5}
                        maxLines={1}
                        className="font-semibold"
                      />
                      <div className="text-[11px] truncate" style={{ color: 'var(--rush-on-muted)' }}>
                        {item.subtitle}
                      </div>
                    </div>
                    <div className="text-right shrink-0 tabular-nums">
                      <div className="text-xs font-bold text-rose-600 dark:text-rose-400">
                        {item.metrics.masteryPercent}% mastery
                      </div>
                      <div className="text-[11px]" style={{ color: 'var(--rush-on-muted)' }}>
                        {formatPercent(item.metrics.accuracyPercent)} acc · {item.metrics.difficultCards} difficult
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Interactive 5-Level Hierarchical Analytics Drill-Down */}
      <section
        aria-label="Hierarchical Analytics Drill-Down"
        data-testid="hierarchy-drilldown-section"
        className="rounded-2xl p-5 rush-card space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 shrink-0" style={{ color: 'var(--rush-primary)' }} />
              <h2 className="text-lg font-bold tracking-tight">Hierarchical Drill-Down</h2>
            </div>
            <p className="text-xs" style={{ color: 'var(--rush-on-muted)' }}>
              Explore Program → Course → Major Topic → Subtopic → Specific Learning Area analytics.
            </p>
          </div>

          {selectedNode?.deckId && decksById.has(selectedNode.deckId) && (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => onCategorizeDeck(decksById.get(selectedNode.deckId!)!)}
                className="h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 border hover:opacity-85"
                style={{ borderColor: 'var(--rush-border)', backgroundColor: 'var(--rush-surface-2)' }}
              >
                <Tags className="w-3.5 h-3.5" />
                <span>Edit Hierarchy</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenDeck(selectedNode.deckId!)}
                className="h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-90"
                style={{ backgroundColor: 'var(--rush-primary)', color: 'var(--rush-on-primary)' }}
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Open Deck</span>
              </button>
            </div>
          )}
        </div>

        {/* Interactive Hierarchy Breadcrumb */}
        <nav
          aria-label="Hierarchy drill-down breadcrumb"
          data-testid="hierarchy-breadcrumbs"
          className="flex flex-wrap items-center gap-1 text-xs"
        >
          <button
            type="button"
            onClick={() => setSelectedNodeId(null)}
            className={`font-semibold hover:underline ${selectedNode ? '' : 'underline'}`}
            style={{ color: selectedNode ? 'var(--rush-on-muted)' : 'var(--rush-primary)' }}
          >
            All Programs &amp; Courses
          </button>
          {selectedNode?.path.map((step, idx) => {
            const isLast = idx === selectedNode.path.length - 1;
            return (
              <React.Fragment key={step.id}>
                <ChevronRight className="w-3.5 h-3.5 opacity-50" />
                <button
                  type="button"
                  onClick={() => setSelectedNodeId(step.id)}
                  className={`font-semibold hover:underline truncate max-w-[220px] ${isLast ? '' : ''}`}
                  style={{ color: isLast ? 'var(--rush-primary)' : 'var(--rush-on-muted)' }}
                >
                  {step.label}
                </button>
              </React.Fragment>
            );
          })}
        </nav>

        {/* Focused Scope Metrics Bar */}
        <div
          className="grid grid-cols-3 sm:grid-cols-6 gap-2.5 p-3.5 rounded-xl tabular-nums"
          style={{ backgroundColor: 'var(--rush-surface-2)' }}
        >
          <div>
            <div className="text-[10px]" style={{ color: 'var(--rush-on-muted)' }}>
              Progress
            </div>
            <div className="text-sm font-bold">{drilldownMetrics.reviewProgressPercent}%</div>
          </div>
          <div>
            <div className="text-[10px]" style={{ color: 'var(--rush-on-muted)' }}>
              Mastery
            </div>
            <div className="text-sm font-bold">{drilldownMetrics.masteryPercent}%</div>
          </div>
          <div>
            <div className="text-[10px]" style={{ color: 'var(--rush-on-muted)' }}>
              Accuracy
            </div>
            <div className="text-sm font-bold">{formatPercent(drilldownMetrics.accuracyPercent)}</div>
          </div>
          <div>
            <div className="text-[10px]" style={{ color: 'var(--rush-on-muted)' }}>
              Retention
            </div>
            <div className="text-sm font-bold">{formatPercent(drilldownMetrics.retentionPercent)}</div>
          </div>
          <div>
            <div className="text-[10px]" style={{ color: 'var(--rush-on-muted)' }}>
              Coverage
            </div>
            <div className="text-sm font-bold">{drilldownMetrics.coveragePercent}%</div>
          </div>
          <div>
            <div className="text-[10px]" style={{ color: 'var(--rush-on-muted)' }}>
              Improved
            </div>
            <div
              className={`text-sm font-bold ${
                (drilldownMetrics.improvementDeltaPercent ?? 0) > 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : (drilldownMetrics.improvementDeltaPercent ?? 0) < 0
                    ? 'text-rose-600 dark:text-rose-400'
                    : ''
              }`}
            >
              {formatDelta(drilldownMetrics.improvementDeltaPercent)}
            </div>
          </div>
        </div>

        {/* Drill-Down Children Cards */}
        {drilldownChildren.length === 0 ? (
          <div
            className="rounded-xl p-5 text-center text-xs"
            style={{ backgroundColor: 'var(--rush-surface-2)', color: 'var(--rush-on-muted)' }}
          >
            {selectedNode
              ? `${selectedNode.label} (${HIERARCHY_LEVEL_LABELS[selectedNode.level]}) has no deeper sub-levels. Open the deck to review its ${selectedNode.metrics.totalCards} ${selectedNode.metrics.totalCards === 1 ? 'card' : 'cards'}.`
              : 'No hierarchical nodes available yet.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {drilldownChildren.map((node) => {
              const st = strengthLabel(node.metrics.strengthStatus);
              return (
                <button
                  key={node.id}
                  type="button"
                  data-testid={`drilldown-node-${node.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                  onClick={() => setSelectedNodeId(node.id)}
                  className="rounded-2xl p-3.5 border text-left h-[146px] flex flex-col justify-between transition-transform hover:-translate-y-[1px]"
                  style={{
                    backgroundColor: 'var(--rush-surface)',
                    borderColor: 'var(--rush-border)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2 h-4 shrink-0">
                    <span className="text-[11px] font-semibold" style={{ color: 'var(--rush-primary)' }}>
                      {node.levelLabel}
                    </span>
                    <span className={`text-[10.5px] font-semibold ${st.colorClass}`}>{st.text}</span>
                  </div>

                  <div className="h-[42px] flex items-center min-w-0 overflow-hidden">
                    <AdaptiveFitText
                      as="div"
                      text={node.label}
                      maxFontSize={14.5}
                      minFontSize={11}
                      maxLines={2}
                      className="font-bold"
                    />
                  </div>

                  <div
                    className="flex items-center justify-between gap-2 pt-2 border-t text-[11px] tabular-nums shrink-0"
                    style={{ borderColor: 'var(--rush-border)', color: 'var(--rush-on-muted)' }}
                  >
                    <span>
                      <strong style={{ color: 'var(--rush-on-surface)' }}>{node.metrics.masteryPercent}%</strong> mastery ·{' '}
                      {formatPercent(node.metrics.accuracyPercent)} acc
                    </span>
                    <span className="inline-flex items-center gap-0.5 shrink-0 font-medium">
                      {node.children.length > 0
                        ? `${node.children.length} sub`
                        : `${node.metrics.totalCards} ${node.metrics.totalCards === 1 ? 'card' : 'cards'}`}
                      <ChevronRight className="w-3.5 h-3.5" />
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
