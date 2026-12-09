"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import {
  THEME_STORAGE_KEY,
  applyThemeToDocument,
  runThemeTransition,
} from "@/lib/theme/theme-transition";

type ThemeContextValue = {
  isDark: boolean;
  toggleTheme: () => void;
};

const ThemeContext = createContext<ThemeContextValue>({
  isDark: false,
  toggleTheme: () => {},
});

function readStoredDarkMode(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === "dark") return true;
    if (stored === "light") return false;
  } catch {
    // Ignore storage read errors in restricted contexts.
  }
  return document.documentElement.dataset.theme === "dark";
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [isDark, setIsDark] = useState(false);

  useEffect(() => {
    const initialDark = readStoredDarkMode();
    setIsDark(initialDark);
    applyThemeToDocument(initialDark);

    function handleStorage(event: StorageEvent) {
      if (event.key !== THEME_STORAGE_KEY) return;
      const next = event.newValue === "dark";
      setIsDark(next);
      applyThemeToDocument(next);
    }

    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  const toggleTheme = useCallback(() => {
    const nextIsDark = !isDark;
    runThemeTransition({
      nextIsDark,
      apply: () => {
        setIsDark(nextIsDark);
        applyThemeToDocument(nextIsDark);
        try {
          window.localStorage.setItem(THEME_STORAGE_KEY, nextIsDark ? "dark" : "light");
        } catch {
          // Ignore storage write errors.
        }
      },
    });
  }, [isDark]);

  return (
    <ThemeContext.Provider value={{ isDark, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
