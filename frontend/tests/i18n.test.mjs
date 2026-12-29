import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { UI_COPY, localizeDemoNote } from "../src/lib/i18n.ts";
import { getLocalizedErrorMessage } from "../src/lib/errorMessages.ts";
import {
  CATEGORIES,
  LANGUAGES,
  formatINR,
  formatRelativeDate,
  normalizeLocalizedDigits,
  parseLocalizedNumber,
} from "../src/lib/languages.ts";
import {
  DEFAULT_LANGUAGE,
  LANGUAGE_STORAGE_KEY,
  SUPPORTED_LANGUAGE_CODES,
  loadPersistedLanguage,
  persistLanguage,
} from "../src/lib/locale.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const I18N_SOURCE = fs.readFileSync(
  path.resolve(__dirname, "../src/lib/i18n.ts"),
  "utf8"
);

const ALL_LOCALES = [
  "en-IN",
  "hi-IN",
  "te-IN",
  "ta-IN",
  "kn-IN",
  "ml-IN",
  "bn-IN",
  "gu-IN",
  "mr-IN",
  "pa-IN",
  "od-IN",
];

const ALL_ERROR_CODES = [
  "NETWORK_ERROR",
  "REQUEST_TIMEOUT",
  "RATE_LIMITED",
  "AUTH_ERROR",
  "QUOTA_EXCEEDED",
  "SERVICE_NOT_CONFIGURED",
  "UPSTREAM_TIMEOUT",
  "UPSTREAM_UNAVAILABLE",
  "MALFORMED_AI_RESPONSE",
  "AUDIO_EMPTY",
  "AUDIO_TOO_LARGE",
  "AUDIO_UNSUPPORTED_FORMAT",
  "AUDIO_TOO_LONG",
  "SPEECH_NOT_DETECTED",
  "MIC_DENIED",
  "MIC_UNSUPPORTED",
  "RECEIPT_EMPTY",
  "RECEIPT_TOO_LARGE",
  "RECEIPT_UNSUPPORTED_FORMAT",
  "RECEIPT_CORRUPT_FILE",
  "RECEIPT_ENCRYPTED_PDF",
  "RECEIPT_TOO_MANY_PAGES",
  "RECEIPT_UNREADABLE",
  "RECEIPT_JOB_FAILED",
  "RECEIPT_JOB_TIMEOUT",
  "POTENTIAL_DUPLICATE_RECEIPT",
  "AMBIGUOUS_UTTERANCE",
  "HYPOTHETICAL_EXPENSE",
  "UNCERTAIN_EXPENSE",
  "DUPLICATE_REQUEST",
  "INVALID_INPUT",
  "NOT_FOUND",
  "TTS_UNAVAILABLE",
  "DEMO_RESET_FORBIDDEN",
  "DEMO_ASSET_UNAVAILABLE",
  "SESSION_INVALID",
  "FORBIDDEN_ORIGIN",
  "PAYLOAD_TOO_LARGE",
  "UNKNOWN",
];

const PIPELINE_ACTION_KEYS = [
  "speech_recognized",
  "intent_classified",
  "expense_extracted",
  "purchase_evaluated",
  "purchase_reasoned",
  "answer_generated",
  "briefing_generated",
  "receipt_digitized",
  "receipt_extracted",
  "text_translated",
  "audio_generated",
  "query_interpreted",
  "correction_parsed",
];

const RECEIPT_WARNING_KEYS = [
  "PARTIAL_OCR_RESULT",
  "LOW_EXTRACTION_CONFIDENCE",
  "MISSING_MERCHANT",
  "MISSING_DATE",
  "PREVIOUS_MONTH_RECEIPT",
  "NON_INR_CURRENCY",
  "LINE_ITEM_MATH_MISMATCH",
  "SUBTOTAL_ITEMS_MISMATCH",
  "MISSING_GRAND_TOTAL",
  "TOTAL_MISMATCH",
  "POTENTIAL_DUPLICATE",
];

