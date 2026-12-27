// The editor app: one page at every address the app has, and the files it is made of. All of it
// comes out of one module. Rules 4 and 10 of docs/tasks/15-editor-app.md.
import type { GateRoute } from "@reddoorla/cms-core";
import { addresses, files, page } from "@reddoorla/cms-editor";

export function editorRoutes(): readonly GateRoute[] {
  return [
    ...addresses.map((path): GateRoute => ({
      method: "GET",
      path,
      // The page holds nothing of the site's. What it goes on to ask for needs a sign-in.
      access: "open",
      handler: ({ nonce }) =>
        new Response(page(nonce), { headers: { "Content-Type": "text/html; charset=utf-8" } }),
    })),
    ...Object.entries(files).map(([name, { type, encoding, body }]): GateRoute => ({
      method: "GET",
      path: `/cms/app/${name}`,
      access: "open",
      immutable: true,
      handler: () =>
        new Response(Buffer.from(body, encoding), { headers: { "Content-Type": type } }),
    })),
  ];
}
