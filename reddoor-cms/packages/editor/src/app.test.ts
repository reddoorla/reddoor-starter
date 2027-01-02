// Tests U of docs/tasks/15-editor-app.md: what the app works out without a browser.
import {
  readTo,
  type DocumentSummary,
  type ListedInvite,
  type ListedPerson,
} from "@reddoorla/cms-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { addresses, landingAt, landings, needsSignIn, screenAt } from "./addresses.ts";
import { ask, refusal, send, serverNow, trouble } from "./api.ts";
import {
  forget,
  changedBy,
  counted,
  grouped,
  lastSeen,
  listed,
  readList,
  statusWord,
  waitingIn,
  type List,
} from "./pages.ts";
import { called, cameBy, howMany, isLower, isSending, maker, mayGive, news } from "./people.ts";
import { readSearch, writeSearch } from "./search.ts";
import { when } from "./when.ts";

const doc = (id: string, more: Partial<DocumentSummary> = {}): DocumentSummary => ({
  id,
  type: "page",
  lang: "en-us",
  title: id,
  uid: id,
  url: `/${id}`,
  status: "live",
  on_site: true,
  archived: false,
  release: null,
  changed: { by: "u1", name: null, at: "2026-01-01T00:00:00.000Z" },
  ...more,
});
const list = (documents: DocumentSummary[], more: Partial<List> = {}): List => ({
  search: { q: "", archived: false },
  documents,
  more: false,
  labels: new Map([
    ["home", "Home"],
    ["page", "Page"],
  ]),
  ...more,
});
const signal = () => new AbortController().signal;

afterEach(() => vi.unstubAllGlobals());

describe("U1 addresses", () => {
  it("each has a screen of its own", () => {
    const shown = addresses.map((path) => screenAt(path.replace(":id", "aB_-9"))?.name);
    const doors = ["signIn", "invite", "setup"];
    const screens = ["pages", "page", "help", "account", "people", "person"];
    expect(shown).toStrictEqual([...screens, ...doors]);
    expect(screenAt("/cms/people/aB_-9")).toStrictEqual({ name: "person", id: "aB_-9" });
    expect(screenAt("/cms/pages/aB_-9")).toStrictEqual({ name: "page", id: "aB_-9" });
    expect(screenAt(`/cms/pages/${"a".repeat(64)}`)).toBeDefined();
  });
  it.each([
    "/",
    "",
    "/cms/",
    "/CMS",
    "/cms/pages",
    "/cms/pages/",
    "/cms/pages/a/b",
    "/cms/pages/a.b",
    "/cms/pages/a%2Fb",
    `/cms/pages/${"a".repeat(65)}`,
    "/cms/pages/a\n",
    "/cms/help/x",
    "/cms/people/",
    "/cms/people/a/b",
    "/cms/people/a.b",
    `/cms/people/${"a".repeat(65)}`,
    "/cms/sign-in/",
    "/cms/Account",
    "constructor",
    "__proto__",
    "/x/cms",
    "/cms/api/v1/health",
    "/cms/media/a/b.png",
  ])("%j has none", (path) => {
    expect(screenAt(path)).toBeUndefined();
  });
});

describe("U2 the search in the address", () => {
  it.each([
    ["", { q: "", archived: false }, ""],
    ["?q=aed", { q: "aed", archived: false }, "?q=aed"],
    ["?q=%20aed%20kit%20", { q: "aed kit", archived: false }, "?q=aed+kit"],
    ["?q=%20", { q: "", archived: false }, ""],
    ["?archived=true", { q: "", archived: true }, "?archived=true"],
    ["?archived=1", { q: "", archived: false }, ""],
    ["?q=a&q=b&x=1", { q: "a", archived: false }, "?q=a"],
    ["?q=%26type%3Dx%23%25", { q: "&type=x#%", archived: false }, "?q=%26type%3Dx%23%25"],
    ["?q=%", { q: "%", archived: false }, "?q=%25"],
    ["?q=%F0%9F%98%80", { q: "😀", archived: false }, "?q=%F0%9F%98%80"],
  ])("%j", (search, wanted, written) => {
    expect(readSearch(search)).toStrictEqual(wanted);
    expect(writeSearch(wanted)).toBe(written);
  });
  it("is never longer than the API takes", () => {
    expect(readSearch(`?q=${"a".repeat(200)}`).q).toHaveLength(200);
    expect(readSearch(`?q=${"a".repeat(201)}`).q).toHaveLength(200);
    expect(readSearch(`?q=${"a".repeat(199)}%20b`).q).toHaveLength(199);
  });
});

