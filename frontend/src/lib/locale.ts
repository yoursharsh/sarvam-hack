import type { LanguageCode } from "./types";

export const LANGUAGE_STORAGE_KEY = "hisabvoice.language";
export const DEFAULT_LANGUAGE: LanguageCode = "hi-IN";

export const SUPPORTED_LANGUAGE_CODES: readonly LanguageCode[] = [
  "hi-IN",
  "en-IN",
  "te-IN",
  "ta-IN",
  "kn-IN",
  "ml-IN",
  "bn-IN",
  "gu-IN",
  "mr-IN",
  "pa-IN",
  "od-IN",
] as const;

export function isSupportedLanguage(value: unknown): value is LanguageCode {
  return (
    typeof value === "string" &&
    (SUPPORTED_LANGUAGE_CODES as readonly string[]).includes(value)
  );
}

export function loadPersistedLanguage(
  storage?: Pick<Storage, "getItem"> | null
): LanguageCode {
  try {
    const store =
      storage !== undefined
        ? storage
        : typeof window !== "undefined"
        ? window.localStorage
        : null;
    const raw = store?.getItem(LANGUAGE_STORAGE_KEY);
    if (isSupportedLanguage(raw)) {
      return raw;
    }
  } catch {
    // Ignore storage access errors (private browsing / restricted storage)
  }
  return DEFAULT_LANGUAGE;
}

export function persistLanguage(
  lang: LanguageCode,
  storage?: Pick<Storage, "setItem"> | null
): void {
  try {
    const store =
      storage !== undefined
        ? storage
        : typeof window !== "undefined"
        ? window.localStorage
        : null;
    store?.setItem(LANGUAGE_STORAGE_KEY, lang);
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

/**
 * On-demand Google Fonts loader for non-Devanagari Indian scripts.
 * Keeps initial startup bundle fast (Latin + Devanagari only in index.html)
 * and loads the active script's Noto Sans family once when selected.
 */
const SCRIPT_FONT_SHEETS: Partial<Record<LanguageCode, { id: string; href: string }>> = {
  "te-IN": {
    id: "hv-font-telugu",
    href: "https://fonts.googleapis.com/css2?family=Noto+Sans+Telugu:wght@400;500;600;700&display=swap",
  },
  "ta-IN": {
    id: "hv-font-tamil",
    href: "https://fonts.googleapis.com/css2?family=Noto+Sans+Tamil:wght@400;500;600;700&display=swap",
  },
  "kn-IN": {
    id: "hv-font-kannada",
    href: "https://fonts.googleapis.com/css2?family=Noto+Sans+Kannada:wght@400;500;600;700&display=swap",
  },
  "ml-IN": {
    id: "hv-font-malayalam",
    href: "https://fonts.googleapis.com/css2?family=Noto+Sans+Malayalam:wght@400;500;600;700&display=swap",
  },
  "bn-IN": {
    id: "hv-font-bengali",
    href: "https://fonts.googleapis.com/css2?family=Noto+Sans+Bengali:wght@400;500;600;700&display=swap",
  },
  "gu-IN": {
    id: "hv-font-gujarati",
    href: "https://fonts.googleapis.com/css2?family=Noto+Sans+Gujarati:wght@400;500;600;700&display=swap",
  },
  "pa-IN": {
    id: "hv-font-gurmukhi",
    href: "https://fonts.googleapis.com/css2?family=Noto+Sans+Gurmukhi:wght@400;500;600;700&display=swap",
  },
  "od-IN": {
    id: "hv-font-oriya",
    href: "https://fonts.googleapis.com/css2?family=Noto+Sans+Oriya:wght@400;500;600;700&display=swap",
  },
};

export function ensureScriptFontLoaded(lang: LanguageCode): void {
  if (typeof document === "undefined") return;
  const spec = SCRIPT_FONT_SHEETS[lang];
  if (!spec) return;
  if (document.getElementById(spec.id)) return;

  const link = document.createElement("link");
  link.id = spec.id;
  link.rel = "stylesheet";
  link.href = spec.href;
  document.head.appendChild(link);
}
