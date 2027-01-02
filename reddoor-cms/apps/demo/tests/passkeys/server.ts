// The site's own createCms, with a setup code and no stand-in, over an empty database of its own:
//
//   node tests/passkeys/server.ts <setup code> [mail]
//
// It takes a free port and prints it. Nobody can be signed in here but by setup, a link or a
// passkey. /make-link stores a link as an admin would make it, and shows its token. It is in this
// file alone, and listens to this machine alone. With "mail" the site has mail, which goes nowhere:
// /mails shows what was sent. /times moves the times that are stored, in ms before now: when each
// session started and was last seen, and when each link and mail ends.
//
// For the People screen: /mail?as=fail loses the mails from then on, and as=hold keeps them on their
// way until as=ok. /add makes a person and shows their id. /sign-in signs one in, by their address,
// and shows the cookie. /hold holds one, as a restore does. /crowd adds many people.
//
// For the page editor: /page makes a live page and shows its id, and /publish and /discard do to its
// draft what those will do.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  addPerson,
  directoryStore,
  loadSchema,
  migrate,
  migrations,
  openDb,
  startSession,
  type Mail,
  type Role,
} from "@reddoorla/cms-core";
import { capturedMail } from "@reddoorla/cms-core/testing";
import { createCms, type Cms } from "@reddoorla/cms-sveltekit";

const dir = mkdtempSync(join(tmpdir(), "cms-passkeys-"));
process.once("exit", () => rmSync(dir, { recursive: true, force: true }));
for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => process.exit());

const db = openDb({ url: `file:${join(dir, "site.db")}` });
await migrate(db, migrations);

const captured = process.argv[3] === "mail" ? capturedMail() : undefined;
let mails = "ok";
let release = (): void => undefined;
let waiting: Promise<void> | undefined;
const mail: Mail | undefined = captured && {
  from: captured.from,
  send: async (message) => {
    await waiting;
    if (mails === "fail") throw new Error("Lost.");
    await captured.send(message);
  },
};

const schema = loadSchema({
  customTypes: [
    {
      ...{ id: "page", label: "Page", repeatable: true },
      json: { Main: { uid: { type: "UID" }, title: { type: "Text" }, note: { type: "Text" } } },
    },
  ],
  slices: [],
});

const AT = "2026-01-02T00:00:00.000Z";
async function livePage(title: string): Promise<string> {
  const id = randomUUID();
  const run = (sql: string, ...args: string[]) => db.client.execute({ sql, args });
  await run(
    `insert into documents (id, type, lang, locale_group, created_at, created_by)
     values (?, 'page', 'en-us', ?, ?, 'system:import')`,
    ...[id, id, AT],
  );
  const data = JSON.stringify({ title, note: null });
  await run(
    `insert into revisions (document_id, data, uid, reason, author, created_at)
     values (?, ?, 'page', 'import', 'system:import', ?)`,
    ...[id, data, AT],
  );
  await run(
    "update documents set uid = 'page', published_revision = last_insert_rowid() where id = ?",
    id,
  );
  return id;
}
async function publish(id: string): Promise<void> {
  await db.client.execute({
    sql: `insert into revisions (document_id, data, meta, uid, reason, author, created_at)
      select document_id, data, meta, uid, 'publish', updated_by, updated_at from drafts
      where document_id = ?`,
    args: [id],
  });
  await db.client.execute({
    sql: "update documents set published_revision = last_insert_rowid() where id = ?",
    args: [id],
  });
}