const INDIC_BLOCKS = {
  Devanagari: [0x0900, 0x097f],
  Bengali: [0x0980, 0x09ff],
  Gurmukhi: [0x0a00, 0x0a7f],
  Gujarati: [0x0a80, 0x0aff],
  Oriya: [0x0b00, 0x0b7f],
  Tamil: [0x0b80, 0x0bff],
  Telugu: [0x0c00, 0x0c7f],
  Kannada: [0x0c80, 0x0cff],
  Malayalam: [0x0d00, 0x0d7f],
};

const EXPECTED_SCRIPT = {
  "en-IN": null,
  "hi-IN": "Devanagari",
  "mr-IN": "Devanagari",
  "te-IN": "Telugu",
  "ta-IN": "Tamil",
  "kn-IN": "Kannada",
  "ml-IN": "Malayalam",
  "bn-IN": "Bengali",
  "gu-IN": "Gujarati",
  "pa-IN": "Gurmukhi",
  "od-IN": "Oriya",
};

// Shared Indic punctuation (danda U+0964 / double danda U+0965) used across Devanagari, Bengali, Gurmukhi & Odia
const SHARED_INDIC_PUNCT = new Set([0x0964, 0x0965]);

// Explicit allowlist of acceptable Latin brand names, acronyms & technical terms in regional copy
const ALLOWED_LATIN_TOKENS = new Set([
  "hisabvoice",
  "sarvam",
  "ai",
  "api",
  "airpods",
  "upi",
  "png",
  "jpg",
  "webp",
  "pdf",
  "wav",
  "mp3",
  "webm",
  "ogg",
  "m4a",
  "mb",
  "mtr",
  "autopay",
]);

function detectIndicScripts(text) {
  const found = new Set();
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (SHARED_INDIC_PUNCT.has(cp)) continue;
    for (const [name, [lo, hi]] of Object.entries(INDIC_BLOCKS)) {
      if (cp >= lo && cp <= hi) {
        found.add(name);
      }
    }
  }
  return [...found];
}

function invokeCopyFn(key, fn, copy) {
  switch (key) {
    case "dailyAllowance":
      return fn("₹4,400", 5);
    case "dailyAllowanceToday":
      return fn("₹4,400");
    case "overBudgetBy":
      return fn("₹500");
    case "usedSuffix":
      return fn(24);
    case "resetsOn":
      return fn(1, 0);
    case "avgPerTxn":
      return fn("₹600");
    case "categoriesCount":
      return fn(5);
    case "viewAll":
      return fn(12);
    case "deleteEntryAria":
    case "editEntryAria":
      return fn("MTR");
    case "daysAgo":
      return fn(3);
    case "gullakFullPct":
    case "gullakAria":
      return fn(88);
    case "paceProjectedLeft":
      return fn(copy.monthsFull[11], "₹21,500");
    case "paceProjectedZero":
      return fn(copy.monthsFull[11]);
    case "loadMore":
      return fn(15);
    case "speechLockedTo":
    case "generatedInLanguage":
      return fn(copy.showOriginal);
    case "recordingCountdown":
      return fn(18);
    case "sarvamStepsCount":
      return fn(3);
    case "newDailyPaceAfter":
      return fn("₹3,500");
    case "receiptItemsCount":
      return fn(8);
    case "showAllItems":
      return fn(12);
    case "evidenceExpenses":
      return fn(4, copy.periodLabels.this_month);
    case "evidenceCompare":
      return fn(5, 3);
    case "dailyPaceChange":
      return fn("₹5,500", "₹4,200");
    case "equivalentSafeDays":
      return fn("1.8");
    case "retryAfterHint":
      return fn(12);
    case "greetingWithName":
      return fn(copy.showOriginal);
    case "receiptMoreItems":
      return fn(2);
    default:
      throw new Error(`Unhandled UICopy function key in test: ${key}`);
  }
}

test("Zero ...EN spread inheritance and zero unused UI_COPY keys remain in i18n.ts", () => {
  assert.equal(
    /\.\.\.EN\b/.test(I18N_SOURCE),
    false,
    "i18n.ts must not use ...EN spreads to silently inherit English"
  );

  const srcDir = path.resolve(__dirname, "../src");
  const corpusParts = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (
        entry.name !== "i18n.ts" &&
        entry.name !== "i18nPhase10.ts" &&
        (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx"))
      ) {
        corpusParts.push(fs.readFileSync(full, "utf8"));
      }
    }
  }
  walk(srcDir);
  const corpus = corpusParts.join("\n");
  const unusedKeys = Object.keys(UI_COPY["en-IN"]).filter(
    (key) => !new RegExp(`\\b${key}\\b`).test(corpus)
  );
  assert.deepEqual(unusedKeys, [], `Unused UI_COPY keys found: ${unusedKeys.join(", ")}`);
});

