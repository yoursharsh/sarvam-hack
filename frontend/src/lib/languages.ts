import type { UICopy } from "./i18n";
import type { ResolvedTheme } from "./theme";
import type { LanguageOption } from "./types";

export const CATEGORIES = [
  "Food & Dining",
  "Groceries",
  "Transport",
  "Shopping",
  "Bills & Utilities",
  "Entertainment",
  "Health",
  "Other",
] as const;

export const LANGUAGES: LanguageOption[] = [
  {
    code: "hi-IN",
    native: "हिन्दी",
    english: "Hindi",
    samplePrompt: "“आज ज़ेप्टो पर सब्ज़ी के लिए 420 रुपये दिए”",
  },
  {
    code: "en-IN",
    native: "English",
    english: "English",
    samplePrompt: "“Paid 260 rupees for filter coffee and dosa at MTR”",
  },
  {
    code: "te-IN",
    native: "తెలుగు",
    english: "Telugu",
    samplePrompt: "“ఆటోకి 150 రూపాయలు ఇచ్చాను”",
  },
  {
    code: "ta-IN",
    native: "தமிழ்",
    english: "Tamil",
    samplePrompt: "“இன்று காபிக்கு 120 ரூபாய் செலவானது”",
  },
  {
    code: "kn-IN",
    native: "ಕನ್ನಡ",
    english: "Kannada",
    samplePrompt: "“ಸ್ವಿಗ್ಗಿಯಲ್ಲಿ ಊಟಕ್ಕೆ 350 ರೂಪಾಯಿ ಕೊಟ್ಟೆ”",
  },
  {
    code: "ml-IN",
    native: "മലയാളം",
    english: "Malayalam",
    samplePrompt: "“ചായക്കും പലഹാരത്തിനും 180 രൂപ ചെലവായി”",
  },
  {
    code: "bn-IN",
    native: "বাংলা",
    english: "Bengali",
    samplePrompt: "“আজ বাজারে ৩২০ টাকা খরচ হলো”",
  },
  {
    code: "gu-IN",
    native: "ગુજરાતી",
    english: "Gujarati",
    samplePrompt: "“આજે નાસ્તા માટે 250 રૂપિયા આપ્યા”",
  },
  {
    code: "mr-IN",
    native: "मराठी",
    english: "Marathi",
    samplePrompt: "“आज रिक्षासाठी 140 रुपये दिले”",
  },
  {
    code: "pa-IN",
    native: "ਪੰਜਾਬੀ",
    english: "Punjabi",
    samplePrompt: "“ਅੱਜ ਕਰਿਆਨੇ ਤੇ 650 ਰੁਪਏ ਖਰਚ ਕੀਤੇ”",
  },
  {
    code: "od-IN",
    native: "ଓଡ଼ିଆ",
    english: "Odia",
    samplePrompt: "“ଆଜି ଚା ଏବଂ ଜଳଖିଆ ପାଇଁ 160 ଟଙ୍କା ଦେଲି”",
  },
];

// Clearly distinct Spend Mix colors — zero duplicate greens across Food & Dining vs Bills & Utilities
const LIGHT_CATEGORY_COLORS: Record<string, string> = {
  "Food & Dining": "#1F5E4B", // Deep Forest Sage
  Groceries: "#B8860B", // Burnished Ochre
  Shopping: "#C85A32", // Warm Terracotta
  "Bills & Utilities": "#3B6B9B", // Mineral Slate Blue
  Transport: "#7C4D8F", // Deep Plum
  Entertainment: "#A65E2E", // Warm Copper
  Health: "#0F766E", // Deep Teal
  Other: "#78716C", // Warm Stone
};

const DARK_CATEGORY_COLORS: Record<string, string> = {
  "Food & Dining": "#52B788", // Luminous Sage
  Groceries: "#E5A93C", // Warm Amber-Gold
  Shopping: "#E06D53", // Terracotta Coral
  "Bills & Utilities": "#6C91BF", // Slate Blue
  Transport: "#A78BFA", // Soft Plum
  Entertainment: "#D98A54", // Warm Copper
  Health: "#45B5AA", // Seafoam
  Other: "#B0A89E", // Warm Sand
};

