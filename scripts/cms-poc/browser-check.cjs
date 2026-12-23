/* eslint-disable @typescript-eslint/no-require-imports */
// Drives the CMS proof of concept at 1280, 900 and 390 and prints raw results.
const { chromium } = require("playwright");
const out = process.argv[2];
const base = "http://localhost:5199";
const strip = (s) => s.replace(/[\u2063\u2064\u200B\u200C]/g, "");
(async () => {
  const browser = await chromium.launch();
  const results = [];
  const check = (width, name, pass, detail) => {
    results.push({ width, name, pass, detail });
    console.log(`${pass ? "PASS" : "FAIL"} ${width} ${name} :: ${detail}`);
  };
  for (const width of [1280, 900, 390]) {
    const ctx = await browser.newContext({
      viewport: { width, height: 900 },
      deviceScaleFactor: 2,
      hasTouch: width === 390,
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await page.goto(`${base}/dev/cms-poc`, { waitUntil: "networkidle" });
    await page.waitForSelector("[data-cms-root] [data-slice-type]");

    await page.addStyleTag({
      content:
        "html.shot [data-cms-bar],html.shot [data-cms-outline],html.shot [data-cms-status]{visibility:hidden}",
    });
    const shotMode = (on) =>
      page.evaluate((v) => document.documentElement.classList.toggle("shot", v), on);
    // 0. control: with editing OFF nothing is tagged; with it ON, text is tagged but looks the same.
    const tagged = await page.evaluate(() =>
      /\u2063/.test(document.querySelector("[data-cms-root]").textContent),
    );
    const order0 = await page.$$eval("[data-cms-root] [data-slice-type]", (els) =>
      els.map((e) => e.dataset.sliceType),
    );
    await page.locator("[data-cms-status] input").uncheck();
    const untagged = await page.evaluate(
      () => !/\u2063/.test(document.querySelector("[data-cms-root]").textContent),
    );
    const boxesOff = await page.$$eval("[data-cms-root] [data-slice-type]", (els) =>
      els.map((e) => Math.round(e.getBoundingClientRect().height)),
    );
    await shotMode(true);
    const shotOff = await page.locator("[data-cms-root]").screenshot();
    const shotOff2 = await page.locator("[data-cms-root]").screenshot();
    await shotMode(false);
    await page.locator("[data-cms-status] input").check();
    await shotMode(true);
    const boxesOn = await page.$$eval("[data-cms-root] [data-slice-type]", (els) =>
      els.map((e) => Math.round(e.getBoundingClientRect().height)),
    );
    const shotOn = await page.locator("[data-cms-root]").screenshot();
    await shotMode(false);
    const sharp = require("/home/user/reddoor-starter/node_modules/sharp");
    const raw = async (b) => sharp(b).raw().toBuffer();
    const countDiff = async (a, b) => {
      const [x, y] = [await raw(a), await raw(b)];
      let n = 0;
      for (let i = 0; i < x.length; i += 3)
        if (x[i] !== y[i] || x[i + 1] !== y[i + 1] || x[i + 2] !== y[i + 2]) n++;
      return n;
    };
    const controlDiff = await countDiff(shotOff, shotOff2);
    const tagDiff = await countDiff(shotOff, shotOn);
    require("fs").writeFileSync(`${out}/poc-${width}-untagged.png`, shotOff);
    require("fs").writeFileSync(`${out}/poc-${width}-tagged.png`, shotOn);
    check(
      width,
      "tags present only in edit mode",
      tagged && untagged,
      `on=${tagged} off-clean=${untagged}`,
    );
    check(
      width,
      "tagging changes no slice height",
      JSON.stringify(boxesOff) === JSON.stringify(boxesOn),
      `off=${boxesOff} on=${boxesOn}`,
    );
    check(
      width,
      "control: two untagged shots are identical",
      controlDiff === 0,
      `differing pixels=${controlDiff}`,
    );
    check(width, "tagged render is pixel-identical", tagDiff === 0, `differing pixels=${tagDiff}`);

    // 1. hover a heading: the overlay names its field path.
    const h1 = page.locator("[data-cms-root] h1").first();
    await h1.hover();
    const label = await page
      .locator("[data-cms-outline] span")
      .textContent()
      .catch(() => null);
    check(width, "hover names the field", label === "0/primary/heading/0/text", `label=${label}`);
    await page.screenshot({ path: `${out}/poc-${width}-hover.png` });

    // 2. click, type, blur: the document and the page both change.
    await h1.click();
    await page.keyboard.press("ControlOrMeta+a");
    const t0 = Date.now();
    await page.keyboard.type("Edited on the page");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() =>
      document
        .querySelector("[data-cms-status]")
        .textContent.includes("set 0/primary/heading/0/text"),
    );
    const ms = Date.now() - t0;
    const h1text = strip(await page.locator("[data-cms-root] h1").first().textContent());
    check(
      width,
      "inline edit of a rich-text heading",
      h1text === "Edited on the page",
      `h1="${h1text}" (${ms} ms incl. typing)`,
    );

    // 3. plain Text field inside a link (the CTA label): edits, does not navigate.
    const cta = page.locator('[data-slice-type="hero"] a').first();
    await cta.click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Start here");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(150);
    const ctaText = strip(
      await page.locator('[data-slice-type="hero"] a').first().textContent(),
    ).trim();
    const href = await page.locator('[data-slice-type="hero"] a').first().getAttribute("href");
    check(
      width,
      "link label edits without navigating, href untouched",
      ctaText === "Start here" &&
        href === "https://example.com" &&
        page.url().endsWith("/dev/cms-poc"),
      `text="${ctaText}" href=${href}`,
    );

    // 4. paragraph with a bold span: refused for inline edit, routed to a rich-text editor.
    await page.locator('[data-slice-type="lead_text"] strong').click();
    await page.waitForTimeout(100);
    const status = await page.locator("[data-cms-status]").textContent();
    check(
      width,
      "marked-up paragraph is routed to the rich-text editor",
      status.includes("has inline marks"),
      status.slice(0, 120).replace(/\s+/g, " "),
    );

    // 5. image: addressable through alt.
    page.once("dialog", (d) => d.accept("New alt text"));
    await page.locator('[data-slice-type="media_text"] img').click();
    await page.waitForTimeout(150);
    const alt = strip(await page.locator('[data-slice-type="media_text"] img').getAttribute("alt"));
    check(width, "image field reached through its alt", alt === "New alt text", `alt="${alt}"`);

    // 6. slice toolbar: move the hero down, duplicate, remove.
    await page.locator('[data-slice-type="hero"]').hover({ position: { x: 20, y: 150 } });
    await page.waitForSelector("[data-cms-bar] button");
    const btn = await page.locator("[data-cms-bar] button").first().boundingBox();
    await page.screenshot({ path: `${out}/poc-${width}-toolbar.png` });
    await page.getByRole("button", { name: "Move slice down" }).click();
    await page.waitForTimeout(150);
    const order1 = await page.$$eval("[data-cms-root] [data-slice-type]", (els) =>
      els.map((e) => e.dataset.sliceType),
    );
    check(
      width,
      "reorder",
      order1[0] === "lead_text" && order1[1] === "hero",
      `${order0} -> ${order1}`,
    );
    await page.locator('[data-slice-type="hero"]').hover({ position: { x: 20, y: 150 } });
    await page.getByRole("button", { name: "Duplicate slice" }).click();
    await page.waitForTimeout(150);
    const n2 = await page.locator('[data-slice-type="hero"]').count();
    await page
      .locator('[data-slice-type="hero"]')
      .first()
      .hover({ position: { x: 20, y: 150 } });
    await page.getByRole("button", { name: "Remove slice" }).click();
    await page.waitForTimeout(150);
    const n3 = await page.locator('[data-slice-type="hero"]').count();
    check(
      width,
      "duplicate then remove",
      n2 === 2 && n3 === 1,
      `heroes after duplicate=${n2}, after remove=${n3}`,
    );
    check(
      width,
      "toolbar buttons are 44px touch targets",
      btn && btn.width >= 44 && btn.height >= 44,
      btn ? `${btn.width}x${btn.height}` : "no button",
    );
    await page.screenshot({ path: `${out}/poc-${width}-after.png`, fullPage: true });

    // 7. horizontal overflow from the overlay?
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    check(width, "overlay adds no sideways scroll", overflow <= 0, `overflow=${overflow}px`);
    const cp = await ctx.newPage();
    const cerr = [];
    cp.on("console", (m) => m.type() === "error" && cerr.push(m.text()));
    await cp.goto(`${base}/dev/a11y-fixtures`, { waitUntil: "networkidle" });
    await cp.close();
    const own = errors.filter((e) => !e.includes("ERR_INVALID_URL"));
    check(
      width,
      "no console or page errors beyond the fixture pixel's",
      own.length === 0,
      `poc errors=${errors.length} (${[...new Set(errors)].join(" | ") || "none"}); existing /dev/a11y-fixtures page, same data: pixel, errors=${cerr.length} (${[...new Set(cerr)].join(" | ") || "none"})`,
    );

    if (width === 390) {
      console.log(
        `NOT RUN ${width} framed editor :: the PoC frame is a fixed two-column grid whose 20rem panel leaves the page 70px; a phone needs the panel as a sheet`,
      );
      await ctx.close();
      continue;
    }
    // 8. framed: the editor hears edits and sets a Select the page cannot be clicked for.
    const fp = await ctx.newPage();
    await fp.goto(`${base}/dev/cms-poc/frame`, { waitUntil: "networkidle" });
    const frame = fp.frameLocator("iframe");
    await frame.locator("[data-cms-root] h1").first().click();
    await fp.keyboard.press("ControlOrMeta+a");
    await fp.keyboard.type("Heard by the editor");
    await fp.keyboard.press("Enter");
    await fp.waitForFunction(() =>
      document.querySelector("[data-cms-last]").textContent.includes("set 0/primary/heading"),
    );
    const heard = (await fp.locator("[data-cms-last]").textContent()).trim();
    const before = await frame.locator('[data-slice-type="cta_banner"]').getAttribute("class");
    await fp.locator("select").selectOption("light");
    await fp.waitForTimeout(250);
    const after = await frame.locator('[data-slice-type="cta_banner"]').getAttribute("class");
    check(
      width,
      "framed editor hears an on-page edit (postMessage up)",
      heard.includes("set 0/primary/heading/0/text"),
      heard,
    );
    check(
      width,
      "panel sets a Select and the page re-renders (postMessage down)",
      before !== after,
      `class before="${before}" after="${after}"`,
    );
    await fp.screenshot({ path: `${out}/poc-${width}-framed.png` });
    await ctx.close();
  }
  await browser.close();
  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  require("fs").writeFileSync(`${out}/poc-results.json`, JSON.stringify(results, null, 2));
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
