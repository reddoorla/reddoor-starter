// Setup, links that were handed over, signing in by passkey, and one's own passkeys. The routes of
// docs/tasks/10-setup-and-passkeys.md; rules 41 to 46 are here.
import {
  addPasskeyOptions,
  canContinue,
  continueInvite,
  countedAddress,
  editorOf,
  errorResponse,
  findLink,
  finishAddPasskey,
  finishLink,
  finishSetup,
  giveBack,
  isSetupCode,
  linkOptions,
  listPasskeys,
  normalName,
  readAnswer,
  refuseClosedSetup,
  Refused,
  removePasskey,
  setupCodeHash,
  setupOptions,
  signInByPasskey,
  signInOptions,
  takeLimit,
  type Db,
  type GateContext,
  type GateRoute,
  type Limit,
} from "@reddoorla/cms-core";
import { readBody } from "./body.ts";

const API = "/cms/api/v1";
const WINDOW = 10 * 60_000;
// Every try to sign in or to use a link. An office of 75 people behind one address can each try
// twice, at two requests a try. One address then has at most 600 challenges alive: a window's end
// and the next one's start, inside 5 minutes.
const TRIES: Limit = { name: "sign-in", max: 300, windowMs: WINDOW };
// Setup is one person's, with a code that is pasted.
const WRONG_CODES: Limit = { name: "setup-code", max: 10, windowMs: WINDOW };
// What a passkey's answer, a code and a name need, with room: an honest RS256 answer is far below.
const PASSKEY_BODY_MAX = 100_000;

export type Body = Record<string, unknown>;

export interface PasskeyRoutesOptions {
  db: Db;
  editorOrigin: string;
  setupCode?: string | undefined;
  /** Whether people can come in by mail. */
  hasMail: boolean;
}

export function tooMany(
  message = "Too many tries from your network. Wait ten minutes, then try again.",
  windowMs = WINDOW,
): Response {
  const answer = errorResponse(429, "too_many", message);
  answer.headers.set("Retry-After", String(windowMs / 1000));
  return answer;
}

export const cookieOf = ({ request }: GateContext) => request.headers.get("cookie");
export const text = (value: unknown) => (typeof value === "string" ? value : "");
export const signedIn = (cookie: string) =>
  Response.json({}, { headers: { "Set-Cookie": cookie } });

/** What the person calls the passkey, or null. */
function passkeyName({ name = null }: Body): string | null {
  const named = name === null || typeof name === "string" ? normalName(name, 60) : undefined;
  if (named === undefined) throw new Refused(400, "bad_name", "This name can't be used.", "name");
  return named;
}

const step =
  (run: (context: GateContext) => Promise<Response>): GateRoute["handler"] =>
  async (context) => {
    try {
      return await run(context);
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return errorResponse(error.status, error.code, error.message, error.field);
    }
  };

/** What makes the open routes of signing in, here and in mail.ts. */
export function openRoutes(db: Db) {
  /** Counts a try. Where no address is known nothing is counted: a count for all would shut out all. */
  async function overLimit(request: Request): Promise<boolean> {
    const address = countedAddress(request);
    return address !== undefined && (await takeLimit(db, TRIES, address)) === undefined;
  }

  /** An open route: for a person in a browser, over a database that can be written. */
  const open = (
    path: string,
    run: (body: Body, context: GateContext) => Promise<Response>,
    before?: () => Promise<unknown>,
  ): GateRoute => ({
    method: "POST",
    path: `${API}${path}`,
    access: "open",
    handler: step(async (context) => {
      await before?.();
      if (context.request.headers.has("authorization")) {
        return errorResponse(403, "not_allowed", "A token can't do this.");
      }
      if (db.readOnly) {
        return errorResponse(503, "read_only", "Nobody can sign in here: this is a copy to read.");
      }
      const body = await readBody(context, PASSKEY_BODY_MAX);
      return body instanceof Response ? body : run(body, context);
    }),
  });

  /** A route that counts as a try. What it reads of the body is refused before it counts. */
  const counted = (
    path: string,
    read: (body: Body) => (context: GateContext) => Promise<Response>,
  ): GateRoute =>
    open(path, async (body, context) => {
      const run = read(body);
      return (await overLimit(context.request)) ? tooMany() : run(context);
    });

  return { open, counted, overLimit };
}

