// Measure the rendered site the way Figma measures a comp: every section,
// every text run and every image with its box, plus the computed type for
// text. Output is JSON per route for scripts/figma-compare/compare.mjs, which
// matches text runs to Figma text nodes by content.
//
//   ROUTES=/,/about BASE=http://localhost:4173 OUT=/tmp/out WIDTH=1440 node scripts/figma-compare/extract-dom.mjs
//
// A route fails when it does not answer 2xx or renders no section[data-slice-type];
// a failed route writes no file, the others still run, and the exit code is 1.
// ROUTES has no default: a default list measures some other site's pages.
import fs from "node:fs";
import { pathToFileURL } from "node:url";

/**
 * Why a route cannot be measured, or null when it can. Pure, so the check runs
 * without a browser.
 */
export function routeProblem({ status, sections }) {
  if (status === null || status === undefined) return "no response (page.goto returned null)";
  if (status < 200 || status > 299) return `HTTP ${status}`;
  if (sections === 0) return "no section[data-slice-type] rendered";
  return null;
}

async function main() {
  const routes = (process.env.ROUTES ?? "")
    .split(",")
    .map((r) => r.trim())
    .filter(Boolean);
  if (routes.length === 0) {
    console.error(
      "ROUTES is required: set it to the routes to measure, e.g. ROUTES=/,/about\n" +
        "There is no default list.",
    );
    return 2;
  }
  // Dynamic, so importing this file for routeProblem starts no browser.
  const { chromium } = await import("@playwright/test");
  const base = process.env.BASE ?? "http://localhost:4173";
  const out = process.env.OUT ?? "figma-compare-out";
  const width = Number(process.env.WIDTH ?? 1440);
  fs.mkdirSync(out, { recursive: true });

  const filesOf = (route) => {
    const slug = route === "/" ? "home" : route.replace(/^\//, "").replace(/\//g, "-");
    return { dom: `${out}/${slug}.dom.json`, shot: `${out}/${slug}.site.png` };
  };
  // An earlier run's files would be compared as if this run had measured them.
  const drop = (route) =>
    Object.values(filesOf(route)).forEach((file) => fs.rmSync(file, { force: true }));
  routes.forEach(drop);

  let failed = false;
  const browser = await chromium.launch();
  for (const route of routes) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: 1 });
    const errors = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    const files = filesOf(route);
    try {
      const response = await page.goto(base + route, { waitUntil: "networkidle" });
      const problem = routeProblem({
        status: response ? response.status() : null,
        sections: await page.locator("section[data-slice-type]").count(),
      });
      if (problem) throw new Error(problem);
      await page.evaluate(() => document.fonts.ready);
      // Walk the page so lazy images and scroll-driven states have run once.
      await page.evaluate(async () => {
        const h = document.documentElement.scrollHeight;
        for (let y = 0; y < h; y += 500) {
          window.scrollTo(0, y);
          await new Promise((r) => setTimeout(r, 40));
        }
        window.scrollTo(0, 0);
      });
      await page.waitForTimeout(600);

      const data = await page.evaluate(() => {
        const box = (r) => ({
          x: +r.x.toFixed(1),
          y: +(r.y + scrollY).toFixed(1),
          w: +r.width.toFixed(1),
          h: +r.height.toFixed(1),
        });
        const sectionOf = (el) => {
          const s = el.closest("section[data-slice-type]");
          if (s) return `${s.dataset.sliceType}/${s.dataset.sliceVariation}`;
          const c = el.closest("nav,footer,dialog");
          return c ? c.tagName.toLowerCase() : "page";
        };
        const sections = [
          ...document.querySelectorAll("section[data-slice-type], nav, footer"),
        ].map((el) => ({
          tag: el.tagName.toLowerCase(),
          type: el.dataset.sliceType,
          variation: el.dataset.sliceVariation,
          ...box(el.getBoundingClientRect()),
          bg: getComputedStyle(el).backgroundColor,
        }));
        const texts = [];
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        let n;
        while ((n = walker.nextNode())) {
          const text = n.textContent.replace(/\s+/g, " ").trim();
          if (!text) continue;
          const el = n.parentElement;
          if (!el || el.closest("script,style,noscript,dialog:not([open])")) continue;
          const cs = getComputedStyle(el);
          if (cs.visibility === "hidden" || cs.display === "none") continue;
          const range = document.createRange();
          range.selectNodeContents(n);
          const r = range.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          texts.push({
            text,
            tag: el.tagName.toLowerCase(),
            section: sectionOf(el),
            ...box(r),
            font: cs.fontFamily.split(",")[0].replace(/"/g, "").trim(),
            size: parseFloat(cs.fontSize),
            weight: cs.fontWeight,
            lh: cs.lineHeight,
            ls: cs.letterSpacing,
            color: cs.color,
            transform: cs.textTransform,
          });
        }
        const images = [...document.querySelectorAll("img, [style*='background-image']")].map(
          (el) => ({
            src: el.currentSrc || el.src || getComputedStyle(el).backgroundImage,
            alt: el.alt ?? "",
            section: sectionOf(el),
            ...box(el.getBoundingClientRect()),
          }),
        );
        return { height: document.documentElement.scrollHeight, sections, texts, images };
      });

      fs.writeFileSync(files.dom, JSON.stringify(data, null, 1));
      await page.screenshot({ path: files.shot, fullPage: true });
      console.log(
        `${route}: height ${data.height}, ${data.sections.length} sections, ${data.texts.length} text runs, ${data.images.length} images` +
          (errors.length ? `, console errors: ${errors.join(" | ")}` : ""),
      );
    } catch (error) {
      console.error(`FAILED ${route}: ${error.message.split("\n")[0]}`);
      drop(route);
      failed = true;
    }
    await page.close();
  }
  await browser.close();
  return failed ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exit(await main());
