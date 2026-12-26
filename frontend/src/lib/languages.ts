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

export const CATEGORY_COLORS: Record<string, string> = {
  "Food & Dining": "#00a87e",
  Groceries: "#4f55f1",
  Transport: "#ec7e00",
  Shopping: "#e61e49",
  "Bills & Utilities": "#0ea5e9",
  Entertainment: "#a855f7",
  Health: "#22c55e",
  Other: "#94a3b8",
};

export function formatINR(amount: number): string {
  const abs = Math.abs(amount);
  const formatted = new Intl.NumberFormat("en-IN", {
    maximumFractionDigits: abs % 1 === 0 ? 0 : 2,
  }).format(abs);
  return `${amount < 0 ? "-" : ""}₹${formatted}`;
}

/**
 * Formats ISO date strings (YYYY-MM-DD) as "Today", "Yesterday", or crisp "23 Dec".
 */
export function formatRelativeDate(
  isoDate: string,
  labels: { today: string; yesterday: string } = {
    today: "Today",
    yesterday: "Yesterday",
  }
): string {
  const parts = isoDate.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDate;

  const target = new Date(parts[0], parts[1] - 1, parts[2]);
  const now = new Date();
  const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.round(
    (todayMidnight.getTime() - target.getTime()) / (1000 * 60 * 60 * 24)
  );

  if (diffDays === 0) return labels.today;
  if (diffDays === 1) return labels.yesterday;
  if (diffDays > 1 && diffDays < 7) {
    return `${diffDays}d ago`;
  }
  return target.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}
