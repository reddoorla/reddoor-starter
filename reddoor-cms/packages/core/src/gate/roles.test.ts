import { describe, expect, it } from "vitest";
import { ACTIONS, refusal, ROLES, type Action, type Who } from "./roles.ts";

// Spec section 7's table, typed out again on purpose: never build it from ACTIONS.
// The letters are Viewer, Editor, Publisher, Admin; the last word is who may do it at all.
const GRID: [Action, string, "both" | "person" | "export"][] = [
  ["see", "VEPA", "both"],
  ["comment", "VEPA", "both"],
  ["resolveComment", "-EPA", "both"],
  ["editPage", "-EPA", "both"],
  ["discardDraft", "-EPA", "both"],
  ["restoreVersion", "-EPA", "both"],
  ["takeLock", "-EPA", "both"],
  ["takeOverLock", "--PA", "both"],
  ["arrangeRelease", "-EPA", "both"],
  ["editMedia", "-EPA", "both"],
  ["approve", "--PA", "both"],
  ["publish", "--PA", "both"],
  ["rebuild", "--PA", "both"],
  ["unpublish", "--PA", "both"],
  ["people", "--PA", "person"],
  ["invites", "--PA", "person"],
  ["cancelAdminInvite", "---A", "person"],
  ["managePublishers", "---A", "person"],
  ["makeSignInLink", "---A", "person"],
  ["confirmHeld", "---A", "person"],
  ["uploadSvg", "---A", "both"],
  ["administer", "---A", "person"],
  ["export", "---A", "export"],
];
const NEEDS: Record<string, string> = {
  "-EPA": "You need to be an editor to do this.",
  "--PA": "You need to be a publisher to do this.",
  "---A": "You need to be an admin to do this.",
};

const person = (role: string): Who => ({ kind: "person", id: "p1", role }) as Who;
const token = (role: string, scope = "full"): Who =>
  ({ kind: "token", id: "t1", role, scope }) as Who;

describe("the role matrix", () => {
  it("has the spec's rows, in its order", () => {
    expect(Object.keys(ACTIONS)).toStrictEqual(GRID.map(([action]) => action));
    expect(ROLES).toStrictEqual(["viewer", "editor", "publisher", "admin"]);
  });

  it.each(GRID)("%s: every role, as a person, a token and an export token", (action, cells, by) => {
    const got = ROLES.map((role) => [
      refusal(person(role), action),
      refusal(token(role), action),
      refusal(token(role, "export"), action),
    ]);
    const only = "Only an export token can do this.";
    const wanted = ROLES.map((_role, index) => {
      const cell = cells[index] === "-" ? NEEDS[cells] : undefined;
      if (by === "export") return [only, only, undefined];
      if (by === "person") {
        return [cell, "A token can't do this.", "A token can't do this."];
      }
      return [cell, cell, "This token can only export."];
    });
    expect(got).toStrictEqual(wanted);
  });

  it("signedIn: any person, no token", () => {
    const no = "A token can't do this.";
    expect(ROLES.map((role) => refusal(person(role), "signedIn"))).toStrictEqual(
      ROLES.map(() => undefined),
    );
    expect(refusal(token("admin"), "signedIn")).toBe(no);
    expect(refusal(token("admin", "export"), "signedIn")).toBe(no);
  });

  it.each(["owner", "", "Admin", "constructor", "__proto__", undefined, null, 3])(
    "a role of %j may do nothing",
    (role) => {
      const needs = "You need to be a viewer to do this.";
      const odd = person(role as string);
      expect([refusal(odd, "see"), refusal(odd, "signedIn")]).toStrictEqual([needs, needs]);
      expect(refusal(token(role as string), "see")).toBe(needs);
    },
  );

  it.each(["", "Full", "all", undefined])("a token with a scope of %j may do nothing", (scope) => {
    const odd = { ...token("admin"), scope } as Who;
    expect(refusal(odd, "see")).toBe("This token can only export.");
    expect(refusal(odd, "export")).toBe("Only an export token can do this.");
  });
});
