// Who is signed in, until when, and what happens when that changes. Rules 13 and 14 of
// docs/tasks/18-sign-in-screens.md.
import { needsSignIn } from "./addresses.ts";
import { ask, serverNow, type Answer } from "./api.ts";
import { app, redraw, say, type Me } from "./app.svelte.ts";
import { forget } from "./pages.ts";
import { clock } from "./when.ts";

const WARNING = 2 * 60_000;
// The Date header has no parts of a second, and the way here takes a moment.
const SLACK = 2_000;
const LATER = 30_000;
const HOUR = 60 * 60_000;
const NO_COOKIE =
  "Your browser didn't keep the sign-in. Allow cookies for this site, then try again.";

let timer: ReturnType<typeof setTimeout> | undefined;
// Only the answer to the last question counts. A sign-in and a session's end are newer than any.
let turn = 0;

/** Asks who is signed in. It does not count as activity, so a tab left open still goes idle. */
export async function askWho(): Promise<Answer<Me>> {
  turn += 1;
  const mine = turn;
  const answer = await ask<Me>("me", AbortSignal.timeout(LATER));
  if (mine !== turn) return answer;
  if (answer.kind === "ok") know(answer.value);
  else if (answer.kind === "signedOut") endSession();
  else {
    if (app.me !== undefined) watch(app.me);
    clearTimeout(timer);
    timer = setTimeout(askWho, LATER);
  }
  return answer;
}

export function know(me: Me): void {
  const isOther = app.me !== undefined && app.me.person.id !== me.person.id;
  app.me = me;
  if (isOther) startOver();
  if (app.signedOut) {
    app.signedOut = false;
    void redraw();
  }
  watch(me);
}

/** Nothing that the one before was shown is for whoever comes next. */
function startOver(): void {
  forget();
  app.people += 1;
  void redraw();
}

// It asks again two minutes ahead, since what the person did since has moved the end. Then it warns.
function watch({ session }: Me): void {
  const left = Date.parse(session.ends_at) - serverNow();
  const warned = app.ending !== undefined;
  app.ending = left <= WARNING + SLACK ? new Date(Date.now() + left) : undefined;
  if (app.ending === undefined && warned) void redraw();
  if (app.ending !== undefined && !warned) {
    const how = session.can_stay ? ' "Stay signed in" is at the end of the page.' : "";
    say(`You'll be signed out at ${clock(app.ending)}.${how}`);
  }
  clearTimeout(timer);
  const wait = app.ending === undefined ? left - WARNING : left;
  timer = setTimeout(askWho, wait > 1000 ? Math.min(wait, HOUR) : 1000);
}

/** For a 401, wherever it comes from, and for signing out: the form, and nothing kept. */
export function endSession(): void {
  turn += 1;
  clearTimeout(timer);
  forget();
  // On Help, or at a link's page, it is news only to somebody who was signed in.
  const isNews = app.me !== undefined || needsSignIn(app.path);
  app.me = app.ending = undefined;
  if (app.signedOut) return;
  app.signedOut = true;
  if (isNews) say("You're not signed in");
  void redraw();
}

/** Ends every way of signing in: what the server said, and then who that is. */
export async function signIn(answer: Answer<unknown>): Promise<Answer<unknown>> {
  if (answer.kind !== "ok") return answer;
  const who = await askWho();
  if (who.kind === "signedOut") return { kind: "refused", message: NO_COOKIE };
  if (who.kind === "ok") know(who.value);
  else {
    // They are in, and we could not learn as whom: maybe as somebody else.
    app.me = undefined;
    app.signedOut = false;
    startOver();
  }
  return answer;
}
