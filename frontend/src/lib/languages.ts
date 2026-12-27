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

export function formatINR(amount: number): string {
  const abs = Math.abs(amount);
  const formatted = new Intl.NumberFormat("en-IN", {
    maximumFractionDigits: abs % 1 === 0 ? 0 : 2,
  }).format(abs);
  return `${amount < 0 ? "-" : ""}₹${formatted}`;
}

/**
 * Formats ISO dates (YYYY-MM-DD) using fully localized Today / Yesterday / N days ago / short month.
 */
export function formatRelativeDate(isoDate: string, copy: UICopy): string {
  const parts = isoDate.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDate;

  const target = new Date(parts[0], parts[1] - 1, parts[2]);
  const now = new Date();
  const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.round(
    (todayMidnight.getTime() - target.getTime()) / (1000 * 60 * 60 * 24)
  );

  if (diffDays === 0) return copy.today;
  if (diffDays === 1) return copy.yesterday;
  if (diffDays > 1 && diffDays < 7) {
    return copy.daysAgo(diffDays);
  }
  const monthName = copy.monthsShort[target.getMonth()] ?? "";
  return `${target.getDate()} ${monthName}`;
}
