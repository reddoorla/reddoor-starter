// Every route the hook answers under /cms and /preview, but for /cms/media. A route that is not
// in this list is not served. Rules 19 and 20 of docs/tasks/08-gate.md.
import type { Db, GateRoute } from "@reddoorla/cms-core";

export interface RouteParts {
  db: Db;
  report: (error: unknown) => void;
}

export function cmsRoutes({ db, report }: RouteParts): readonly GateRoute[] {
  return [
    {
      // One row of documents is read; the answer says only whether that worked.
      method: "GET",
      path: "/cms/api/v1/health",
      access: "open",
      handler: async () => {
        let database = true;
        try {
          await db.kysely.selectFrom("documents").select("id").limit(1).execute();
        } catch (error) {
          database = false;
          report(error);
        }
        return Response.json({ database }, { status: database ? 200 : 503 });
      },
    },
  ];
}