describe("U3 what the API said", () => {
  const answered = async (answer: () => Response | Promise<Response>) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => answer()),
    );
    return ask("documents", signal());
  };
  const error =
    (status: number, code = "x") =>
    () =>
      Response.json({ error: { code, message: "Said by the server." } }, { status });
  const NO_SENSE = "The site didn't answer as it should. Try again in a minute.";
  const said = { message: "Said by the server.", field: undefined };
  it.each<[string, () => Response | Promise<Response>, unknown]>([
    ["200", () => Response.json({ a: 1 }), { kind: "ok", value: { a: 1 } }],
    ["401", error(401, "not_signed_in"), { kind: "signedOut" }],
    [
      "403",
      error(403, "sign_in_again"),
      { kind: "refused", ...said, code: "sign_in_again", status: 403 },
    ],
    ["404 of nothing", error(404, "not_found"), { kind: "missing" }],
    ["404 of a code", error(404), { kind: "refused", ...said, code: "x", status: 404 }],
    ["400", error(400), { kind: "refused", ...said, code: "x", status: 400 }],
    ["500", error(500), { kind: "failed", message: "Said by the server.", code: "x" }],
    [
      "429",
      error(429, "too_many"),
      { kind: "failed", message: "Said by the server.", code: "too_many" },
    ],
    [
      "502 with a page",
      () => new Response("<h1>", { status: 502 }),
      { kind: "failed", message: NO_SENSE },
    ],
    ["200 with a page", () => new Response("<h1>"), { kind: "failed", message: NO_SENSE }],
    ["200 with nothing", () => new Response(""), { kind: "failed", message: NO_SENSE }],
    [
      "403 with a page",
      () => new Response("<h1>", { status: 403 }),
      { kind: "failed", message: NO_SENSE },
    ],
    [
      "403 with no error",
      () => Response.json({}, { status: 403 }),
      { kind: "failed", message: NO_SENSE },
    ],
    ["no connection", () => Promise.reject(new TypeError("x")), { kind: "failed" }],
  ])("%s", async (_, answer, wanted) => {
    expect(await answered(answer)).toStrictEqual(wanted);
    expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe("/cms/api/v1/documents");
  });
  it("in words", () => {
    const words = (["failed", "missing", "signedOut"] as const).map((kind) =>
      trouble({ kind }, "Gone."),
    );
    expect(words).toStrictEqual(["We couldn't load this. Check your connection.", "Gone.", ""]);
    expect(trouble({ kind: "refused", message: "No." }, "Gone.")).toBe("No.");
  });
});

describe("U10 a save", () => {
  it("goes as a PUT, and brings the page that comes with a refusal", async () => {
    const document = { id: "p", draft: { version: 4 } };
    const error = { code: "stale", message: "Said." };
    const fetched = vi.fn(async () => Response.json({ error, document }, { status: 409 }));
    vi.stubGlobal("fetch", fetched);
    const body = { version: 3, data: {} };
    expect(await send("PUT", "documents/p/draft", body)).toStrictEqual({
      ...{
        kind: "refused",
        message: "Said.",
        code: "stale",
        field: undefined,
        status: 409,
        document,
      },
    });
    const [path, sent] = fetched.mock.calls[0] as unknown as [string, RequestInit];
    expect([path, sent.method, sent.body]).toStrictEqual([
      "/cms/api/v1/documents/p/draft",
      "PUT",
      JSON.stringify(body),
    ]);
  });
});

describe("U10 whose a save is", () => {
  it("says so in a header, an empty name too; without the header nothing is said", async () => {
    const fetched = vi.fn(async () => Response.json({ draft: null }));
    vi.stubGlobal("fetch", fetched);
    await send("PUT", "documents/p/draft", {}, undefined, false, "");
    await send("PUT", "documents/p/draft", {}, undefined, false, "u-erin");
    await send("PUT", "documents/p/draft", {});
    const heads = (fetched.mock.calls as unknown as [string, RequestInit][]).map(
      ([, init]) => init.headers as Record<string, string>,
    );
    expect(heads.map((head) => head["CMS-Person"] ?? "absent")).toStrictEqual([
      "",
      "u-erin",
      "absent",
    ]);
  });

  it("is refused by somebody else's name with no document, which a save never carries", async () => {
    const error = { code: "someone_else", message: "Somebody else is signed in here now." };
    vi.stubGlobal("fetch", async () => Response.json({ error }, { status: 409 }));
    expect(await send("PUT", "documents/p/draft", {}, undefined, false, "u-bob")).toStrictEqual({
      kind: "refused",
      message: error.message,
      code: "someone_else",
      field: undefined,
      status: 409,
    });
  });
});