test("All 11 locales have 100% UI_COPY key coverage, all 8 categories, verdicts, and pipelineActions", () => {
  assert.deepEqual([...SUPPORTED_LANGUAGE_CODES].sort(), [...ALL_LOCALES].sort());
  assert.equal(LANGUAGES.length, 11);

  const en = UI_COPY["en-IN"];
  const enKeys = Object.keys(en);
  const matrixRows = [];

  for (const code of ALL_LOCALES) {
    const copy = UI_COPY[code];
    assert.ok(copy, `Missing UI_COPY entry for ${code}`);

    let stringCount = 0;
    let fnCount = 0;

    for (const key of enKeys) {
      assert.ok(key in copy, `${code} is missing key '${key}'`);
      const enVal = en[key];
      const val = copy[key];
      assert.equal(
        typeof val,
        typeof enVal,
        `${code}.${key} type mismatch (expected ${typeof enVal})`
      );

      if (typeof val === "string") {
        assert.ok(val.trim().length > 0, `${code}.${key} is empty`);
        stringCount++;
      } else if (typeof val === "function") {
        const rendered = invokeCopyFn(key, val, copy);
        assert.equal(typeof rendered, "string");
        assert.ok(rendered.trim().length > 0, `${code}.${key}() returned empty`);
        assert.equal(rendered.includes("undefined"), false, `${code}.${key}() contained undefined`);
        assert.equal(rendered.includes("NaN"), false, `${code}.${key}() contained NaN`);
        fnCount++;
      }
    }

    // All 8 canonical categories
    for (const cat of CATEGORIES) {
      assert.ok(
        typeof copy.categories[cat] === "string" && copy.categories[cat].trim().length > 0,
        `${code}.categories['${cat}'] missing or empty`
      );
      if (code !== "en-IN") {
        assert.notEqual(
          copy.categories[cat],
          en.categories[cat],
          `${code}.categories['${cat}'] leaked English`
        );
      }
    }

    // All 3 verdicts
    for (const v of ["BUY", "WAIT", "SKIP"]) {
      assert.ok(copy.verdicts[v]?.trim().length > 0, `${code}.verdicts.${v} missing`);
      if (code !== "en-IN") {
        assert.notEqual(copy.verdicts[v], en.verdicts[v], `${code}.verdicts.${v} leaked English`);
      }
    }

    // All 11 pipeline actions
    for (const act of PIPELINE_ACTION_KEYS) {
      assert.ok(copy.pipelineActions[act]?.trim().length > 0, `${code}.pipelineActions.${act} missing`);
      if (code !== "en-IN") {
        assert.notEqual(
          copy.pipelineActions[act],
          en.pipelineActions[act],
          `${code}.pipelineActions.${act} leaked English`
        );
      }
    }

    // All 11 receipt reconciliation warning codes
    for (const warnKey of RECEIPT_WARNING_KEYS) {
      assert.ok(
        copy.receiptWarnings[warnKey]?.trim().length > 0,
        `${code}.receiptWarnings.${warnKey} missing`
      );
      if (code !== "en-IN") {
        assert.notEqual(
          copy.receiptWarnings[warnKey],
          en.receiptWarnings[warnKey],
          `${code}.receiptWarnings.${warnKey} leaked English`
        );
      }
    }

    // Months arrays (12 entries each)
    assert.equal(copy.monthsShort.length, 12, `${code}.monthsShort must have 12 months`);
    assert.equal(copy.monthsFull.length, 12, `${code}.monthsFull must have 12 months`);

    matrixRows.push({
      locale: code,
      keys: `${enKeys.length}/${enKeys.length}`,
      strings: stringCount,
      fns: fnCount,
      categories: `${Object.keys(copy.categories).length}/8`,
      errors: `${ALL_ERROR_CODES.length}/${ALL_ERROR_CODES.length}`,
    });
  }

  console.log("\n=== 11-LANGUAGE COVERAGE MATRIX ===");
  console.table(matrixRows);
});

