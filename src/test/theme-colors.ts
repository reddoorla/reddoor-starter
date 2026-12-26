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
    for (const [, token, value] of body.matchAll(/--color-([a-z0-9-]+|\*):\s*([^;]+);/gi)) {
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
  const m = /^oklch\(\s*([\d.]+)(%?)\s+([\d.]+)(%?)\s+(-?[\d.]+)(?:deg)?\s*\)$/.exec(v);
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

/** WCAG 2.x contrast between two #rrggbb values. */
export function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r, g, bl] = channels(hex).map((c) =>
      c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
    );
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** A theme token's colour as #rrggbb. Throws on one it cannot measure. */
export function hexOf(token: string): string {
  const hex = toHex(THEME[token] ?? "");
  if (!hex) {
    throw new Error(
      `--color-${token} is "${THEME[token]}", which this guard cannot measure. ` +
        `Use hex, or oklch() with a number for every component.`,
    );
  }
  return hex;
}

/**
 * The colour of an element's own resting `<prefix>-*` class: a theme token or
 * an arbitrary value, with its `/opacity`. Undefined when no class names a
 * colour: `bg-cover` and `text-sm` do not, and `transparent`, `current` and
 * `inherit` show what is behind them.
 */
export function ownColor(el: Element, prefix: string): (Paint & { alpha: number }) | undefined {
  for (const name of (el.getAttribute("class") ?? "").split(/\s+/)) {
    const m = new RegExp(
      `^${prefix}-(?:([a-z0-9-]+)|\\[((?:#|[a-z-]+\\()[^\\]]*)\\])(?:/(?:(\\d+(?:\\.\\d+)?)|\\[[^\\]]*\\]))?$`,
    ).exec(name.replace(/^!|!$/g, ""));
    if (!m) continue;
    const [, token, arbitrary, percent] = m;
    if (token && (!(token in THEME) || /^(transparent|current|inherit)$/.test(token))) continue;
    // `bg-[url(…)]` and `border-[calc(…)]` are not colours.
    if (arbitrary && /^(url|calc|min|max|clamp|image|[a-z-]*gradient)\(/.test(arbitrary)) continue;
    const known = !name.includes("/") || percent !== undefined;
    return {
      label: name,
      hex: known ? toHex(token ? THEME[token] : arbitrary.replace(/_/g, " ")) : undefined,
      alpha: percent === undefined ? 1 : Number(percent) / 100,
    };
  }
}

/** `top` at `alpha` over `under`. */
export function over(top: Paint & { alpha: number }, base: Paint): Paint {
  if (top.alpha === 1 || !top.hex) return top;
  if (!base.hex) return base;
  const below = channels(base.hex);
  const mixed = channels(top.hex).map((c, i) => c * top.alpha + below[i] * (1 - top.alpha));
  return { label: `${top.label} over ${base.label}`, hex: `#${mixed.map(byte).join("")}` };
}

/** What app.css's `body` rule paints, or the browser's own default. */
function bodyColor(property: "color" | "background-color", fallback: string): Paint {
  let value = fallback;
  for (const [, body] of appCss.matchAll(/(?<![\w.#-])body\s*\{([^{}]*)\}/g)) {
    value = new RegExp(`(?:^|;)\\s*${property}:\\s*([^;]+)`).exec(body)?.[1].trim() ?? value;
  }
  const token = /^var\(--color-([a-z0-9-]+)\)$/.exec(value)?.[1];
  return { label: `body ${property} ${value}`, hex: toHex(token ? (THEME[token] ?? "") : value) };
}

/** The ground an element sits on: the nearest painted background, itself included. */
export function groundOf(el: Element | null): Paint {
  if (!el) return bodyColor("background-color", "white");
  const own = ownColor(el, "bg");
  return own ? over(own, groundOf(el.parentElement)) : groundOf(el.parentElement);
}

/** The colour an element's text is painted in, over its ground. */
export function inkOf(el: Element): Paint {
  for (let at: Element | null = el; at; at = at.parentElement) {
    const own = ownColor(at, "text");
    if (own) return over(own, groundOf(el));
  }
  return bodyColor("color", "black");
}
