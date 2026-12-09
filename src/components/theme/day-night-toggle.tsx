"use client";

import { useTheme } from "@/components/theme/theme-provider";

export type DayNightToggleProps = {
  isDark: boolean;
  onToggle: () => void;
  className?: string;
};

export function DayNightToggle({ isDark, onToggle, className = "" }: DayNightToggleProps) {
  const label = isDark ? "Switch to Light Mode" : "Switch to Dark Mode";

  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={label}
      title={label}
      aria-pressed={isDark}
      data-theme-state={isDark ? "dark" : "light"}
      className={`day-night-toggle ${isDark ? "is-dark" : "is-light"} ${className}`.trim()}
    >
      {/* Night sky horizon circles & diamond stars (left side) */}
      <span className="dnt-night-sky" aria-hidden="true">
        <span className="dnt-horizon dnt-horizon-outer" />
        <span className="dnt-horizon dnt-horizon-inner" />
        <span className="dnt-star dnt-star-1" />
        <span className="dnt-star dnt-star-2" />
        <span className="dnt-star dnt-star-3" />
        <span className="dnt-star dnt-star-4" />
      </span>

      {/* Day sky cloud cluster (right side) */}
      <span className="dnt-clouds" aria-hidden="true">
        <span className="dnt-cloud-puff dnt-cloud-puff-1" />
        <span className="dnt-cloud-puff dnt-cloud-puff-2" />
        <span className="dnt-cloud-puff dnt-cloud-puff-3" />
        <span className="dnt-cloud-base" />
      </span>

      {/* Sliding Sun / Moon orb with craters */}
      <span className="dnt-orb" aria-hidden="true">
        <span className="dnt-craters">
          <span className="dnt-crater dnt-crater-1" />
          <span className="dnt-crater dnt-crater-2" />
          <span className="dnt-crater dnt-crater-3" />
        </span>
      </span>
    </button>
  );
}

export function ConnectedDayNightToggle({ className = "" }: { className?: string }) {
  const { isDark, toggleTheme } = useTheme();
  return <DayNightToggle isDark={isDark} onToggle={toggleTheme} className={className} />;
}