test("Zero accidental mixed Indic scripts and zero unallowlisted English fallback leaks across all 11 locales", () => {
  const en = UI_COPY["en-IN"];

  for (const code of ALL_LOCALES) {
    const copy = UI_COPY[code];
    const expectedScript = EXPECTED_SCRIPT[code];

    const allStrings = [];
    for (const [key, val] of Object.entries(copy)) {
      if (typeof val === "string") {
        allStrings.push([`UI_COPY.${key}`, val]);
        if (code !== "en-IN") {
          assert.notEqual(val, en[key], `English fallback leak at ${code}.${key}: "${val}"`);
        }
      } else if (typeof val === "function") {
        const rendered = invokeCopyFn(key, val, copy);
        allStrings.push([`UI_COPY.${key}()`, rendered]);
        if (code !== "en-IN") {
          const enRendered = invokeCopyFn(key, en[key], en);
          assert.notEqual(
            rendered,
            enRendered,
            `English fallback leak at ${code}.${key}(): "${rendered}"`
          );
        }
      } else if (Array.isArray(val)) {
        val.forEach((entry, i) => allStrings.push([`UI_COPY.${key}[${i}]`, entry]));
      } else if (val && typeof val === "object") {
        for (const [subKey, subVal] of Object.entries(val)) {
          allStrings.push([`UI_COPY.${key}.${subKey}`, subVal]);
        }
      }
    }

    // Error messages (all 31 codes)
    for (const errCode of ALL_ERROR_CODES) {
      const msg = getLocalizedErrorMessage(errCode, code);
      assert.ok(msg && msg.trim().length > 0, `Empty error ${code}.${errCode}`);
      allStrings.push([`ERROR.${errCode}`, msg]);
      if (code !== "en-IN") {
        const enMsg = getLocalizedErrorMessage(errCode, "en-IN");
        assert.notEqual(msg, enMsg, `English error fallback leak at ${code}.${errCode}`);
      }
    }

    // Demo notes & sample prompt
    const langMeta = LANGUAGES.find((l) => l.code === code);
    assert.ok(langMeta);
    allStrings.push(["LANGUAGES.samplePrompt", langMeta.samplePrompt]);
    allStrings.push(["DEMO.swiggy", localizeDemoNote("Swiggy · Meghana Foods", "UPI · Chicken biryani", code)]);
    allStrings.push(["DEMO.blinkit", localizeDemoNote("Blinkit · Home Essentials", "UPI · Steel bottle & desk lamp", code)]);

    for (const [label, text] of allStrings) {
      const scripts = detectIndicScripts(text);
      if (expectedScript === null) {
        assert.equal(
          scripts.length,
          0,
          `Unexpected Indic script ${scripts.join(",")} in en-IN ${label}: "${text}"`
        );
      } else {
        for (const sc of scripts) {
          assert.equal(
            sc,
            expectedScript,
            `Mixed Indic script in ${code} ${label}: found ${sc}, expected ${expectedScript} ("${text}")`
          );
        }
        // Check for unexpected Latin words outside allowlist
        const latinWords = text.match(/[A-Za-z][A-Za-z0-9]{1,}/g) ?? [];
        for (const word of latinWords) {
          assert.ok(
            ALLOWED_LATIN_TOKENS.has(word.toLowerCase()),
            `Unexpected Latin token "${word}" in ${code} ${label}: "${text}"`
          );
        }
      }
    }
  }
});

