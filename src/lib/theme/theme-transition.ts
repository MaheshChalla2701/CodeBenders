export type ThemeMode = "light" | "dark";

export const THEME_STORAGE_KEY = "cashpilot.theme";
export const FLIP_AT_MS = 260;
export const CROSSFADE_MS = 380;
export const SWEEP_MS = 2700;

type ActiveSweep = {
  overlay: HTMLDivElement;
  flipTimer: ReturnType<typeof setTimeout>;
  crossfadeTimer: ReturnType<typeof setTimeout> | null;
  cleanupTimer: ReturnType<typeof setTimeout>;
  apply: () => void;
  applied: boolean;
};

let activeSweep: ActiveSweep | null = null;

type CloudSpec = {
  top: string;
  width: number;
  opacity: number;
  durationMs: number;
  delayMs: number;
};

type StarKind = "diamond" | "sparkle" | "stardust";

type StarSpec = {
  top: string;
  size: number;
  kind: StarKind;
  opacity: number;
  durationMs: number;
  delayMs: number;
};

type CometSpec = {
  top: string;
  width: number;
  durationMs: number;
  delayMs: number;
};

const CLOUDS: ReadonlyArray<CloudSpec> = [
  { top: "6%", width: 230, opacity: 0.72, durationMs: 1620, delayMs: 0 },
  { top: "22%", width: 150, opacity: 0.48, durationMs: 1480, delayMs: 85 },
  { top: "38%", width: 290, opacity: 0.78, durationMs: 1800, delayMs: 40 },
  { top: "55%", width: 195, opacity: 0.56, durationMs: 1550, delayMs: 165 },
  { top: "71%", width: 120, opacity: 0.42, durationMs: 1450, delayMs: 240 },
  { top: "86%", width: 250, opacity: 0.66, durationMs: 1710, delayMs: 120 },
];

const STARS: ReadonlyArray<StarSpec> = [
  { top: "6%", size: 16, kind: "diamond", opacity: 0.9, durationMs: 1900, delayMs: 0 },
  { top: "11%", size: 24, kind: "sparkle", opacity: 0.95, durationMs: 2150, delayMs: 60 },
  { top: "17%", size: 7, kind: "stardust", opacity: 0.75, durationMs: 1780, delayMs: 140 },
  { top: "24%", size: 18, kind: "diamond", opacity: 0.88, durationMs: 2050, delayMs: 30 },
  { top: "30%", size: 28, kind: "sparkle", opacity: 1, durationMs: 2350, delayMs: 110 },
  { top: "37%", size: 8, kind: "stardust", opacity: 0.8, durationMs: 1820, delayMs: 220 },
  { top: "44%", size: 14, kind: "diamond", opacity: 0.85, durationMs: 1980, delayMs: 80 },
  { top: "50%", size: 22, kind: "sparkle", opacity: 0.95, durationMs: 2200, delayMs: 175 },
  { top: "57%", size: 6, kind: "stardust", opacity: 0.72, durationMs: 1750, delayMs: 260 },
  { top: "63%", size: 20, kind: "diamond", opacity: 0.92, durationMs: 2100, delayMs: 45 },
  { top: "70%", size: 26, kind: "sparkle", opacity: 0.96, durationMs: 2280, delayMs: 150 },
  { top: "77%", size: 9, kind: "stardust", opacity: 0.78, durationMs: 1860, delayMs: 200 },
  { top: "82%", size: 15, kind: "diamond", opacity: 0.86, durationMs: 2020, delayMs: 95 },
  { top: "88%", size: 21, kind: "sparkle", opacity: 0.94, durationMs: 2240, delayMs: 190 },
  { top: "93%", size: 7, kind: "stardust", opacity: 0.75, durationMs: 1800, delayMs: 245 },
];

const COMETS: ReadonlyArray<CometSpec> = [
  { top: "19%", width: 220, durationMs: 1250, delayMs: 220 },
  { top: "66%", width: 180, durationMs: 1320, delayMs: 480 },
];

const SVG_NS = "http://www.w3.org/2000/svg";

function createCloudSvg(width: number): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 200 96");
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(Math.round(width * 0.48)));
  svg.setAttribute("aria-hidden", "true");

  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute(
    "d",
    "M34 84h132a24 24 0 0 0 4-47.7A34 34 0 0 0 106 16a38 38 0 0 0-70 15A26 26 0 0 0 34 84Z",
  );
  path.setAttribute("fill", "#FFFFFF");
  svg.appendChild(path);
  return svg;
}

