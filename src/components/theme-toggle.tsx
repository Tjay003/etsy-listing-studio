"use client";

import React, { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";

export type Theme = "light" | "dark";

export interface ThemeToggleProps {
  className?: string;
}

export function ThemeToggle({ className = "" }: ThemeToggleProps) {
  const [currentTheme, setCurrentTheme] = useState<Theme | null>(null);

  useEffect(() => {
    // Read theme from DOM data-theme attribute or localStorage or OS media match
    const domTheme = document.documentElement.getAttribute("data-theme") as Theme | null;
    if (domTheme === "dark" || domTheme === "light") {
      setCurrentTheme(domTheme);
      return;
    }

    try {
      const saved = localStorage.getItem("theme") as Theme | null;
      if (saved === "dark" || saved === "light") {
        setCurrentTheme(saved);
        document.documentElement.setAttribute("data-theme", saved);
        return;
      }
    } catch {
      // Ignore localStorage access failures
    }

    const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    const initialTheme: Theme = prefersDark ? "dark" : "light";
    setCurrentTheme(initialTheme);
  }, []);

  function toggleTheme() {
    const active =
      currentTheme ||
      (document.documentElement.getAttribute("data-theme") as Theme | null) ||
      (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");

    const nextTheme: Theme = active === "dark" ? "light" : "dark";
    setCurrentTheme(nextTheme);
    document.documentElement.setAttribute("data-theme", nextTheme);

    try {
      localStorage.setItem("theme", nextTheme);
    } catch {
      // Ignore localStorage access failures
    }
  }

  const isDark = currentTheme === "dark";

  return (
    <button
      type="button"
      onClick={toggleTheme}
      className={`inline-flex h-[38px] w-[38px] items-center justify-center rounded-control border bg-card text-ink shadow-hard-sm transition-transform hover:translate-x-[1px] hover:translate-y-[1px] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${className}`}
      title={isDark ? "Switch to light mode" : "Switch to dark mode"}
      aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
      data-testid="theme-toggle"
    >
      <Sun size={18} className="theme-dark-only text-accent" aria-hidden="true" />
      <Moon size={18} className="theme-light-only text-ink" aria-hidden="true" />
    </button>
  );
}
