import { useEffect, useRef } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  Check,
  EyeOff,
  Monitor,
  Moon,
  RotateCcw,
  Sparkles,
  Sun,
  X,
} from "lucide-react";
import { UI_COPY } from "../lib/i18n";
import {
  ACCENT_SWATCHES,
  ACCENT_THEMES,
  FINISH_SWATCHES,
  GULLAK_FINISHES,
  sanitizeDisplayName,
  type AccentTheme,
  type GullakFinish,
  type UserPreferences,
} from "../lib/preferences";
import type { AppearanceMode, ResolvedTheme } from "../lib/theme";
import type { LanguageCode } from "../lib/types";

interface PersonalizationPanelProps {
  open: boolean;
  onClose: () => void;
  language: LanguageCode;
  theme: ResolvedTheme;
  appearance: AppearanceMode;
  onAppearanceChange: (mode: AppearanceMode) => void;
  prefs: UserPreferences;
  onUpdatePrefs: (patch: Partial<UserPreferences>) => void;
  onResetAppearance: () => void;
  isDemoSession?: boolean;
  resettingDemo?: boolean;
  onResetDemo?: () => void;
}

const SHEET_SPRING = { type: "spring" as const, bounce: 0, duration: 0.28 };

export function PersonalizationPanel({
  open,
  onClose,
  language,
  theme,
  appearance,
  onAppearanceChange,
  prefs,
  onUpdatePrefs,
  onResetAppearance,
  isDemoSession = false,
  resettingDemo = false,
  onResetDemo,
}: PersonalizationPanelProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const prefersReduced = Boolean(useReducedMotion());
  const copy = UI_COPY[language] ?? UI_COPY["en-IN"];

  useEffect(() => {
    if (!open) return;
    const raf = requestAnimationFrame(() => {
      closeBtnRef.current?.focus();
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === "Tab" && panelRef.current) {
        const focusables = Array.from(
          panelRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-end sm:items-stretch">
          {/* Calm Scrim */}
          <motion.div
            key="personalize-scrim"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: prefersReduced ? 0 : 0.18 }}
            onClick={onClose}
            aria-hidden="true"
            className="fixed inset-0 bg-black/45 backdrop-blur-[2px]"
          />

          {/* Desktop Side Panel / Mobile Bottom Sheet — Compact Ergonomic Fit for 720px–1080px */}
          <motion.div
            ref={panelRef}
            key="personalize-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="personalize-dialog-title"
            initial={prefersReduced ? { opacity: 0 } : { opacity: 0, x: 24, y: 12 }}
            animate={{ opacity: 1, x: 0, y: 0 }}
            exit={
              prefersReduced
                ? { opacity: 0 }
                : { opacity: 0, x: 24, y: 10, transition: { duration: 0.16 } }
            }
            transition={prefersReduced ? { duration: 0.14 } : SHEET_SPRING}
            style={{ boxShadow: "var(--shadow-popover)" }}
            className="glass-surface relative z-10 flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-[22px] border border-[var(--border-strong)] bg-[var(--bg-glass-strong)] backdrop-blur-2xl sm:m-3.5 sm:max-h-[calc(100dvh-1.75rem)] sm:w-[404px] sm:rounded-[20px]"
          >
            {/* Mobile Sheet Handle */}
            <div className="flex justify-center pt-2 sm:hidden" aria-hidden="true">
              <span className="h-1 w-9 rounded-full bg-[var(--border-strong)]" />
            </div>

            {/* Sticky Header */}
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-3">
              <div className="min-w-0">
                <h2
                  id="personalize-dialog-title"
                  className="font-editorial text-[20px] font-medium tracking-[-0.02em] text-[var(--text-primary)]"
                >
                  {copy.personalizeTitle}
                </h2>
                <p className="text-[12.5px] leading-[1.4] text-[var(--text-tertiary)]">
                  {copy.personalizeSubtitle}
                </p>
              </div>
              <button
                ref={closeBtnRef}
                type="button"
                onClick={onClose}
                aria-label={copy.dismiss}
                className="pressable flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" strokeWidth={2} />
              </button>
            </div>

            {/* Scrollable Body with Overscroll Containment & Subtle Bottom Scroll Cue */}
            <div className="relative flex-1 space-y-4 overflow-y-auto px-5 py-3.5 [overscroll-behavior:contain]">
              {/* 1. Gullak Finishes (Compact 2-Col Material Swatches — Zero Truncation) */}
              <fieldset>
                <legend className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                  {copy.gullakFinishLabel}
                </legend>
                <div className="mt-1.5 grid grid-cols-1 gap-1.5 min-[360px]:grid-cols-2">
                  {GULLAK_FINISHES.map((finishId: GullakFinish) => {
                    const swatch = FINISH_SWATCHES[finishId];
                    const selected = prefs.gullakFinish === finishId;
                    return (
                      <button
                        key={finishId}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => onUpdatePrefs({ gullakFinish: finishId })}
                        className={`pressable flex min-h-[40px] items-center justify-between gap-2 rounded-[11px] border px-2.5 py-1.5 text-left transition-colors ${
                          selected
                            ? "border-[var(--accent-brand-border)] bg-[var(--accent-brand-soft)]"
                            : "border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]"
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            aria-hidden="true"
                            className="relative flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-black/15 text-[10px] font-bold shadow-inner"
                            style={{
                              background: `radial-gradient(circle at 32% 28%, ${swatch.swatchLight}, ${swatch.swatchMid} 62%, ${swatch.swatchDark})`,
                              color: swatch.emblemColor,
                            }}
                          >
                            ₹
                          </span>
                          <span className="min-w-0 break-words text-[12.5px] font-medium leading-[1.25] text-[var(--text-primary)]">
                            {copy.gullakFinishes[finishId]}
                          </span>
                        </span>
                        {selected && (
                          <Check
                            className="h-3.5 w-3.5 shrink-0 text-[var(--accent-brand)]"
                            strokeWidth={2.4}
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              {/* 2. Accent Color (Adaptive Wrap — Fits 2 Rows on Desktop with Zero Clipping) */}
              <fieldset>
                <legend className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                  {copy.accentThemeLabel}
                </legend>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {ACCENT_THEMES.map((accentId: AccentTheme) => {
                    const sw = ACCENT_SWATCHES[accentId];
                    const selected = prefs.accentTheme === accentId;
                    const dotColor = theme === "dark" ? sw.dark : sw.light;
                    return (
                      <button
                        key={accentId}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => onUpdatePrefs({ accentTheme: accentId })}
                        className={`pressable inline-flex min-h-[38px] items-center gap-2 rounded-[10px] border px-2.5 py-1.5 text-left text-[12.5px] font-medium transition-colors ${
                          selected
                            ? "border-[var(--accent-brand-border)] bg-[var(--accent-brand-soft)] text-[var(--text-primary)]"
                            : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full"
                          style={{ backgroundColor: dotColor }}
                        >
                          {selected && (
                            <Check className="h-2.5 w-2.5 text-white" strokeWidth={3} />
                          )}
                        </span>
                        <span>{copy.accentThemes[accentId]}</span>
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              {/* 3. Appearance Segmented Control (Light / Dark / System) */}
              <fieldset>
                <legend className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                  {copy.appearanceLabel}
                </legend>
                <div className="mt-1.5 grid grid-cols-3 gap-1 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1">
                  {(
                    [
                      { id: "light", Icon: Sun, label: copy.appearanceModes.light },
                      { id: "dark", Icon: Moon, label: copy.appearanceModes.dark },
                      { id: "system", Icon: Monitor, label: copy.appearanceModes.system },
                    ] as const
                  ).map(({ id, Icon, label }) => {
                    const selected = appearance === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => onAppearanceChange(id)}
                        className={`pressable flex min-h-[38px] items-center justify-center gap-1.5 rounded-[9px] px-2 text-[12.5px] font-medium transition-colors ${
                          selected
                            ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm"
                            : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} aria-hidden="true" />
                        <span className="truncate">{label}</span>
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              {/* 4. Optional Display Name */}
              <div>
                <label
                  htmlFor="personalize-display-name"
                  className="block text-[12.5px] font-semibold text-[var(--text-primary)]"
                >
                  {copy.displayNameLabel}
                </label>
                <input
                  id="personalize-display-name"
                  type="text"
                  maxLength={28}
                  value={prefs.displayName}
                  onChange={(e) =>
                    onUpdatePrefs({
                      displayName: sanitizeDisplayName(e.target.value),
                    })
                  }
                  placeholder={copy.displayNamePlaceholder}
                  className="mt-1.5 h-10 w-full rounded-[11px] border border-[var(--border-input)] bg-[var(--bg-surface)] px-3 text-base text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] outline-none focus-visible:border-[var(--accent-brand)] sm:text-[13.5px]"
                />
              </div>

              {/* 5. Privacy Mode & Reduce Motion Switches — Compact Grouping Visible at 900px */}
              <div className="space-y-2">
                <button
                  type="button"
                  role="switch"
                  aria-checked={prefs.privacyMode}
                  onClick={() => onUpdatePrefs({ privacyMode: !prefs.privacyMode })}
                  className="pressable flex w-full items-center justify-between gap-3 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2.5 text-left hover:border-[var(--border-strong)]"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <EyeOff
                      className="h-4 w-4 shrink-0 text-[var(--accent-brand)]"
                      strokeWidth={1.9}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-[var(--text-primary)]">
                        {copy.privacyModeLabel}
                      </div>
                      <div className="text-[12px] leading-[1.35] text-[var(--text-tertiary)]">
                        {copy.privacyModeHint}
                      </div>
                    </div>
                  </div>
                  <span
                    aria-hidden="true"
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                      prefs.privacyMode
                        ? "bg-[var(--accent-brand)]"
                        : "bg-[var(--border-strong)]"
                    }`}
                  >
                    <span
                      className={`inline-block h-4.5 w-4.5 rounded-full bg-white shadow transition-transform ${
                        prefs.privacyMode ? "translate-x-[22px]" : "translate-x-[3px]"
                      }`}
                    />
                  </span>
                </button>

                <button
                  type="button"
                  role="switch"
                  aria-checked={prefs.reducedAnimation}
                  onClick={() =>
                    onUpdatePrefs({ reducedAnimation: !prefs.reducedAnimation })
                  }
                  className="pressable flex w-full items-center justify-between gap-3 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2.5 text-left hover:border-[var(--border-strong)]"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Sparkles
                      className="h-4 w-4 shrink-0 text-[var(--accent-brand)]"
                      strokeWidth={1.9}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-[var(--text-primary)]">
                        {copy.reducedAnimationLabel}
                      </div>
                      <div className="text-[12px] leading-[1.35] text-[var(--text-tertiary)]">
                        {copy.reducedAnimationHint}
                      </div>
                    </div>
                  </div>
                  <span
                    aria-hidden="true"
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                      prefs.reducedAnimation
                        ? "bg-[var(--accent-brand)]"
                        : "bg-[var(--border-strong)]"
                    }`}
                  >
                    <span
                      className={`inline-block h-4.5 w-4.5 rounded-full bg-white shadow transition-transform ${
                        prefs.reducedAnimation ? "translate-x-[22px]" : "translate-x-[3px]"
                      }`}
                    />
                  </span>
                </button>
              </div>
            </div>

            {/* Sticky Footer with Safe-Area Bottom Padding for Mobile Sheets */}
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)]/65 px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              <button
                type="button"
                onClick={onResetAppearance}
                className="pressable inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[12.5px] font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
              >
                <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.9} aria-hidden="true" />
                <span>{copy.resetAppearance}</span>
              </button>

              {isDemoSession && onResetDemo && (
                <button
                  type="button"
                  disabled={resettingDemo}
                  onClick={() => {
                    onResetDemo();
                    onClose();
                  }}
                  className="pressable inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[12.5px] font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-45 sm:hidden"
                >
                  <RotateCcw
                    className={`h-3.5 w-3.5 ${resettingDemo ? "animate-spin" : ""}`}
                    strokeWidth={1.9}
                    aria-hidden="true"
                  />
                  <span>{resettingDemo ? copy.resettingDemo : copy.resetDemo}</span>
                </button>
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
