import {
  HIERARCHY_LEVEL_LABELS,
  HIERARCHY_METADATA_SCHEMA_VERSION,
  normalizeCategoryLevel,
  normalizeHierarchyLevel,
  type CardEntity,
  type CategoryEntity,
  type DeckCategorizationRecord,
  type DeckEntity,
  type HierarchicalCategorizationMetadata,
  type HierarchyLevel,
  type HierarchyNodeRef,
  type RushCollection,
} from '../types/rush';
import { resolveDeckCategorizationIds } from './deckOrganizer';

type ConcreteHierarchyLevel = Exclude<HierarchyLevel, 'UNCLASSIFIED'>;

interface LevelSignals {
  PROGRAM: number;
  COURSE: number;
  MAJOR_TOPIC: number;
  SUBTOPIC: number;
  SPECIFIC_LEARNING_AREA: number;
}

const PROGRAM_PATTERNS: readonly RegExp[] = [
  /\bbsn\b/i,
  /\bpnle\b/i,
  /\bnclex\b/i,
  /\bnursing\s+program\b/i,
  /\bmedical\s+sciences?\b/i,
  /\bmd\s+program\b/i,
  /\bdoctor\s+of\s+medicine\b/i,
  /\bpre[-\s]?med\b/i,
  /\bboard\s+(exam\s+)?review\b/i,
  /\blicensure\s+review\b/i,
  /\busmle\b/i,
  /\bple\s+review\b/i,
  /\bpharmacy\s+program\b/i,
  /\bmedtech\b/i,
  /\bbachelor\s+of\s+science\b/i,
  /\bundergraduate\s+program\b/i,
  /\bgraduate\s+program\b/i,
];

const COURSE_PATTERNS: readonly RegExp[] = [
  /\bmedical[-\s]?surgical\b/i,
  /\bmed[-\s]?surg\b/i,
  /\bmaternal\s*(and|&)\s*child\b/i,
  /\bpediatric\s+nursing\b/i,
  /\bpediatrics\b/i,
  /\bcommunity\s+health(\s+nursing)?\b/i,
  /\bpublic\s+health(\s+nursing)?\b/i,
  /\bfundamentals\s+of\s+nursing\b/i,
  /\bpsychiatric(\s+and\s+mental\s+health)?\s+nursing\b/i,
  /\bmental\s+health\s+nursing\b/i,
  /\bobstetric(\s+and\s+gynecologic)?\s+nursing\b/i,
  /\bob[-\s]?gyn\b/i,
  /\bgeriatric\s+nursing\b/i,
  /\bcritical\s+care\s+nursing\b/i,
  /\bemergency\s+nursing\b/i,
  /\bcardiology(\s+essentials)?\b/i,
  /\bneuroanatomy(\s+pathways)?\b/i,
  /\banatomy\s*(and|&)\s*physiology\b/i,
  /\bhuman\s+anatomy\b/i,
  /\bmicrobiology(\s*(and|&)\s*parasitology)?\b/i,
  /\bbiochemistry\b/i,
  /\binternal\s+medicine\b/i,
  /\bnursing\s+(leadership|management|research|ethics|informatics)\b/i,
  /\bhealth\s+assessment\s+course\b/i,
  /\bclinical\s+pharmacology\b/i,
  /\bnursing\s+pharmacology\b/i,
  /\bessentials\b/i,
];

const MAJOR_TOPIC_PATTERNS: readonly RegExp[] = [
  /\brespiratory(\s+system|\s+disorders?)?\b/i,
  /\bpulmonary(\s+system|\s+disorders?)?\b/i,
  /\bcardiovascular(\s+system|\s+disorders?)?\b/i,
  /\bcardiac(\s+system|\s+disorders?)?\b/i,
  /\bneurologic(al)?(\s+system|\s+disorders?)?\b/i,
  /\bnervous\s+system\b/i,
  /\bgastrointestinal(\s+system|\s+disorders?)?\b/i,
  /\bgi\s+(system|disorders?|tract)\b/i,
  /\bdigestive(\s+system)?\b/i,
  /\brenal(\s+system|\s+disorders?)?\b/i,
  /\burinary(\s+system|\s+disorders?)?\b/i,
  /\bgenitourinary\b/i,
  /\bendocrine(\s+system|\s+disorders?)?\b/i,
  /\bmusculoskeletal(\s+system|\s+disorders?)?\b/i,
  /\bhematolog(ic|y)(\s+system|\s+disorders?)?\b/i,
  /\bintegumentary(\s+system|\s+disorders?)?\b/i,
  /\bimmunolog(ic|y)(\s+system|\s+disorders?)?\b/i,
  /\breproductive(\s+system|\s+disorders?)?\b/i,
  /\bsensory(\s+system|\s+disorders?)?\b/i,
  /\bfluid\s*(and|&)\s*electrolytes?\b/i,
  /\bacid[-\s]?base\b/i,
  /\bperioperative\b/i,
  /\boncology\b/i,
  /\bhemodynamics\b/i,
  /\belectrophysiology\b/i,
  /\bcardiac\s+cycle\b/i,
  /\bantenatal|prenatal|intrapartum|postpartum|newborn\s+care\b/i,
  /\bgrowth\s*(and|&)\s*development\b/i,
  /\bcommunicable\s+diseases?\b/i,
  /\bepidemiology\b/i,
  /\bimmunization|vaccination\b/i,
  /\bcranial\s+nerves?\b/i,
];

const SUBTOPIC_PATTERNS: readonly RegExp[] = [
  /\basthma\b/i,
  /\bcopd\b/i,
  /\bchronic\s+obstructive\s+pulmonary\b/i,
  /\bpneumonia\b/i,
  /\btuberculosis\b|\bptb\b/i,
  /\bpulmonary\s+embolism\b/i,
  /\bards\b/i,
  /\bpneumothorax\b/i,
  /\bpleural\s+effusion\b/i,
  /\bcystic\s+fibrosis\b/i,
  /\bbronchitis\b|\bemphysema\b/i,
  /\bhypertension\b|\bhtn\b/i,
  /\bheart\s+failure\b|\bchf\b/i,
  /\bmyocardial\s+infarction\b|\bstemi\b|\bnstemi\b/i,
  /\bcoronary\s+artery\s+disease\b|\bacute\s+coronary\b/i,
  /\barrhythmia(s)?\b|\bdysrhythmia(s)?\b|\batrial\s+fibrillation\b/i,
  /\bendocarditis\b|\bpericarditis\b|\bmyocarditis\b/i,
  /\bshock\b|\bsepsis\b/i,
  /\bstroke\b|\bcva\b|\bcerebrovascular\b/i,
  /\bseizure(s)?\b|\bepilepsy\b/i,
  /\bmeningitis\b|\bencephalitis\b/i,
  /\bparkinson/i,
  /\balzheimer/i,
  /\bmultiple\s+sclerosis\b|\bmyasthenia\s+gravis\b|\bguillain[-\s]?barre\b/i,
  /\bdiabetes(\s+mellitus)?\b|\bdka\b|\bhhs\b/i,
  /\bhyperthyroidism\b|\bhypothyroidism\b|\bgraves\b|\bcushing\b|\baddison\b/i,
  /\bpeptic\s+ulcer\b|\bgerd\b|\bcirrhosis\b|\bhepatitis\b|\bpancreatitis\b|\bcholecystitis\b|\bappendicitis\b/i,
  /\bchronic\s+kidney\s+disease\b|\bckd\b|\bacute\s+kidney\s+injury\b|\baki\b|\bglomerulonephritis\b|\bnephrotic\b/i,
  /\banemia\b|\bleukemia\b|\bhemophilia\b|\bthrombocytopenia\b/i,
  /\bpreeclampsia\b|\beclampsia\b|\bgestational\s+diabetes\b|\bplacenta\s+previa\b|\babruptio\b/i,
  /\bdengue\b|\bmalaria\b|\btyphoid\b|\bleptospirosis\b|\bmeasles\b/i,
  /\bfracture(s)?\b|\bosteoarthritis\b|\brheumatoid\s+arthritis\b|\bgout\b/i,
  /\bschizophrenia\b|\bbipolar\b|\bdepression\b|\banxiety\s+disorder\b/i,
];

