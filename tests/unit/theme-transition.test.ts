import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CROSSFADE_MS,
  FLIP_AT_MS,
  SWEEP_MS,
  applyThemeToDocument,
  resetThemeTransitionForTests,
  runThemeTransition,
} from "@/lib/theme/theme-transition";

class FakeClassList {
  private set = new Set<string>();
  add(name: string) {
    this.set.add(name);
  }
  remove(name: string) {
    this.set.delete(name);
  }
  toggle(name: string, force?: boolean) {
    if (force === undefined) {
      if (this.set.has(name)) this.set.delete(name);
      else this.set.add(name);
      return;
    }
    if (force) this.set.add(name);
    else this.set.delete(name);
  }
  contains(name: string) {
    return this.set.has(name);
  }
}

class FakeElement {
  tagName: string;
  className = "";
  children: FakeElement[] = [];
  parent: FakeElement | null = null;
  attributes: Record<string, string> = {};
  dataset: Record<string, string> = {};
  classList = new FakeClassList();
  style = {
    top: "",
    width: "",
    animationDuration: "",
    animationDelay: "",
    props: new Map<string, string>(),
    setProperty(key: string, value: string) {
      this.props.set(key, value);
    },
  };

  constructor(tagName: string) {
    this.tagName = tagName;
  }

  setAttribute(name: string, value: string) {
    this.attributes[name] = value;
  }

  appendChild(child: FakeElement) {
    child.parent = this;
    this.children.push(child);
    return child;
  }

  remove() {
    if (!this.parent) return;
    this.parent.children = this.parent.children.filter((node) => node !== this);
    this.parent = null;
  }
}

function setupFakeDom(reducedMotion = false) {
  const documentElement = new FakeElement("html");
  const body = new FakeElement("body");

  const fakeDocument = {
    documentElement,
    body,
    createElement: (tag: string) => new FakeElement(tag),
    createElementNS: (_ns: string, tag: string) => new FakeElement(tag),
  };

  const fakeWindow = {
    matchMedia: vi.fn().mockReturnValue({ matches: reducedMotion }),
  };

  vi.stubGlobal("document", fakeDocument);
  vi.stubGlobal("window", fakeWindow);
  return { documentElement, body, fakeWindow };
}

describe("runThemeTransition", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    resetThemeTransitionForTests();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("creates 15 stars and 2 comets when switching to dark mode and obeys exact timings", () => {
    const { documentElement, body } = setupFakeDom(false);
    const apply = vi.fn(() => applyThemeToDocument(true));

    runThemeTransition({ nextIsDark: true, apply });

    expect(body.children).toHaveLength(1);
    const overlay = body.children[0];
    expect(overlay.className).toBe("theme-sweep");
    expect(overlay.attributes["aria-hidden"]).toBe("true");

    const stars = overlay.children.filter((el) => el.className.includes("theme-sweep-star"));
    const comets = overlay.children.filter((el) => el.className === "theme-sweep-comet");
    expect(stars).toHaveLength(15);
    expect(comets).toHaveLength(2);

    // Not applied before 260ms
    vi.advanceTimersByTime(FLIP_AT_MS - 1);
    expect(apply).not.toHaveBeenCalled();

    // Applied at 260ms with crossfade class
    vi.advanceTimersByTime(1);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(documentElement.dataset.theme).toBe("dark");
    expect(documentElement.classList.contains("dark")).toBe(true);
    expect(documentElement.classList.contains("theme-transition")).toBe(true);

    // Crossfade class removed after 380 + 60 ms
    vi.advanceTimersByTime(CROSSFADE_MS + 60);
    expect(documentElement.classList.contains("theme-transition")).toBe(false);
    expect(body.children).toHaveLength(1);

    // Overlay removed after 2700ms total
    vi.advanceTimersByTime(SWEEP_MS - FLIP_AT_MS - (CROSSFADE_MS + 60));
    expect(body.children).toHaveLength(0);
  });

  it("creates 6 clouds when switching to light mode", () => {
    const { body } = setupFakeDom(false);
    const apply = vi.fn(() => applyThemeToDocument(false));

    runThemeTransition({ nextIsDark: false, apply });

    expect(body.children).toHaveLength(1);
    const overlay = body.children[0];
    const clouds = overlay.children.filter((el) => el.className === "theme-sweep-cloud");
    expect(clouds).toHaveLength(6);

    vi.advanceTimersByTime(SWEEP_MS);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(body.children).toHaveLength(0);
  });

  it("flushes pending apply and replaces overlay on rapid double-click", () => {
    const { body } = setupFakeDom(false);
    const applyDark = vi.fn(() => applyThemeToDocument(true));
    const applyLight = vi.fn(() => applyThemeToDocument(false));

    runThemeTransition({ nextIsDark: true, apply: applyDark });
    vi.advanceTimersByTime(100);
    expect(applyDark).not.toHaveBeenCalled();

    // Rapid second toggle before first flip timer fires
    runThemeTransition({ nextIsDark: false, apply: applyLight });
    expect(applyDark).toHaveBeenCalledTimes(1);
    expect(applyLight).not.toHaveBeenCalled();
    expect(body.children).toHaveLength(1);
    expect(
      body.children[0].children.filter((el) => el.className === "theme-sweep-cloud"),
    ).toHaveLength(6);

    vi.advanceTimersByTime(FLIP_AT_MS);
    expect(applyLight).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(SWEEP_MS);
    expect(body.children).toHaveLength(0);
  });

  it("applies theme immediately without overlay when prefers-reduced-motion is enabled", () => {
    const { documentElement, body } = setupFakeDom(true);
    const apply = vi.fn(() => applyThemeToDocument(true));

    runThemeTransition({ nextIsDark: true, apply });

    expect(apply).toHaveBeenCalledTimes(1);
    expect(documentElement.dataset.theme).toBe("dark");
    expect(body.children).toHaveLength(0);
  });
});
