// Tests E17 and E18 of docs/tasks/14-writing.md: writing on the tests' own server, from a real page
// and over a real connection. Every write here is refused, so that no other test sees a change.
import { expect, test, type Page } from "@playwright/test";
import { EDITOR, SIGNED_IN, signIn } from "./helpers.ts";

const API = `${SIGNED_IN}/cms/api/v1`;

interface Shown {
  id: string;
  live: { revision: number; data: Record<string, unknown> };
}

async function contact(page: Page): Promise<Shown> {
  const { documents } = (await (await page.request.get(`${API}/documents?q=contact`)).json()) as {
    documents: { id: string; uid: string | null }[];
  };
  const id = documents.find(({ uid }) => uid === "contact")?.id ?? "";
  return (await page.request.get(`${API}/documents/${id}`)).json() as Promise<Shown>;
}

/** Sends a write from the page that is open, with its cookies and its own Origin. */
const send = (page: Page, method: string, path: string, body: unknown) =>
  page.evaluate(
    async ([method = "", url = "", body = ""]) => {
      try {
        const headers = { "Content-Type": "application/json" };
        const answer = await fetch(url, { method, headers, body, credentials: "include" });
        const { error } = (await answer.json()) as { error?: { code: string; field?: string } };
        return [answer.status, error?.code, error?.field];
      } catch {
        return ["not sent"];
      }
    },
    [method, `${API}/${path}`, JSON.stringify(body)],
  );

test("E17 a planted script is refused in every link of a real page, and the page is as it was", async ({
  page,
}) => {
  await signIn(page.context(), "editor");
  const before = await contact(page);
  await page.goto(`${SIGNED_IN}/contact`);
  const draft = `documents/${before.id}/draft`;
  const start = { base_revision: before.live.revision, release: "next-publish" };
  const planted = [
    { type: "embed", oembed: { html: "<script>alert(1)</script>" } },
    {
      type: "paragraph",
      text: "Go",
      spans: [
        {
          start: 0,
          end: 2,
          type: "hyperlink",
          data: { link_type: "Web", url: "java\nscript:alert(1)" },
        },
      ],
    },
  ];
  const put = (data: object) =>
    send(page, "PUT", draft, { ...start, data: { ...before.live.data, ...data } });
  expect(await put({ meta_image: { ...picture, url: "https://evil.example/x.png" } })).toEqual([
    400,
    "foreign_asset",
    "data/meta_image/url",
  ]);
  expect(await put({ raw_html: planted[0] })).toEqual([400, "unknown_field", "data/raw_html"]);
  expect(await put({ raw_html: planted[1] })).toEqual([
    400,
    "bad_link_scheme",
    "data/raw_html/spans/0/data",
  ]);
  expect(await send(page, "PUT", draft, { version: 7, data: before.live.data })).toEqual([
    409,
    "discarded",
    undefined,
  ]);
  const taken = { type: "page", uid: "contact", release: "next-publish" };
  expect(await send(page, "POST", "documents", taken)).toEqual([409, "address_taken", "uid"]);
  expect(await send(page, "POST", "documents", { type: "home", release: "next-publish" })).toEqual([
    409,
    "only_one",
    "type",
  ]);
  expect(await contact(page)).toEqual(before);
});

const picture = { alt: null, dimensions: { width: 10, height: 10 } };

test("E18 a write that is too large, or from another site, is answered and not made", async ({
  page,
}) => {
  await signIn(page.context(), "editor");
  await page.goto(`${SIGNED_IN}/contact`);
  const big = { type: "page", uid: "big", release: "next-publish", data: { x: "x".repeat(3e6) } };
  expect(await send(page, "POST", "documents", big)).toEqual([413, "too_large", undefined]);
  // Another host's page: the browser asks first, and is told no.
  await page.goto(`${EDITOR}/contact`);
  expect(await send(page, "POST", "documents", { ...big, data: {} })).toEqual(["not sent"]);
  // And the write itself, had it been let through.
  const headers = { Origin: EDITOR };
  const sent = await page.request.post(`${API}/documents`, { headers, data: { ...big, data: {} } });
  expect(sent.status()).toBe(403);
  const { documents } = (await (await page.request.get(`${API}/documents`)).json()) as {
    documents: unknown[];
  };
  expect(documents).toHaveLength(5);
});
