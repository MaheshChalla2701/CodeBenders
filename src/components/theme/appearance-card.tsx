"use client";

import { ConnectedDayNightToggle } from "@/components/theme/day-night-toggle";
import { useTheme } from "@/components/theme/theme-provider";

export function AppearanceCard() {
  const { isDark } = useTheme();

  return (
    <section className="cp-panel p-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Appearance</h2>
          <p className="mt-1 text-xs text-slate-500">
            {isDark ? "Dark mode active" : "Light mode active"}
          </p>
        </div>
        <ConnectedDayNightToggle />
      </div>
    </section>
  );
}
