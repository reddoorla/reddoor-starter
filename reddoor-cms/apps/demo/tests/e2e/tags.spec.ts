// Tests T of docs/tasks/22-tags.md: the hidden tags of a preview, in a browser. A page with no draft
// is the same page in public, without them, so that is what each preview is held against. Nothing
// here is Chromium's alone: playwright.browsers.config.ts runs it in Firefox and WebKit.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { encode, pathsIn, strip } from "@reddoorla/cms-core/tags";
import { ENDINGS } from "../fixture-slices/endings.ts";
import { APP, doc, DRAFTS, DRAFTS_PUBLIC, SIGNED_IN, signIn } from "./helpers.ts";

const SIGNED_IN_PUBLIC = "http://localhost:4174";
const SITE = ["", "/aed-programs", "/our-story", "/community", "/contact"];
const OURS = ["/fixtures", "/endings"];
const ALL = [...SITE, ...OURS];
/** Where a page is with its tags, and without. */
const on = (path: string) => `${OURS.includes(path) ? DRAFTS : SIGNED_IN}/preview${path}`;
const off = (path: string) => `${OURS.includes(path) ? DRAFTS_PUBLIC : SIGNED_IN_PUBLIC}${path}`;
const width = () => test.info().project.use.viewport?.width ?? 1280;
const onceOnly = () => test.skip(width() !== 1280, "No width is in it, or all are.");

