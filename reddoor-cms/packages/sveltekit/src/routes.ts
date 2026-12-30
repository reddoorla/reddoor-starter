// Every route the hook answers under /cms and /preview, but for /cms/media. A route that is not
// in this list is not served. Rules 19 and 20 of docs/tasks/08-gate.md.
import type { ClientOptions, GateRoute } from "@reddoorla/cms-core";
import { previewRoutes } from "./preview.ts";
import { editorRoutes } from "./editor.ts";
import { sessionRoutes } from "./sessions.ts";
import { readingRoutes } from "./reading.ts";
import { writingRoutes } from "./writing.ts";

export interface RouteParts {
  /** What createCms was given: the database, the schema, and what makes addresses. */
  content: ClientOptions;
  report: (error: unknown) => void;
}

export function cmsRoutes({ content, report }: RouteParts): readonly GateRoute[] {
  return [
    {
      // One row of documents is read; the answer says only whether that worked.
      method: "GET",
      path: "/cms/api/v1/health",
      access: "open",
      handler: async () => {
        let database = true;
        try {
          await content.db.kysely.selectFrom("documents").select("id").limit(1).execute();
        } catch (error) {
          database = false;
          report(error);
        }
        return Response.json({ database }, { status: database ? 200 : 503 });
      },
    },
    ...sessionRoutes(content.db),
    ...readingRoutes(content),
    ...writingRoutes(content),
    ...previewRoutes(content),
    ...editorRoutes(),
  ];
}
