import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/svelte";
import { NotFoundError, ParsingError, RepositoryNotFoundError } from "@prismicio/client";

import CtaBanner from "$lib/slices/CtaBanner/index.svelte";

import { loadPage, type PageClient } from "./page-load";

const doc = {
  uid: "about",
  type: "page",
  data: { title: [{ type: "heading1", text: "About", spans: [] }], slices: [] },
} as never;

const clientThat = (behaviour: () => Promise<never> | Promise<typeof doc>) =>
  ({ getByUID: behaviour }) as unknown as PageClient;

describe("loadPage", () => {
  it("returns the document plus its head payload", async () => {
    const client = clientThat(async () => doc);
    await expect(loadPage(client, "about")).resolves.toMatchObject({
      page: doc,
      title: "About",
    });
  });

  it("turns a Prismic miss into a 404", async () => {
    const client = clientThat(async () => {
      throw new NotFoundError("No documents were returned", "https://x", undefined);
    });
    await expect(loadPage(client, "missing")).rejects.toMatchObject({
      status: 404,
    });
  });

  it("rethrows anything that is not a miss so outages stay loud", async () => {
    const boom = new Error("ECONNRESET");
    const client = clientThat(async () => {
      throw boom;
    });
    await expect(loadPage(client, "about")).rejects.toBe(boom);
  });

  // The message is the one the real client threw against the-pointe-burbank on
  // 2026-12-15, when the repository had a `page` model but no published page.
  it("turns 'no page was ever published' into a 404", async () => {
    const client = clientThat(async () => {
      throw new ParsingError(
        "[function at(..)] unexpected field 'my.page.uid' on line:1 col:6 in query '[[at(my.page.uid, \"contact\")]]'",
        "https://x",
        undefined,
      );
    });
    await expect(loadPage(client, "contact")).rejects.toMatchObject({ status: 404 });
  });

  it("rethrows any other parsing error so a malformed query stays loud", async () => {
    const bad = new ParsingError("unexpected field 'my.page.titel'", "https://x", undefined);
    const client = clientThat(async () => {
      throw bad;
    });
    await expect(loadPage(client, "about")).rejects.toBe(bad);
  });

  it("answers 404 for a backslash or control character without querying", async () => {
    let queried = 0;
    const client = clientThat(async () => {
      queried++;
      return doc;
    });
    for (const uid of ["foo\\", '\\"', "a\nb", "a\tb", "a\rb", "a\u0000b", "a\u007fb"]) {
      await expect(loadPage(client, uid)).rejects.toMatchObject({ status: 404 });
    }
    expect(queried).toBe(0);
  });

  it("rethrows a wrong repository name instead of calling it a 404", async () => {
    const wrongRepo = new RepositoryNotFoundError("Repository not found", "https://x", undefined);
    const client = clientThat(async () => {
      throw wrongRepo;
    });
    await expect(loadPage(client, "about")).rejects.toBe(wrongRepo);
  });
});

// The client is routes-free ($lib/prismicio), so the API sends a document link
// with no `url`, and `PrismicLink` — the slices' button, and the default for
// every rich-text hyperlink — reads `url` alone: an <a> with no href
// (roalson-interests#10).
describe("loadPage — document links reach the page with an href", () => {
  afterEach(() => cleanup());

  it("renders a CTA and a rich-text link to documents at their routes", async () => {
    const link = (uid: string) => ({
      link_type: "Document",
      id: uid,
      type: "page",
      uid,
      tags: [],
      lang: "en-us",
      isBroken: false,
    });
    const about = {
      uid: "about",
      type: "page",
      data: {
        title: [{ type: "heading1", text: "About", spans: [] }],
        slices: [
          {
            slice_type: "cta_banner",
            variation: "default",
            primary: {
              heading: [
                {
                  type: "heading2",
                  text: "Meet the team",
                  spans: [{ start: 9, end: 13, type: "hyperlink", data: link("our-team") }],
                },
              ],
              buttonLabel: "Get in touch",
              buttonLink: link("home"),
              background: "light",
            },
            items: [],
          },
        ],
      },
    } as never;
    const { page } = await loadPage(
      clientThat(async () => about),
      "about",
    );
    const { getByRole } = render(CtaBanner, {
      props: { slice: (page.data.slices as never[])[0] },
    });
    expect(getByRole("link", { name: "Get in touch" }).getAttribute("href")).toBe("/");
    expect(getByRole("link", { name: "team" }).getAttribute("href")).toBe("/our-team");
  });
});
