// A new page, and a saved draft. docs/tasks/14-writing.md.
import {
  createWriter,
  type ClientOptions,
  type GateContext,
  type GateRoute,
  type WriteAnswer,
  type Who,
} from "@reddoorla/cms-core";
import { readBody } from "./body.ts";

export function writingRoutes(options: ClientOptions): readonly GateRoute[] {
  const writer = createWriter(options);
  const answer =
    (
      status: number,
      write: (body: Record<string, unknown>, who: Who, id: string) => Promise<WriteAnswer>,
    ) =>
    async (context: GateContext): Promise<Response> => {
      const { who, params } = context;
      if (who === null) throw new Error("A write needs to know who sends it.");
      const body = await readBody(context);
      if (body instanceof Response) return body;
      const result = await write(body, who, params.id ?? "");
      if ("document" in result) return Response.json(result.document, { status });
      const { status: refused, code, message, field, ...more } = result.refused;
      return Response.json({ error: { code, message, field }, ...more }, { status: refused });
    };
  const save = answer(200, (body, who, id) => writer.save(id, body, who));
  return [
    {
      method: "POST",
      path: "/cms/api/v1/documents",
      access: "editPage",
      handler: answer(201, (body, who) => writer.create(body, who)),
    },
    {
      method: "PUT",
      path: "/cms/api/v1/documents/:id/draft",
      access: "editPage",
      // A save says whose text it is, when the editor knows. Somebody else signed in: it is refused before
      // its body is read, and nothing is written. Rule 8 of docs/tasks/24-working-copy.md.
      handler: (context) => {
        const claimed = context.request.headers.get("CMS-Person");
        if (claimed !== null && claimed !== context.who?.id) {
          return Promise.resolve(
            Response.json(
              { error: { code: "someone_else", message: "Somebody else is signed in here now." } },
              { status: 409 },
            ),
          );
        }
        return save(context);
      },
    },
  ];
}
