// Tests E1, E2, E6 and E7: what each of the five pages shows, its pictures, what the browser
// reports while it loads them, and that nothing scrolls inside the page.
import { expect, test, type Page } from "@playwright/test";
import { CONTACT } from "../../src/lib/constants/contact.ts";
import { blocks, doc, norm, pictureUrls, plain, slice, type FixtureDoc } from "./helpers.ts";

interface Row {
  path: string;
  title: string;
  headings: [level: number, text: string][];
  pictures: number;
  texts: string[];
}

const home = doc("home");
const aed = doc("page", "aed-programs");
const story = doc("page", "our-story");
const community = doc("page", "community");
const contact = doc("page", "contact");

const labels = (of: FixtureDoc) =>
  (slice(of, "icon_grid").primary.cards as { label: unknown }[]).map((card) => plain(card.label));

const subtitle = plain(slice(home, "home_hero").primary.subtitle);
const communityHeading = plain(slice(community, "community_feature").primary.subheader);
const filledParagraphs = blocks(slice(community, "community_feature").primary.body)
  .map(norm)
  .filter((text) => text !== "");
const storyParagraphs = blocks(slice(story, "image_and_text").primary.body).map(norm);
const contactHeading = plain(slice(contact, "image_and_text").primary.heading);
const contactBody = blocks(slice(contact, "image_and_text").primary.body).map(norm);

// The table of tests E, row by row. Pictures count every <img>, shown or not.
const rows: Row[] = [
  {
    path: "/",
    title: "Caltex Medical",
    headings: [[3, subtitle]],
    pictures: 6,
    texts: [subtitle],
  },
  {
    path: "/aed-programs",
    title: "AED Programs | Caltex Medical",
    headings: [[1, "AED Programs"], ...labels(aed).map((text): [number, string] => [3, text])],
    pictures: 10,
    texts: labels(aed),
  },
  {
    path: "/our-story",
    title: "Our Story | Caltex Medical",
    headings: [[1, "Our Story"]],
    pictures: 4,
    texts: storyParagraphs,
  },
  {
    path: "/community",
    title: "Grants & Community | Caltex Medical",
    headings: [
      [1, "Grants & Community"],
      [3, communityHeading],
    ],
    pictures: 5,
    texts: filledParagraphs,
  },
  {
    path: "/contact",
    title: "Contact Us | Caltex Medical",
    headings: [
      [1, "Contact Us"],
      [3, contactHeading],
    ],
    pictures: 4,
    texts: [contactBody[0] ?? "", CONTACT.email, CONTACT.phoneDisplay],
  },
];

// Every address of a picture is asked for once a project, not once a page: the background is on
// all five pages.
const checked = new Set<string>();

async function headings(page: Page): Promise<[number, string][]> {
  const found = await page.evaluate(() =>
    Array.from(document.querySelectorAll("h1, h2, h3, h4, h5, h6")).map((el) => [
      Number(el.tagName.slice(1)),
      el.textContent ?? "",
    ]),
  );
  return found
    .map(([level, text]) => [level, norm(String(text))] as [number, string])
    .filter(([, text]) => text !== "");
}

// The problems the browser reports for a page while it loads (test E6).
function watch(page: Page): string[] {
  const problems: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" || message.type() === "warning") {
      problems.push(`console ${message.type()}: ${message.text()}`);
    }
  });
  page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
  page.on("requestfailed", (request) => problems.push(`failed request: ${request.url()}`));
  page.on("response", (response) => {
    if (response.status() >= 300) problems.push(`answer ${response.status()}: ${response.url()}`);
  });
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.protocol === "data:") return;
    if (url.host !== "localhost:4173") problems.push(`request to ${request.url()}`);
  });
  return problems;
}

for (const row of rows) {
  test(`E1 ${row.path}: its row and its title`, async ({ page }) => {
    const response = await page.goto(row.path);
    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle(row.title);
    expect(await headings(page)).toEqual(row.headings);
    await expect(page.locator("img")).toHaveCount(row.pictures);
    // The footer repeats the contact details on every page, so the row's texts are looked for in
    // the page's own sections, not in the footer.
    for (const text of row.texts) {
      await expect(page.locator("main > *:not(footer)").getByText(text).first()).toBeVisible();
    }
  });

  test(`E2 ${row.path}: every picture loads, and the browser reports nothing`, async ({ page }) => {
    const problems = watch(page);
    await page.goto(row.path);
    const pictures = page.locator("img");
    const count = await pictures.count();
    for (let index = 0; index < count; index++) {
      const picture = pictures.nth(index);
      await picture.evaluate((el) => el.scrollIntoView());
      await expect
        .poll(
          () => picture.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0),
          {
            timeout: 20_000,
          },
        )
        .toBe(true);
    }
    for (const url of await pictureUrls(page)) {
      if (checked.has(url)) continue;
      checked.add(url);
      const response = await page.request.get(url, { maxRedirects: 0 });
      expect(response.status(), url).toBe(200);
      expect(response.headers()["content-type"], url).toMatch(/^image\//);
    }
    expect(problems).toEqual([]);
  });
}

// Home holds its AED twice, one for narrow screens and one for wide. Without the styles both show.
test("E1 /: one of the two AED pictures shows, whatever the width", async ({ page }) => {
  await page.goto("/");
  const { id } = slice(home, "home_hero").primary.aed_image as { id: string };
  const aeds = page.locator(`img[src*="${id}"]`);
  await expect(aeds).toHaveCount(2);
  await expect(aeds.filter({ visible: true })).toHaveCount(1);
});

// Test E7. The detector first sees a box that scrolls and a page 200 pixels wider than the window
// (both removed again), then reports nothing on the page.
async function scrollers(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found: string[] = [];
    for (const el of Array.from(document.querySelectorAll("*"))) {
      if (el === document.documentElement || el === document.body) continue;
      const style = getComputedStyle(el);
      const scrolls =
        ["auto", "scroll"].includes(style.overflowX) ||
        ["auto", "scroll"].includes(style.overflowY);
      if (scrolls && (el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight)) {
        found.push(el.id ? `${el.tagName.toLowerCase()}#${el.id}` : el.tagName.toLowerCase());
      }
    }
    return found;
  });
}

async function sideways(page: Page): Promise<number> {
  return page.evaluate(() => {
    window.scrollTo({ left: 9999 });
    return window.scrollX;
  });
}

for (const row of rows) {
  test(`E7 ${row.path}: nothing scrolls inside the page`, async ({ page }) => {
    await page.goto(row.path);
    await page.evaluate(() => {
      const box = document.createElement("div");
      box.id = "probe-scroll";
      box.style.cssText = "overflow:auto;height:40px;width:100px";
      box.innerHTML = '<div style="height:200px;width:300px">probe</div>';
      document.body.append(box);
      const wide = document.createElement("div");
      wide.id = "probe-wide";
      wide.style.cssText = `width:${window.innerWidth + 200}px;height:4px`;
      document.body.append(wide);
    });
    expect(await scrollers(page)).toEqual(["div#probe-scroll"]);
    expect(await sideways(page)).toBeGreaterThan(0);
    await page.evaluate(() => {
      document.getElementById("probe-scroll")?.remove();
      document.getElementById("probe-wide")?.remove();
    });

    expect(await scrollers(page)).toEqual([]);
    expect(await sideways(page)).toBe(0);
  });
}
