import { useCallback, useEffect, useState } from "react";

export type ResolvedTheme = "light" | "dark";
export type AppearanceMode = "light" | "dark" | "system";

const STORAGE_KEY = "color-scheme";

function getSystemTheme(): ResolvedTheme {
  if (typeof window === "undefined") return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function getStoredTheme(): ResolvedTheme | null {
  try {
    const val = localStorage.getItem(STORAGE_KEY);
    return val === "light" || val === "dark" ? val : null;
  } catch {
    return null;
  }
}

function syncMeta(stored: ResolvedTheme | null) {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta) {
    meta.content = stored ?? "light dark";
  }
}

/**
 * Dual-theme hook supporting Light, Dark, and System appearance modes:
 * - Reflects override through <meta name="color-scheme"> so CSS light-dark() updates natively
 * - Persists explicit overrides in localStorage and syncs across tabs
 * - Returns resolvedTheme ("light" | "dark"), appearance ("light" | "dark" | "system"),
 *   setAppearance, and toggleTheme for TopBar, PersonalizationPanel, 3D Gullak, Recharts, and Sonner
 */
export function useTheme() {
  const [stored, setStored] = useState<ResolvedTheme | null>(() => getStoredTheme());
  const [system, setSystem] = useState<ResolvedTheme>(() => getSystemTheme());

  const resolvedTheme: ResolvedTheme = stored ?? system;
  const appearance: AppearanceMode = stored ?? "system";

  useEffect(() => {
    syncMeta(stored);
  }, [stored]);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onMqChange = (e: MediaQueryListEvent) => {
      setSystem(e.matches ? "dark" : "light");
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) {
        setStored(getStoredTheme());
      }
    };
    mq.addEventListener("change", onMqChange);
    window.addEventListener("storage", onStorage);
    return () => {
      mq.removeEventListener("change", onMqChange);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const setAppearance = useCallback((mode: AppearanceMode) => {
    try {
      if (mode === "system") {
        localStorage.removeItem(STORAGE_KEY);
        setStored(null);
      } else {
        localStorage.setItem(STORAGE_KEY, mode);
        setStored(mode);
      }
    } catch {
      setStored(mode === "system" ? null : mode);
    }
  }, []);

  const toggleTheme = useCallback(() => {
    const currentResolved = stored ?? getSystemTheme();
    const target: ResolvedTheme = currentResolved === "dark" ? "light" : "dark";
    setAppearance(target);
  }, [stored, setAppearance]);

  return { resolvedTheme, appearance, setAppearance, toggleTheme };
}