export function passkeyRoutes(options: PasskeyRoutesOptions): readonly GateRoute[] {
  const { db, hasMail } = options;
  const { open, counted, overLimit } = openRoutes(db);
  const editor = editorOf(options.editorOrigin);
  const setupHash = setupCodeHash(options.setupCode);

  // Closed is a 404 before anything that was sent is looked at. A copy to read has no setup.
  const setupOpen = () => refuseClosedSetup(db.kysely, db.readOnly ? undefined : setupHash);

  /** A setup route, for whoever has the code. Only a wrong code counts as a try. */
  const setup = (
    path: string,
    read: (body: Body) => (hash: string, context: GateContext) => Promise<Response>,
  ): GateRoute =>
    open(
      path,
      async (body, context) => {
        const run = read(body);
        const address = countedAddress(context.request);
        // Counted before it is compared: many at once would else all be compared.
        const taken = address === undefined ? null : await takeLimit(db, WRONG_CODES, address);
        if (taken === undefined) return tooMany();
        const hash = setupHash ?? "";
        if (!isSetupCode(hash, text(body.code))) {
          throw new Refused(403, "wrong_code", "This is not the setup code.", "code");
        }
        if (taken !== null) await giveBack(db, taken);
        return run(hash, context);
      },
      setupOpen,
    );

  return [
    setup("/setup", ({ email }) => async (hash) => {
      return Response.json({ options: await setupOptions(db, editor, hash, text(email)) });
    }),
    setup("/setup/finish", (body) => {
      const [answer, name] = [readAnswer(body.answer, "new"), passkeyName(body)];
      return async (hash, context) =>
        signedIn(await finishSetup(db, editor, hash, answer, name, cookieOf(context)));
    }),
    counted("/auth/invite", ({ token }) => async () => {
      const link = await findLink(db.kysely, text(token), new Date());
      const { kind, email } = link;
      return Response.json({ kind, email, without_passkey: hasMail && canContinue(link) });
    }),
    counted("/auth/invite/passkey", ({ token }) => async () => {
      return Response.json({ options: await linkOptions(db, editor, text(token)) });
    }),
    counted("/auth/invite/finish", (body) => {
      const [answer, name] = [readAnswer(body.answer, "new"), passkeyName(body)];
      return async (context) =>
        signedIn(await finishLink(db, editor, text(body.token), answer, name, cookieOf(context)));
    }),
    counted("/auth/invite/continue", ({ token }) => async () => {
      await continueInvite(db, text(token), hasMail);
      return Response.json({});
    }),
    counted("/auth/passkey", () => async () => {
      return Response.json({ options: await signInOptions(db, editor) });
    }),
    counted("/auth/passkey/finish", (body) => {
      const answer = readAnswer(body.answer, "signed");
      return async (context) =>
        signedIn(await signInByPasskey(db, editor, answer, cookieOf(context)));
    }),
    {
      method: "GET",
      path: `${API}/me/passkeys`,
      access: "signedIn",
      handler: async ({ who }) => {
        if (who === null) throw new Error("A list of passkeys needs to know whose.");
        return Response.json({ passkeys: await listPasskeys(db, who.id) });
      },
    },
    {
      method: "POST",
      path: `${API}/me/passkeys`,
      access: "signedIn",
      handler: step(async (context) => {
        if (await overLimit(context.request)) return tooMany();
        return Response.json({ options: await addPasskeyOptions(db, editor, cookieOf(context)) });
      }),
    },
    {
      method: "POST",
      path: `${API}/me/passkeys/new/finish`,
      access: "signedIn",
      handler: step(async (context) => {
        const body = await readBody(context, PASSKEY_BODY_MAX);
        if (body instanceof Response) return body;
        const [answer, name] = [readAnswer(body.answer, "new"), passkeyName(body)];
        const id = await finishAddPasskey(db, editor, answer, name, cookieOf(context));
        return Response.json({ id }, { status: 201 });
      }),
    },
    {
      method: "DELETE",
      path: `${API}/me/passkeys/:id`,
      access: "signedIn",
      handler: step(async (context) => {
        await removePasskey(db, context.params.id ?? "", cookieOf(context), hasMail);
        return Response.json({});
      }),
    },
  ];
}