const SPECIFIC_LEARNING_AREA_PATTERNS: readonly RegExp[] = [
  /\bdiseases?\b/i,
  /\bmedications?\b/i,
  /\bdrugs?\b/i,
  /\bpharmacotherapy\b/i,
  /\bpathophysiology\b/i,
  /\bnursing\s+management\b/i,
  /\bnursing\s+interventions?\b/i,
  /\bnursing\s+care(\s+plan)?\b/i,
  /\bnursing\s+responsibilit(y|ies)\b/i,
  /\bassessment\b/i,
  /\bphysical\s+exam(ination)?\b/i,
  /\bdiagnostic(\s+procedures?|\s+tests?|\s+workup|\s+evaluation)?\b/i,
  /\blaboratory\s+(findings?|values?|tests?)\b|\blab\s+values?\b/i,
  /\bcomplications?\b/i,
  /\betiology\b/i,
  /\brisk\s+factors?\b/i,
  /\bclinical\s+manifestations?\b/i,
  /\bsigns?\s*(and|&)\s*symptoms?\b/i,
  /\bpatient\s+education\b|\bhealth\s+teaching\b/i,
  /\bmedical\s+management\b|\bsurgical\s+management\b|\btreatment\b/i,
  /\bprevention\b|\bprognosis\b|\bpriority\s+care\b/i,
];

const CARD_CONTENT_AREA_PATTERNS: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  {
    label: 'Medications',
    pattern:
      /\b(mg|mcg|dose|dosage|bronchodilator|albuterol|salbutamol|corticosteroid|beta[-\s]?blocker|ace\s+inhibitor|diuretic|furosemide|antibiotic|adverse\s+effect|side\s+effect|contraindication|antidote|mechanism\s+of\s+action)\b/i,
  },
  {
    label: 'Nursing Management',
    pattern:
      /\b(nursing\s+intervention|priority\s+nursing|high\s+fowler|semi[-\s]?fowler|position\s+the\s+patient|monitor\s+vital|oxygen\s+saturation|airway\s+clearance|pursed[-\s]?lip|teach\s+the\s+client|nursing\s+action|first\s+action)\b/i,
  },
  {
    label: 'Pathophysiology',
    pattern:
      /\b(pathophysiology|bronchoconstriction|airway\s+inflammation|alveolar|surfactant|ventilation[-\s]?perfusion|afterload|preload|renin[-\s]?angiotensin|cytokine|fibrosis|necrosis|ischemia|depolarization)\b/i,
  },
  {
    label: 'Diagnostic Procedures',
    pattern:
      /\b(spirometry|fev1|abg|arterial\s+blood\s+gas|chest\s+x[-\s]?ray|ecg|ekg|echocardiogram|troponin|bnp|sputum\s+culture|ct\s+scan|biopsy|peak\s+expiratory\s+flow)\b/i,
  },
  {
    label: 'Assessment',
    pattern:
      /\b(auscultat|wheezing|crackles|rales|rhonchi|dyspnea|orthopnea|tachypnea|cyanosis|jugular\s+venous|edema|palpation|percussion|inspection|s1|s2|s3|murmur)\b/i,
  },
  {
    label: 'Complications',
    pattern:
      /\b(status\s+asthmaticus|respiratory\s+failure|cor\s+pulmonale|cardiogenic\s+shock|hypertensive\s+crisis|pulmonary\s+edema|pneumothorax|septic\s+shock|complication)\b/i,
  },
];

