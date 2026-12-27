// Stands in for @reddoorla/cms-sveltekit in the tests' own build of the demo, and only there: see
// vite.config.ts beside it. createCms signs in whoever a test says it is. Rules 19 and 20 of
// docs/tasks/13-reading.md. No option, variable or export of the real package can do this.
import { ROLES, type Identify, type Role, type Who } from "@reddoorla/cms-core";
import {
  buildCms,
  type Cms,
  type CmsOptions,
} from "../../../../packages/sveltekit/src/create-cms.ts";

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
// is a folder the tests made, and may be written.
export function createCms(options: CmsOptions): Cms {
  return buildCms({ ...options, db: { ...options.db, readOnly: false } }, identify);
}