test("Confirmed Phase 4 regional fixes (Kannada September, Telugu sumaru, refined Hindi)", () => {
  // Kannada September uses pure Kannada characters (zero Telugu codepoints)
  assert.equal(UI_COPY["kn-IN"].monthsShort[8], "ಸೆಪ್ಟೆಂ");
  assert.deepEqual(detectIndicScripts(UI_COPY["kn-IN"].monthsShort[8]), ["Kannada"]);

  // Telugu paceProjectedLeft uses pure Telugu 'సుమారు'
  const tePace = UI_COPY["te-IN"].paceProjectedLeft("డిసెంబర్", "₹21,500");
  assert.ok(tePace.includes("సుమారు"), `Expected సుమారు in "${tePace}"`);
  assert.deepEqual(detectIndicScripts(tePace), ["Telugu"]);

  // Hindi phrasing improvements
  const hi = UI_COPY["hi-IN"];
  assert.equal(hi.watchPace, "खर्च की रफ़्तार पर ध्यान दें");
  assert.equal(hi.lowHeadroom, "बजट कम बचा है");
  assert.equal(hi.refresh, "नया सारांश");
  assert.equal(hi.byCategory, "श्रेणी के अनुसार");
  assert.equal(hi.briefMe, "खर्च का सारांश सुनें");
  assert.equal(hi.topCategoryLabel, "सबसे ज़्यादा खर्च वाली श्रेणी");
  assert.equal(hi.savedStatus, "खर्च दर्ज हुआ");

  // Accurate Phase 8 privacy disclosures across all 11 locales (no misleading 'Private local ledger')
  for (const code of ALL_LOCALES) {
    const copy = UI_COPY[code];
    assert.equal(
      copy.footerRight.toLowerCase().includes("private local"),
      false,
      `${code}.footerRight must not make misleading 'Private local' claim`
    );
    assert.ok(
      copy.footerPrivacyNotice.includes("Sarvam AI"),
      `${code}.footerPrivacyNotice must disclose Sarvam AI processing`
    );
  }
});

test("Formatting: Indian currency grouping, decimals, negatives, native Indic digits & historical years", () => {
  assert.equal(formatINR(22000), "₹22,000");
  assert.equal(formatINR(125000), "₹1,25,000");
  assert.equal(formatINR(180.5), "₹180.50");
  assert.equal(formatINR(-51), "-₹51");
  assert.equal(formatINR(-51.25), "-₹51.25");

  // Native-script digit normalization across all Indic numeral blocks
  const digitSamples = [
    ["४२०.५०", 420.5], // Devanagari
    ["৪২০.৫০", 420.5], // Bengali
    ["੪੨੦", 420], // Gurmukhi
    ["૪૨૦.૨૫", 420.25], // Gujarati
    ["୪୨୦", 420], // Odia
    ["௪௨௦", 420], // Tamil
    ["౪౨౦.౭౫", 420.75], // Telugu
    ["೪೨೦", 420], // Kannada
    ["൪൨൦", 420], // Malayalam
    ["₹1,250.50", 1250.5],
  ];
  for (const [raw, expected] of digitSamples) {
    assert.equal(parseLocalizedNumber(raw), expected, `Failed parsing ${raw}`);
  }
  assert.equal(normalizeLocalizedDigits("४२,०००"), "42,000");
  assert.ok(Number.isNaN(parseLocalizedNumber("abc")));
  assert.ok(Number.isNaN(parseLocalizedNumber("")));

  // Relative dates & historical year display
  const en = UI_COPY["en-IN"];
  const hi = UI_COPY["hi-IN"];
  assert.equal(formatRelativeDate("2026-12-28", en, "2026-12-28"), "Today");
  assert.equal(formatRelativeDate("2026-12-27", hi, "2026-12-28"), "कल");
  assert.equal(formatRelativeDate("2026-12-10", en, "2026-12-28"), "10 Dec");
  assert.equal(formatRelativeDate("2025-12-10", en, "2026-12-28"), "10 Dec 2025");
  assert.equal(formatRelativeDate("2025-11-15", hi, "2026-12-28"), "15 नवंबर 2025");
});

test("Language persistence safely restores valid locales and falls back to hi-IN on invalid data", () => {
  const map = new Map();
  const mockStorage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, v),
  };

  assert.equal(loadPersistedLanguage(mockStorage), DEFAULT_LANGUAGE);

  for (const code of ALL_LOCALES) {
    persistLanguage(code, mockStorage);
    assert.equal(mockStorage.getItem(LANGUAGE_STORAGE_KEY), code);
    assert.equal(loadPersistedLanguage(mockStorage), code);
  }

  mockStorage.setItem(LANGUAGE_STORAGE_KEY, "xx-INVALID");
  assert.equal(loadPersistedLanguage(mockStorage), DEFAULT_LANGUAGE);
});