describe("U4 the list", () => {
  it("goes by type in the models' order, keeps the API's order within one, and drops none", () => {
    const given = [
      doc("a"),
      doc("h", { type: "home" }),
      doc("z", { type: "gone" }),
      doc("b"),
      doc("p", { type: "constructor" }),
    ];
    const shown = grouped(list(given)).map((group) => [
      group.label,
      group.documents.map(({ id }) => id),
    ]);
    expect(shown).toStrictEqual([
      ["Home", ["h"]],
      ["Page", ["a", "b"]],
      ["gone", ["z"]],
      ["constructor", ["p"]],
    ]);
    expect(grouped(list([]))).toStrictEqual([]);
  });
  it("says how many it holds", () => {
    const many = Array.from({ length: 1000 }, (_, index) => doc(`d${index}`));
    const search = { q: "aed", archived: false };
    expect([
      counted(list([])),
      counted(list([], { search })),
      counted(list([doc("a")])),
      counted(list([doc("a"), doc("b")])),
      counted(list(many)),
      counted(list(many, { more: true })),
    ]).toStrictEqual([
      "No pages to show.",
      "Nothing matches 'aed'.",
      "1 page",
      "2 pages",
      "1,000 pages",
      "Showing the 1,000 pages changed last. Search to find the others.",
    ]);
  });
  it("has a word for each status, where its changes are, and who made them", () => {
    const status = (word: string) => statusWord(doc("a", { status: word as "live" }));
    expect(["live", "changed", "draft", "unpublished", "in review"].map(status)).toStrictEqual([
      "Live",
      "Changed",
      "Draft",
      "Unpublished",
      "in review",
    ]);
    expect(statusWord(doc("a", { archived: true }))).toBe("Archived");
    const release = (id: string, name: string) => waitingIn(doc("a", { release: { id, name } }));
    expect([
      waitingIn(doc("a")),
      release("next-publish", "Next publish"),
      release("r", "Next publish"),
    ]).toStrictEqual(["", "", "In 'Next publish'"]);
    const by = (id: string, name: string | null) =>
      changedBy(doc("a", { changed: { by: id, name, at: "" } }));
    expect([by("system:import", null), by("an-old-id", null), by("p-1", "Erin")]).toStrictEqual([
      "Reddoor",
      "an-old-id",
      "Erin",
    ]);
  });

  it("reads the models once, keeps the five lists seen last, not one that was aborted, and forgets", async () => {
    const calls: string[] = [];
    let schema = 500;
    vi.stubGlobal("fetch", async (path: string) => {
      calls.push(path.replace("/cms/api/v1/", ""));
      if (path.endsWith("schema")) {
        return schema === 200
          ? Response.json({ types: { page: { id: "page", label: "Page" } } })
          : Response.json({ error: { code: "server", message: "Said." } }, { status: schema });
      }
      return Response.json({ documents: [doc(path.includes("q=") ? "found" : "a")], more: false });
    });
    const all = { q: "", archived: false };
    const some = { q: "x", archived: false };
    expect(await readList(all, signal())).toStrictEqual({
      kind: "failed",
      message: "Said.",
      code: "server",
    });
    expect(lastSeen(all)).toBeUndefined();
    schema = 200;
    const first = await readList(all, signal());
    const value = list([doc("a")], { search: all, labels: new Map([["page", "Page"]]) });
    expect(first).toStrictEqual({ kind: "ok", value });
    expect(lastSeen(all)).toStrictEqual(value);
    expect(lastSeen(some)).toBeUndefined();
    expect([listed("a")?.id, listed("found")]).toStrictEqual(["a", undefined]);
    const late = new AbortController();
    late.abort();
    await readList(some, late.signal);
    expect(lastSeen(some)).toBeUndefined();
    await readList(some, signal());
    expect([lastSeen(all), lastSeen(some)?.documents[0]?.id]).toStrictEqual([value, "found"]);
    expect([listed("a")?.id, listed("found")?.id]).toStrictEqual(["a", "found"]);
    expect(calls).toStrictEqual([
      ...["schema", "documents", "schema", "documents"],
      ...["documents?q=x", "documents?q=x"],
    ]);
    // `all` is seen again, so `some` is the oldest when a sixth comes.
    for (const q of ["b", "c", "d"]) await readList({ q, archived: false }, signal());
    await readList(all, signal());
    await readList({ q: "e", archived: false }, signal());
    expect([lastSeen(some), lastSeen(all)]).toStrictEqual([undefined, value]);
    forget();
    expect([lastSeen(all), listed("a")]).toStrictEqual([undefined, undefined]);
  });

  it("keeps five lists, each under its whole search, takes the newest word on a page, and tells the models' trouble", async () => {
    let schema = 401;
    let count = 0;
    vi.stubGlobal("fetch", async (path: string) => {
      if (path.endsWith("schema")) {
        return schema === 200
          ? Response.json({ types: {} })
          : Response.json(
              { error: { code: "not_signed_in", message: "Sign in." } },
              { status: 401 },
            );
      }
      count += 1;
      return Response.json({ documents: [doc("a", { title: `${count}` })], more: false });
    });
    const searches = ["", "b", "c", "d"].map((q) => ({ q, archived: false }));
    searches.push({ q: "", archived: true });
    forget();
    expect(await readList({ q: "", archived: false }, signal())).toStrictEqual({
      kind: "signedOut",
    });
    schema = 200;
    count = 0;
    for (const search of searches) await readList(search, signal());
    const titles = searches.map((search) => lastSeen(search)?.documents[0]?.title);
    expect(titles).toStrictEqual(["1", "2", "3", "4", "5"]);
    expect(listed("a")?.title).toBe("5");
  });
});