function createStarSvg(size: number, kind: StarKind): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("aria-hidden", "true");

  if (kind === "stardust") {
    const circle = document.createElementNS(SVG_NS, "circle");
    circle.setAttribute("cx", "12");
    circle.setAttribute("cy", "12");
    circle.setAttribute("r", "7");
    circle.setAttribute("fill", "#FFFFFF");
    svg.appendChild(circle);
    return svg;
  }

  const path = document.createElementNS(SVG_NS, "path");
  if (kind === "diamond") {
    path.setAttribute(
      "d",
      "M12 1L14.8 9.2L23 12L14.8 14.8L12 23L9.2 14.8L1 12L9.2 9.2Z",
    );
  } else {
    path.setAttribute(
      "d",
      "M12 0L13.7 8.4L20.5 3.5L15.6 10.3L24 12L15.6 13.7L20.5 20.5L13.7 15.6L12 24L10.3 15.6L3.5 20.5L8.4 13.7L0 12L8.4 10.3L3.5 3.5L10.3 8.4Z",
    );
  }
  path.setAttribute("fill", "#FFFFFF");
  svg.appendChild(path);
  return svg;
}

function populateClouds(overlay: HTMLDivElement) {
  for (const spec of CLOUDS) {
    const wrapper = document.createElement("div");
    wrapper.className = "theme-sweep-cloud";
    wrapper.style.top = spec.top;
    wrapper.style.setProperty("--sweep-opacity", String(spec.opacity));
    wrapper.style.animationDuration = `${spec.durationMs}ms`;
    wrapper.style.animationDelay = `${spec.delayMs}ms`;
    wrapper.appendChild(createCloudSvg(spec.width));
    overlay.appendChild(wrapper);
  }
}

function populateStarsAndComets(overlay: HTMLDivElement) {
  for (const spec of STARS) {
    const wrapper = document.createElement("div");
    wrapper.className =
      spec.kind === "sparkle"
        ? "theme-sweep-star theme-sweep-star-sparkle"
        : "theme-sweep-star";
    wrapper.style.top = spec.top;
    wrapper.style.setProperty("--sweep-opacity", String(spec.opacity));
    wrapper.style.animationDuration = `${spec.durationMs}ms`;
    wrapper.style.animationDelay = `${spec.delayMs}ms`;
    wrapper.appendChild(createStarSvg(spec.size, spec.kind));
    overlay.appendChild(wrapper);
  }

  for (const spec of COMETS) {
    const comet = document.createElement("div");
    comet.className = "theme-sweep-comet";
    comet.style.top = spec.top;
    comet.style.width = `${spec.width}px`;
    comet.style.animationDuration = `${spec.durationMs}ms`;
    comet.style.animationDelay = `${spec.delayMs}ms`;
    overlay.appendChild(comet);
  }
}

function cancelActiveSweep() {
  if (!activeSweep) return;
  const previous = activeSweep;
  activeSweep = null;

  clearTimeout(previous.flipTimer);
  if (previous.crossfadeTimer !== null) {
    clearTimeout(previous.crossfadeTimer);
  }
  clearTimeout(previous.cleanupTimer);
  previous.overlay.remove();
  document.documentElement.classList.remove("theme-transition");
  if (!previous.applied) {
    previous.applied = true;
    previous.apply();
  }
}

export function applyThemeToDocument(isDark: boolean): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.theme = isDark ? "dark" : "light";
  root.classList.toggle("dark", isDark);
}

export function runThemeTransition({
  nextIsDark,
  apply,
}: {
  nextIsDark: boolean;
  apply: () => void;
}): void {
  if (typeof document === "undefined" || typeof window === "undefined") {
    apply();
    return;
  }

  cancelActiveSweep();

  const prefersReducedMotion =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  if (prefersReducedMotion) {
    apply();
    return;
  }

  const overlay = document.createElement("div");
  overlay.className = "theme-sweep";
  overlay.setAttribute("aria-hidden", "true");

  if (nextIsDark) {
    populateStarsAndComets(overlay);
  } else {
    populateClouds(overlay);
  }

  document.body.appendChild(overlay);

  const sweep: ActiveSweep = {
    overlay,
    flipTimer: 0 as unknown as ReturnType<typeof setTimeout>,
    crossfadeTimer: null,
    cleanupTimer: 0 as unknown as ReturnType<typeof setTimeout>,
    apply,
    applied: false,
  };

  sweep.flipTimer = setTimeout(() => {
    sweep.applied = true;
    document.documentElement.classList.add("theme-transition");
    apply();
    sweep.crossfadeTimer = setTimeout(() => {
      document.documentElement.classList.remove("theme-transition");
    }, CROSSFADE_MS + 60);
  }, FLIP_AT_MS);

  sweep.cleanupTimer = setTimeout(() => {
    overlay.remove();
    if (activeSweep === sweep) {
      activeSweep = null;
    }
  }, SWEEP_MS);

  activeSweep = sweep;
}

export function resetThemeTransitionForTests(): void {
  if (!activeSweep) return;
  clearTimeout(activeSweep.flipTimer);
  if (activeSweep.crossfadeTimer !== null) clearTimeout(activeSweep.crossfadeTimer);
  clearTimeout(activeSweep.cleanupTimer);
  activeSweep.overlay.remove();
  activeSweep = null;
}
