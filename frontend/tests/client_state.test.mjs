import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  ApiClientError,
  createIdempotencyKey,
  fetchDashboard,
  fetchVoiceCoach,
  formatClientError,
  submitVoiceAskText,
} from "../src/lib/api.ts";
import {
  claimAudioChannel,
  releaseAudioChannel,
  stopAllActiveAudio,
} from "../src/lib/audioPlayer.ts";
import {
  SYNTHETIC_RECEIPT_DATA,
  fetchSampleVoiceClip,
  getSyntheticReceiptPreviewBreakdown,
} from "../src/lib/demoAssets.ts";
import {
  computeLocalAffordability,
  computeSliderMax,
} from "../src/lib/affordability.ts";
import {
  DEFAULT_PREFERENCES,
  MASKED_AMOUNT,
  PREFERENCES_STORAGE_KEY,
  loadPreferences,
  maskCurrencyInText,
  maskMoney,
  normalizePreferences,
  sanitizeDisplayName,
  savePreferences,
} from "../src/lib/preferences.ts";
import { isPersonalModeRequested } from "../src/lib/session.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = path.resolve(__dirname, "../src");

function withMockBrowserEnv(search, fetchImpl, fn) {
  const prevWindow = globalThis.window;
  const prevFetch = globalThis.fetch;

  globalThis.window = {
    location: { search },
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  };
  globalThis.fetch = fetchImpl;

  return Promise.resolve()
    .then(fn)
    .finally(() => {
      if (prevWindow === undefined) {
        delete globalThis.window;
      } else {
        globalThis.window = prevWindow;
      }
      if (prevFetch === undefined) {
        delete globalThis.fetch;
      } else {
        globalThis.fetch = prevFetch;
      }
    });
}

test("Session mode helper defaults to anonymous cookie mode and only opts into personal via ?mode=personal", async () => {
  await withMockBrowserEnv("", async () => new Response("{}"), () => {
    assert.equal(isPersonalModeRequested(), false);
  });
  await withMockBrowserEnv("?session=demo_spoof", async () => new Response("{}"), () => {
    assert.equal(isPersonalModeRequested(), false);
  });
  await withMockBrowserEnv("?mode=personal", async () => new Response("{}"), () => {
    assert.equal(isPersonalModeRequested(), true);
  });
});

