import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, ChevronDown, Globe, Moon, Sun } from "lucide-react";
import { UI_COPY } from "../lib/i18n";
import { LANGUAGES } from "../lib/languages";
import type { ResolvedTheme } from "../lib/theme";
import type { LanguageCode } from "../lib/types";

interface TopBarProps {
  language: LanguageCode;
  onLanguageChange: (lang: LanguageCode) => void;
  theme: ResolvedTheme;
  onToggleTheme: () => void;
}

export function TopBar({
  language,
  onLanguageChange,
  theme,
  onToggleTheme,
}: TopBarProps) {
  const [open, setOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const activeLang = LANGUAGES.find((l) => l.code === language) ?? LANGUAGES[0];
  const copy = UI_COPY[language] ?? UI_COPY["en-IN"];

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <header className="sticky top-3 z-40 mx-auto w-full max-w-[1240px] px-4 sm:top-4 sm:px-6">
      <div
        className="glass-surface flex h-[60px] items-center justify-between gap-2 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-glass)] px-3 backdrop-blur-xl sm:gap-3 sm:px-5"
        style={{ boxShadow: "var(--shadow-card)" }}
      >
        {/* Brand Wordmark + Single Subtle Sarvam AI Badge */}
        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--accent-sage-soft)] text-[var(--accent-sage)]">
            <svg
              viewBox="0 0 24 24"
              className="h-4 w-4"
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
            <span className="font-editorial text-[19px] font-medium tracking-[-0.02em] text-[var(--text-primary)] whitespace-nowrap sm:text-[21px]">
              HisabVoice
            </span>
            <span className="hidden rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-tertiary)] md:inline-block">
              {copy.poweredBy}
            </span>
          </div>
        </div>

        {/* Right Controls: Sun/Moon Theme Toggle + 11-Language Dropdown */}
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === "dark" ? copy.lightModeLabel : copy.darkModeLabel}
            title={theme === "dark" ? copy.lightModeLabel : copy.darkModeLabel}
            className="pressable flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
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
              onClick={() => setOpen((v) => !v)}
              aria-haspopup="listbox"
              aria-expanded={open}
              aria-label={`${copy.chooseLanguage}: ${activeLang.native}`}
              className="pressable inline-flex h-9 items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[12.5px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] sm:gap-2 sm:px-3.5 sm:text-[13px]"
            >
              <Globe
                className="h-3.5 w-3.5 text-[var(--accent-sage)]"
                strokeWidth={1.85}
                aria-hidden="true"
              />
              <span>{activeLang.native}</span>
              <span className="hidden font-mono text-[11px] text-[var(--text-tertiary)] sm:inline">
                {activeLang.code}
              </span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-[var(--text-tertiary)] transition-transform duration-200 ${
                  open ? "rotate-180" : ""
                }`}
                strokeWidth={2}
                aria-hidden="true"
              />
            </button>

            <AnimatePresence>
              {open && (
                <motion.div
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
                  className="glass-surface absolute right-0 z-50 mt-2.5 max-h-[430px] w-[280px] overflow-y-auto rounded-[18px] border border-[var(--border-strong)] bg-[var(--bg-glass-strong)] p-2 backdrop-blur-2xl [overscroll-behavior:contain] sm:w-[356px]"
                >
                  <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                    {LANGUAGES.map((lang) => {
                      const selected = lang.code === language;
                      return (
                        <button
                          key={lang.code}
                          role="option"
                          aria-selected={selected}
                          type="button"
                          onClick={() => {
                            onLanguageChange(lang.code);
                            setOpen(false);
                            triggerRef.current?.focus();
                          }}
                          className={`pressable flex items-center justify-between gap-2 rounded-[12px] px-3 py-2.5 text-left transition-colors ${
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