describe("U5 a time", () => {
  const now = new Date(2026, 11, 26, 18, 0);
  it.each([
    [new Date(2026, 11, 26, 14, 5), "today, 2:05 PM"],
    [new Date(2026, 11, 26, 0, 0), "today, 12:00 AM"],
    [new Date(2026, 11, 25, 23, 59), "Dec 25, 2026"],
    [new Date(2025, 11, 26, 14, 5), "Dec 26, 2025"],
  ])("%s", (at, wanted) => {
    expect(when(at.toISOString(), now).replace(/\s/g, " ")).toBe(wanted);
  });
  it.each(["", "yesterday", "2026-13-45", "null"])("%j is none, and does not throw", (at) => {
    expect(when(at, now)).toBe("");
  });
});

describe("U6 where a sign-in may land, as the server and the page read it", () => {
  it("each landing, and no other address of the app", () => {
    const real = (path: string) => path.replace(":id", "aB_-9");
    for (const path of addresses.map(real)) {
      const wanted = landings.map(real).includes(path) ? path : undefined;
      expect([landingAt(path), readTo(path, landings)], path).toStrictEqual([wanted, wanted]);
    }
    expect(addresses.filter((path) => needsSignIn(real(path)))).toStrictEqual([
      ...["/cms", "/cms/pages/:id", "/cms/account", "/cms/people", "/cms/people/:id"],
    ]);
  });
  it.each([
    ...["", "/", "cms", "/CMS", "/cms/", "//cms", "/cms//help", "/cms/help/", "/cms/../cms"],
    ...["/cms/sign-in", "/cms/invite", "/cms/setup", "/cms/nothing", "/cms/api/v1/me"],
    ...["https://evil.example/cms", "//evil.example/cms", "\\\\evil.example", "/\\evil.example"],
    ...["javascript:alert(1)", "data:text/html,x", "/cms\n", " /cms", "/cms ", "/cms\t/help"],
    ...["/cms?to=//evil.example", "/cms#token=a", "/cms/help?x", "/cms/%68elp", "/cms/pages/a%2Fb"],
    ...["/cms/people/", "/cms/people/a/b", "/cms/people/a%2Fb", "/cms/people/:id", "/cms/People"],
    ...["/cms/pages/", "/cms/pages/a/b", "/cms/pages/a.b", "/cms/pages/..", "/cms/pages/:id"],
    ...[
      "/cms/pages/\u0430",
      "/cms/help\0",
      "/preview",
      "/preview/contact",
      "/cms/call-this-number",
    ],
    ...[`/cms/pages/${"a".repeat(65)}`, `/cms/pages/${"a".repeat(100_000)}`, "constructor"],
  ])("%j is none", (path) => {
    expect([landingAt(path), readTo(path, landings)]).toStrictEqual([undefined, undefined]);
  });
});

