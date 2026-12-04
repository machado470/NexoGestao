import React, { createContext, useContext, useEffect, useLayoutEffect, useState } from "react";

type Theme = "light" | "dark";

function getStoredTheme(): Theme | null {
  try {
    const stored = globalThis.localStorage?.getItem("theme");
    return stored === "dark" || stored === "light" ? stored : null;
  } catch {
    return null;
  }
}

export function readStoredTheme(defaultTheme: Theme = "light"): Theme {
  return getStoredTheme() ?? defaultTheme;
}

const darkPreference = "(prefers-color-scheme: dark)";

interface ThemeContextType {
  theme: Theme;
  toggleTheme?: () => void;
  switchable: boolean;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

interface ThemeProviderProps {
  children: React.ReactNode;
  defaultTheme?: Theme;
  followSystem?: boolean;
  switchable?: boolean;
}

export function ThemeProvider({
  children,
  defaultTheme = "light",
  switchable = true,
  followSystem = false,
}: ThemeProviderProps) {
  const [storedTheme, setStoredTheme] = useState(getStoredTheme);
  const [systemDark, setSystemDark] = useState(
    () => followSystem && Boolean(globalThis.matchMedia?.(darkPreference).matches)
  );
  const fallback = systemDark ? "dark" : defaultTheme;
  const theme = switchable ? storedTheme ?? fallback : defaultTheme;

  useEffect(() => {
    if (!followSystem || !globalThis.matchMedia) return;

    const query = globalThis.matchMedia(darkPreference);
    const update = () => setSystemDark(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, [followSystem]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.classList.toggle("dark", theme === "dark");

    return () => {
      delete root.dataset.theme;
      root.classList.remove("dark");
    };
  }, [theme]);

  const toggleTheme = switchable
    ? () => {
        const nextTheme = theme === "light" ? "dark" : "light";
        setStoredTheme(nextTheme);
        try {
          localStorage.setItem("theme", nextTheme);
        } catch {
          // The theme can still change for this session.
        }
      }
    : undefined;

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme, switchable }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme must be used within ThemeProvider");
  }
  return context;
}
