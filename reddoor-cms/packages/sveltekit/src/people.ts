// People and invites: the routes of docs/tasks/12-people.md. The gate asks for the role; the rules
// that depend on whom it is about are in packages/core/src/sign-in/, inside each write's transaction.
import {
  cancelInvite,
  changeOwnName,
  changePerson,
  confirmPerson,
  invite,
  listInvites,
  listPeople,
  mailLink,
  makeSignInLink,
  readEmail,
  readName,
  Refused,
  removePasskeysOf,
  removePerson,
  ROLES,
  type Access,
  type ClientOptions,
  type GateContext,
  type GateRoute,
  type LinkPlace,
  type MadeLink,
  type Mail,
  type Role,
} from "@reddoorla/cms-core";
import { readBody } from "./body.ts";
import { cookieOf, step, text, tooMany, type Body } from "./passkeys.ts";
import { goesOn } from "./preview.ts";

const API = "/cms/api/v1";
const HOUR = 60 * 60_000;
const MANY_LINKS = "You have made 30 invites and links in the last hour. Try again in an hour.";

export interface PeopleRoutesOptions {
  content: ClientOptions;
  editorOrigin: string;
  mail: Mail | undefined;
  report: (error: unknown) => void;
}

function readRole(given: unknown): Role {
  const role = ROLES.find((one) => one === given);
  if (role !== undefined) return role;
  throw new Refused(400, "bad_role", "Choose viewer, editor, publisher or admin.", "role");
}

export function peopleRoutes(options: PeopleRoutesOptions): readonly GateRoute[] {
  const { editorOrigin, mail, report } = options;
  const { db, publicOrigin } = options.content;
  const site = new URL(publicOrigin).host;
  const place: LinkPlace = { editorOrigin, site, hasMail: mail !== undefined };

  const done = (run: (id: string, context: GateContext) => Promise<void>) =>
    step(async (context) => {
      await run(context.params.id ?? "", context);
      return Response.json({});
    });
  const withBody = (run: (body: Body, context: GateContext) => Promise<Response>) =>
    step(async (context) => {
      const body = await readBody(context);
      return body instanceof Response ? body : run(body, context);
    });
  const route = (
    method: GateRoute["method"],
    path: string,
    access: Access,
    handler: GateRoute["handler"],
  ): GateRoute => ({ method, path: `${API}${path}`, access, handler });

  /** The link is in the answer only where there is no mail: nobody holds a way in as somebody else. */
  function answer(made: MadeLink | undefined, { request }: GateContext): Response {
    if (made === undefined) return tooMany(MANY_LINKS, HOUR);
    const { id, expires_at, link } = made;
    if (mail === undefined) return Response.json({ id, expires_at, link }, { status: 201 });
    goesOn(request, mailLink(db, mail, made, report), report);
    return Response.json({ id, expires_at }, { status: 201 });
  }

  return [
    route("GET", "/users", "people", async () => Response.json({ users: await listPeople(db) })),
    route(
      "PATCH",
      "/users/:id",
      "people",
      withBody(async ({ name, role }, context) => {
        if (name === undefined && role === undefined) {
          throw new Refused(400, "bad_body", "Send a name, a role, or both.");
        }
        const change = {
          ...(name === undefined ? {} : { name: readName(name) }),
          ...(role === undefined ? {} : { role: readRole(role) }),
        };
        await changePerson(db, context.params.id ?? "", change, cookieOf(context));
        return Response.json({});
      }),
    ),
    route(
      "DELETE",
      "/users/:id",
      "people",
      done((id, context) => removePerson(db, id, cookieOf(context))),
    ),
    route(
      "POST",
      "/users/:id/confirm",
      "confirmHeld",
      done((id, context) => confirmPerson(db, id, cookieOf(context))),
    ),
    route(
      "DELETE",
      "/users/:id/passkeys",
      "makeSignInLink",
      done((id, context) => removePasskeysOf(db, id, cookieOf(context))),
    ),
    route(
      "POST",
      "/users/:id/sign-in-link",
      "makeSignInLink",
      step(async (context) => {
        const id = context.params.id ?? "";
        return answer(await makeSignInLink(db, id, place, cookieOf(context)), context);
      }),
    ),
    route("GET", "/invites", "invites", async ({ who }) => {
      if (who === null) throw new Error("A list of invites needs to know who asks.");
      return Response.json({ invites: await listInvites(db, who.role) });
    }),
    route(
      "POST",
      "/invites",
      "invites",
      withBody(async (body, context) => {
        const whom = { email: readEmail(text(body.email)), role: readRole(body.role) };
        return answer(await invite(db, whom, place, cookieOf(context)), context);
      }),
    ),
    route(
      "DELETE",
      "/invites/:id",
      "invites",
      done((id, context) => cancelInvite(db, id, cookieOf(context))),
    ),
    route(
      "PATCH",
      "/me",
      "signedIn",
      withBody(async ({ name }, context) => {
        await changeOwnName(db, readName(name), cookieOf(context));
        return Response.json({});
      }),
    ),
  ];
}