describe("U7 what a press came to", () => {
  const answered = (answer: () => Response | Promise<Response>) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => answer()),
    );
    return send("POST", "auth/code", { code: "x" });
  };
  const error = (status: number, code: string, field?: string) => () =>
    Response.json({ error: { code, message: "Said.", field } }, { status });
  const CONNECTION = "That didn't go through. Check your connection, then try again.";
  const NO_SENSE = "The site didn't answer as it should. Try again in a minute.";
  const refused = (status: number, code: string, field?: string) => ({
    ...{ kind: "refused", message: "Said.", code, field, status },
  });
  const cut = () =>
    new Response(new ReadableStream({ start: (to) => to.error(new TypeError("cut")) }));
  it.each<[string, () => Response | Promise<Response>, unknown, string]>([
    ["200", () => Response.json({}), { kind: "ok", value: {} }, ""],
    [
      "201",
      () => Response.json({ id: "a" }, { status: 201 }),
      { kind: "ok", value: { id: "a" } },
      "",
    ],
    ["400", error(400, "bad_code", "code"), refused(400, "bad_code", "code"), "Said."],
    ["401 of a code", error(401, "code_refused"), refused(401, "code_refused"), "Said."],
    ["401 of nobody", error(401, "not_signed_in"), { kind: "signedOut" }, ""],
    ["403", error(403, "sign_in_again"), refused(403, "sign_in_again"), "Said."],
    ["404", error(404, "not_found"), refused(404, "not_found"), "Said."],
    ["410", error(410, "link_used"), refused(410, "link_used"), "Said."],
    [
      "429",
      error(429, "too_many"),
      { kind: "failed", message: "Said.", code: "too_many" },
      "Said.",
    ],
    [
      "500",
      error(500, "server_error"),
      { kind: "failed", message: "Said.", code: "server_error" },
      "Said.",
    ],
    [
      "502 with a page",
      () => new Response("<h1>", { status: 502 }),
      { kind: "failed", message: NO_SENSE },
      NO_SENSE,
    ],
    [
      "200 with a page",
      () => new Response("<h1>"),
      { kind: "failed", message: NO_SENSE },
      NO_SENSE,
    ],
    [
      "500 with a page",
      () => new Response("<h1>", { status: 500 }),
      { kind: "failed", message: NO_SENSE },
      NO_SENSE,
    ],
    [
      "429 with a page",
      () => new Response("<h1>", { status: 429 }),
      { kind: "failed", message: NO_SENSE },
      NO_SENSE,
    ],
    [
      "503 of health",
      () => Response.json({ database: false }, { status: 503 }),
      { kind: "failed", message: NO_SENSE },
      NO_SENSE,
    ],
    ["no connection", () => Promise.reject(new TypeError("x")), { kind: "failed" }, CONNECTION],
    ["cut off on its way", cut, { kind: "failed" }, CONNECTION],
  ])("%s", async (_, answer, wanted, words) => {
    const said = await answered(answer);
    expect(said).toStrictEqual(wanted);
    if (words !== "") expect(refusal(said)).toBe(words);
    expect(vi.mocked(fetch).mock.calls[0]).toMatchObject([
      "/cms/api/v1/auth/code",
      { method: "POST", body: '{"code":"x"}', headers: { "Content-Type": "application/json" } },
    ]);
  });
  it("tells the time by the server's clock, and keeps it when an answer has none", async () => {
    const at = "Wed, 01 Jan 2031 00:00:00 GMT";
    await answered(() => Response.json({}, { headers: { Date: at } }));
    expect(Math.abs(serverNow() - Date.parse(at))).toBeLessThan(1000);
    for (const headers of [{}, { Date: "soon" }]) {
      await answered(() => Response.json({}, { headers }));
      expect(Math.abs(serverNow() - Date.parse(at))).toBeLessThan(1000);
    }
  });
});