test("API client uses same-origin cookies, never sends spoofed X-Hisab-Session, and attaches idempotency keys", async () => {
  const captured = [];

  await withMockBrowserEnv(
    "",
    async (url, init) => {
      captured.push({ url, init });
      return new Response(
        JSON.stringify({
          monthly_budget: 25000,
          total_spent: 3000,
          remaining_budget: 22000,
          is_demo_session: true,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    },
    async () => {
      const dash = await fetchDashboard();
      assert.equal(dash.remaining_budget, 22000);
      assert.equal(captured[0].url, "/api/dashboard");
      assert.equal(captured[0].init.credentials, "same-origin");
      const hdrs = new Headers(captured[0].init.headers);
      assert.equal(hdrs.get("X-Hisab-Session"), null);
      assert.equal(hdrs.get("X-Hisab-Mode"), null);

      await submitVoiceAskText("How much on food?", "hi-IN");
      const askHdrs = new Headers(captured[1].init.headers);
      assert.ok(askHdrs.get("X-Idempotency-Key")?.startsWith("ask_"));
      assert.equal(askHdrs.get("X-Hisab-Session"), null);
    }
  );

  // Local personal opt-in sends X-Hisab-Mode: personal (enforced loopback-only on backend)
  const personalCaptured = [];
  await withMockBrowserEnv(
    "?mode=personal",
    async (_url, init) => {
      personalCaptured.push(new Headers(init.headers));
      return new Response(JSON.stringify({ remaining_budget: 1000 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    },
    async () => {
      await fetchDashboard();
      assert.equal(personalCaptured[0].get("X-Hisab-Mode"), "personal");
      assert.equal(personalCaptured[0].get("X-Hisab-Session"), null);
    }
  );

  const k1 = createIdempotencyKey("voice");
  const k2 = createIdempotencyKey("voice");
  assert.ok(k1.startsWith("voice_"));
  assert.notEqual(k1, k2);
});

test("API client translates structured errors, Retry-After hints, network failures, and malformed JSON safely", async () => {
  // 1. 429 RATE_LIMITED with Retry-After -> localized retry hint appended
  await withMockBrowserEnv(
    "",
    async () =>
      new Response(
        JSON.stringify({
          error: {
            code: "RATE_LIMITED",
            message: "Too many requests",
            retryable: true,
            retry_after_seconds: 15,
            correlation_id: "hv_rate01",
          },
        }),
        { status: 429, headers: { "Content-Type": "application/json" } }
      ),
    async () => {
      await assert.rejects(
        () => fetchDashboard(),
        (err) => {
          assert.ok(err instanceof ApiClientError);
          assert.equal(err.code, "RATE_LIMITED");
          assert.equal(err.retryable, true);
          assert.equal(err.retryAfterSeconds, 15);
          assert.equal(err.correlationId, "hv_rate01");
          const enMsg = formatClientError(err, "en-IN");
          const hiMsg = formatClientError(err, "hi-IN");
          assert.ok(enMsg.includes("15s"));
          assert.ok(hiMsg.includes("15"));
          return true;
        }
      );
    }
  );

  // 2. Non-JSON 403/401/413 error responses map safely to localized error codes
  for (const [status, expectedCode] of [
    [401, "SESSION_INVALID"],
    [403, "FORBIDDEN_ORIGIN"],
    [413, "PAYLOAD_TOO_LARGE"],
    [503, "SERVICE_NOT_CONFIGURED"],
  ]) {
    await withMockBrowserEnv(
      "",
      async () => new Response("<html>proxy error</html>", { status }),
      async () => {
        await assert.rejects(
          () => fetchDashboard(),
          (err) => err instanceof ApiClientError && err.code === expectedCode
        );
      }
    );
  }

  // 3. Network failure -> NETWORK_ERROR
  await withMockBrowserEnv(
    "",
    async () => {
      throw new TypeError("Failed to fetch");
    },
    async () => {
      await assert.rejects(
        () => fetchDashboard(),
        (err) => err instanceof ApiClientError && err.code === "NETWORK_ERROR" && err.retryable
      );
    }
  );

  // 4. Malformed 200 JSON body -> MALFORMED_AI_RESPONSE
  await withMockBrowserEnv(
    "",
    async () => new Response("{not-json", { status: 200 }),
    async () => {
      await assert.rejects(
        () => fetchDashboard(),
        (err) => err instanceof ApiClientError && err.code === "MALFORMED_AI_RESPONSE"
      );
    }
  );
});

test("Optional TTS audio degradation and single-speaker audio channel coordination", async () => {
  // Backend degrades Bulbul TTS gracefully -> frontend accepts text-only coach briefing cleanly
  await withMockBrowserEnv(
    "",
    async () =>
      new Response(
        JSON.stringify({
          language: "hi-IN",
          speaker: "aparna_hi_customer",
          english_text: "You spent ₹3,000 so far.",
          text: "आपने अब तक ₹3,000 खर्च किए हैं।",
          audio_base64: null,
          audio_available: false,
          audio_error_code: "TTS_UNAVAILABLE",
          mime_type: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      ),
    async () => {
      const coach = await fetchVoiceCoach("hi-IN");
      assert.equal(coach.audio_available, false);
      assert.equal(coach.audio_base64, null);
      assert.equal(coach.audio_error_code, "TTS_UNAVAILABLE");
      assert.ok(coach.text.length > 0);
    }
  );

  // Single-speaker coordinator guarantees Q&A and Voice Coach never speak simultaneously
  let heroStopped = 0;
  let coachStopped = 0;

  stopAllActiveAudio();
  claimAudioChannel("hero", () => {
    heroStopped += 1;
  });
  assert.equal(heroStopped, 0);

  // Claiming by coach must immediately stop hero
  claimAudioChannel("coach", () => {
    coachStopped += 1;
  });
  assert.equal(heroStopped, 1);
  assert.equal(coachStopped, 0);

  // Releasing wrong owner does not stop coach; stopAllActiveAudio stops coach once
  releaseAudioChannel("hero");
  stopAllActiveAudio();
  assert.equal(coachStopped, 1);
  stopAllActiveAudio();
  assert.equal(coachStopped, 1);
});

test("Synthetic judge demo receipt arithmetic and WAV asset validation", async () => {
  let itemSum = 0;
  for (const item of SYNTHETIC_RECEIPT_DATA.items) {
    assert.equal(item.qty * item.unitPrice, item.lineTotal);
    itemSum += item.lineTotal;
  }
  assert.equal(itemSum, SYNTHETIC_RECEIPT_DATA.subtotal);
  assert.equal(
    SYNTHETIC_RECEIPT_DATA.subtotal +
      SYNTHETIC_RECEIPT_DATA.cgst +
      SYNTHETIC_RECEIPT_DATA.sgst,
    SYNTHETIC_RECEIPT_DATA.grandTotal
  );

  // Miniature paper receipt breakdown must mathematically reconcile to the grand total
  const preview = getSyntheticReceiptPreviewBreakdown(2);
  assert.equal(preview.visibleItems.length, 2);
  assert.equal(preview.remainingCount, SYNTHETIC_RECEIPT_DATA.items.length - 2);
  const visibleSum = preview.visibleItems.reduce((acc, row) => acc + row.lineTotal, 0);
  assert.equal(visibleSum + preview.remainingSum, preview.subtotal);
  assert.equal(
    visibleSum + preview.remainingSum + preview.taxTotal,
    preview.grandTotal
  );
  assert.equal(preview.grandTotal, SYNTHETIC_RECEIPT_DATA.grandTotal);

  // Invalid or missing sample voice asset fails cleanly with DEMO_ASSET_UNAVAILABLE
  await withMockBrowserEnv(
    "",
    async () => new Response("not-a-wav", { status: 200 }),
    async () => {
      await assert.rejects(
        () => fetchSampleVoiceClip(),
        (err) => err instanceof ApiClientError && err.code === "DEMO_ASSET_UNAVAILABLE"
      );
    }
  );

  await withMockBrowserEnv(
    "",
    async () => new Response("", { status: 404 }),
    async () => {
      await assert.rejects(
        () => fetchSampleVoiceClip(),
        (err) => err instanceof ApiClientError && err.code === "DEMO_ASSET_UNAVAILABLE"
      );
    }
  );
});

test("Core accessibility and security contracts remain intact across UI components", () => {
  const appSrc = fs.readFileSync(path.join(SRC_ROOT, "App.tsx"), "utf8");
  const topBarSrc = fs.readFileSync(path.join(SRC_ROOT, "components", "TopBar.tsx"), "utf8");
  const heroSrc = fs.readFileSync(path.join(SRC_ROOT, "components", "HeroStage.tsx"), "utf8");
  const receiptSrc = fs.readFileSync(path.join(SRC_ROOT, "components", "ReceiptScanner.tsx"), "utf8");
  const impulseSrc = fs.readFileSync(path.join(SRC_ROOT, "components", "ImpulseOracle.tsx"), "utf8");

  // Reduced motion, skip link, honest backend-unavailable alert
  assert.ok(appSrc.includes('MotionConfig reducedMotion='));
  assert.ok(appSrc.includes('href="#main-content"'));
  assert.ok(appSrc.includes('role="alert"'));

  // APG listbox keyboard interactions in TopBar
  assert.ok(topBarSrc.includes('role="listbox"'));
  assert.ok(topBarSrc.includes('role="option"'));
  assert.ok(topBarSrc.includes('e.key === "Escape"'));
  assert.ok(topBarSrc.includes('e.key === "ArrowDown"'));
  assert.ok(topBarSrc.includes('e.key === "ArrowUp"'));

  // Accessible status announcements in core interactive modules
  assert.ok(heroSrc.includes('aria-live='));
  assert.ok(receiptSrc.includes('aria-live=') || receiptSrc.includes('role="status"'));
  assert.ok(impulseSrc.includes('aria-live=') || impulseSrc.includes('role="status"'));

  // Personalization dialog, 3D Gullak demand rendering, disposal & fallback contracts
  const panelSrc = fs.readFileSync(
    path.join(SRC_ROOT, "components", "PersonalizationPanel.tsx"),
    "utf8"
  );
  const gullak3dSrc = fs.readFileSync(
    path.join(SRC_ROOT, "components", "Gullak3DCanvas.tsx"),
    "utf8"
  );
  const gullakShowSrc = fs.readFileSync(
    path.join(SRC_ROOT, "components", "GullakShowcase.tsx"),
    "utf8"
  );
  assert.ok(panelSrc.includes('role="dialog"'));
  assert.ok(panelSrc.includes('aria-modal="true"'));
  assert.ok(panelSrc.includes('e.key === "Escape"'));
  assert.ok(gullak3dSrc.includes('frameloop="demand"'));
  assert.ok(gullak3dSrc.includes('.dispose()'));
  assert.ok(gullakShowSrc.includes('detectWebGLSupport'));
  assert.ok(gullakShowSrc.includes('WebGLErrorBoundary'));

  // No client-side session spoofing header anywhere in src/
  const allSrcFiles = [appSrc, topBarSrc, heroSrc, receiptSrc, impulseSrc, panelSrc];
  for (const text of allSrcFiles) {
    assert.equal(text.includes("X-Hisab-Session"), false);
  }
});

test("Personalization preferences store persists non-sensitive UI settings safely and masks privacy amounts", () => {
  const map = new Map();
  const mockStorage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, v),
  };

  assert.deepEqual(loadPreferences(mockStorage), DEFAULT_PREFERENCES);

  savePreferences(
    {
      gullakFinish: "brass",
      accentTheme: "ocean",
      displayName: "  Aarav\n\t ",
      privacyMode: true,
      reducedAnimation: true,
    },
    mockStorage
  );

  const loaded = loadPreferences(mockStorage);
  assert.equal(loaded.gullakFinish, "brass");
  assert.equal(loaded.accentTheme, "ocean");
  assert.equal(loaded.displayName, "Aarav");
  assert.equal(loaded.privacyMode, true);
  assert.equal(loaded.reducedAnimation, true);

  // Malformed or invalid values fall back cleanly to defaults
  mockStorage.setItem(
    PREFERENCES_STORAGE_KEY,
    JSON.stringify({ gullakFinish: "neon_plastic", accentTheme: "purple", privacyMode: "yes" })
  );
  assert.deepEqual(loadPreferences(mockStorage), DEFAULT_PREFERENCES);
  assert.equal(sanitizeDisplayName("A".repeat(50)).length, 28);
  assert.deepEqual(normalizePreferences(null), DEFAULT_PREFERENCES);

  // Privacy mode masking helper
  assert.equal(maskMoney("₹22,000", false), "₹22,000");
  assert.equal(maskMoney("₹22,000", true), MASKED_AMOUNT);

  // Embedded rupee spans inside notes, transcripts, and tooltips are masked across Arabic & Indic digits
  assert.equal(
    maskCurrencyInText("Paid ₹420 for vegetables at Zepto", false),
    "Paid ₹420 for vegetables at Zepto"
  );
  assert.equal(
    maskCurrencyInText("Paid ₹420.50 via UPI and Rs. 1,250 cash", true),
    `Paid ${MASKED_AMOUNT} via UPI and ${MASKED_AMOUNT} cash`
  );
  assert.equal(
    maskCurrencyInText("आपने इस महीने ₹१,२५० खर्च किए", true),
    `आपने इस महीने ${MASKED_AMOUNT} खर्च किए`
  );
  assert.equal(
    maskCurrencyInText("No amounts mentioned here", true),
    "No amounts mentioned here"
  );
});

test("Privacy Mode regression contracts hold across Hero, Oracle, Scanner, Coach, Ledger, and App", () => {
  const appSrc = fs.readFileSync(path.join(SRC_ROOT, "App.tsx"), "utf8");
  const heroSrc = fs.readFileSync(path.join(SRC_ROOT, "components", "HeroStage.tsx"), "utf8");
  const impulseSrc = fs.readFileSync(path.join(SRC_ROOT, "components", "ImpulseOracle.tsx"), "utf8");
  const receiptSrc = fs.readFileSync(path.join(SRC_ROOT, "components", "ReceiptScanner.tsx"), "utf8");
  const bentoSrc = fs.readFileSync(path.join(SRC_ROOT, "components", "BentoInsights.tsx"), "utf8");
  const gullakShowSrc = fs.readFileSync(path.join(SRC_ROOT, "components", "GullakShowcase.tsx"), "utf8");

  // Privacy shields + explicit Reveal / Hide controls for AI-generated financial explanations
  assert.ok(heroSrc.includes("privacyHiddenNote"));
  assert.ok(heroSrc.includes("privacyRevealOnce"));
  assert.ok(heroSrc.includes("privacyHideAgain"));
  assert.ok(heroSrc.includes("!privacyMode") && heroSrc.includes("playAnswerAudio"));
  assert.ok(heroSrc.includes("maskCurrencyInText"));

  assert.ok(impulseSrc.includes("privacyHiddenNote"));
  assert.ok(impulseSrc.includes("privacyRevealOnce"));
  assert.ok(impulseSrc.includes("privacyHideAgain"));
  assert.ok(impulseSrc.includes("aria-valuetext={privacyMode ? MASKED_AMOUNT"));

  assert.ok(bentoSrc.includes("privacyHiddenNote"));
  assert.ok(bentoSrc.includes("privacyRevealOnce"));
  assert.ok(bentoSrc.includes("privacyHideAgain"));
  assert.ok(bentoSrc.includes("!privacyMode") && bentoSrc.includes("attachAndPlayCoachAudio"));
  assert.ok(bentoSrc.includes("maskCurrencyInText"));

  // Receipt miniature uses reconciled preview helper and respects privacyMode
  assert.ok(receiptSrc.includes("getSyntheticReceiptPreviewBreakdown"));
  assert.ok(receiptSrc.includes("privacyExpenseSaved"));

  // App mutations emit generic privacy-safe toasts and dismiss pre-privacy toasts immediately
  assert.ok(appSrc.includes("privacyBudgetUpdated"));
  assert.ok(appSrc.includes("privacyExpenseUpdated"));
  assert.ok(appSrc.includes("toast.dismiss()"));

  // Gullak aria-label and pace tip respect privacyMode
  assert.ok(gullakShowSrc.includes("maskMoney"));
});

test("Local Affordability Simulator computes accurate before/after projections with zero API calls", () => {
  const calm = computeLocalAffordability(1000, 22000, 4);
  assert.equal(calm.remainingAfter, 21000);
  assert.equal(calm.dailyBefore, 5500);
  assert.equal(calm.dailyAfter, 5250);
  assert.equal(calm.exceedsRemaining, false);
  assert.equal(calm.band, "comfortable");

  const tight = computeLocalAffordability(8000, 22000, 4);
  assert.equal(tight.remainingAfter, 14000);
  assert.equal(tight.dailyAfter, 3500);
  assert.equal(tight.band, "tight");

  const over = computeLocalAffordability(25000, 22000, 4);
  assert.equal(over.remainingAfter, -3000);
  assert.equal(over.dailyAfter, 0);
  assert.equal(over.exceedsRemaining, true);
  assert.equal(over.band, "exceeds");

  const exhausted = computeLocalAffordability(500, 0, 4);
  assert.equal(exhausted.shareOfRemainingPct, null);
  assert.equal(exhausted.exceedsRemaining, true);
  assert.equal(exhausted.band, "exceeds");

  assert.equal(computeSliderMax(2000), 15000);
  assert.equal(computeSliderMax(22000), 26000);
  assert.equal(computeSliderMax(500000), 100000);
});