async function site(url: URL): Promise<Response> {
  if (url.pathname === "/mails") return Response.json(captured?.sent);
  const asked = (name: string) => url.searchParams.get(name);
  if (url.pathname === "/mail") {
    mails = asked("as") ?? "ok";
    release();
    waiting = mails === "hold" ? new Promise((resolve) => (release = resolve)) : undefined;
    return new Response(mails);
  }
  if (url.pathname === "/add") {
    const [email, role] = [String(asked("email")), asked("role") as Role];
    const by = asked("by") ?? "system:import";
    return new Response(await addPerson(db.kysely, { email, role, name: asked("name"), by }));
  }
  if (url.pathname === "/crowd") {
    const all = Array.from({ length: Number(asked("n")) }, (_, n) => `person-${n}@company.example`);
    await db.kysely.transaction().execute(async (tx) => {
      for (const email of all) {
        await addPerson(tx, { email, role: "editor", name: null, by: "system:import" });
      }
    });
    return new Response("Added.");
  }
  if (url.pathname === "/page") return new Response(await livePage(String(asked("title"))));
  if (url.pathname === "/publish" || url.pathname === "/discard") {
    const id = String(asked("id"));
    if (url.pathname === "/publish") await publish(id);
    await db.client.execute({ sql: "delete from drafts where document_id = ?", args: [id] });
    return new Response("Done.");
  }
  if (url.pathname === "/hold" || url.pathname === "/sign-in") {
    const found = await db.kysely
      .selectFrom("people")
      .select("id")
      .where("email", "=", String(asked("email")))
      .where("removed_at", "is", null)
      .executeTakeFirstOrThrow();
    if (url.pathname === "/hold") {
      await db.kysely.updateTable("people").set({ held: 1 }).where("id", "=", found.id).execute();
      return new Response("Held.");
    }
    const cookie = await db.kysely.transaction().execute((tx) => startSession(tx, found.id, null));
    return new Response(cookie);
  }
  if (url.pathname === "/times") {
    const ago = (name: string) => {
      const ms = url.searchParams.get(name);
      return ms === null ? undefined : new Date(Date.now() - Number(ms)).toISOString();
    };
    const [started_at, seen_at, ends_at] = ["started", "seen", "ended"].map(ago);
    if (started_at) await db.kysely.updateTable("sessions").set({ started_at }).execute();
    if (seen_at) await db.kysely.updateTable("sessions").set({ seen_at }).execute();
    if (ends_at) await db.kysely.updateTable("emailed_links").set({ ends_at }).execute();
    if (ends_at) await db.kysely.updateTable("invites").set({ expires_at: ends_at }).execute();
    return new Response("Moved.");
  }
  if (url.pathname !== "/make-link") return new Response("The site.");
  const token = randomBytes(32).toString("base64url");
  const [role, user, email] = ["role", "user", "email"].map((name) => url.searchParams.get(name));
  const emailed = url.searchParams.has("emailed") ? 1 : 0;
  await db.kysely
    .insertInto("invites")
    .values({
      ...{ id: randomUUID(), hash: createHash("sha256").update(token).digest("hex") },
      ...{ email: String(email), emailed, role: role as Role | null, user_id: user ?? null },
      ...{ expires_at: new Date(Date.now() + 7 * 86_400_000).toISOString(), used_at: null },
      created_by: "system:test",
    })
    .execute();
  return new Response(token);
}

let cms: Cms;
const server = createServer((incoming, outgoing) => {
  void (async () => {
    const headers = new Headers();
    for (const [name, value] of Object.entries(incoming.headers)) headers.set(name, String(value));
    const url = new URL(incoming.url ?? "/", `http://${incoming.headers.host}`);
    const method = incoming.method ?? "GET";
    const chunks: Buffer[] = [];
    for await (const chunk of incoming) chunks.push(chunk as Buffer);
    const body = method === "GET" || method === "HEAD" ? {} : { body: Buffer.concat(chunks) };
    const request = new Request(url, { method, headers, ...body });
    const input = { event: { url, request }, resolve: () => site(url) };
    const answer = await cms.handle(input as unknown as Parameters<Cms["handle"]>[0]);
    outgoing.statusCode = answer.status;
    for (const [name, value] of answer.headers) {
      if (name !== "set-cookie") outgoing.setHeader(name, value);
    }
    const cookies = answer.headers.getSetCookie();
    if (cookies.length > 0) outgoing.setHeader("Set-Cookie", cookies);
    outgoing.end(Buffer.from(await answer.arrayBuffer()));
  })();
}).listen(0, "127.0.0.1", () => {
  const { port } = server.address() as AddressInfo;
  cms = createCms({
    db,
    schema,
    routes: [{ type: "page", path: "/:uid" }],
    originals: directoryStore(join(dir, "media")),
    imageKey: "test-image-key-0123456789abcdefghij",
    // An address of numbers cannot be a passkey's id, so the editor is the one with a name.
    publicOrigin: `http://127.0.0.1:${port}`,
    editorOrigin: `http://localhost:${port}`,
    setupCode: process.argv[2],
    mail,
    secret: randomBytes(32).toString("hex"),
    onError: (error) => console.error(error),
  });
  console.log(String(port));
});