describe("U8 people (docs/tasks/19-people-screen.md)", () => {
  const person = (id: string, more: Partial<ListedPerson> = {}): ListedPerson => ({
    ...{ id, email: `${id}@b.co`, name: null, role: "editor", held: false, last_sign_in: null },
    ...{ created: { by: "system:setup", name: null, at: "2026-01-01T00:00:00.000Z" } },
    ...{ has_passkey: false, sign_in_link: null, ...more },
  });
  const invite = (id: string, mail: ListedInvite["mail"]): ListedInvite => ({
    ...{ id, email: `${id}@b.co`, role: "editor", sent: { by: "a", name: "Ada" }, mail },
    ...{ expires_at: "2026-01-08T00:00:00.000Z", can_cancel: true },
  });
  const link = (mail: ListedInvite["mail"]) => ({
    sign_in_link: { expires_at: "2026-01-08T00:00:00.000Z", mail },
  });
  it("who may give what", () => {
    const table = ["viewer", "editor", "publisher", "admin", "owner", undefined].map(mayGive);
    const all = ["viewer", "editor", "publisher", "admin"];
    expect(table).toStrictEqual([[], [], ["viewer", "editor"], all, [], []]);
    expect([isLower("viewer", "editor"), isLower("admin", "admin")]).toStrictEqual([true, false]);
  });
  it("what somebody is called, and who made something", () => {
    const names = ["Erin", null, "x".repeat(40), "\u{1f600}".repeat(41)].map((name) =>
      called({ name, email: "e@b.co" }),
    );
    const cut = `${"\u{1f600}".repeat(40)}\u2026`;
    expect(names).toStrictEqual(["Erin", "e@b.co", "x".repeat(40), cut]);
    const makers = [
      ...[maker({ by: "me", name: "Ada" }, "me"), maker({ by: "p", name: "Pat" }, "me")],
      ...[maker({ by: "system:setup", name: null }, "me"), maker({ by: "gone", name: null }, "me")],
    ];
    expect(makers).toStrictEqual(["you", "Pat", "Reddoor", "gone"]);
  });
  it("who came by whom, but for the one who looks", () => {
    const by = (id: string) => ({ created: { by: id, name: null, at: "" } });
    const people = [person("a", by("x")), person("b", by("y")), person("c"), person("me", by("x"))];
    expect(cameBy(["x"], people, "me").map(({ id }) => id)).toStrictEqual(["a"]);
    expect(cameBy(["x", "y"], people, "me").map(({ id }) => id)).toStrictEqual(["a", "b"]);
  });
  it("how many, whether a mail is on its way, and what is new of it", () => {
    const at = (invites: ListedInvite[], people = [person("a")]) => ({ people, invites });
    expect(howMany(at([]))).toBe("1 person");
    expect(howMany(at([invite("i", null)], [person("a"), person("b")]))).toBe(
      "2 people, 1 invite waiting",
    );
    const states = (["sending", "sent", "failed", null] as const).flatMap((mail) => [
      isSending(at([invite("i", mail)])),
      isSending(at([], [person("a", link(mail))])),
    ]);
    expect(states).toStrictEqual([true, true, false, false, false, false, false, false]);
    const before = at(
      [invite("i", "sending"), invite("j", "sent")],
      [person("a", link("sending"))],
    );
    expect(news(before, before)).toBe("");
    // One that was used or cancelled meanwhile has no news of its mail, and an old one none again.
    expect(news(before, at([invite("j", "sent")]))).toBe("");
    const after = at([invite("i", "failed"), invite("j", "failed")], [person("a", link("sent"))]);
    expect(news(before, after)).toBe(
      "The email to i@b.co couldn't be sent. The email to a@b.co was sent.",
    );
  });
});

describe("U9 what the app asks by itself says so", () => {
  it("with one header, and no other question has it", async () => {
    const fetched = vi.fn(async () => Response.json({}));
    vi.stubGlobal("fetch", fetched);
    await ask("users", signal(), true);
    await ask("users", signal());
    await send("POST", "invites", {});
    const headers = fetched.mock.calls.map(
      (call) => (call as unknown as [string, RequestInit])[1].headers,
    );
    const json = { "Content-Type": "application/json" };
    expect(headers).toStrictEqual([{ "CMS-Quiet": "1" }, undefined, json]);
  });
});
