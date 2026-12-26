import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, cleanup } from "@testing-library/svelte";
import { createRawSnippet, tick } from "svelte";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ContentWidth from "./ContentWidth.svelte";

class FakeIntersectionObserver {
  callback: IntersectionObserverCallback;
  constructor(cb: IntersectionObserverCallback) {
    this.callback = cb;
  }
  observe() {}
  disconnect() {}
  unobserve() {}
  takeRecords() {
    return [];
  }
}

beforeEach(() => {
  // @ts-expect-error — replacing global for test
  window.IntersectionObserver = FakeIntersectionObserver;
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    onchange: null,
    dispatchEvent: () => false,
  }));
});

afterEach(() => cleanup());

const body = () =>
  createRawSnippet(() => ({
    render: () => "<p>Inner content</p>",
  }));

describe("ContentWidth", () => {
  it("hands the content to the scroll reveal when animateInOnScroll is true", () => {
    const { getByText } = render(ContentWidth, {
      animateInOnScroll: true,
      children: body(),
    });

    const inner = getByText("Inner content").parentElement as HTMLElement;
    expect(inner.hasAttribute("data-reveal")).toBe(true);
  });

  it("does not apply animateIn styles when animateInOnScroll is false", () => {
    const { getByText } = render(ContentWidth, {
      animateInOnScroll: false,
      children: body(),
    });

    const inner = getByText("Inner content").parentElement as HTMLElement;
    expect(inner.style.opacity).toBe("");
    expect(inner.style.transform).toBe("");
  });
});

/** Where `xl:` switches, in px: app.css's own value if it sets one, else
 *  Tailwind's default. cwd-relative, see theme-contrast.test.ts. */
const XL = (() => {
  const css = ["node_modules/tailwindcss/theme.css", "src/app.css"]
    .map((file) => readFileSync(resolve(process.cwd(), file), "utf8"))
    .join("\n");
  const [, n, unit] = [...css.matchAll(/--breakpoint-xl:\s*([\d.]+)(rem|px)/g)].pop()!;
  return Number(n) * (unit === "rem" ? 16 : 1);
})();

describe("ContentWidth's edge fade", () => {
  const initialWidth = window.innerWidth;
  afterEach(() => {
    window.innerWidth = initialWidth;
  });

  // The fade covers the gutter beside the box, so it is measured against the
  // gutter the rendered classes give, not against a number.
  it.each([390, 900, XL - 1, XL, 1327, 1339, 1440, 1700])(
    "is as wide as the gutter at %ipx",
    async (width) => {
      window.innerWidth = width;
      const { container, getByText } = render(ContentWidth, {
        edgeFadeColor: "#fff",
        children: body(),
      });
      await tick();
      const classes = getByText("Inner content").parentElement!.className;
      const size = (utility: string) => {
        const m = classes.split(/\s+/).find((c) => c.startsWith(`${utility}-[`));
        const [, n, unit] = /\[([\d.]+)(px|rem|%)\]/.exec(m ?? "") ?? [];
        if (!unit) throw new Error(`no ${utility}-[…] in "${classes}"`);
        return Number(n) * { px: 1, rem: 16, "%": width / 100 }[unit]!;
      };
      const box = Math.min(size(width >= XL ? "xl:max-w" : "max-w"), size("w"));

      const fades = [...container.querySelectorAll<HTMLElement>("[style*='linear-gradient']")];
      expect(fades).toHaveLength(2);
      for (const fade of fades) {
        expect(parseFloat(fade.style.width)).toBeCloseTo((width - box) / 2, 1);
      }
    },
  );
});