function slugifyId(prefix: string, label: string): string {
  const clean = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${prefix}:${clean || 'unnamed'}`;
}

function matchesAny(text: string, patterns: readonly RegExp[]): number {
  let hits = 0;
  for (const re of patterns) {
    if (re.test(text)) hits++;
  }
  return hits;
}

function emptySignals(): LevelSignals {
  return {
    PROGRAM: 0,
    COURSE: 0,
    MAJOR_TOPIC: 0,
    SUBTOPIC: 0,
    SPECIFIC_LEARNING_AREA: 0,
  };
}

function scoreTitleSignals(
  title: string,
  description: string,
  hasParent: boolean,
  childCount: number,
): LevelSignals {
  const s = emptySignals();
  const cleanTitle = title.trim();
  const combined = `${cleanTitle} ${description}`.trim();

  const progTitle = matchesAny(cleanTitle, PROGRAM_PATTERNS);
  const courseTitle = matchesAny(cleanTitle, COURSE_PATTERNS);
  const majorTitle = matchesAny(cleanTitle, MAJOR_TOPIC_PATTERNS);
  const subTitle = matchesAny(cleanTitle, SUBTOPIC_PATTERNS);
  const areaTitle = matchesAny(cleanTitle, SPECIFIC_LEARNING_AREA_PATTERNS);

  if (progTitle > 0) s.PROGRAM += 5.5 + Math.min(2, progTitle - 1);
  if (courseTitle > 0) s.COURSE += 5.2 + Math.min(2, courseTitle - 1);
  if (majorTitle > 0) s.MAJOR_TOPIC += 5.0 + Math.min(2, majorTitle - 1);
  if (subTitle > 0) s.SUBTOPIC += 5.4 + Math.min(2, subTitle - 1);
  if (areaTitle > 0) s.SPECIFIC_LEARNING_AREA += 5.5 + Math.min(2, areaTitle - 1);

  // Guard: "Pharmacology" is a Course when standalone/root with children, or Specific Learning Area when nested under a disease/topic
  if (/^\s*pharmacology\s*$/i.test(cleanTitle)) {
    if (hasParent && childCount === 0) {
      s.SPECIFIC_LEARNING_AREA += 5.0;
    } else {
      s.COURSE += 4.6;
    }
  }

  // Guard: "Pathophysiology" at root with many organ-system children can be a Course, otherwise Specific Learning Area
  if (/^\s*pathophysiology\s*$/i.test(cleanTitle)) {
    if (!hasParent && childCount >= 2) {
      s.COURSE += 5.8;
      s.SPECIFIC_LEARNING_AREA -= 2.5;
    }
  }

  // Guard: "Community Health Nursing" / "Medical-Surgical Nursing" / "Maternal and Child Nursing"
  // contain "Nursing", never confuse them with "Nursing Management"
  if (courseTitle > 0 && !/\bnursing\s+(management|interventions?|care|responsibilit)/i.test(cleanTitle)) {
    s.SPECIFIC_LEARNING_AREA = Math.max(0, s.SPECIFIC_LEARNING_AREA - 2.0);
  }

  // Secondary description cues (lighter weight so they disambiguate without overriding clear titles)
  if (progTitle + courseTitle + majorTitle + subTitle + areaTitle === 0 && description.trim().length > 0) {
    if (matchesAny(combined, PROGRAM_PATTERNS) > 0) s.PROGRAM += 2.0;
    if (matchesAny(combined, COURSE_PATTERNS) > 0) s.COURSE += 2.0;
    if (matchesAny(combined, MAJOR_TOPIC_PATTERNS) > 0) s.MAJOR_TOPIC += 2.2;
    if (matchesAny(combined, SUBTOPIC_PATTERNS) > 0) s.SUBTOPIC += 2.2;
    if (matchesAny(combined, SPECIFIC_LEARNING_AREA_PATTERNS) > 0) s.SPECIFIC_LEARNING_AREA += 2.2;
  }

  // Guard against misclassifying a clear specific disease as a Course or Program
  if (subTitle > 0 && courseTitle === 0 && progTitle === 0) {
    s.COURSE -= 3.5;
    s.PROGRAM -= 4.0;
  }

  // Guard against misclassifying a Specific Learning Area as a Major Topic or Course
  if (areaTitle > 0 && courseTitle === 0 && majorTitle === 0 && subTitle === 0) {
    if (hasParent || childCount === 0) {
      s.MAJOR_TOPIC -= 3.5;
      s.COURSE -= 3.5;
      s.PROGRAM -= 4.5;
    }
  }

  return s;
}

function analyzeCardContentSignals(cards: readonly CardEntity[]): {
  signals: LevelSignals;
  inferredAreaLabel: string | null;
  inferredDiseaseHit: boolean;
  inferredSystemHit: boolean;
} {
  const signals = emptySignals();
  if (cards.length === 0) {
    return { signals, inferredAreaLabel: null, inferredDiseaseHit: false, inferredSystemHit: false };
  }

  // Sample up to 30 cards deterministically to keep categorization instant even on large decks
  const sample = cards.slice(0, 30);
  const corpus = sample.map((c) => `${c.front} ${c.back} ${c.notes}`).join(' ');

  let topArea: { label: string; count: number } | null = null;
  let totalAreaHits = 0;
  for (const entry of CARD_CONTENT_AREA_PATTERNS) {
    let matchedCards = 0;
    for (const c of sample) {
      if (entry.pattern.test(`${c.front} ${c.back} ${c.notes}`)) {
        matchedCards++;
      }
    }
    if (matchedCards > 0) {
      totalAreaHits += matchedCards;
      if (!topArea || matchedCards > topArea.count) {
        topArea = { label: entry.label, count: matchedCards };
      }
    }
  }

  // If >= 60% of cards strongly concentrate on one specific learning area (e.g., all drug doses or all diagnostics)
  const concentration = topArea ? topArea.count / sample.length : 0;
  let inferredAreaLabel: string | null = null;
  if (topArea && concentration >= 0.6 && topArea.count >= 2) {
    signals.SPECIFIC_LEARNING_AREA += 2.4;
    inferredAreaLabel = topArea.label;
  } else if (totalAreaHits >= sample.length * 1.4 && sample.length >= 3) {
    // Broad mix of assessment + meds + pathophys + complications implies a disease/subtopic or major topic
    signals.SUBTOPIC += 1.2;
  }

  const diseaseMatches = matchesAny(corpus, SUBTOPIC_PATTERNS);
  const systemMatches = matchesAny(corpus, MAJOR_TOPIC_PATTERNS);
  if (diseaseMatches === 1) {
    signals.SUBTOPIC += 1.5;
  } else if (diseaseMatches >= 3) {
    // Multiple distinct diseases covered inside one deck => broader Major Topic
    signals.MAJOR_TOPIC += 1.6;
  }
  if (systemMatches >= 2) {
    signals.COURSE += 1.0;
  }

  return {
    signals,
    inferredAreaLabel,
    inferredDiseaseHit: diseaseMatches > 0,
    inferredSystemHit: systemMatches > 0,
  };
}

function nextLevelDown(level: ConcreteHierarchyLevel): ConcreteHierarchyLevel {
  switch (level) {
    case 'PROGRAM':
      return 'COURSE';
    case 'COURSE':
      return 'MAJOR_TOPIC';
    case 'MAJOR_TOPIC':
      return 'SUBTOPIC';
    case 'SUBTOPIC':
      return 'SPECIFIC_LEARNING_AREA';
    case 'SPECIFIC_LEARNING_AREA':
      return 'SPECIFIC_LEARNING_AREA';
  }
}

function levelRank(level: HierarchyLevel): number {
  switch (level) {
    case 'PROGRAM':
      return 1;
    case 'COURSE':
      return 2;
    case 'MAJOR_TOPIC':
      return 3;
    case 'SUBTOPIC':
      return 4;
    case 'SPECIFIC_LEARNING_AREA':
      return 5;
    case 'UNCLASSIFIED':
      return 99;
  }
}

function pickWinningLevel(signals: LevelSignals): {
  level: ConcreteHierarchyLevel;
  confidence: number;
} {
  const entries: Array<[ConcreteHierarchyLevel, number]> = [
    ['PROGRAM', signals.PROGRAM],
    ['COURSE', signals.COURSE],
    ['MAJOR_TOPIC', signals.MAJOR_TOPIC],
    ['SUBTOPIC', signals.SUBTOPIC],
    ['SPECIFIC_LEARNING_AREA', signals.SPECIFIC_LEARNING_AREA],
  ];
  entries.sort((a, b) => b[1] - a[1]);
  const [bestLevel, bestScore] = entries[0];
  const secondScore = entries[1][1];
  const margin = Math.max(0, bestScore - Math.max(0, secondScore));
  const confidence =
    bestScore <= 0
      ? 0.45
      : Math.max(0.5, Math.min(0.98, 0.55 + Math.min(0.3, bestScore / 18) + Math.min(0.13, margin / 12)));
  return {
    level: bestScore <= 0 ? 'MAJOR_TOPIC' : bestLevel,
    confidence: Number(confidence.toFixed(2)),
  };
}

function buildAutoDeckRecord(params: {
  deck: DeckEntity;
  assignedLevel: ConcreteHierarchyLevel;
  confidence: number;
  reason: string;
  deckById: ReadonlyMap<string, DeckEntity>;
  assignedByDeckId: ReadonlyMap<string, ConcreteHierarchyLevel>;
  categoriesById: ReadonlyMap<string, CategoryEntity>;
  nowMs: number;
}): DeckCategorizationRecord {
  const { deck, assignedLevel, confidence, reason, deckById, assignedByDeckId, categoriesById, nowMs } =
    params;

  const slots: Record<ConcreteHierarchyLevel, HierarchyNodeRef | null> = {
    PROGRAM: null,
    COURSE: null,
    MAJOR_TOPIC: null,
    SUBTOPIC: null,
    SPECIFIC_LEARNING_AREA: null,
  };

  // 1. Seed from existing CategoryEntity assignments (Program -> Course -> Topic)
  const resolvedCats = resolveDeckCategorizationIds(deck, categoriesById);
  if (resolvedCats.programCategoryId) {
    const cat = categoriesById.get(resolvedCats.programCategoryId);
    if (cat?.name.trim()) {
      slots.PROGRAM = { id: `cat:${cat.id}`, label: cat.name.trim(), level: 'PROGRAM' };
    }
  }
  if (resolvedCats.courseCategoryId) {
    const cat = categoriesById.get(resolvedCats.courseCategoryId);
    if (cat?.name.trim()) {
      slots.COURSE = { id: `cat:${cat.id}`, label: cat.name.trim(), level: 'COURSE' };
    }
  }
  if (resolvedCats.topicCategoryId) {
    const cat = categoriesById.get(resolvedCats.topicCategoryId);
    if (cat?.name.trim()) {
      slots.MAJOR_TOPIC = { id: `cat:${cat.id}`, label: cat.name.trim(), level: 'MAJOR_TOPIC' };
    }
  }

  // 2. Walk deck ancestors from root down to self, overlaying actual deck hierarchy
  const chain: DeckEntity[] = [];
  const visited = new Set<string>();
  let cur: DeckEntity | undefined = deck;
  while (cur && !visited.has(cur.id)) {
    visited.add(cur.id);
    chain.unshift(cur);
    cur = cur.parentDeckId ? deckById.get(cur.parentDeckId) : undefined;
  }

  for (const node of chain) {
    const lvl = node.id === deck.id ? assignedLevel : assignedByDeckId.get(node.id);
    if (!lvl) continue;
    const cleanTitle = node.title.trim() || 'Untitled Deck';
    // If a category already supplies the same label at PROGRAM or COURSE, prefer preserving the category ID
    // when the deck is a descendant, or deck ID when the deck itself IS that tier node.
    const existingSlot = slots[lvl];

    if (
      existingSlot &&
      existingSlot.label.trim().toLowerCase() === cleanTitle.toLowerCase() &&
      existingSlot.id.startsWith('cat:')
    ) {
      // Keep canonical category ref so sibling decks share the exact same node ID
      continue;
    }

    slots[lvl] = {
      id: `deck:${node.id}`,
      label: cleanTitle,
      level: lvl,
    };
  }

  // Ensure levels deeper than the deck's own assignedLevel are not populated
  const selfRank = levelRank(assignedLevel);
  if (selfRank < levelRank('COURSE')) slots.COURSE = null;
  if (selfRank < levelRank('MAJOR_TOPIC')) slots.MAJOR_TOPIC = null;
  if (selfRank < levelRank('SUBTOPIC')) slots.SUBTOPIC = null;
  if (selfRank < levelRank('SPECIFIC_LEARNING_AREA')) slots.SPECIFIC_LEARNING_AREA = null;

  return {
    deckId: deck.id,
    assignedLevel,
    parentDeckId: deck.parentDeckId ?? null,
    source: 'AUTO',
    isManualOverride: false,
    confidence,
    reason,
    program: slots.PROGRAM,
    course: slots.COURSE,
    majorTopic: slots.MAJOR_TOPIC,
    subtopic: slots.SUBTOPIC,
    specificLearningArea: slots.SPECIFIC_LEARNING_AREA,
    categoryIds: {
      categoryId: resolvedCats.categoryId,
      programCategoryId: resolvedCats.programCategoryId,
      courseCategoryId: resolvedCats.courseCategoryId,
      topicCategoryId: resolvedCats.topicCategoryId,
    },
    updatedAt: nowMs,
  };
}

/**
 * Automatically detects the 5-tier academic hierarchy across all active decks using:
 * - Deck titles & descriptions
 * - Number & type of child subjects (subject breadth)
 * - Parent-child relationships
 * - Card contents (when available)
 * - Existing RUSH CategoryEntity hierarchy (Program / Course / Topic)
 *
 * Preserves manual overrides and confirmed auto-detections unless `ignoreManualOverrides` is set.
 */
export function reconcileCategorizationMetadata(
  collection: Pick<RushCollection, 'decks' | 'cards' | 'categories' | 'categorizationMetadata'>,
  options?: {
    nowMs?: number;
    forceAutoRedetect?: boolean;
  },
): HierarchicalCategorizationMetadata {
  const nowMs = options?.nowMs ?? Date.now();
  const forceAutoRedetect = options?.forceAutoRedetect ?? false;

  const activeDecks = collection.decks.filter((d) => !d.deletedAt);
  const deckById = new Map(activeDecks.map((d) => [d.id, d]));
  const categoriesById = new Map(
    collection.categories.filter((c) => !c.deletedAt).map((c) => [c.id, c]),
  );
  const existingRecords = collection.categorizationMetadata?.records ?? {};

  // Index direct children and direct cards per deck
  const childrenByParent = new Map<string, DeckEntity[]>();
  for (const d of activeDecks) {
    if (d.parentDeckId && deckById.has(d.parentDeckId)) {
      const list = childrenByParent.get(d.parentDeckId);
      if (list) list.push(d);
      else childrenByParent.set(d.parentDeckId, [d]);
    }
  }

  const cardsByDeck = new Map<string, CardEntity[]>();
  for (const c of collection.cards) {
    if (c.deletedAt) continue;
    const list = cardsByDeck.get(c.deckId);
    if (list) list.push(c);
    else cardsByDeck.set(c.deckId, [c]);
  }

  // Pass 1: Intrinsic title + card-content + category signals for each deck
  const baseSignalsByDeck = new Map<string, LevelSignals>();
  const contentMetaByDeck = new Map<
    string,
    ReturnType<typeof analyzeCardContentSignals>
  >();

  for (const deck of activeDecks) {
    const children = childrenByParent.get(deck.id) ?? [];
    const hasParent = Boolean(deck.parentDeckId && deckById.has(deck.parentDeckId));
    const signals = scoreTitleSignals(deck.title, deck.description, hasParent, children.length);
    const contentMeta = analyzeCardContentSignals(cardsByDeck.get(deck.id) ?? []);

    signals.PROGRAM += contentMeta.signals.PROGRAM;
    signals.COURSE += contentMeta.signals.COURSE;
    signals.MAJOR_TOPIC += contentMeta.signals.MAJOR_TOPIC;
    signals.SUBTOPIC += contentMeta.signals.SUBTOPIC;
    signals.SPECIFIC_LEARNING_AREA += contentMeta.signals.SPECIFIC_LEARNING_AREA;

    // Respect explicit CategoryEntity assignment signals when matching deck title
    const resolvedCats = resolveDeckCategorizationIds(deck, categoriesById);
    const titleLower = deck.title.trim().toLowerCase();
    if (resolvedCats.programCategoryId) {
      const progCat = categoriesById.get(resolvedCats.programCategoryId);
      if (progCat && progCat.name.trim().toLowerCase() === titleLower) {
        signals.PROGRAM += 4.0;
      } else if (!hasParent && resolvedCats.courseCategoryId) {
        const courseCat = categoriesById.get(resolvedCats.courseCategoryId);
        if (courseCat && courseCat.name.trim().toLowerCase() === titleLower) {
          signals.COURSE += 4.0;
        }
      }
    }
    if (resolvedCats.courseCategoryId && !hasParent && !resolvedCats.topicCategoryId) {
      // Root deck inside a Course category (e.g. "Cardiology Essentials" under Course "Cardiology")
      const courseCat = categoriesById.get(resolvedCats.courseCategoryId);
      if (
        courseCat &&
        (titleLower.includes(courseCat.name.trim().toLowerCase()) ||
          courseCat.name.trim().toLowerCase().includes(titleLower))
      ) {
        signals.COURSE += 3.5;
      }
    }
    if (resolvedCats.topicCategoryId) {
      const topicCat = categoriesById.get(resolvedCats.topicCategoryId);
      if (topicCat && topicCat.name.trim().toLowerCase() === titleLower) {
        signals.MAJOR_TOPIC += 3.5;
      }
    }

    baseSignalsByDeck.set(deck.id, signals);
    contentMetaByDeck.set(deck.id, contentMeta);
  }

  // Pass 2: Bottom-up structural subject-count analysis (children's detected types inform parents)
  // Order decks from leaves up to roots
  const depthByDeck = new Map<string, number>();
  const getDepth = (id: string): number => {
    const cached = depthByDeck.get(id);
    if (cached !== undefined) return cached;
    let depth = 0;
    let cur = deckById.get(id)?.parentDeckId ?? null;
    const seen = new Set<string>([id]);
    while (cur && deckById.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      depth++;
      cur = deckById.get(cur)?.parentDeckId ?? null;
    }
    depthByDeck.set(id, depth);
    return depth;
  };

  const bottomUpDecks = [...activeDecks].sort((a, b) => getDepth(b.id) - getDepth(a.id));
  const preliminaryLevelByDeck = new Map<string, ConcreteHierarchyLevel>();

  for (const deck of bottomUpDecks) {
    const signals = { ...baseSignalsByDeck.get(deck.id)! };
    const children = childrenByParent.get(deck.id) ?? [];

    if (children.length > 0) {
      let childCourses = 0;
      let childMajorTopics = 0;
      let childSubtopics = 0;
      let childAreas = 0;

      for (const child of children) {
        const childLvl = preliminaryLevelByDeck.get(child.id);
        if (childLvl === 'COURSE') childCourses++;
        else if (childLvl === 'MAJOR_TOPIC') childMajorTopics++;
        else if (childLvl === 'SUBTOPIC') childSubtopics++;
        else if (childLvl === 'SPECIFIC_LEARNING_AREA') childAreas++;
      }

      if (childCourses >= 1) {
        signals.PROGRAM += childCourses >= 2 ? 4.8 : 3.2;
      }
      if (childMajorTopics >= 1) {
        signals.COURSE += childMajorTopics >= 2 ? 4.8 : 3.0;
      }
      if (childSubtopics >= 1) {
        signals.MAJOR_TOPIC += childSubtopics >= 2 ? 4.5 : 2.8;
      }
      if (childAreas >= 1) {
        signals.SUBTOPIC += childAreas >= 2 ? 4.2 : 2.6;
        // If a deck has Specific Learning Area children, it should not itself be a Specific Learning Area
        signals.SPECIFIC_LEARNING_AREA -= 3.0;
      }
    }

    baseSignalsByDeck.set(deck.id, signals);
    preliminaryLevelByDeck.set(deck.id, pickWinningLevel(signals).level);
  }

  // Pass 3: Top-down deterministic cascade — root deck can be categorized freely;
  // every non-manual subdeck strictly cascades +1 tier below its parent
  // (Program -> Course -> Major Topic -> Subtopic -> Specific Learning Area).
  const topDownDecks = [...activeDecks].sort((a, b) => getDepth(a.id) - getDepth(b.id));
  const finalAssignedLevel = new Map<string, ConcreteHierarchyLevel>();
  const finalConfidence = new Map<string, number>();
  const finalReason = new Map<string, string>();

  for (const deck of topDownDecks) {
    const existing = existingRecords[deck.id];
    const parentDeck = deck.parentDeckId ? deckById.get(deck.parentDeckId) : undefined;
    const parentLevel = parentDeck ? finalAssignedLevel.get(parentDeck.id) : undefined;
    const isManualLocked = Boolean(
      existing &&
        (existing.isManualOverride || existing.source === 'MANUAL') &&
        existing.assignedLevel !== 'UNCLASSIFIED',
    );
    const isRootConfirmedLocked = Boolean(
      !parentLevel &&
        existing &&
        existing.source === 'CONFIRMED' &&
        existing.assignedLevel !== 'UNCLASSIFIED',
    );

    if ((isManualLocked || isRootConfirmedLocked) && existing && existing.assignedLevel !== 'UNCLASSIFIED') {
      finalAssignedLevel.set(deck.id, existing.assignedLevel);
      finalConfidence.set(deck.id, existing.confidence);
      finalReason.set(deck.id, existing.reason);
      continue;
    }

    if (parentLevel) {
      // Deterministic top-down cascade: ALL direct subdecks automatically take nextLevelDown(parentLevel)
      const cascadedLevel = nextLevelDown(parentLevel);
      finalAssignedLevel.set(deck.id, cascadedLevel);
      finalConfidence.set(deck.id, 0.94);
      finalReason.set(
        deck.id,
        `Auto-cascaded as ${HIERARCHY_LEVEL_LABELS[cascadedLevel]} under ${HIERARCHY_LEVEL_LABELS[parentLevel]} "${parentDeck!.title}"`,
      );
      continue;
    }

    // Root deck (no parent deck): infer cleanly from category, title, or child breadth
    const signals = { ...baseSignalsByDeck.get(deck.id)! };
    const reasons: string[] = [];
    const children = childrenByParent.get(deck.id) ?? [];

    const hasTitleMatch =
      matchesAny(deck.title, PROGRAM_PATTERNS) +
        matchesAny(deck.title, COURSE_PATTERNS) +
        matchesAny(deck.title, MAJOR_TOPIC_PATTERNS) +
        matchesAny(deck.title, SUBTOPIC_PATTERNS) +
        matchesAny(deck.title, SPECIFIC_LEARNING_AREA_PATTERNS) >
      0;

    if (hasTitleMatch) {
      reasons.push('matched academic subject naming');
    }

    const resolvedCats = resolveDeckCategorizationIds(deck, categoriesById);
    if (!hasTitleMatch) {
      if (children.length >= 2) {
        signals.COURSE += 2.6;
        reasons.push(`parent of ${children.length} subject subdecks`);
      } else if (resolvedCats.courseCategoryId) {
        signals.MAJOR_TOPIC += 2.2;
        reasons.push('assigned to a Course category');
      } else if (children.length === 1) {
        signals.COURSE += 1.6;
        reasons.push('top-level deck with subdeck');
      } else {
        signals.MAJOR_TOPIC += 1.4;
        reasons.push('standalone deck');
      }
    }

    const contentMeta = contentMetaByDeck.get(deck.id);
    if (contentMeta?.inferredAreaLabel) {
      reasons.push(`card content focused on ${contentMeta.inferredAreaLabel}`);
    }

    const picked = pickWinningLevel(signals);
    finalAssignedLevel.set(deck.id, picked.level);
    finalConfidence.set(deck.id, picked.confidence);
    finalReason.set(
      deck.id,
      reasons.length > 0 ? reasons.join('; ') : 'inferred from deck structure',
    );
  }

  // Pass 4: Assemble final records, preserving manual overrides and keeping subdecks cascaded cleanly
  const records: Record<string, DeckCategorizationRecord> = {};
  for (const deck of topDownDecks) {
    const existing = existingRecords[deck.id];
    const resolvedCats = resolveDeckCategorizationIds(deck, categoriesById);
    const parentDeck = deck.parentDeckId ? deckById.get(deck.parentDeckId) : undefined;
    const parentLevel = parentDeck ? finalAssignedLevel.get(parentDeck.id) : undefined;
    const expectedLevel = finalAssignedLevel.get(deck.id) ?? 'MAJOR_TOPIC';
    const categoriesUnchanged = Boolean(
      existing &&
        existing.parentDeckId === (deck.parentDeckId ?? null) &&
        existing.categoryIds?.categoryId === resolvedCats.categoryId &&
        existing.categoryIds?.programCategoryId === resolvedCats.programCategoryId &&
        existing.categoryIds?.courseCategoryId === resolvedCats.courseCategoryId &&
        existing.categoryIds?.topicCategoryId === resolvedCats.topicCategoryId,
    );
    const isManualLocked = Boolean(
      existing && (existing.isManualOverride || existing.source === 'MANUAL'),
    );
    const isConfirmedLocked = Boolean(
      existing &&
        existing.source === 'CONFIRMED' &&
        categoriesUnchanged &&
        (!parentLevel || existing.assignedLevel === expectedLevel),
    );

    if (isManualLocked || isConfirmedLocked) {
      records[deck.id] = {
        ...existing!,
        deckId: deck.id,
        assignedLevel: normalizeHierarchyLevel(existing!.assignedLevel),
        parentDeckId: deck.parentDeckId ?? null,
        categoryIds: {
          categoryId: resolvedCats.categoryId,
          programCategoryId: resolvedCats.programCategoryId,
          courseCategoryId: resolvedCats.courseCategoryId,
          topicCategoryId: resolvedCats.topicCategoryId,
        },
      };
      continue;
    }

    const isUserCreatedCategory = (id: string | null | undefined) => {
      if (!id) return false;
      const cat = categoriesById.get(id);
      return Boolean(cat && !cat.id.startsWith('auto-cat:'));
    };
    const hasValidExistingCategory = Boolean(
      isUserCreatedCategory(resolvedCats.programCategoryId) ||
        isUserCreatedCategory(resolvedCats.courseCategoryId) ||
        isUserCreatedCategory(resolvedCats.topicCategoryId) ||
        isUserCreatedCategory(resolvedCats.categoryId),
    );

    // Preserve existing valid AUTO record if not forcing re-detection, structure/categories didn't change,
    // and subdeck level still matches the top-down cascade.
    if (
      existing &&
      !forceAutoRedetect &&
      existing.assignedLevel === expectedLevel &&
      existing.parentDeckId === (deck.parentDeckId ?? null) &&
      existing.categoryIds?.programCategoryId === resolvedCats.programCategoryId &&
      existing.categoryIds?.courseCategoryId === resolvedCats.courseCategoryId &&
      existing.categoryIds?.topicCategoryId === resolvedCats.topicCategoryId
    ) {
      records[deck.id] = hasValidExistingCategory
        ? {
            ...existing,
            deckId: deck.id,
            source: 'CONFIRMED',
            confirmedAt: existing.confirmedAt ?? nowMs,
          }
        : {
            ...existing,
            deckId: deck.id,
          };
      continue;
    }

    const built = buildAutoDeckRecord({
      deck,
      assignedLevel: expectedLevel,
      confidence: finalConfidence.get(deck.id) ?? 0.65,
      reason: finalReason.get(deck.id) ?? 'inferred from deck structure',
      deckById,
      assignedByDeckId: finalAssignedLevel,
      categoriesById,
      nowMs,
    });
    records[deck.id] = hasValidExistingCategory
      ? {
          ...built,
          source: 'CONFIRMED',
          confidence: Math.max(built.confidence, 0.88),
          reason: 'Automatically confirmed from existing category',
          confirmedAt: nowMs,
        }
      : built;
  }

  return {
    schemaVersion: HIERARCHY_METADATA_SCHEMA_VERSION,
    generatedAt: nowMs,
    records,
  };
}

export interface ManualCategorizationInput {
  assignedLevel: HierarchyLevel;
  programLabel?: string | null;
  courseLabel?: string | null;
  majorTopicLabel?: string | null;
  subtopicLabel?: string | null;
  specificLearningAreaLabel?: string | null;
}

function makeManualRef(
  label: string | null | undefined,
  level: ConcreteHierarchyLevel,
  existingRef: HierarchyNodeRef | null,
  prefix: string,
): HierarchyNodeRef | null {
  const clean = label?.trim() ?? '';
  if (!clean) return null;
  if (existingRef && existingRef.label.trim().toLowerCase() === clean.toLowerCase()) {
    return existingRef;
  }
  return {
    id: slugifyId(prefix, clean),
    label: clean,
    level,
  };
}

/**
 * Applies a user's manual hierarchy level & path reassignment for a deck,
 * marking it with `isManualOverride: true` so future auto-detection and `.rush` imports
 * strictly preserve the user's decision.
 */
export function setManualDeckCategorization(
  collection: RushCollection,
  deckId: string,
  input: ManualCategorizationInput,
  nowMs = Date.now(),
): HierarchicalCategorizationMetadata {
  const base = reconcileCategorizationMetadata(collection, { nowMs });
  const deck = collection.decks.find((d) => d.id === deckId && !d.deletedAt);
  if (!deck) return base;

  const existing = base.records[deckId];
  const assignedLevel = normalizeHierarchyLevel(input.assignedLevel);
  const categoriesById = new Map(
    collection.categories.filter((c) => !c.deletedAt).map((c) => [c.id, c]),
  );
  const resolvedCats = resolveDeckCategorizationIds(deck, categoriesById);

  const assignedRank = levelRank(assignedLevel);
  const nextRecord: DeckCategorizationRecord = {
    deckId,
    assignedLevel,
    parentDeckId: deck.parentDeckId ?? null,
    source: 'MANUAL',
    isManualOverride: true,
    confidence: 1,
    reason: 'Manually assigned by user',
    program:
      input.programLabel !== undefined
        ? makeManualRef(input.programLabel, 'PROGRAM', existing?.program ?? null, 'prog')
        : assignedRank >= levelRank('PROGRAM')
          ? (existing?.program ?? null)
          : null,
    course:
      input.courseLabel !== undefined
        ? makeManualRef(input.courseLabel, 'COURSE', existing?.course ?? null, 'course')
        : assignedRank >= levelRank('COURSE')
          ? (existing?.course ?? null)
          : null,
    majorTopic:
      input.majorTopicLabel !== undefined
        ? makeManualRef(input.majorTopicLabel, 'MAJOR_TOPIC', existing?.majorTopic ?? null, 'topic')
        : assignedRank >= levelRank('MAJOR_TOPIC')
          ? (existing?.majorTopic ?? null)
          : null,
    subtopic:
      input.subtopicLabel !== undefined
        ? makeManualRef(input.subtopicLabel, 'SUBTOPIC', existing?.subtopic ?? null, 'subtopic')
        : assignedRank >= levelRank('SUBTOPIC')
          ? (existing?.subtopic ?? null)
          : null,
    specificLearningArea:
      input.specificLearningAreaLabel !== undefined
        ? makeManualRef(
            input.specificLearningAreaLabel,
            'SPECIFIC_LEARNING_AREA',
            existing?.specificLearningArea ?? null,
            'area',
          )
        : assignedRank >= levelRank('SPECIFIC_LEARNING_AREA')
          ? (existing?.specificLearningArea ?? null)
          : null,
    categoryIds: resolvedCats,
    updatedAt: nowMs,
  };

  // Ensure the deck itself appears in its own assigned slot (unless custom label was explicitly given)
  if (assignedLevel === 'PROGRAM' && input.programLabel === undefined) {
    nextRecord.program = { id: `deck:${deck.id}`, label: deck.title.trim(), level: 'PROGRAM' };
  } else if (assignedLevel === 'COURSE' && input.courseLabel === undefined) {
    nextRecord.course = { id: `deck:${deck.id}`, label: deck.title.trim(), level: 'COURSE' };
  } else if (assignedLevel === 'MAJOR_TOPIC' && input.majorTopicLabel === undefined) {
    nextRecord.majorTopic = { id: `deck:${deck.id}`, label: deck.title.trim(), level: 'MAJOR_TOPIC' };
  } else if (assignedLevel === 'SUBTOPIC' && input.subtopicLabel === undefined) {
    nextRecord.subtopic = { id: `deck:${deck.id}`, label: deck.title.trim(), level: 'SUBTOPIC' };
  } else if (assignedLevel === 'SPECIFIC_LEARNING_AREA' && input.specificLearningAreaLabel === undefined) {
    nextRecord.specificLearningArea = {
      id: `deck:${deck.id}`,
      label: deck.title.trim(),
      level: 'SPECIFIC_LEARNING_AREA',
    };
  }

  // Collect all descendant decks so non-manual descendants immediately re-cascade from this deck's new level
  const activeDecks = collection.decks.filter((d) => !d.deletedAt);
  const childrenMap = new Map<string, string[]>();
  for (const d of activeDecks) {
    if (d.parentDeckId) {
      const list = childrenMap.get(d.parentDeckId);
      if (list) list.push(d.id);
      else childrenMap.set(d.parentDeckId, [d.id]);
    }
  }
  const descendantIds = new Set<string>();
  const stack = [...(childrenMap.get(deckId) ?? [])];
  while (stack.length > 0) {
    const curId = stack.pop()!;
    if (!descendantIds.add(curId)) continue;
    for (const childId of childrenMap.get(curId) ?? []) {
      stack.push(childId);
    }
  }

  const nextRecords: Record<string, DeckCategorizationRecord> = {
    ...base.records,
    [deckId]: nextRecord,
  };
  for (const descId of descendantIds) {
    const descRec = nextRecords[descId];
    if (descRec && !descRec.isManualOverride && descRec.source !== 'MANUAL') {
      delete nextRecords[descId];
    }
  }

  const nextCollection: RushCollection = {
    ...collection,
    categorizationMetadata: {
      schemaVersion: HIERARCHY_METADATA_SCHEMA_VERSION,
      generatedAt: nowMs,
      records: nextRecords,
    },
  };

  // Re-evaluate descendants so subdecks automatically cascade Course -> Major Topic -> Subtopic -> Specific Learning Area
  return reconcileCategorizationMetadata(nextCollection, { nowMs, forceAutoRedetect: true });
}

export function confirmDeckCategorization(
  collection: RushCollection,
  deckId: string,
  nowMs = Date.now(),
): HierarchicalCategorizationMetadata {
  const base = reconcileCategorizationMetadata(collection, { nowMs });
  const existing = base.records[deckId];
  if (!existing) return base;
  return {
    schemaVersion: HIERARCHY_METADATA_SCHEMA_VERSION,
    generatedAt: nowMs,
    records: {
      ...base.records,
      [deckId]: {
        ...existing,
        source: 'CONFIRMED',
        isManualOverride: false,
        confidence: 1,
        updatedAt: nowMs,
      },
    },
  };
}

export function resetDeckCategorizationToAuto(
  collection: RushCollection,
  deckId: string,
  nowMs = Date.now(),
): HierarchicalCategorizationMetadata {
  const existing = collection.categorizationMetadata?.records ?? {};
  const nextRecords = { ...existing };
  delete nextRecords[deckId];
  return reconcileCategorizationMetadata(
    {
      ...collection,
      categorizationMetadata: {
        schemaVersion: HIERARCHY_METADATA_SCHEMA_VERSION,
        generatedAt: nowMs,
        records: nextRecords,
      },
    },
    { nowMs, forceAutoRedetect: true },
  );
}

/**
 * Formats the non-null tiers of a deck's 5-level hierarchy path cleanly (skipping absent levels).
 */
export function formatHierarchyPath(record: DeckCategorizationRecord | null | undefined): string {
  if (!record) return '';
  const parts = [
    record.program?.label,
    record.course?.label,
    record.majorTopic?.label,
    record.subtopic?.label,
    record.specificLearningArea?.label,
  ].filter((v): v is string => Boolean(v && v.trim().length > 0));
  return Array.from(new Set(parts)).join(' › ');
}

/**
 * Remaps a DeckCategorizationRecord when importing a `.rush` archive into another collection
 * (preserving stable IDs, manual overrides, and parent-child associations).
 */
export function remapCategorizationRecordForImport(
  record: DeckCategorizationRecord,
  deckIdMap: ReadonlyMap<string, string>,
  categoryIdMap: ReadonlyMap<string, string>,
): DeckCategorizationRecord | null {
  const targetDeckId = deckIdMap.get(record.deckId);
  if (!targetDeckId) return null;

  const remapRef = (ref: HierarchyNodeRef | null | undefined): HierarchyNodeRef | null => {
    if (!ref || !ref.label?.trim()) return null;
    if (ref.id.startsWith('deck:')) {
      const oldId = ref.id.slice(5);
      const mapped = deckIdMap.get(oldId) ?? oldId;
      return { ...ref, id: `deck:${mapped}` };
    }
    if (ref.id.startsWith('cat:')) {
      const oldId = ref.id.slice(4);
      const mapped = categoryIdMap.get(oldId) ?? oldId;
      return { ...ref, id: `cat:${mapped}` };
    }
    return { ...ref };
  };

  const mappedParent = record.parentDeckId
    ? (deckIdMap.get(record.parentDeckId) ?? record.parentDeckId)
    : null;

  return {
    ...record,
    deckId: targetDeckId,
    assignedLevel: normalizeHierarchyLevel(record.assignedLevel),
    parentDeckId: mappedParent,
    program: remapRef(record.program),
    course: remapRef(record.course),
    majorTopic: remapRef(record.majorTopic),
    subtopic: remapRef(record.subtopic),
    specificLearningArea: remapRef(record.specificLearningArea),
    categoryIds: {
      categoryId: record.categoryIds?.categoryId
        ? (categoryIdMap.get(record.categoryIds.categoryId) ?? record.categoryIds.categoryId)
        : null,
      programCategoryId: record.categoryIds?.programCategoryId
        ? (categoryIdMap.get(record.categoryIds.programCategoryId) ??
          record.categoryIds.programCategoryId)
        : null,
      courseCategoryId: record.categoryIds?.courseCategoryId
        ? (categoryIdMap.get(record.categoryIds.courseCategoryId) ??
          record.categoryIds.courseCategoryId)
        : null,
      topicCategoryId: record.categoryIds?.topicCategoryId
        ? (categoryIdMap.get(record.categoryIds.topicCategoryId) ??
          record.categoryIds.topicCategoryId)
        : null,
    },
  };
}

function deterministicAutoCategoryId(level: 'PROGRAM' | 'COURSE' | 'TOPIC', parentId: string | null, label: string): string {
  const base = `${level.toLowerCase()}:${parentId ?? 'root'}:${label.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'unnamed'}`;
  return `auto-cat:${base}`;
}

/**
 * Synchronizes automatically detected Programs, Courses, and Major Topics directly into the
 * persistent `categories` database and links missing category IDs onto decks without creating
 * duplicates or overwriting manual overrides.
 */
export function syncDetectedCategoriesIntoCollection(
  collection: RushCollection,
  options?: { nowMs?: number; forceAutoRedetect?: boolean },
): RushCollection {
  const nowMs = options?.nowMs ?? Date.now();
  const metadata = reconcileCategorizationMetadata(collection, options);

  const activeCategories = collection.categories.filter((c) => !c.deletedAt);
  const byId = new Map<string, CategoryEntity>();
  const byLevelName = new Map<string, CategoryEntity>();
  const byParentLevelName = new Map<string, CategoryEntity>();

  const registerCategory = (cat: CategoryEntity) => {
    const lvl = normalizeCategoryLevel(cat.level);
    const lower = cat.name.trim().toLowerCase();
    byId.set(cat.id, cat);
    const parentKey = `${cat.parentCategoryId ?? ''}|${lvl}|${lower}`;
    if (!byParentLevelName.has(parentKey)) {
      byParentLevelName.set(parentKey, cat);
    }
    const levelKey = `${lvl}|${lower}`;
    if (!byLevelName.has(levelKey)) {
      byLevelName.set(levelKey, cat);
    }
  };

  for (const cat of activeCategories) {
    registerCategory(cat);
  }

  const existingAllIds = new Set(collection.categories.map((c) => c.id));
  const addedCategories: CategoryEntity[] = [];
  let sortCursor = collection.categories.length;

  const findOrCreateCategory = (
    rawLabel: string | null | undefined,
    refId: string | null | undefined,
    level: 'PROGRAM' | 'COURSE' | 'TOPIC',
    parentCategoryId: string | null,
  ): CategoryEntity | null => {
    const clean = rawLabel?.trim() ?? '';
    if (!clean) return null;

    if (refId?.startsWith('cat:')) {
      const direct = byId.get(refId.slice(4));
      if (direct) return direct;
    }

    const lower = clean.toLowerCase();
    const exactMatch = byParentLevelName.get(`${parentCategoryId ?? ''}|${level}|${lower}`);
    if (exactMatch) return exactMatch;

    const sameLevelMatch = byLevelName.get(`${level}|${lower}`);
    if (sameLevelMatch) {
      if (
        level === 'PROGRAM' ||
        parentCategoryId === null ||
        sameLevelMatch.parentCategoryId === null ||
        sameLevelMatch.parentCategoryId === parentCategoryId
      ) {
        return sameLevelMatch;
      }
    }

    let id = deterministicAutoCategoryId(level, parentCategoryId, clean);
    let suffix = 1;
    while (existingAllIds.has(id)) {
      id = `${deterministicAutoCategoryId(level, parentCategoryId, clean)}-${suffix++}`;
    }
    existingAllIds.add(id);

    const created: CategoryEntity = {
      id,
      name: clean,
      parentCategoryId: level === 'PROGRAM' ? null : parentCategoryId,
      level,
      description: '',
      colorHex: level === 'PROGRAM' ? '#7C4DFF' : level === 'COURSE' ? '#A53860' : '#0F766E',
      sortOrder: sortCursor++,
      isPinned: false,
      createdAt: nowMs,
      updatedAt: nowMs,
      deletedAt: null,
    };
    addedCategories.push(created);
    registerCategory(created);
    return created;
  };

  let decksChanged = false;
  const updatedRecords: Record<string, DeckCategorizationRecord> = { ...metadata.records };
  const updatedDecks = collection.decks.map((deck) => {
    if (deck.deletedAt) return deck;
    const rec = metadata.records[deck.id];
    if (!rec) return deck;

    const currentResolved = resolveDeckCategorizationIds(deck, byId);
    const existingLegacyCat = deck.categoryId ? byId.get(deck.categoryId) : undefined;
    const existingLegacyLevel = existingLegacyCat
      ? normalizeCategoryLevel(existingLegacyCat.level)
      : null;

    // Respect explicit user categorization: if the deck already has a valid Course, Topic,
    // or General category assigned, do not invent redundant auto-categories from its title.
    const hasExplicitLeafCategory = Boolean(
      (currentResolved.courseCategoryId && byId.has(currentResolved.courseCategoryId)) ||
        (currentResolved.topicCategoryId && byId.has(currentResolved.topicCategoryId)) ||
        (existingLegacyCat && existingLegacyLevel !== 'PROGRAM'),
    );

    let nextProgramId =
      currentResolved.programCategoryId && byId.has(currentResolved.programCategoryId)
        ? currentResolved.programCategoryId
        : null;
    let nextCourseId =
      currentResolved.courseCategoryId && byId.has(currentResolved.courseCategoryId)
        ? currentResolved.courseCategoryId
        : null;
    let nextTopicId =
      currentResolved.topicCategoryId && byId.has(currentResolved.topicCategoryId)
        ? currentResolved.topicCategoryId
        : null;

    if (!hasExplicitLeafCategory) {
      if (!nextProgramId && rec.program?.label) {
        nextProgramId =
          findOrCreateCategory(rec.program.label, rec.program.id, 'PROGRAM', null)?.id ?? null;
      }
      if (!nextCourseId && rec.course?.label) {
        nextCourseId =
          findOrCreateCategory(rec.course.label, rec.course.id, 'COURSE', nextProgramId)?.id ?? null;
      }
      if (!nextTopicId && rec.majorTopic?.label) {
        nextTopicId =
          findOrCreateCategory(
            rec.majorTopic.label,
            rec.majorTopic.id,
            'TOPIC',
            nextCourseId ?? nextProgramId,
          )?.id ?? null;
      }
    }

    const existingCatValid = deck.categoryId && byId.has(deck.categoryId) ? deck.categoryId : null;
    const nextCategoryId = existingCatValid ?? nextTopicId ?? nextCourseId ?? nextProgramId ?? null;

    if (
      nextProgramId !== (deck.programCategoryId ?? null) ||
      nextCourseId !== (deck.courseCategoryId ?? null) ||
      nextTopicId !== (deck.topicCategoryId ?? null) ||
      nextCategoryId !== (deck.categoryId ?? null)
    ) {
      decksChanged = true;
      updatedRecords[deck.id] = {
        ...rec,
        categoryIds: {
          categoryId: nextCategoryId,
          programCategoryId: nextProgramId,
          courseCategoryId: nextCourseId,
          topicCategoryId: nextTopicId,
        },
      };
      return {
        ...deck,
        programCategoryId: nextProgramId,
        courseCategoryId: nextCourseId,
        topicCategoryId: nextTopicId,
        categoryId: nextCategoryId,
        updatedAt: Math.max(deck.updatedAt, nowMs),
      };
    }
    return deck;
  });

  const nextCategories =
    addedCategories.length > 0
      ? [...collection.categories, ...addedCategories]
      : collection.categories;

  return {
    ...collection,
    categories: nextCategories,
    decks: decksChanged ? updatedDecks : collection.decks,
    categorizationMetadata: {
      ...metadata,
      generatedAt: decksChanged || addedCategories.length > 0 ? nowMs : metadata.generatedAt,
      records: updatedRecords,
    },
  };
}

