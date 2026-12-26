// The schema and the documents, read only. Rules 1 to 4 of docs/tasks/13-reading.md.
import {
  createReader,
  errorResponse,
  type ClientOptions,
  type GateRoute,
  type ListFilter,
  type Schema,
} from "@reddoorla/cms-core";

const NAMES = ["type", "q", "release", "archived"];
const Q_MAX = 200;

// Rule 4: what the query asks for, or the 400 that says what is wrong with it.
function readFilter(query: URLSearchParams, schema: Schema): ListFilter | Response {
  const bad = (field: string, message: string) => errorResponse(400, "bad_query", message, field);
  for (const name of new Set(query.keys())) {
    if (!NAMES.includes(name)) return bad(name, "Use type, q, release or archived.");
    if (query.getAll(name).length > 1) return bad(name, "Give this once.");
  }
  const [type, q, release, archived] = NAMES.map((name) => query.get(name));
  const filter: ListFilter = { archived: archived === "true" };
  if (typeof type === "string") {
    if (!Object.hasOwn(schema.types, type)) return bad("type", "There is no type with this id.");
    filter.type = type;
  }
  if (typeof q === "string") {
    const text = q.trim();
    if (text.length > Q_MAX) return bad("q", `Search for ${Q_MAX} characters or fewer.`);
    if (text !== "") filter.q = text;
  }
  if (typeof release === "string") filter.release = release;
  if (typeof archived === "string" && !["true", "false"].includes(archived)) {
    return bad("archived", "Give true or false.");
  }
  return filter;
}

export function readingRoutes(options: ClientOptions): readonly GateRoute[] {
  const { schema } = options;
  const reader = createReader(options);
  return [
    {
      method: "GET",
      path: "/cms/api/v1/schema",
      access: "see",
      handler: () => Response.json(schema),
    },
    {
      method: "GET",
      path: "/cms/api/v1/documents",
      access: "see",
      handler: async ({ url }) => {
        const filter = readFilter(url.searchParams, schema);
        if (filter instanceof Response) return filter;
        const answer = await reader.list(filter);
        if (answer !== undefined) return Response.json(answer);
        return errorResponse(404, "not_found", "There is no release with this id.", "release");
      },
    },
    {
      method: "GET",
      path: "/cms/api/v1/documents/:id",
      access: "see",
      handler: async ({ params }) => {
        const found = await reader.get(params.id ?? "");
        if (found !== undefined) return Response.json(found);
        return errorResponse(404, "not_found", "There is no document with this id.");
      },
    },
  ];
}