export function getCategoryColor(category: string, theme: ResolvedTheme): string {
  const map = theme === "dark" ? DARK_CATEGORY_COLORS : LIGHT_CATEGORY_COLORS;
  return map[category] ?? map.Other;
}

// Unicode zero codepoints for all supported Indic numeral scripts + fullwidth digits
const LOCALIZED_DIGIT_ZERO_STARTS = [
  0x0966, // Devanagari (Hindi / Marathi) ०-९
  0x09e6, // Bengali ০-৯
  0x0a66, // Gurmukhi (Punjabi) ੦-੯
  0x0ae6, // Gujarati ૦-૯
  0x0b66, // Odia ୦-୯
  0x0be6, // Tamil ௦-௯
  0x0c66, // Telugu ౦-౯
  0x0ce6, // Kannada ೦-೯
  0x0d66, // Malayalam ൦-൯
  0xff10, // Fullwidth ０-９
];

/**
 * Converts native Indic script digits (e.g. "४२०.५०", "৪২০", "౪౨౦") into ASCII digits
 * while preserving decimal point and minus sign.
 */
export function normalizeLocalizedDigits(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    let converted: string | null = null;
    for (const start of LOCALIZED_DIGIT_ZERO_STARTS) {
      if (code >= start && code <= start + 9) {
        converted = String(code - start);
        break;
      }
    }
    out += converted ?? raw[i];
  }
  return out;
}

/**
 * Parses user-typed monetary values supporting Indic script digits, rupee symbols, commas,
 * and decimal rupee amounts. Returns NaN for malformed or non-numeric strings.
 */
export function parseLocalizedNumber(raw: string): number {
  const ascii = normalizeLocalizedDigits(raw)
    .replace(/[₹,\s]/g, "")
    .trim();
  if (!ascii || !/^-?(?:\d+\.?\d*|\.\d+)$/.test(ascii)) {
    return Number.NaN;
  }
  const value = Number(ascii);
  return Number.isFinite(value) ? value : Number.NaN;
}

export function formatINR(amount: number): string {
  if (!Number.isFinite(amount)) return "₹0";
  const rounded = Math.round(amount * 100) / 100;
  const isNegative = rounded < 0;
  const abs = Math.abs(rounded);
  const hasDecimals = Math.abs(abs - Math.round(abs)) > 0.001;
  const formatted = new Intl.NumberFormat("en-IN", {
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(abs);
  return `${isNegative ? "-" : ""}₹${formatted}`;
}

/**
 * Formats ISO dates (YYYY-MM-DD) using fully localized Today / Yesterday / N days ago / short month,
 * anchored to the backend's Asia/Kolkata today date when provided.
 * Includes the 4-digit year whenever the transaction belongs to a different calendar year.
 */
export function formatRelativeDate(
  isoDate: string,
  copy: UICopy,
  referenceTodayIso?: string
): string {
  const parts = isoDate.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDate;

  const target = new Date(parts[0], parts[1] - 1, parts[2]);
  let todayMidnight: Date;
  if (referenceTodayIso) {
    const r = referenceTodayIso.split("-").map(Number);
    todayMidnight =
      r.length === 3 && !r.some(Number.isNaN)
        ? new Date(r[0], r[1] - 1, r[2])
        : new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
  } else {
    const now = new Date();
    todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }

  const diffDays = Math.round(
    (todayMidnight.getTime() - target.getTime()) / (1000 * 60 * 60 * 24)
  );

  if (diffDays === 0) return copy.today;
  if (diffDays === 1) return copy.yesterday;
  if (diffDays > 1 && diffDays < 7) {
    return copy.daysAgo(diffDays);
  }
  const monthName = copy.monthsShort[target.getMonth()] ?? "";
  if (target.getFullYear() !== todayMidnight.getFullYear()) {
    return `${target.getDate()} ${monthName} ${target.getFullYear()}`;
  }
  return `${target.getDate()} ${monthName}`;
}
