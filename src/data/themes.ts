import type { RushThemeKey } from '../types/rush';

export interface RushThemeDefinition {
  key: RushThemeKey;
  displayName: string;
  subtitle: string;
  isDark: boolean;
  isGlossy: boolean;
  iconUrl: string;
  swatches: string[];
  vars: Record<string, string>;
}

const ASSET_BASE_URL =
  typeof import.meta !== 'undefined' &&
  typeof (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL === 'string'
    ? (import.meta as { env?: { BASE_URL?: string } }).env!.BASE_URL!
    : '/';

function assetUrl(relativePath: string): string {
  const normalizedBase = ASSET_BASE_URL.endsWith('/') ? ASSET_BASE_URL : `${ASSET_BASE_URL}/`;
  return `${normalizedBase}${relativePath.replace(/^\/+/, '')}`;
}

export const RUSH_APKG_ICON_URL = assetUrl('assets/aistudio/assets__rush_apkg_icon_900a6c9e.webp');
export const RUSH_FILE_ICON_URL = assetUrl('assets/rush-icons/rush_file_icon.svg');
export const DEFAULT_RUSH_THEME_KEY: RushThemeKey = 'dark_glassy_gloss';

export const RUSH_THEMES: RushThemeDefinition[] = [
  {
    key: 'dark_glassy_gloss',
    displayName: 'Black Glossy',
    subtitle: 'Official default — glossy black & silver',
    isDark: true,
    isGlossy: true,
    iconUrl: assetUrl('assets/rush-icons/dark_glassy_gloss.svg'),
    swatches: ['#1C1C20', '#000000', '#72727C', '#D2D2DC', '#FFFFFF'],
    vars: {
      '--rush-bg': '#06080c',
      '--rush-bg-2': '#0f131b',
      '--rush-bg-3': '#090b10',
      '--rush-surface': 'rgba(30, 35, 45, 0.82)',
      '--rush-surface-2': 'rgba(16, 20, 28, 0.72)',
      '--rush-surface-3': '#1e232d',
      '--rush-on-bg': '#ffffff',
      '--rush-on-surface': '#ffffff',
      '--rush-on-muted': 'rgba(255, 255, 255, 0.72)',
      '--rush-primary': '#ffffff',
      '--rush-on-primary': '#090a0d',
      '--rush-primary-container': '#242934',
      '--rush-on-primary-container': '#ffffff',
      '--rush-secondary': '#d2d2dc',
      '--rush-border': 'rgba(255, 255, 255, 0.16)',
      '--rush-border-top': 'rgba(255, 255, 255, 0.34)',
      '--rush-border-strong': 'rgba(255, 255, 255, 0.44)',
      '--rush-sidebar': 'rgba(12, 16, 23, 0.95)',
      '--rush-topbar': 'rgba(10, 13, 19, 0.88)',
      '--rush-scrollbar-track': 'rgba(255, 255, 255, 0.12)',
      '--rush-scrollbar-thumb': 'rgba(255, 255, 255, 0.62)',
      '--rush-scrollbar-thumb-hover': 'rgba(255, 255, 255, 0.95)',
      '--rush-sheen': 'rgba(255, 255, 255, 0.095)',
      '--rush-shadow': '0 6px 24px rgba(0, 0, 0, 0.48)',
    },
  },
  {
    key: 'soft_apricot',
    displayName: 'Soft Apricot',
    subtitle: 'Warm, soft apricot and cherry rose',
    isDark: false,
    isGlossy: false,
    iconUrl: assetUrl('assets/rush-icons/soft_apricot.svg'),
    swatches: ['#F9DBBD', '#FFA5AB', '#DA627D', '#A53860', '#450920'],
    vars: {
      '--rush-bg': '#fff6f0',
      '--rush-bg-2': '#ffefe6',
      '--rush-bg-3': '#fff8f4',
      '--rush-surface': '#ffffff',
      '--rush-surface-2': '#fceadf',
      '--rush-surface-3': '#f7cebc',
      '--rush-on-bg': '#450920',
      '--rush-on-surface': '#450920',
      '--rush-on-muted': '#6b1d3b',
      '--rush-primary': '#a53860',
      '--rush-on-primary': '#ffffff',
      '--rush-primary-container': '#ffa5ab',
      '--rush-on-primary-container': '#450920',
      '--rush-secondary': '#da627d',
      '--rush-border': '#f0c3b4',
      '--rush-border-strong': '#da627d',
      '--rush-sidebar': '#fffaf7',
      '--rush-scrollbar-track': 'rgba(69, 9, 32, 0.08)',
      '--rush-scrollbar-thumb': 'rgba(165, 56, 96, 0.68)',
      '--rush-scrollbar-thumb-hover': 'rgba(165, 56, 96, 0.96)',
      '--rush-sheen': 'transparent',
      '--rush-shadow': '0 2px 10px rgba(69, 9, 32, 0.06)',
    },
  },
  {
    key: 'light_glossy_pink',
    displayName: 'Light Glossy Pink',
    subtitle: 'Soft pearl-pink glossy glass finish',
    isDark: false,
    isGlossy: true,
    iconUrl: assetUrl('assets/rush-icons/light_glossy_pink.svg'),
    swatches: ['#FFF4EE', '#F9DBBD', '#E57891', '#C8466E', '#FFE1E8'],
    vars: {
      '--rush-bg': '#fffaf7',
      '--rush-bg-2': '#ffece3',
      '--rush-bg-3': '#ffdfe8',
      '--rush-surface': 'rgba(255, 255, 255, 0.92)',
      '--rush-surface-2': 'rgba(255, 235, 230, 0.85)',
      '--rush-surface-3': '#f8cdc0',
      '--rush-on-bg': '#450920',
      '--rush-on-surface': '#450920',
      '--rush-on-muted': '#732341',
      '--rush-primary': '#c8466e',
      '--rush-on-primary': '#ffffff',
      '--rush-primary-container': '#ffc7d4',
      '--rush-on-primary-container': '#450920',
      '--rush-secondary': '#e57891',
      '--rush-border': 'rgba(227, 140, 161, 0.42)',
      '--rush-border-strong': '#e38ca1',
      '--rush-sidebar': 'rgba(255, 248, 244, 0.92)',
      '--rush-scrollbar-track': 'rgba(115, 35, 65, 0.10)',
      '--rush-scrollbar-thumb': 'rgba(200, 70, 110, 0.70)',
      '--rush-scrollbar-thumb-hover': 'rgba(200, 70, 110, 0.96)',
      '--rush-sheen': 'rgba(255, 255, 255, 0.22)',
      '--rush-shadow': '0 4px 20px rgba(200, 70, 110, 0.08)',
    },
  },
  {
    key: 'platinum_slate',
    displayName: 'Platinum & Slate',
    subtitle: 'Clean, neutral modern grey aesthetic',
    isDark: false,
    isGlossy: false,
    iconUrl: assetUrl('assets/rush-icons/platinum_slate.svg'),
    swatches: ['#F8F9FA', '#E9ECEF', '#DEE2E6', '#ADB5BD', '#343A40'],
    vars: {
      '--rush-bg': '#f8f9fa',
      '--rush-bg-2': '#f1f3f5',
      '--rush-bg-3': '#f8f9fa',
      '--rush-surface': '#ffffff',
      '--rush-surface-2': '#e9ecef',
      '--rush-surface-3': '#ced4da',
      '--rush-on-bg': '#212529',
      '--rush-on-surface': '#212529',
      '--rush-on-muted': '#495057',
      '--rush-primary': '#343a40',
      '--rush-on-primary': '#f8f9fa',
      '--rush-primary-container': '#dee2e6',
      '--rush-on-primary-container': '#212529',
      '--rush-secondary': '#495057',
      '--rush-border': '#dee2e6',
      '--rush-border-strong': '#adb5bd',
      '--rush-sidebar': '#ffffff',
      '--rush-scrollbar-track': 'rgba(33, 37, 41, 0.08)',
      '--rush-scrollbar-thumb': 'rgba(52, 58, 64, 0.62)',
      '--rush-scrollbar-thumb-hover': 'rgba(33, 37, 41, 0.92)',
      '--rush-sheen': 'transparent',
      '--rush-shadow': '0 2px 10px rgba(33, 37, 41, 0.05)',
    },
  },
  {
    key: 'deep_burgundy',
    displayName: 'Deep Burgundy / Rose',
    subtitle: 'Rich wine surfaces with luminous rose highlights',
    isDark: true,
    isGlossy: false,
    iconUrl: assetUrl('assets/rush-icons/deep_burgundy.svg'),
    swatches: ['#3A0519', '#670D2F', '#A53860', '#EF88AD'],
    vars: {
      '--rush-bg': '#280311',
      '--rush-bg-2': '#3a0519',
      '--rush-bg-3': '#4b0922',
      '--rush-surface': '#580b28',
      '--rush-surface-2': '#670d2f',
      '--rush-surface-3': '#7d163d',
      '--rush-on-bg': '#ffffff',
      '--rush-on-surface': '#ffffff',
      '--rush-on-muted': '#f7ccd9',
      '--rush-primary': '#ef88ad',
      '--rush-on-primary': '#3a0519',
      '--rush-primary-container': '#a53860',
      '--rush-on-primary-container': '#ffffff',
      '--rush-secondary': '#a53860',
      '--rush-border': '#832247',
      '--rush-border-strong': '#ef88ad',
      '--rush-sidebar': '#2f0415',
      '--rush-scrollbar-track': 'rgba(255, 255, 255, 0.12)',
      '--rush-scrollbar-thumb': 'rgba(239, 136, 173, 0.72)',
      '--rush-scrollbar-thumb-hover': 'rgba(239, 136, 173, 0.96)',
      '--rush-sheen': 'transparent',
      '--rush-shadow': '0 4px 18px rgba(0, 0, 0, 0.30)',
    },
  },
  {
    key: 'muted_violet',
    displayName: 'Muted Violet / Dark Purple',
    subtitle: 'Velvety twilight purple with balanced contrast',
    isDark: true,
    isGlossy: false,
    iconUrl: assetUrl('assets/rush-icons/muted_violet.svg'),
    swatches: ['#635985', '#443C68', '#393053', '#181228'],
    vars: {
      '--rush-bg': '#110d1d',
      '--rush-bg-2': '#181228',
      '--rush-bg-3': '#251e3b',
      '--rush-surface': '#31284a',
      '--rush-surface-2': '#393053',
      '--rush-surface-3': '#443c68',
      '--rush-on-bg': '#ffffff',
      '--rush-on-surface': '#ffffff',
      '--rush-on-muted': '#e0daee',
      '--rush-primary': '#a99fd0',
      '--rush-on-primary': '#181228',
      '--rush-primary-container': '#635985',
      '--rush-on-primary-container': '#ffffff',
      '--rush-secondary': '#635985',
      '--rush-border': '#4c436f',
      '--rush-border-strong': '#a99fd0',
      '--rush-sidebar': '#1d1631',
      '--rush-scrollbar-track': 'rgba(255, 255, 255, 0.12)',
      '--rush-scrollbar-thumb': 'rgba(169, 159, 208, 0.72)',
      '--rush-scrollbar-thumb-hover': 'rgba(169, 159, 208, 0.96)',
      '--rush-sheen': 'transparent',
      '--rush-shadow': '0 4px 18px rgba(0, 0, 0, 0.30)',
    },
  },
  {
    key: 'dark_amethyst',
    displayName: 'Dark Amethyst',
    subtitle: 'Luxurious deep purple aesthetic',
    isDark: true,
    isGlossy: false,
    iconUrl: assetUrl('assets/rush-icons/dark_amethyst.svg'),
    swatches: ['#100028', '#240046', '#3C096C', '#7B2CBF', '#C77DFF'],
    vars: {
      '--rush-bg': '#0a001a',
      '--rush-bg-2': '#100028',
      '--rush-bg-3': '#1a0034',
      '--rush-surface': '#240046',
      '--rush-surface-2': '#31055c',
      '--rush-surface-3': '#3c096c',
      '--rush-on-bg': '#ffffff',
      '--rush-on-surface': '#ffffff',
      '--rush-on-muted': '#ebd2ff',
      '--rush-primary': '#c77dff',
      '--rush-on-primary': '#100028',
      '--rush-primary-container': '#5a189a',
      '--rush-on-primary-container': '#ffffff',
      '--rush-secondary': '#9d4edd',
      '--rush-border': '#5a189a',
      '--rush-border-strong': '#c77dff',
      '--rush-sidebar': '#160130',
      '--rush-scrollbar-track': 'rgba(255, 255, 255, 0.12)',
      '--rush-scrollbar-thumb': 'rgba(199, 125, 255, 0.72)',
      '--rush-scrollbar-thumb-hover': 'rgba(199, 125, 255, 0.96)',
      '--rush-sheen': 'transparent',
      '--rush-shadow': '0 4px 20px rgba(0, 0, 0, 0.35)',
    },
  },
];

export function getThemeByKey(key: RushThemeKey): RushThemeDefinition {
  return RUSH_THEMES.find((t) => t.key === key) ?? RUSH_THEMES[0];
}

export const DEFAULT_TEXT_SCALE = 1.0;
export const MIN_TEXT_SCALE = 0.85;
export const MAX_TEXT_SCALE = 1.35;

export const TEXT_SCALE_PRESETS: readonly { label: string; value: number }[] = [
  { label: 'Smaller', value: 0.85 },
  { label: 'Default', value: 1.0 },
  { label: 'Larger', value: 1.15 },
  { label: 'XL', value: 1.3 },
];

export function clampTextScale(raw: unknown): number {
  if (raw === null || raw === undefined || (typeof raw === 'string' && raw.trim() === '')) {
    return DEFAULT_TEXT_SCALE;
  }
  const parsed = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(parsed)) return DEFAULT_TEXT_SCALE;
  const clamped = Math.min(MAX_TEXT_SCALE, Math.max(MIN_TEXT_SCALE, parsed));
  return Math.round(clamped * 100) / 100;
}

export function applyTextScaleToDocument(rawScale: unknown): number {
  const clamped = clampTextScale(rawScale);
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.style.setProperty('--rush-text-scale', String(clamped));
    root.dataset.textScale = String(clamped);
  }
  return clamped;
}

export function applyThemeToDocument(theme: RushThemeDefinition): void {
  const root = document.documentElement;
  for (const [k, v] of Object.entries(theme.vars)) {
    root.style.setProperty(k, v);
  }
  root.classList.toggle('dark', theme.isDark);
  root.classList.toggle('rush-glossy', theme.isGlossy);
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', theme.vars['--rush-bg'] ?? '#050608');
  }
}
