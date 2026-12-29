import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Check,
  ChevronDown,
  Eye,
  EyeOff,
  Globe,
  Moon,
  RotateCcw,
  SlidersHorizontal,
  Sun,
} from "lucide-react";
import { UI_COPY } from "../lib/i18n";
import { LANGUAGES } from "../lib/languages";
import { FINISH_SWATCHES, type GullakFinish } from "../lib/preferences";
import type { ResolvedTheme } from "../lib/theme";
import type { LanguageCode } from "../lib/types";

interface TopBarProps {
  language: LanguageCode;
  onLanguageChange: (lang: LanguageCode) => void;
  theme: ResolvedTheme;
  onToggleTheme: () => void;
  privacyMode: boolean;
  onTogglePrivacy: () => void;
  gullakFinish: GullakFinish;
  onOpenPersonalize: (trigger: HTMLButtonElement | null) => void;
  isDemoSession?: boolean;
  resettingDemo?: boolean;
  onResetDemo?: () => void;
}

export function TopBar({
  language,
  onLanguageChange,
  theme,
  onToggleTheme,
  privacyMode,
  onTogglePrivacy,
  gullakFinish,
  onOpenPersonalize,
  isDemoSession = false,
  resettingDemo = false,
  onResetDemo,
}: TopBarProps) {
  const [open, setOpen] = useState(false);
  const [focusedIndex, setFocusedIndex] = useState<number>(() =>
    Math.max(0, LANGUAGES.findIndex((l) => l.code === language))
  );
  const dropdownRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const personalizeTriggerRef = useRef<HTMLButtonElement>(null);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const activeLang = LANGUAGES.find((l) => l.code === language) ?? LANGUAGES[0];
  const copy = UI_COPY[language] ?? UI_COPY["en-IN"];
  const activeSwatch = FINISH_SWATCHES[gullakFinish] ?? FINISH_SWATCHES.terracotta;

  function openMenuAt(index: number) {
    setFocusedIndex(index);
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    const raf = requestAnimationFrame(() => {
      optionRefs.current[focusedIndex]?.focus();
    });
    const onDocClick = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, focusedIndex]);

  function handleTriggerKeyDown(e: React.KeyboardEvent<HTMLButtonElement>) {
    const selectedIdx = Math.max(
      0,
      LANGUAGES.findIndex((l) => l.code === language)
    );
    if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
      if (!open) {
        e.preventDefault();
        openMenuAt(selectedIdx);
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      openMenuAt(LANGUAGES.length - 1);
    }
  }

  function handleOptionKeyDown(e: React.KeyboardEvent<HTMLButtonElement>, idx: number) {
    const total = LANGUAGES.length;
    if (e.key === "ArrowDown" || e.key === "ArrowRight") {
      e.preventDefault();
      const next = (idx + 1) % total;
      setFocusedIndex(next);
      optionRefs.current[next]?.focus();
    } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
      e.preventDefault();
      const prev = (idx - 1 + total) % total;
      setFocusedIndex(prev);
      optionRefs.current[prev]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      setFocusedIndex(0);
      optionRefs.current[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      setFocusedIndex(total - 1);
      optionRefs.current[total - 1]?.focus();
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  }

  return (
    <header className="glass-surface sticky top-0 z-40 w-full border-b border-[var(--border-hairline)] bg-[var(--bg-glass)] backdrop-blur-xl">
      <div className="mx-auto flex h-[54px] w-full max-w-[1200px] items-center justify-between gap-2 px-3 sm:h-[58px] sm:gap-4 sm:px-6">
        {/* Left: Refined Brand Symbol + Wordmark + Quiet Sarvam AI Credit (No Pill Clutter) */}
        <div className="flex min-w-0 shrink-0 items-center gap-2 sm:gap-3">
          <a
            href="#overview"
            className="group inline-flex min-w-0 items-center gap-2 rounded-[9px] py-1 focus-visible:outline-2"
          >
            <span
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[9px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--accent-brand)] transition-colors group-hover:border-[var(--border-strong)] sm:h-8 sm:w-8"
              style={{ boxShadow: "var(--shadow-card)" }}
              aria-hidden="true"
            >
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none">
                <rect x="3.5" y="9.5" width="2.3" height="5" rx="1.15" fill="currentColor" opacity="0.52" />
                <rect x="8.2" y="5.5" width="2.3" height="13" rx="1.15" fill="currentColor" />
                <rect x="12.9" y="3.5" width="2.3" height="17" rx="1.15" fill="currentColor" />
                <circle cx="18.8" cy="12" r="2.2" fill="var(--accent-terracotta)" />
              </svg>
            </span>
            <span className="font-editorial text-[17px] font-medium tracking-[-0.02em] text-[var(--text-primary)] whitespace-nowrap min-[360px]:text-[18.5px] sm:text-[20px]">
              HisabVoice
            </span>
          </a>

          <span className="hidden border-l border-[var(--border-hairline)] pl-3 text-[12px] font-medium text-[var(--text-tertiary)] xl:inline-block">
            {copy.poweredBy}
          </span>
        </div>

        {/* Center: Clean Architectural Text Navigation (No Pill Container) */}
        <nav aria-label="Primary" className="hidden items-center gap-1 md:flex">
          <a
            href="#overview"
            className="pressable rounded-[9px] px-3 py-1.5 text-[13.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
          >
            {copy.navOverview}
          </a>
          <a
            href="#insights"
            className="pressable rounded-[9px] px-3 py-1.5 text-[13.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
          >
            {copy.navInsights}
          </a>
          <a
            href="#recent-ledger-card"
            className="pressable rounded-[9px] px-3 py-1.5 text-[13.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
          >
            {copy.navActivity}
          </a>
        </nav>

        {/* Right: Ghost Utility Icons + Tactile Personalize Control + Language Selector */}
        <div className="flex min-w-0 shrink-0 items-center gap-0.5 min-[360px]:gap-1 sm:gap-1.5">
          {/* Privacy Mode Ghost Toggle */}
          <button
            type="button"
            onClick={onTogglePrivacy}
            aria-pressed={privacyMode}
            aria-label={privacyMode ? copy.showAmounts : copy.hideAmounts}
            title={privacyMode ? copy.showAmounts : copy.hideAmounts}
            className={`pressable flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] transition-colors ${
              privacyMode
                ? "bg-[var(--accent-brand-soft)] text-[var(--accent-brand-text)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
            }`}
          >
            {privacyMode ? (
              <EyeOff className="h-4 w-4" strokeWidth={1.9} aria-hidden="true" />
            ) : (
              <Eye className="h-4 w-4" strokeWidth={1.9} aria-hidden="true" />
            )}
          </button>

          {/* Personalize Control — Swatch + Sliders Cue Discoverable Even on Mobile */}
          <button
            ref={personalizeTriggerRef}
            type="button"
            onClick={() => onOpenPersonalize(personalizeTriggerRef.current)}
            aria-label={copy.personalizeLabel}
            title={copy.personalizeLabel}
            className="pressable inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[13px] font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] sm:px-2.5 lg:px-3"
          >
            <span
              className="h-3 w-3 shrink-0 rounded-full border border-black/20"
              style={{
                background: `radial-gradient(circle at 35% 30%, ${activeSwatch.swatchLight}, ${activeSwatch.swatchMid} 65%, ${activeSwatch.swatchDark})`,
              }}
              aria-hidden="true"
            />
            <SlidersHorizontal
              className="h-3.5 w-3.5 shrink-0 lg:hidden"
              strokeWidth={1.9}
              aria-hidden="true"
            />
            <span className="hidden lg:inline">{copy.personalizeLabel}</span>
          </button>

          {/* Quick Theme Ghost Toggle */}
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === "dark" ? copy.lightModeLabel : copy.darkModeLabel}
            title={theme === "dark" ? copy.lightModeLabel : copy.darkModeLabel}
            className="pressable hidden h-9 w-9 shrink-0 items-center justify-center rounded-[10px] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] min-[420px]:flex"
          >
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={theme}
                initial={{ opacity: 0, rotate: -30, scale: 0.85 }}
                animate={{ opacity: 1, rotate: 0, scale: 1 }}
                exit={{ opacity: 0, rotate: 30, scale: 0.85 }}
                transition={{ duration: 0.15, ease: [0.23, 1, 0.32, 1] }}
                className="flex items-center justify-center"
              >
                {theme === "dark" ? (
                  <Sun className="h-4 w-4 text-[var(--accent-ochre)]" strokeWidth={1.85} />
                ) : (
                  <Moon className="h-4 w-4 text-[var(--accent-slate)]" strokeWidth={1.85} />
                )}
              </motion.span>
            </AnimatePresence>
          </button>

          {/* Secondary Isolated Demo Reset Ghost Icon */}
          {isDemoSession && onResetDemo && (
            <button
              type="button"
              disabled={resettingDemo}
              onClick={onResetDemo}
              aria-label={copy.resetDemo}
              title={copy.resetDemo}
              className="pressable hidden h-9 w-9 shrink-0 items-center justify-center rounded-[10px] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] disabled:opacity-45 sm:inline-flex"
            >
              <RotateCcw
                className={`h-3.5 w-3.5 shrink-0 ${resettingDemo ? "animate-spin" : ""}`}
                strokeWidth={1.9}
                aria-hidden="true"
              />
            </button>
          )}

          {/* 11-Language Selector (Full APG Listbox Keyboard Contract) */}
          <div className="relative" ref={dropdownRef}>
            <button
              ref={triggerRef}
              type="button"
              onClick={() => {
                if (open) {
                  setOpen(false);
                } else {
                  openMenuAt(
                    Math.max(0, LANGUAGES.findIndex((l) => l.code === language))
                  );
                }
              }}
              onKeyDown={handleTriggerKeyDown}
              aria-haspopup="listbox"
              aria-expanded={open}
              aria-controls={open ? "topbar-language-listbox" : undefined}
              aria-label={`${copy.chooseLanguage}: ${activeLang.native}`}
              title={activeLang.native}
              className="pressable inline-flex h-9 max-w-[92px] items-center gap-1 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[12.5px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] min-[360px]:max-w-[114px] sm:max-w-none sm:gap-1.5 sm:px-3 sm:text-[13px]"
            >
              <Globe
                className="hidden h-3.5 w-3.5 shrink-0 text-[var(--accent-brand)] min-[380px]:inline-block"
                strokeWidth={1.85}
                aria-hidden="true"
              />
              <span className="min-w-0 truncate">{activeLang.native}</span>
              <ChevronDown
                className={`h-3.5 w-3.5 shrink-0 text-[var(--text-tertiary)] transition-transform duration-200 ${
                  open ? "rotate-180" : ""
                }`}
                strokeWidth={2}
                aria-hidden="true"
              />
            </button>

            <AnimatePresence>
              {open && (
                <motion.div
                  id="topbar-language-listbox"
                  role="listbox"
                  aria-label={copy.chooseLanguage}
                  initial={{ opacity: 0, y: 6, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 4, scale: 0.97 }}
                  transition={{ type: "spring", bounce: 0, duration: 0.2 }}
                  style={{
                    transformOrigin: "top right",
                    boxShadow: "var(--shadow-popover)",
                  }}
                  className="glass-surface absolute right-0 z-50 mt-2.5 max-h-[430px] w-[min(280px,calc(100vw-1.5rem))] overflow-y-auto rounded-[16px] border border-[var(--border-strong)] bg-[var(--bg-glass-strong)] p-2 backdrop-blur-2xl [overscroll-behavior:contain] sm:w-[356px]"
                >
                  <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                    {LANGUAGES.map((lang, idx) => {
                      const selected = lang.code === language;
                      return (
                        <button
                          key={lang.code}
                          ref={(el) => {
                            optionRefs.current[idx] = el;
                          }}
                          role="option"
                          aria-selected={selected}
                          tabIndex={idx === focusedIndex ? 0 : -1}
                          type="button"
                          onKeyDown={(e) => handleOptionKeyDown(e, idx)}
                          onClick={() => {
                            onLanguageChange(lang.code);
                            setOpen(false);
                            triggerRef.current?.focus();
                          }}
                          className={`pressable flex min-h-[44px] items-center justify-between gap-2 rounded-[11px] px-3 py-2 text-left transition-colors ${
                            selected
                              ? "border border-[var(--accent-brand-border)] bg-[var(--accent-brand-soft)] text-[var(--text-primary)]"
                              : "border border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="truncate text-[13.5px] font-medium leading-[1.35] text-[var(--text-primary)]">
                              {lang.native}
                            </div>
                            <div className="mt-0.5 text-[11.5px] text-[var(--text-tertiary)]">
                              {lang.english} · <span className="font-mono">{lang.code}</span>
                            </div>
                          </div>
                          {selected && (
                            <Check
                              className="h-4 w-4 shrink-0 text-[var(--accent-brand)]"
                              strokeWidth={2.2}
                              aria-hidden="true"
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </header>
  );
}