async function open(browser: Browser): Promise<Page> {
  const viewport = { width: width(), height: 900 };
  const context = await browser.newContext({ viewport, reducedMotion: "reduce" });
  await signIn(context, "viewer");
  return context.newPage();
}
/** RequestInfoModal's effect writes this style, so the page is hydrated. */
const alive = (page: Page) => page.waitForFunction(() => document.body?.style.overflow === "auto");
/** Each picture is there, the fonts too, and nothing moves any more. */
const still = (page: Page) =>
  page.evaluate(async () => {
    for (const img of document.images) img.loading = "eager";
    await Promise.all(Array.from(document.images, (img) => img.decode().catch(() => undefined)));
    await document.fonts.ready;
    await Promise.all(document.getAnimations().map((one) => one.finished.catch(() => undefined)));
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
async function visit(page: Page, url: string): Promise<void> {
  // Firefox says 304 of a page it has been to.
  expect([200, 304], url).toContain((await page.goto(url))?.status());
  await alive(page);
  await still(page);
}
async function openMenu(page: Page): Promise<void> {
  await page.getByRole("button", { name: "toggle nav" }).click();
  await page.locator("a h1").first().waitFor();
  await page.locator("footer").waitFor({ state: "detached" });
  await still(page);
}

/** Every text and attribute, as "where: what". With `html`, those of a page that runs no script. */
const textsOf = (page: Page, html?: string): Promise<string[]> =>
  page.evaluate((sent) => {
    const root = sent === undefined ? document : new DOMParser().parseFromString(sent, "text/html");
    const out: string[] = [];
    // Elements, texts and comments.
    const walk = root.createTreeWalker(root, 1 | 4 | 128);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const one = node.nodeType === 1 ? (node as Element) : undefined;
      const of = one ?? node.parentElement;
      const place = `${of?.closest("head") ? "head" : "body"} ${of?.localName ?? "page"}`;
      if (one === undefined) {
        out.push(`${place}${node.nodeType === 8 ? " comment" : ""}: ${node.nodeValue}`);
      }
      const name = one?.getAttribute("property") ?? one?.getAttribute("name");
      for (const { name: key, value } of one?.attributes ?? []) {
        out.push(`${place}${name ? `[${name}]` : ""}@${key}: ${value}`);
      }
    }
    return out;
  }, html);

/** Each tagged field of a page with the places it is in: as sent, in its data, live, in the menu. */
async function places(page: Page, path: string): Promise<Record<string, string>> {
  const html = (await (await page.goto(on(path)))?.text()) ?? "";
  const data = await page.request.get(`${on(path)}/__data.json`);
  const found: Record<string, Set<string>> = {};
  const note = (text: string, where: string) => {
    for (const tag of pathsIn(text)) {
      const [id, ...field] = tag.split("/");
      const name = [id === doc("home").id ? "home" : "page", ...field].join("/");
      (found[name] ??= new Set()).add(where);
    }
  };
  const all = (texts: string[]) => {
    for (const one of texts) {
      const at = one.indexOf(": ");
      note(one.slice(at + 2), one.slice(0, at).replace("body script", "the page's JSON"));
    }
  };
  all(await textsOf(page, html));
  note(await data.text(), "__data.json");
  await alive(page);
  all(await textsOf(page));
  await openMenu(page);
  all((await textsOf(page)).filter((one) => one.startsWith("body h1")));
  return Object.fromEntries(
    Object.entries(found).map(([field, where]) => [field, [...where].sort().join(", ")]),
  );
}

const nav = Object.fromEntries([0, 1, 2, 3].map((n) => [`home/navigation/${n}/label`, "body h1"]));
const common = {
  ...nav,
  "home/logo/alt": "body img@alt",
  "home/background_image/alt": "body img@alt",
};
const title = { "page/title/0": "body h1, head meta[og:title]@content, head title" };
const each = (count: number, field: (n: number) => string, where: string) =>
  Object.fromEntries(Array.from({ length: count }, (_, n) => [field(n), where]));
const PLACES: Record<string, Record<string, string>> = {
  "": {
    "page/slices/0/primary/title_image/alt": "body img@alt",
    "page/slices/0/primary/subtitle": "body h3",
  },
  "/aed-programs": {
    ...title,
    "page/slices/0/primary/background_image/alt": "body img@alt",
    ...each(5, (n) => `page/slices/1/primary/cards/${n}/label`, "body h3"),
    "page/slices/1/primary/cards/1/icon/alt": "body img@alt",
    "page/slices/1/primary/cards/2/icon/alt": "body img@alt",
  },
  "/our-story": {
    ...title,
    "page/slices/0/primary/image/alt": "body img@alt",
    ...each(2, (n) => `page/slices/0/primary/body/${n}`, "body p"),
  },
  "/community": {
    ...title,
    "page/slices/0/primary/subheader/0": "body h3",
    "page/slices/0/primary/body/0": "body p",
    "page/slices/0/primary/body/2": "body p",
  },
  "/contact": {
    ...title,
    "page/slices/0/primary/heading": "body h3",
    "page/slices/0/primary/body/0": "body p",
  },
  "/fixtures": {
    ...title,
    ...each(2, (n) => `page/slices/0/primary/items/${n}/title`, "body p"),
    // An answer is drawn only while it is open.
    ...each(2, (n) => `page/slices/0/primary/items/${n}/body`, ""),
    "page/slices/1/primary/heading/0": "body h2",
    "page/slices/1/primary/buttonLabel": "body a",
    "page/slices/2/primary/text": "body h2",
    "page/slices/2/primary/hint": "body section@title",
    "page/slices/2/primary/rich/0": "body h3",
    // Inside the bold and the link that end these two.
    "page/slices/2/primary/rich/1": "body strong",
    "page/slices/2/primary/rich/2": "body a",
    ...each(2, (n) => `page/slices/2/primary/rich/${n + 3}`, "body li"),
    "page/slices/2/primary/picture/alt": "body img@alt",
    "page/slices/2/primary/picture/Phone/alt": "body img@alt",
    ...each(2, (n) => `page/slices/2/primary/rows/${n}/label`, "body li"),
    "page/slices/2/items/0/note": "body p",
  },
  "/endings": {
    ...title,
    "page/slices/0/primary/text": "body h2",
    "page/slices/0/primary/hint": "body section@title",
    ...each(ENDINGS.length, (n) => `page/slices/0/primary/rich/${n}`, "body p"),
    "page/slices/0/primary/picture/alt": "body img@alt",
    "page/slices/0/primary/picture/Phone/alt": "body img@alt",
    ...each(ENDINGS.length, (n) => `page/slices/0/primary/rows/${n}/label`, "body li"),
  },
};
test("T1 every place a tag lands, and no class, id, address or style is one", async ({
  browser,
}) => {
  onceOnly();
  const page = await open(browser);
  for (const path of ALL) {
    // The home page is a "home" itself: its slices are told as its own.
    const wanted = Object.entries({ ...common, ...PLACES[path] }).map(([field, where]) => [
      path === "" ? field.replace("page/", "home/") : field,
      // Each is in both of the page's data too.
      ["__data.json", ...(where === "" ? [] : [where]), "the page's JSON"].join(", "),
    ]);
    expect(await places(page, path), path).toEqual(Object.fromEntries(wanted));
  }
});

/** The texts and alts that were sent for an address, and those the page holds once it is alive. */
async function sentAndLive(page: Page, url: string, change?: (html: string) => string) {
  let sent = "";
  // A page that a test answers for is kept from our pictures by Chromium, and says so: only a plant is.
  if (change !== undefined) {
    await page.route(url, async (route) => {
      const response = await route.fetch();
      sent = change(await response.text());
      await route.fulfill({ response, body: sent });
    });
  }
  const answer = await page.goto(url);
  if (change === undefined) sent = (await answer?.text()) ?? "";
  await alive(page);
  await page.unrouteAll();
  const shown = (texts: string[]) =>
    texts.filter((one) =>
      /^(head title|body (?!script|style)\w+): *\S|@(alt|title|content): /.test(one),
    );
  return [shown(await textsOf(page, sent)), shown(await textsOf(page))] as const;
}
test("T2 the page takes over each text and alt as it was sent, and says nothing", async ({
  browser,
}) => {
  onceOnly();
  const page = await open(browser);
  const said: string[] = [];
  page.on("console", (message) => {
    if (/^(warning|error)$/.test(message.type()))
      said.push(`${message.location().url} ${message.text()}`);
  });
  page.on("pageerror", (error) => said.push(error.message));
  for (const path of ALL) {
    const [sent, live] = await sentAndLive(page, on(path));
    expect(sent.filter((one) => pathsIn(one).length > 0).length, path).toBeGreaterThan(3);
    expect(live, path).toEqual(sent);
  }
  // The demo has no such font to serve, with or without tags. WebKit on Linux speaks of a header that
  // no page of ours needs, tagged or not.
  const OTHER = /\/fonts\/PPMori-SemiBold\.otf|not cross-origin isolated/;
  expect(said.filter((one) => !OTHER.test(one))).toEqual([]);
  // Svelte puts a text right without a word, so the check must see that it did: a text that was sent
  // with other words, and one that was sent without its tag.
  const url = on("/contact");
  const changes = [
    (html: string) => html.replace(/(<h1[^>]*>)Contact/, "$1Planted"),
    (html: string) => html.replace(/<h1[^>]*>Contact Us[^<]*/, strip),
  ];
  for (const change of changes) {
    const [sent, live] = await sentAndLive(page, url, change);
    expect(live).not.toEqual(sent);
  }
});

const shot = (page: Page) => page.screenshot({ fullPage: true, animations: "disabled" });
for (const path of ALL) {
  test(`T3 ${path || "/"} is the same picture, and reads the same, with and without tags`, async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const page = await open(browser);
    const look = async (url: string) => {
      await visit(page, url);
      const aria = await page.locator("body").ariaSnapshot();
      return { aria, whole: await shot(page) };
    };
    const without = await look(off(path));
    // Two of the same are the same, and half a pixel more in one heading is not.
    expect(without.whole.equals((await look(off(path))).whole), "the page twice").toBe(true);
    await page.addStyleTag({ content: "h1, h2, h3 { letter-spacing: 0.5px !important }" });
    expect(without.whole.equals(await shot(page)), "a plant").toBe(false);

    const tagged = await look(on(path));
    expect(pathsIn(tagged.aria).length).toBeGreaterThan(0);
    expect(strip(tagged.aria)).toBe(without.aria);
    expect(tagged.whole.equals(without.whole), "with its tags").toBe(true);
    if (path !== "/fixtures") return;
    // The menu, and an open answer.
    const opened = async (url: string) => {
      await visit(page, url);
      await page.getByRole("button", { name: /^What does it cost/ }).click();
      await expect(page.getByRole("region")).toHaveText(/^Ask us\./);
      const answer = await shot(page);
      await openMenu(page);
      return [answer, await shot(page)] as const;
    };
    const [[answer, menu], [tagAnswer, tagMenu]] = [
      await opened(off(path)),
      await opened(on(path)),
    ];
    expect(answer.equals(without.whole)).toBe(false);
    expect(tagAnswer.equals(answer), "an open answer").toBe(true);
    expect(tagMenu.equals(menu), "the menu").toBe(true);
  });
}

