import { Injectable, signal } from '@angular/core';

export type ErpTheme =
  | 'soft-blue'
  | 'light'
  | 'eye-care'
  | 'warm-mist'
  | 'sage-mist'
  | 'soft-lavender'
  | 'warm-beige'
  | 'silver-grey'
  | 'mint-mist'
  | 'sand-white'
  | 'rose-mist'
  | 'cloud-white'
  | 'soft-olive-grey';

export interface ThemePreset {
  id: ErpTheme;
  name: string;
  hex: string;
  cardHex: string;
  description: string;
  badge?: string;
}

export const CORE_THEMES: ThemePreset[] = [
  {
    id: 'soft-blue',
    name: 'Soft Blue Grey',
    hex: '#F1F5F9',
    cardHex: '#FFFFFF',
    description: 'Zoho-inspired enterprise blue-grey',
    badge: 'Recommended',
  },
  {
    id: 'light',
    name: 'Crisp Light',
    hex: '#F8FAFC',
    cardHex: '#FFFFFF',
    description: 'Classic clean neutral workspace',
  },
  {
    id: 'eye-care',
    name: 'Eye-Safety Gray',
    hex: '#D8DCE2',
    cardHex: '#E6E9EE',
    description: 'Low-glare matte slate for long hours',
  },
];

export const PROFESSIONAL_BG_THEMES: ThemePreset[] = [
  { id: 'warm-mist', name: 'Warm Mist', hex: '#F5F4EF', cardHex: '#FCFBF8', description: 'Soft warm off-white' },
  { id: 'sage-mist', name: 'Sage Mist', hex: '#EEF3EE', cardHex: '#FAFCFA', description: 'Gentle green-grey' },
  { id: 'soft-lavender', name: 'Soft Lavender', hex: '#F2F0F8', cardHex: '#FBFAFD', description: 'Subtle lavender' },
  { id: 'warm-beige', name: 'Warm Beige', hex: '#F5F0E8', cardHex: '#FDFBF7', description: 'Warm neutral' },
  { id: 'silver-grey', name: 'Silver Grey', hex: '#F1F2F4', cardHex: '#FAFBFC', description: 'Clean professional grey' },
  { id: 'mint-mist', name: 'Mint Mist', hex: '#EDF5F1', cardHex: '#F9FCFA', description: 'Very light muted green' },
  { id: 'sand-white', name: 'Sand White', hex: '#F6F3EC', cardHex: '#FEFCF8', description: 'Natural cream' },
  { id: 'rose-mist', name: 'Rose Mist', hex: '#F6F0F0', cardHex: '#FDFAFA', description: 'Very subtle warm pink' },
  { id: 'cloud-white', name: 'Cloud White', hex: '#F7F7F5', cardHex: '#FEFEFD', description: 'Minimal neutral' },
  { id: 'soft-olive-grey', name: 'Soft Olive Grey', hex: '#F0F2EA', cardHex: '#FAFBF8', description: 'Muted earthy green' },
];

const ALL_THEME_IDS = new Set<string>([
  ...CORE_THEMES.map(t => t.id),
  ...PROFESSIONAL_BG_THEMES.map(t => t.id),
]);

@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly THEME_KEY = 'autoparts_erp_theme';

  readonly coreThemes = CORE_THEMES;
  readonly backgroundOptions = PROFESSIONAL_BG_THEMES;
  readonly theme = signal<ErpTheme>(this.readAndApplyTheme());

  setTheme(next: ErpTheme): void {
    this.theme.set(next);
    this.applyTheme(next);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(this.THEME_KEY, next);
      }
    } catch {
      // Ignore storage failures in restricted contexts.
    }
  }

  private readAndApplyTheme(): ErpTheme {
    let saved: ErpTheme = 'soft-blue';
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(this.THEME_KEY);
        if (raw && ALL_THEME_IDS.has(raw)) {
          saved = raw as ErpTheme;
        } else if (raw === 'dark') {
          saved = 'soft-blue';
          localStorage.setItem(this.THEME_KEY, saved);
        }
      }
    } catch {
      // Ignore storage failures in restricted contexts.
    }
    this.applyTheme(saved);
    return saved;
  }

  private applyTheme(theme: ErpTheme): void {
    if (typeof document === 'undefined') return;
    document.documentElement.setAttribute('data-theme', theme);
  }
}
