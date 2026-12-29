// The site's own createCms, with no stand-in, over a database of its own that can be written:
//
//   node tests/sessions/server.ts <port>
//
// Nothing in the CMS signs anybody in yet, so /start does what a sign-in route will: it makes a
// person and starts their session. It is in this file alone, and listens to this machine alone.
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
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
} from "@reddoorla/cms-core";
import { createCms, type Cms } from "@reddoorla/cms-sveltekit";

const port = Number(process.argv[2]);
const EDITOR = `http://127.0.0.1:${port}`;
const dir = mkdtempSync(join(tmpdir(), "cms-sessions-"));
process.once("exit", () => rmSync(dir, { recursive: true, force: true }));
for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => process.exit());

const db = openDb({ url: `file:${join(dir, "site.db")}` });
await migrate(db, migrations);
const cms = createCms({
  db,
  schema: loadSchema({ customTypes: [], slices: [] }),
  originals: directoryStore(join(dir, "media")),
  imageKey: "test-image-key-0123456789abcdefghij",
  publicOrigin: `http://localhost:${port}`,
  editorOrigin: EDITOR,
  onError: (error) => console.error(error),
});

let people = 0;
async function site(request: Request): Promise<Response> {
  if (new URL(request.url).pathname !== "/start") return new Response("The site.");
  people += 1;
  const email = `p${people}@b.co`;
  const cookie = await db.kysely.transaction().execute(async (tx) => {
    const id = await addPerson(tx, { email, name: null, role: "editor", by: "system:test" });
    return startSession(tx, String(id), request.headers.get("cookie"));
  });
  return new Response("Signed in.", { headers: { "Set-Cookie": String(cookie) } });
}

createServer((incoming, outgoing) => {
  void (async () => {
    const headers = new Headers();
    for (const [name, value] of Object.entries(incoming.headers)) headers.set(name, String(value));
    const url = new URL(incoming.url ?? "/", `http://${incoming.headers.host}`);
    if (url.pathname === "/plant") {
      // Test B4 only: sets the token under a name that starts with a raw no-break space (the byte
      // 0xA0), as a host of the same domain can. A token that is not one is refused.
      const token = url.searchParams.get("v") ?? "";
      if (!/^[\w-]{43}$/.test(token)) return void outgoing.writeHead(400).end();
      outgoing.setHeader(
        "Set-Cookie",
        `\u00a0__Host-cms-session=${token}; Path=/; HttpOnly; Secure; SameSite=Lax`,
      );
      return void outgoing.writeHead(200, { "Content-Type": "text/plain" }).end("planted");
    }
    const request = new Request(url, { method: incoming.method ?? "GET", headers });
    const input = { event: { url, request }, resolve: () => site(request) };
    const answer = await cms.handle(input as unknown as Parameters<Cms["handle"]>[0]);
    outgoing.statusCode = answer.status;
    for (const [name, value] of answer.headers) {
      if (name !== "set-cookie") outgoing.setHeader(name, value);
    }
    const cookies = answer.headers.getSetCookie();
    if (cookies.length > 0) outgoing.setHeader("Set-Cookie", cookies);
    outgoing.end(Buffer.from(await answer.arrayBuffer()));
  })();
}).listen(port, "127.0.0.1");
