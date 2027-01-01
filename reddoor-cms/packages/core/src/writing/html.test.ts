// HTML can spell a tag in plain letters: task 23 reads a path as untrusted. docs/tasks/22-tags.md.
import { expect, it } from "vitest";
import { loadSchema } from "../schema/load.ts";
import { encode, pathsIn } from "../tags.ts";
import { checkData } from "./check.ts";
const schema = loadSchema({
  customTypes: [
    {
      id: "p",
      label: "p",
      repeatable: true,
      json: { Main: { html: { type: "Text" }, link: { type: "Link" } } },
    },
  ],
  slices: [],
});
const o = { schema, publicOrigin: "https://www.example.com" };
it("entities are stored, and read as a tag once a browser has parsed them", () => {
  const html = `<p>Words${Array.from(encode("other/title"), (c) => `&#${c.codePointAt(0)};`).join("")}</p>`;
  const { json } = checkData(o, "p", { html });
  const drawn = (JSON.parse(json) as { html: string }).html.replace(/&#(\d+);/g, (_, n) =>
    String.fromCodePoint(Number(n)),
  );
  expect(pathsIn(drawn)).toEqual(["other/title"]);
});
it("a save cannot make a Web or Media link that carries data", () => {
  for (const link_type of ["Web", "Media", "Any"])
    expect(() =>
      checkData(o, "p", {
        link: { link_type, url: "", id: "other", type: "p", data: { html: "Words here" } },
      }),
    ).toThrow();
});
