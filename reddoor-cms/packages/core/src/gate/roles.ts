// Who may do what: the table of spec section 7, as data. Rules 1 to 4 of docs/tasks/08-gate.md.

import type { Role } from "../db/schema.ts";

/** Lowest first. A role may do all that the ones before it may. */
export const ROLES: readonly Role[] = ["viewer", "editor", "publisher", "admin"];

/** Who a request is from. `role` is the person's own, or the token's ceiling. */
export type Who =
  | { kind: "person"; id: string; role: Role }
  | { kind: "token"; id: string; role: Role; scope: "full" | "export" };

interface ActionRow {
  /** The lowest role that may do it. */
  least: Role;
  /** Who may do it at all: a person only, a person or a token, or an export token only. */
  by: "person" | "both" | "export";
}

// One row for each row of the spec's table, in its order.
export const ACTIONS = {
  see: { least: "viewer", by: "both" },
  comment: { least: "viewer", by: "both" },
  resolveComment: { least: "editor", by: "both" },
  editPage: { least: "editor", by: "both" },
  discardDraft: { least: "editor", by: "both" },
  restoreVersion: { least: "editor", by: "both" },
  takeLock: { least: "editor", by: "both" },
  takeOverLock: { least: "publisher", by: "both" },
  arrangeRelease: { least: "editor", by: "both" },
  editMedia: { least: "editor", by: "both" },
  approve: { least: "publisher", by: "both" },
  publish: { least: "publisher", by: "both" },
  rebuild: { least: "publisher", by: "both" },
  unpublish: { least: "publisher", by: "both" },
  people: { least: "publisher", by: "person" },
  invites: { least: "publisher", by: "person" },
  cancelAdminInvite: { least: "admin", by: "person" },
  managePublishers: { least: "admin", by: "person" },
  makeSignInLink: { least: "admin", by: "person" },
  confirmHeld: { least: "admin", by: "person" },
  uploadSvg: { least: "admin", by: "both" },
  administer: { least: "admin", by: "person" },
  export: { least: "admin", by: "export" },
} as const satisfies Record<string, ActionRow>;
export type Action = keyof typeof ACTIONS;

/** What a route needs: nothing, any signed-in person, or one action of the table. */
export type Access = "open" | "signedIn" | Action;

const NAMED: Record<Role, string> = {
  viewer: "a viewer",
  editor: "an editor",
  publisher: "a publisher",
  admin: "an admin",
};
const NO_TOKEN = "A token can't do this.";

/** Why `who` may not do it, in words for the person, or undefined when they may. */
export function refusal(who: Who, access: Exclude<Access, "open">): string | undefined {
  const { least, by }: ActionRow =
    access === "signedIn" ? { least: "viewer", by: "person" } : ACTIONS[access];
  if (by === "export") {
    return who.kind === "token" && who.scope === "export"
      ? undefined
      : "Only an export token can do this.";
  }
  if (who.kind !== "person") {
    if (by !== "both") return NO_TOKEN;
    if (who.scope !== "full") return "This token can only export.";
  }
  // A role that is not one of the four is at -1, below every other.
  return ROLES.indexOf(who.role) >= ROLES.indexOf(least)
    ? undefined
    : `You need to be ${NAMED[least]} to do this.`;
}
