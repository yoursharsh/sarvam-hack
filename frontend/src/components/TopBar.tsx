import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, ChevronDown, Globe, Moon, RotateCcw, Sun } from "lucide-react";
import { UI_COPY } from "../lib/i18n";
import { LANGUAGES } from "../lib/languages";
import type { ResolvedTheme } from "../lib/theme";
import type { LanguageCode } from "../lib/types";

interface TopBarProps {
  language: LanguageCode;
  onLanguageChange: (lang: LanguageCode) => void;
  theme: ResolvedTheme;
  onToggleTheme: () => void;
  isDemoSession?: boolean;
  resettingDemo?: boolean;
  onResetDemo?: () => void;
}

export function TopBar({
  language,
  onLanguageChange,
  theme,
  onToggleTheme,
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
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const activeLang = LANGUAGES.find((l) => l.code === language) ?? LANGUAGES[0];
  const copy = UI_COPY[language] ?? UI_COPY["en-IN"];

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
    <header className="sticky top-3 z-40 mx-auto w-full max-w-[1240px] px-3 sm:top-4 sm:px-6">
      <div
        className="glass-surface flex h-[56px] items-center justify-between gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-glass)] px-2.5 backdrop-blur-xl sm:h-[60px] sm:gap-3 sm:px-5"
        style={{ boxShadow: "var(--shadow-card)" }}
      >
        {/* Brand Wordmark + Single Subtle Sarvam AI Badge */}
        <div className="flex min-w-0 shrink-0 items-center gap-1.5 sm:gap-3">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--accent-sage-soft)] text-[var(--accent-sage)] sm:h-8 sm:w-8">
            <svg
              viewBox="0 0 24 24"
              className="h-3.5 w-3.5 sm:h-4 sm:w-4"
              fill="none"
              aria-hidden="true"
            >
              <rect x="3" y="9" width="2.4" height="6" rx="1.2" fill="currentColor" opacity="0.55" />
              <rect x="8" y="5" width="2.4" height="14" rx="1.2" fill="currentColor" />
              <rect x="13" y="3" width="2.4" height="18" rx="1.2" fill="currentColor" />
              <rect x="18" y="8" width="2.4" height="8" rx="1.2" fill="var(--accent-terracotta)" />
            </svg>
          </div>
          <div className="flex items-baseline gap-2.5">
            <span className="font-editorial text-[15.5px] font-medium tracking-[-0.02em] text-[var(--text-primary)] whitespace-nowrap min-[380px]:text-[18.5px] sm:text-[21px]">
              HisabVoice
            </span>
            <span className="hidden rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-tertiary)] md:inline-block">
              {copy.poweredBy}
            </span>
          </div>
        </div>

        {/* Right Controls: Optional Isolated Demo Reset + Sun/Moon Toggle + 11-Language Dropdown */}
        <div className="flex min-w-0 shrink-0 items-center gap-1 min-[380px]:gap-1.5 sm:gap-2">
          {isDemoSession && onResetDemo && (
            <button
              type="button"
              disabled={resettingDemo}
              onClick={onResetDemo}
              aria-label={copy.resetDemo}
              title={copy.resetDemo}
              className="pressable inline-flex h-9 w-9 shrink-0 items-center justify-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[12px] font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-45 sm:h-10 sm:w-auto sm:min-w-[40px] sm:px-3.5"
            >
              <RotateCcw
                className={`h-3.5 w-3.5 shrink-0 ${resettingDemo ? "animate-spin" : ""}`}
                strokeWidth={1.9}
                aria-hidden="true"
              />
              <span className="hidden md:inline">
                {resettingDemo ? copy.resettingDemo : copy.resetDemo}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === "dark" ? copy.lightModeLabel : copy.darkModeLabel}
            title={theme === "dark" ? copy.lightModeLabel : copy.darkModeLabel}
            className="pressable flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] sm:h-10 sm:w-10"
          >
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={theme}
                initial={{ opacity: 0, rotate: -35, scale: 0.8 }}
                animate={{ opacity: 1, rotate: 0, scale: 1 }}
                exit={{ opacity: 0, rotate: 35, scale: 0.8 }}
                transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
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
              className="pressable inline-flex h-9 max-w-[82px] items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[12px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] min-[360px]:max-w-[116px] min-[380px]:gap-1.5 min-[380px]:px-2.5 sm:h-10 sm:max-w-none sm:gap-2 sm:px-3.5 sm:text-[13px]"
            >
              <Globe
                className="hidden h-3.5 w-3.5 shrink-0 text-[var(--accent-sage)] min-[400px]:inline-block"
                strokeWidth={1.85}
                aria-hidden="true"
              />
              <span className="min-w-0 truncate">{activeLang.native}</span>
              <span className="hidden font-mono text-[11px] text-[var(--text-tertiary)] sm:inline">
                {activeLang.code}
              </span>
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
                  className="glass-surface absolute right-0 z-50 mt-2.5 max-h-[430px] w-[min(280px,calc(100vw-2rem))] overflow-y-auto rounded-[18px] border border-[var(--border-strong)] bg-[var(--bg-glass-strong)] p-2 backdrop-blur-2xl [overscroll-behavior:contain] sm:w-[356px]"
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
                          className={`pressable flex min-h-[44px] items-center justify-between gap-2 rounded-[12px] px-3 py-2 text-left transition-colors ${
                            selected
                              ? "border border-[var(--accent-sage-border)] bg-[var(--accent-sage-soft)] text-[var(--text-primary)]"
                              : "border border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="truncate text-[13.5px] font-medium leading-[1.35] text-[var(--text-primary)]">
                              {lang.native}
                            </div>
                            <div className="mt-0.5 text-[11px] text-[var(--text-tertiary)]">
                              {lang.english} · <span className="font-mono">{lang.code}</span>
                            </div>
                          </div>
                          {selected && (
                            <Check
                              className="h-4 w-4 shrink-0 text-[var(--accent-sage)]"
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
