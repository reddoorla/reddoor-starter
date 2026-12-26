import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * The theme's colours for the contrast guards: one reader, so a colour that
 * one guard can measure, every guard can (#171, #182, #183).
 *
 * A colour is `{ label, hex }`. `hex` is undefined when the value is in a form
 * `toHex` does not read: the guard then fails with the label, and is never
 * answered with some other element's colour.
 */
export type Paint = { label: string; hex: string | undefined };

// cwd-relative: under jsdom `import.meta.url` is not a file: URL.
const read = (file: string) =>
  readFileSync(resolve(process.cwd(), file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

export const appCss = read("src/app.css");
export const tailwindCss = read("node_modules/tailwindcss/theme.css");

/** The `--color-*` declarations of a sheet's `@theme` blocks, over `base`. */
export function themeColors(css: string, base: Record<string, string> = {}) {
  let out = { ...base };
  for (const [, body] of css.matchAll(/@theme[^{]*\{([\s\S]*?)\n\}/g)) {
    for (const [, token, value] of body.matchAll(/--color-([\w-]+|\*):\s*([^;]+);/g)) {
      if (token === "*") out = {};
      else out[token] = value.trim();
    }
  }
  return out;
}

/** The colours app.css itself declares. */
export const APP_COLORS = themeColors(appCss);
/** Every colour a utility can name: Tailwind's palette with app.css over it. */
export const THEME = themeColors(appCss, themeColors(tailwindCss));

const byte = (n: number) =>
  Math.round(Math.min(1, Math.max(0, n)) * 255)
    .toString(16)
    .padStart(2, "0");

/**
 * A colour value as #rrggbb: 3- and 6-digit hex, white, black, and `oklch()`
 * through OKLab. Out of gamut, each sRGB channel is clipped, which is what
 * Chromium paints (theme-colors.test.ts holds values read from it). A `none`
 * component is refused because axe-core cannot parse one (#152).
 */
export function toHex(value: string): string | undefined {
  const v = value.trim().toLowerCase();
  if (v === "white") return "#ffffff";
  if (v === "black") return "#000000";
  if (/^#[0-9a-f]{3}$/.test(v)) return v.replace(/[0-9a-f]/g, (c) => c + c);
  if (/^#[0-9a-f]{6}$/.test(v)) return v;
  const m = /^oklch\(\s*(\d*\.?\d+)(%?)\s+(\d*\.?\d+)(%?)\s+(-?\d*\.?\d+)(?:deg)?\s*\)$/.exec(v);
  if (!m) return undefined;
  const L = Number(m[1]) / (m[2] ? 100 : 1);
  const C = m[4] ? (Number(m[3]) / 100) * 0.4 : Number(m[3]);
  const hue = (Number(m[5]) * Math.PI) / 180;
  const [a, b] = [C * Math.cos(hue), C * Math.sin(hue)];
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const med = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * l - 3.3077115913 * med + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * med - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * med + 1.707614701 * s,
  ];
  return `#${linear.map((c) => byte(c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)).join("")}`;
}

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

/** WCAG 2.x relative luminance of a #rrggbb value. */
function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((c) =>
    c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.x contrast between two #rrggbb values. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** A CSS value as #rrggbb, through any `var(--color-*)` alias it names. */
function resolved(value: string, seen: string[] = []): string | undefined {
  const token = /^var\(\s*--color-([\w-]+)\s*\)$/.exec(value.trim())?.[1];
  if (!token) return toHex(value);
  return seen.includes(token) ? undefined : resolved(THEME[token] ?? "", [...seen, token]);
}

/** A theme token's colour as #rrggbb. Throws on one it cannot measure. */
export function hexOf(token: string): string {
  const hex = resolved(THEME[token] ?? "");
  if (!hex) {
    throw new Error(
      `--color-${token} is "${THEME[token]}", which this guard cannot measure. ` +
        `Use hex, or oklch() with a number for every component.`,
    );
  }
  return hex;
}

/** What `bg-[…]`, `text-[…]` and `border-[…]` take that is not a colour. */
const NOT_A_COLOUR =
  /^(?!color:)[a-z-]+:|^[-+]?[\d.]|^(url|calc|min|max|clamp|image|image-set|[a-z-]*gradient)\(|^(center|top|right|bottom|left|auto|cover|contain|thin|medium|thick|smaller|larger|(x+-)?(small|large))\b/;

/**
 * The colour an element's own resting `<prefix>-*` class paints, with its
 * `/opacity`: a theme token, an arbitrary value or a `(--variable)`. Undefined
 * when no class names a colour: `bg-cover` and `text-[14px]` do not, and
 * `transparent` and `inherit` show what is behind them.
 *
 * Everything else counts as a colour, so one this cannot read is unmeasured.
 * So are two on one element: the stylesheet's order picks the winner, not the
 * attribute's.
 */
export function ownColor(el: Element, prefix: string): (Paint & { alpha: number }) | undefined {
  const utility = new RegExp(
    `^${prefix}-(?:([\\w-]+)|\\[(.+?)\\]|\\((.+?)\\))(?:/(?:(\\d+(?:\\.\\d+)?)|\\[(\\d*\\.?\\d+%?)\\]|[[(].*))?$`,
  );
  const found = new Map<string, Paint & { alpha: number }>();
  for (const name of (el.getAttribute("class") ?? "").split(/\s+/)) {
    const m = utility.exec(name.replace(/^!|!$/g, ""));
    if (!m) continue;
    const [, token, arbitrary, variable, percent, ratio] = m;
    const isStop = /^(from|via|to)$/.test(prefix);
    if ((token === "current" && (isStop || prefix === "bg")) || (token === "inherit" && isStop)) {
      // Paints another property's colour, not what is behind it.
      found.set(name, { label: name, hex: undefined, alpha: 1 });
      continue;
    }
    if (token === "transparent" && isStop) {
      // A stop like any other: the gradient passes through what is behind it.
      found.set(name, { label: name, hex: "#000000", alpha: 0 });
      continue;
    }
    if (token && (!(token in THEME) || /^(transparent|current|inherit)$/.test(token))) continue;
    const raw = (arbitrary ?? variable ?? "").replace(/_/g, " ");
    if (!token && NOT_A_COLOUR.test(raw)) continue;
    const value = raw.replace(/^color:/, "");
    const alpha = percent ?? (ratio?.endsWith("%") ? ratio.slice(0, -1) : ratio && +ratio * 100);
    const known = !name.includes("/") || alpha !== undefined;
    found.set(name, {
      label: name,
      hex: known
        ? resolved(token ? `var(--color-${token})` : variable ? `var(${value})` : value)
        : undefined,
      alpha: alpha === undefined ? 1 : Number(alpha) / 100,
    });
  }
  if (found.size < 2) return [...found.values()][0];
  return { label: [...found.keys()].join(" and "), hex: undefined, alpha: 1 };
}

/** `top` at `alpha` over `under`. */
export function over(top: Paint & { alpha: number }, base: Paint): Paint {
  if (top.alpha === 1 || !top.hex) return top;
  if (!base.hex) return base;
  const below = channels(base.hex);
  const mixed = channels(top.hex).map((c, i) => c * top.alpha + below[i] * (1 - top.alpha));
  return { label: `${top.label} over ${base.label}`, hex: `#${mixed.map(byte).join("")}` };
}

/** What app.css's `body` rules paint, or the browser's own default. */
function bodyColor(property: "color" | "background", fallback: string): Paint {
  const css = [...appCss.matchAll(/(?<![\w.#-])body\s*\{([^{}]*)\}/g)].map(([, b]) => b).join(";");
  const name = property === "color" ? "color" : "background(?:-color)?";
  const set = [...css.matchAll(new RegExp(`(?:^|[;\\s])${name}:\\s*([^;]+)`, "g"))].pop();
  if (set) return { label: `body ${property} ${set[1].trim()}`, hex: resolved(set[1]) };
  const applied = document.createElement("body");
  applied.className = [...css.matchAll(/@apply\s+([^;]+)/g)].map(([, c]) => c.trim()).join(" ");
  return (
    ownColor(applied, property === "color" ? "text" : "bg") ?? {
      label: `body ${property} ${fallback}`,
      hex: resolved(fallback),
    }
  );
}

const GRADIENT = /^[!-]*bg-(?:gradient-to-|linear-|radial|conic|\[.*gradient\()/;

/**
 * What an element sits on: the nearest painted background, itself included.
 * A gradient gives one ground per stop, each laid over the element's own colour
 * and then its ancestors'. A `from` or `to` with no class is transparent, as
 * Tailwind paints it. A gradient with no stop class is unmeasured. A picture
 * (`bg-[url(…)]`, `bg-(image:--x)`) is not read: the answer is the colour under
 * it, so text on a picture needs an eye. Nor is text filled with a gradient
 * (`bg-clip-text`).
 */
export function groundsOf(el: Element | null): Paint[] {
  if (!el) return [bodyColor("background", "white")];
  const behind = groundsOf(el.parentElement);
  const own = ownColor(el, "bg");
  const base = own ? behind.map((ground) => over(own, ground)) : behind;
  const gradient = [...el.classList].find((name) => GRADIENT.test(name));
  if (!gradient) return base;
  const [from, via, to] = ["from", "via", "to"].map((stop) => ownColor(el, stop));
  if (!from && !via && !to) return [{ label: gradient, hex: undefined }];
  return [from, ...(via ? [via] : []), to].flatMap((stop) =>
    stop ? base.map((ground) => over(stop, ground)) : base,
  );
}

/**
 * The lowest contrast of a colour on any of the grounds, and the pair it is. A
 * colour whose lightness lies between two stops meets its own on the way from
 * one to the other, so it is 1:1.
 */
export function worstOn(top: Paint & { alpha?: number }, grounds: Paint[]) {
  const pairs = grounds
    .map((ground) => {
      const paint = over({ alpha: 1, ...top }, ground);
      const pair = `${top.label} on ${ground.label}`;
      if (!paint.hex || !ground.hex) {
        return { pair: `${pair}, which is unmeasured`, ratio: 0, lighter: false };
      }
      const lighter = luminance(paint.hex) > luminance(ground.hex);
      return { pair, ratio: contrast(paint.hex, ground.hex), lighter };
    })
    .sort((a, b) => a.ratio - b.ratio);
  const [{ pair, ratio }] = pairs;
  const crosses = ratio > 0 && pairs.some(({ lighter }) => lighter !== pairs[0].lighter);
  return crosses ? { pair: `${pair}, between two gradient stops`, ratio: 1 } : { pair, ratio };
}

/** The colour an element's text is painted in, before what is behind it. */
export function inkOf(el: Element): Paint & { alpha: number } {
  for (let at: Element | null = el; at; at = at.parentElement) {
    const own = ownColor(at, "text");
    if (own) return own;
  }
  return { alpha: 1, ...bodyColor("color", "black") };
}

/** The CSS rules that set `--focus-ring`, and the ring each one sets. */
export const FOCUS_RINGS = [...appCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(
  ([, prelude, body]) => {
    const value = /--focus-ring:\s*([^;]+)/.exec(body)?.[1].trim();
    return value
      ? [{ selector: prelude.trim(), ring: { label: value, hex: resolved(value) } }]
      : [];
  },
);

/** The ring where no rule sets one: the fallback in the floor's own `var()`. */
const FLOOR_RING = (/var\(--focus-ring,\s*(var\([^)]*\)|[^)]+)\)/.exec(appCss)?.[1] ?? "").trim();

/**
 * The focus floor's ring on an element. The nearest ancestor a `--focus-ring`
 * rule matches hands its value down; the last such rule wins, as in the
 * cascade, because every one is `:where()`. It is drawn on the container's
 * ground: the outline sits outside the element.
 */
export function focusRingOf(el: Element): Paint {
  for (let at: Element | null = el; at; at = at.parentElement) {
    const rule = FOCUS_RINGS.filter(({ selector }) => at!.matches(selector)).pop();
    if (rule) return rule.ring;
  }
  return { label: `the floor's ${FLOOR_RING}`, hex: resolved(FLOOR_RING) };
}
