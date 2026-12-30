// The site's own createCms, with a setup code and no stand-in, over an empty database of its own:
//
//   node tests/passkeys/server.ts <setup code> [mail]
//
// It takes a free port and prints it. Nobody can be signed in here but by setup, a link or a
// passkey. /make-link stores a link as an admin would make it, and shows its token. It is in this
// file alone, and listens to this machine alone. With "mail" the site has mail, which goes nowhere:
// /mails shows what was sent. /times moves the times that are stored, in ms before now: when each
// session started and was last seen, and when each link and mail ends.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  directoryStore,
  loadSchema,
  migrate,
  migrations,
  openDb,
  type Role,
} from "@reddoorla/cms-core";
import { capturedMail } from "@reddoorla/cms-core/testing";
import { createCms, type Cms } from "@reddoorla/cms-sveltekit";

const dir = mkdtempSync(join(tmpdir(), "cms-passkeys-"));
process.once("exit", () => rmSync(dir, { recursive: true, force: true }));
for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => process.exit());

const db = openDb({ url: `file:${join(dir, "site.db")}` });
await migrate(db, migrations);

const mail = process.argv[3] === "mail" ? capturedMail() : undefined;

async function site(url: URL): Promise<Response> {
  if (url.pathname === "/mails") return Response.json(mail?.sent);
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
    schema: loadSchema({ customTypes: [], slices: [] }),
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
