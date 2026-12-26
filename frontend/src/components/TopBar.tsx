import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, ChevronDown, Globe } from "lucide-react";
import { UI_COPY } from "../lib/i18n";
import { LANGUAGES } from "../lib/languages";
import type { LanguageCode } from "../lib/types";

interface TopBarProps {
  language: LanguageCode;
  onLanguageChange: (lang: LanguageCode) => void;
}

export function TopBar({ language, onLanguageChange }: TopBarProps) {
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
    <header className="sticky top-3 z-40 mx-auto w-full max-w-[1380px] px-3 sm:top-4 sm:px-6">
      <div className="glass-surface flex h-[60px] items-center justify-between gap-3 rounded-[20px] border border-white/12 bg-[#0c0e11]/86 px-4 shadow-[0_20px_50px_-24px_rgba(0,0,0,0.92),inset_0_1px_0_rgba(255,255,255,0.07)] backdrop-blur-2xl saturate-150 sm:px-5">
        {/* Brand Wordmark + Single Subtle Attribution */}
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] border border-white/14 bg-[#13161a] shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]">
            <svg
              viewBox="0 0 28 28"
              className="h-5 w-5 text-white"
              fill="none"
              aria-hidden="true"
            >
              <rect x="4" y="10" width="2.6" height="8" rx="1.3" fill="currentColor" opacity="0.6" />
              <rect x="9.5" y="6" width="2.6" height="16" rx="1.3" fill="#00a87e" />
              <rect x="15" y="3.5" width="2.6" height="21" rx="1.3" fill="currentColor" />
              <rect x="20.5" y="8.5" width="2.6" height="11" rx="1.3" fill="#4f55f1" />
            </svg>
          </div>
          <div className="flex items-center gap-2.5 truncate">
            <span className="font-display text-[19px] font-semibold tracking-[-0.025em] text-white">
              HisabVoice
            </span>
            <span className="hidden rounded-full border border-white/11 bg-white/[0.04] px-2.5 py-0.5 text-[11.5px] font-medium text-[#a5aeb8] sm:inline-block">
              {copy.poweredBy}
            </span>
          </div>
        </div>

        {/* Sleek Dark-Glass 11-Language Dropdown */}
        <div className="relative shrink-0" ref={dropdownRef}>
          <button
            ref={triggerRef}
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-haspopup="listbox"
            aria-expanded={open}
            aria-label={`Selected language: ${activeLang.english} (${activeLang.native}). Change language`}
            className="pressable inline-flex h-10 items-center gap-2 rounded-full border border-white/14 bg-[#14181e] px-3.5 text-[13px] font-medium text-white hover:border-white/28"
          >
            <Globe className="h-4 w-4 text-accent-teal" strokeWidth={1.8} aria-hidden="true" />
            <span>{activeLang.native}</span>
            <span className="hidden font-mono text-[11px] text-[#9ea7b2] sm:inline">
              {activeLang.code}
            </span>
            <ChevronDown
              className={`h-3.5 w-3.5 text-[#a5aeb8] transition-transform duration-200 ${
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
                aria-label="Choose Indian language"
                initial={{ opacity: 0, y: 6, scale: 0.96, filter: "blur(3px)" }}
                animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
                exit={{ opacity: 0, y: 4, scale: 0.97, filter: "blur(2px)" }}
                transition={{ type: "spring", bounce: 0, duration: 0.2 }}
                style={{ transformOrigin: "top right" }}
                className="glass-surface absolute right-0 z-50 mt-2.5 w-[284px] max-h-[360px] overflow-y-auto rounded-[18px] border border-white/15 bg-[#0e1116]/96 p-2 shadow-[0_28px_64px_rgba(0,0,0,0.92),inset_0_1px_0_rgba(255,255,255,0.08)] backdrop-blur-2xl [overscroll-behavior:contain] sm:w-[360px]"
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
                            ? "border border-accent-teal/40 bg-accent-teal/16 text-white"
                            : "border border-transparent text-[#d1d7e0] hover:bg-white/[0.06] hover:text-white"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="truncate text-[13.5px] font-medium leading-[1.35]">
                            {lang.native}
                          </div>
                          <div className="mt-0.5 text-[11px] text-[#9ea7b2]">
                            {lang.english} · <span className="font-mono">{lang.code}</span>
                          </div>
                        </div>
                        {selected && (
                          <Check
                            className="h-4 w-4 shrink-0 text-[#4effcf]"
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
    </header>
  );
}