/** The lines each text is set in, at each width. */
async function linesAt(page: Page, widths: number[]): Promise<Record<number, string>> {
  const out: Record<number, string> = {};
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    out[width] = await page.evaluate(async () => {
      const lines = () => {
        const out: string[] = [];
        const range = document.createRange();
        const walk = document.createTreeWalker(document.body, 4);
        for (let node = walk.nextNode(); node; node = walk.nextNode()) {
          range.selectNodeContents(node);
          for (const { x, y, width, height } of range.getClientRects()) {
            // Firefox gives one of no size at the end of a page, or not, whatever the page.
            if (width === 0 && height === 0) continue;
            out.push([x, y, width, height].map((n) => n.toFixed(2)).join());
          }
        }
        return out.join(" ");
      };
      // The site eases some of its boxes into place, and its scripts may move more: until it is still.
      for (let before = ""; ;) {
        for (const one of document.getAnimations()) one.finish();
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        // A new width can ask for another size of a picture, and the page moves when that is there.
        await Promise.all(
          Array.from(document.images, (img) => img.decode().catch(() => undefined)),
        );
        const now = lines();
        if (now === before) return now;
        before = now;
      }
    });
  }
  return out;
}
test("T4 no line of text breaks or moves for a tag, at any width from 320 to 1440", async ({
  browser,
}) => {
  onceOnly();
  test.setTimeout(240_000);
  const page = await open(browser);
  for (const path of ALL) {
    // The endings at each 8 pixels: all that turned a page red did so there, at every width. The
    // others, for their own fonts and boxes, at each 40.
    const step = path === "/endings" ? 8 : 40;
    const widths = Array.from({ length: (1440 - 320) / step + 1 }, (_, n) => 320 + step * n);
    await visit(page, off(path));
    const without = await linesAt(page, widths);
    // The boxes that differ, at the first width where any does.
    const moved = (lines: Record<number, string>) => {
      const at = widths.filter((width) => lines[width] !== without[width]);
      const [now, before] = [lines, without].map((all) => (all[at[0] ?? 0] ?? "").split(" "));
      const first = now?.flatMap((box, n) =>
        box === before?.[n] ? [] : [`${before?.[n]} > ${box}`],
      );
      return at.length === 0
        ? []
        : [`${at.length} widths, from ${at[0]}`, ...(first ?? []).slice(0, 9)];
    };
    await visit(page, on(path));
    const red = moved(await linesAt(page, widths));
    if (red.length > 0) {
      // Is it the tags, or does the page without them move too?
      await visit(page, off(path));
      expect(moved(await linesAt(page, widths)), `${path} twice`).toEqual([]);
    }
    expect(red, path).toEqual([]);
    if (path !== "/endings") continue;
    // A tag after the space at the end, where the proof of concept put it, is seen.
    await page.evaluate(() => {
      const walk = document.createTreeWalker(document.body, 4);
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        node.nodeValue = (node.nodeValue ?? "").replace(/(\u034f.+\u034f)(\s+)$/u, "$2$1");
      }
    });
    const planted = await linesAt(page, widths);
    expect(widths.filter((width) => planted[width] === without[width])).toEqual([]);
  }
});

