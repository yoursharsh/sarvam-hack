/**
 * Non-sensitive client-side appearance & personalization preferences.
 * Strictly excludes financial records, credentials, tokens, or transaction data.
 */

export type GullakFinish =
  | "terracotta"
  | "midnight"
  | "ivory"
  | "forest"
  | "brass";

export type AccentTheme = "sage" | "terracotta" | "amber" | "ocean" | "plum";

export interface UserPreferences {
  gullakFinish: GullakFinish;
  accentTheme: AccentTheme;
  displayName: string;
  privacyMode: boolean;
  reducedAnimation: boolean;
}

export const PREFERENCES_STORAGE_KEY = "hisabvoice.preferences.v1";

export const GULLAK_FINISHES: readonly GullakFinish[] = [
  "terracotta",
  "midnight",
  "ivory",
  "forest",
  "brass",
] as const;

export const ACCENT_THEMES: readonly AccentTheme[] = [
  "sage",
  "terracotta",
  "amber",
  "ocean",
  "plum",
] as const;

export const DEFAULT_PREFERENCES: UserPreferences = {
  gullakFinish: "terracotta",
  accentTheme: "sage",
  displayName: "",
  privacyMode: false,
  reducedAnimation: false,
};

export interface FinishSwatchSpec {
  id: GullakFinish;
  swatchLight: string;
  swatchMid: string;
  swatchDark: string;
  emblemColor: string;
}

export const FINISH_SWATCHES: Record<GullakFinish, FinishSwatchSpec> = {
  terracotta: {
    id: "terracotta",
    swatchLight: "#E28B6B",
    swatchMid: "#C25D3A",
    swatchDark: "#7D3119",
    emblemColor: "#E8C06A",
  },
  midnight: {
    id: "midnight",
    swatchLight: "#464347",
    swatchMid: "#232124",
    swatchDark: "#100F11",
    emblemColor: "#E2A76F",
  },
  ivory: {
    id: "ivory",
    swatchLight: "#F7F3EA",
    swatchMid: "#E4DBCA",
    swatchDark: "#B8AC97",
    emblemColor: "#9E6D3B",
  },
  forest: {
    id: "forest",
    swatchLight: "#4A8F77",
    swatchMid: "#235947",
    swatchDark: "#13352A",
    emblemColor: "#EAD08C",
  },
  brass: {
    id: "brass",
    swatchLight: "#F1D48A",
    swatchMid: "#C69749",
    swatchDark: "#7B571E",
    emblemColor: "#462E0B",
  },
};

export interface AccentSwatchSpec {
  id: AccentTheme;
  light: string;
  dark: string;
}

export const ACCENT_SWATCHES: Record<AccentTheme, AccentSwatchSpec> = {
  sage: { id: "sage", light: "#1F5E4B", dark: "#52B788" },
  terracotta: { id: "terracotta", light: "#A84420", dark: "#E57A5C" },
  amber: { id: "amber", light: "#8A6100", dark: "#E5A93C" },
  ocean: { id: "ocean", light: "#1B587A", dark: "#5CA9D6" },
  plum: { id: "plum", light: "#783354", dark: "#D184A8" },
};

const VALID_FINISH_SET = new Set<string>(GULLAK_FINISHES);
const VALID_ACCENT_SET = new Set<string>(ACCENT_THEMES);

export function sanitizeDisplayName(raw: unknown): string {
  if (typeof raw !== "string") return "";
  // Keep user-entered name tidy, short, and strip control characters
  return raw.replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 28);
}

export function normalizePreferences(raw: unknown): UserPreferences {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_PREFERENCES };
  }
  const obj = raw as Record<string, unknown>;
  const gullakFinish =
    typeof obj.gullakFinish === "string" && VALID_FINISH_SET.has(obj.gullakFinish)
      ? (obj.gullakFinish as GullakFinish)
      : DEFAULT_PREFERENCES.gullakFinish;
  const accentTheme =
    typeof obj.accentTheme === "string" && VALID_ACCENT_SET.has(obj.accentTheme)
      ? (obj.accentTheme as AccentTheme)
      : DEFAULT_PREFERENCES.accentTheme;
  const displayName = sanitizeDisplayName(obj.displayName).trim();
  const privacyMode = obj.privacyMode === true;
  const reducedAnimation = obj.reducedAnimation === true;

  return {
    gullakFinish,
    accentTheme,
    displayName,
    privacyMode,
    reducedAnimation,
  };
}

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?: (key: string) => void;
}

export function loadPreferences(storage?: StorageLike | null): UserPreferences {
  try {
    const store =
      storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
    if (!store) return { ...DEFAULT_PREFERENCES };
    const raw = store.getItem(PREFERENCES_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PREFERENCES };
    return normalizePreferences(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

export function savePreferences(
  prefs: UserPreferences,
  storage?: StorageLike | null
): void {
  try {
    const store =
      storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
    if (!store) return;
    const clean = normalizePreferences(prefs);
    store.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

export function applyPreferencesToDocument(prefs: UserPreferences): void {
  if (typeof document === "undefined") return;
  document.documentElement.setAttribute("data-accent", prefs.accentTheme);
  if (prefs.reducedAnimation) {
    document.documentElement.setAttribute("data-reduced-motion", "true");
  } else {
    document.documentElement.removeAttribute("data-reduced-motion");
  }
}

export const MASKED_AMOUNT = "₹•••••";

export function maskMoney(formatted: string, privacyMode: boolean): string {
  return privacyMode ? MASKED_AMOUNT : formatted;
}

/**
 * Replaces embedded rupee/monetary spans inside free-text notes or tooltips when Privacy Mode
 * is active, without mutating underlying ledger records.
 */
export function maskCurrencyInText(text: string, privacyMode: boolean): string {
  if (!privacyMode || !text) return text;
  return text.replace(
    /(?:₹|Rs\.?)\s*-?[\d,०-९০-৯੦-੯૦-૯୦-୯௦-௯౦-౯೦-೯൦-൯]+(?:\.[\d०-९০-৯੦-੯૦-૯୦-୯௦-௯౦-౯೦-೯൦-൯]+)?/gi,
    MASKED_AMOUNT
  );
}
