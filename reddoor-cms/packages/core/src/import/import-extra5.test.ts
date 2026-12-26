import { describe, expect, it } from "vitest";
import { caltexInput, readFixture } from "../schema/caltex-fixtures.ts";
import { loadSchema } from "../schema/load.ts";
import { prepareDocuments, type Prepared } from "./prepare.ts";

// Rows from review round 5 of task 04b, for the lines of fix 4.

type Obj = Record<string, unknown>;

const HOST = "https://images.prismic.io/caltex-landing";
const EVIL = "//evil.example/x.jpg";
const schema = loadSchema(caltexInput());
const fixtures = readFixture("content/documents.json") as Obj[];

const picture = (id: string, name = "pic"): Obj => ({
  url: `${HOST}/${id}_${name}.png`,
  id,
  dimensions: { width: 4, height: 4 },
});
const link = (keys: Obj = {}): Obj => ({ link_type: "Document", id: "x", ...keys });

// contact with `extra` as an unknown field.
function prepared(extra: unknown): Prepared {
  const doc = structuredClone(fixtures.find((candidate) => candidate.uid === "contact") ?? {});
  Object.assign(doc.data as Obj, { slices: [], meta_image: {}, extra });
  return prepareDocuments(schema, "caltex-landing", [doc]);
}

const issuesOf = (extra: unknown): string[][] =>
  prepared(extra).issues.map((issue) => [issue.code, issue.path]);

function storedOf(extra: unknown): unknown {
  const { issues, documents } = prepared(extra);
  expect(issues).toEqual([]);
  return (JSON.parse(documents[0]?.data ?? "{}") as Obj).extra;
}

describe("fix 4, more rows: a Document link's keys", () => {
  // D10
  it("walks a list under a key, inside a file and outside one", () => {
    expect(issuesOf({ ...picture("A"), edit: link({ text: [{ url: EVIL }] }) })).toEqual([
      ["foreign_asset", "documents/0/extra/edit/text/0/url"],
    ]);
    const outside = prepared(link({ text: [picture("B")] }));
    expect(outside.issues).toEqual([]);
    expect(outside.assets.map((asset) => asset.id)).toEqual(["B"]);
    expect(outside.leftovers).toEqual([]);
  });

  // D02
  it("judges no address under a key of a link that is not inside a file", () => {
    const own = link({ text: { url: EVIL } });
    expect(storedOf(own)).toEqual(own);
  });

  // D04
  it("counts a file under a key as one of the import's files", () => {
    expect(issuesOf([picture("A", "one"), link({ text: picture("A", "two") })])).toEqual([
      ["asset_conflict", "documents/0/extra/1/text/url"],
    ]);
    // And the other way round: a file met first under a key counts for the files after it.
    expect(issuesOf([link({ text: picture("A", "two") }), picture("A", "one")])).toEqual([
      ["asset_conflict", "documents/0/extra/1/url"],
    ]);
  });

  // D07
  it("keeps a key whose value is empty or null", () => {
    const own = link({ key: null, text: "", target: "" });
    expect(storedOf(own)).toEqual(own);
  });

  // D06: the validator counts a key with no value, and takes 200,000 values.
  it("adds no key that a link does not have", () => {
    expect(issuesOf(Array.from({ length: 30_000 }, () => link()))).toEqual([]);
  });
});

describe("fix 3, more rows: linkTo", () => {
  // O18
  it("is let past as a file's own key, and not deeper in the file", () => {
    expect(issuesOf({ ...picture("A"), linkTo: { url: EVIL } })).toEqual([]);
    expect(issuesOf({ ...picture("A"), edit: { linkTo: { url: EVIL } } })).toEqual([
      ["foreign_asset", "documents/0/extra/edit/linkTo/url"],
    ]);
  });
});
