// Stands in for @reddoorla/cms-sveltekit in the tests' own build of the demo, and only there: see
// vite.config.ts beside it. createCms signs in whoever a test says it is. Rules 19 and 20 of
// docs/tasks/13-reading.md. No option, variable or export of the real package can do this.
import { ROLES, type Identify, type Role, type Who } from "@reddoorla/cms-core";
import {
  buildCms,
  type Cms,
  type CmsOptions,
} from "../../../../packages/sveltekit/src/create-cms.ts";
import { withFixtures } from "../fixture-slices/models.ts";

export * from "../../../../packages/sveltekit/src/index.ts";

const COOKIE = /(?:^|; )cms-test-role=([a-z]+)(?:;|$)/;
const TOKEN = /^cms-test-(full|export)-([a-z]+)$/;

// The cookie `cms-test-role=editor` is an editor, and the token `cms-test-full-editor` an editor's.
const identify: Identify = async (credential) => {
  const roleOf = (name: string | undefined): Role | undefined =>
    ROLES.find((role) => role === name);
  let who: Who | undefined;
  if (credential.kind === "cookie") {
    const role = roleOf(COOKIE.exec(credential.cookie)?.[1]);
    if (role !== undefined) who = { kind: "person", id: `test-${role}`, role };
  } else {
    const [, scope, name] = TOKEN.exec(credential.token) ?? [];
    const role = roleOf(name);
    if (role !== undefined && (scope === "full" || scope === "export")) {
      who = { kind: "token", id: `test-token-${role}`, role, scope };
    }
  }
  return who === undefined ? null : { who };
};

// Takes the place of the one that `export *` gives. The demo opens its database for reading; here it
// is a folder the tests made, and may be written. The site's blocks are joined by the fixtures'.
export function createCms(options: CmsOptions): Cms {
  const db = { ...options.db, readOnly: false };
  const cms = buildCms({ ...options, db, schema: withFixtures(options.schema) }, identify);
  // Nobody here has a session, so the route that reads one would say that nobody is signed in.
  const me = (role: string) => ({
    person: { id: `test-${role}`, name: null, email: `${role}@example.com`, role },
    session: { ends_at: new Date(Date.now() + 86_400_000).toISOString(), can_stay: true },
  });
  return {
    ...cms,
    handle: (input) => {
      const { url, request } = input.event;
      const role = COOKIE.exec(request.headers.get("cookie") ?? "")?.[1];
      const isMe = url.origin === options.editorOrigin && url.pathname === "/cms/api/v1/me";
      return isMe && role !== undefined ? Response.json(me(role)) : cms.handle(input);
    },
  };
}
