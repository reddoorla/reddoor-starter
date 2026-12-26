import { describe, expect, it } from "vitest";
import { caltexInput, readFixture } from "../schema/caltex-fixtures.ts";
import { loadSchema } from "../schema/load.ts";
import { prepareDocuments } from "./prepare.ts";

// Rows from review round 4 of task 04b, for the lines of fix 3.

type Obj = Record<string, unknown>;

const HOST = "https://images.prismic.io/caltex-landing";
const EVIL = "//evil.example/x.jpg";
const schema = loadSchema(caltexInput());
const fixtures = readFixture("content/documents.json") as Obj[];

const file = (id: string): Obj => ({ url: `${HOST}/${id}_pic.png`, id });
const picture = (id: string): Obj => ({ ...file(id), dimensions: { width: 4, height: 4 } });

// contact with `extra` as an unknown field.
function issuesOf(extra: unknown): string[][] {
  const doc = structuredClone(fixtures.find((candidate) => candidate.uid === "contact") ?? {});
  Object.assign(doc.data as Obj, { slices: [], meta_image: {}, extra });
  return prepareDocuments(schema, "caltex-landing", [doc]).issues.map((issue) => [
    issue.code,
    issue.path,
  ]);
}

describe("fix 3, more rows: an address inside a file", () => {
  // O14, V09: Prismic gives a Media link to a PDF no dimensions.
  it("is refused in a Media link that has no dimensions", () => {
    const media = { ...file("A"), link_type: "Media", name: "a.pdf", kind: "document" };
    expect(issuesOf(media)).toEqual([]);
    expect(issuesOf({ ...media, edit: { url: EVIL } })).toEqual([
      ["foreign_asset", "documents/0/extra/edit/url"],
    ]);
  });

  // V18
  it("is refused in each item of a list, not only the first", () => {
    expect(issuesOf({ ...picture("A"), more: [{ url: "/a" }, { url: EVIL }] })).toEqual([
      ["foreign_asset", "documents/0/extra/more/1/url"],
    ]);
  });

  // V15
  it("is refused in a file that a picture's own link points to", () => {
    const linkTo = { ...file("B"), link_type: "Media", edit: { url: EVIL } };
    expect(issuesOf({ ...picture("A"), linkTo })).toEqual([
      ["foreign_asset", "documents/0/extra/linkTo/edit/url"],
    ]);
  });

  // V13, V14: linkTo is let past by its name, and no other key is.
  it("is let past under linkTo whatever that holds, and under no key like it", () => {
    expect(issuesOf({ ...picture("A"), linkTo: { url: EVIL } })).toEqual([]);
    expect(issuesOf({ ...picture("A"), link: { url: EVIL } })).toEqual([
      ["foreign_asset", "documents/0/extra/link/url"],
    ]);
  });

  // O05, V04: one that cannot be parsed. V26, V27: a scheme, however it is spelled.
  it.each([
    "//[x",
    "//evil.example:99999/x",
    " https:evil.example/x.jpg",
    "HTTPS:evil.example/x.jpg",
  ])("is refused, and does not throw, as %j", (url) => {
    expect(issuesOf({ ...picture("A"), edit: { url } })).toEqual([
      ["foreign_asset", "documents/0/extra/edit/url"],
    ]);
  });
});
