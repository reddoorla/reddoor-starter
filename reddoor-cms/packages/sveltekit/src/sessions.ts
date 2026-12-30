// Who is signed in, staying so, and signing out. Rules 25 to 30 of docs/tasks/09-sessions.md.
// Nothing here signs anybody in.
import {
  endSession,
  endSessionsOf,
  errorResponse,
  NO_SESSION_COOKIE,
  readSession,
  staySignedIn,
  type Db,
  type GateRoute,
  type SignedIn,
} from "@reddoorla/cms-core";

function me(found: SignedIn | undefined): Response {
  // It ended between the gate's look and this one.
  if (found === undefined) return errorResponse(401, "not_signed_in", "Sign in to do this.");
  const { person, endsAt, canStay } = found;
  return Response.json({ person, session: { ends_at: endsAt, can_stay: canStay } });
}

const signedOut = () => Response.json({}, { headers: { "Set-Cookie": NO_SESSION_COOKIE } });

export function sessionRoutes(db: Db): readonly GateRoute[] {
  return [
    {
      method: "GET",
      path: "/cms/api/v1/me",
      access: "signedIn",
      quiet: true,
      handler: async ({ request }) => me(await readSession(db, request.headers.get("cookie"))),
    },
    {
      method: "POST",
      path: "/cms/api/v1/auth/stay",
      access: "signedIn",
      quiet: true,
      handler: async ({ request }) => me(await staySignedIn(db, request.headers.get("cookie"))),
    },
    {
      // Open: a session that is over, or whose person is held, has a cookie to clear all the same.
      method: "POST",
      path: "/cms/api/v1/auth/sign-out",
      access: "open",
      handler: async ({ request }) => {
        if (!db.readOnly) await endSession(db.kysely, request.headers.get("cookie"));
        return signedOut();
      },
    },
    {
      method: "POST",
      path: "/cms/api/v1/auth/sign-out-everywhere",
      access: "signedIn",
      quiet: true,
      handler: async ({ who }) => {
        if (who === null) throw new Error("Ending all sessions needs to know whose.");
        await endSessionsOf(db.kysely, who.id);
        return signedOut();
      },
    },
  ];
}