// A sign as it is or as code writes it, and the encoder's own number.
const TAGS =
  /[\u034f\u{e0120}-\u{e017e}]|\\u034f|\\u\{0*34f\}|\\udb40|\\u\{?e01[2-7]|&#(847|x0*34f);|0xe0100|917760/iu;
function holders(dir: string): string[] {
  const all = readdirSync(dir, { recursive: true, withFileTypes: true });
  return all
    .filter((one) => one.isFile() && /\.(html|m?js|json|css|svg|txt|xml|map)$/.test(one.name))
    .map((one) => join(one.parentPath, one.name))
    .filter((file) => TAGS.test(readFileSync(file, "utf8")));
}
test("T5 what is built for the public holds no hidden sign, and nothing that makes one", async () => {
  onceOnly();
  const output = join(APP, ".svelte-kit/output");
  for (const dir of [join(APP, "build"), join(output, "client"), join(output, "prerendered")]) {
    expect(readdirSync(dir).length, dir).toBeGreaterThan(0);
    expect(holders(dir)).toEqual([]);
  }
  // The same search finds the encoder where it is, on the server, and each way of writing a sign.
  expect(holders(join(output, "server")).length).toBeGreaterThan(0);
  const plants = {
    "text.html": `<h1>Contact${encode("a/0")}</h1>`,
    "data.json": JSON.stringify({ title: encode("a/0") }),
    "one.svg": "<text>a\u{e0161}</text>",
    "entity.html": "<h1>Contact&#847;</h1>",
    "entity-16.html": "<h1>Contact&#x34F;</h1>",
    "escape.js": String.raw`export const a = "\u034F";`,
    "escape-long.js": String.raw`export const a = "\u{34f}";`,
    "half.js": String.raw`export const a = "\uDB40\uDD61";`,
    "range.js": String.raw`export const a = /[\u{E0120}-\u{E017E}]/gu;`,
    "encoder.js": "export const a = (c) => String.fromCodePoint(917760 + c);",
    "encoder-16.js": "export const a = (c) => String.fromCodePoint(0xE0100 + c);",
  };
  const planted = test.info().outputPath("planted");
  mkdirSync(planted, { recursive: true });
  for (const [name, text] of Object.entries(plants)) writeFileSync(join(planted, name), text);
  writeFileSync(
    join(planted, "clean.html"),
    "<h1>A flag \u{1f3f4}\u{e0075}\u{e007f} \u2764\ufe0f</h1>",
  );
  expect(
    holders(planted)
      .map((file) => basename(file))
      .sort(),
  ).toEqual(Object.keys(plants).sort());
});
