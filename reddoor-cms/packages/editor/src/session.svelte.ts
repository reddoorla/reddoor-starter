// Who is signed in, until when, and what happens when that changes. Rules 13 and 14 of
// docs/tasks/18-sign-in-screens.md.
import { needsSignIn } from "./addresses.ts";
import { ask, LONGEST, serverNow, type Answer } from "./api.ts";
import { app, redraw, say, type Me } from "./app.svelte.ts";
import { given, signedIn } from "./copies.svelte.ts";
import { forget } from "./pages.ts";
import { forgetPeople } from "./people.svelte.ts";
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
// The last question itself, for whoever waits for an older one.
let last: Promise<Answer<Me>> | undefined;
// A /me failed while nobody was known: the screens drawn then are for nobody, so the next one that
// answers starts over, even as the same person. Rule 14.
let missed = false;
// Sign-ins on this page in progress: what they learn is not a change that someone else made.
let signing = 0;

/**
 * Asks who is signed in. It does not count as activity, so a tab left open still goes idle. Whoever
 * asked before a newer question gets the newer one's answer: the older may name somebody who has left.
 */
export async function askWho(): Promise<Answer<Me>> {
  turn += 1;
  const mine = turn;
  let asked = (last = ask<Me>("me", AbortSignal.timeout(LATER)));
  let answer = await asked;
  while (asked !== last) answer = await (asked = last);
  if (mine !== turn) return answer;
  if (answer.kind === "ok") know(answer.value);
  else if (answer.kind === "signedOut") endSession();
  else {
    if (app.me === undefined) missed = true;
    // Past its end by the server's clock, the session is over though the server cannot say so.
    if (app.me !== undefined && Date.parse(app.me.session.ends_at) <= serverNow()) endSession();
    else if (app.me !== undefined) watch(app.me);
    clearTimeout(timer);
    timer = setTimeout(askWho, LATER);
  }
  return answer;
}

export function know(me: Me): void {
  // Raises the turn too: an answer to a question from before this one is dropped.
  turn += 1;
  const before = app.me;
  // Another person, or the same one with another role: the lists are not the same for it (rule 21).
  const isOther =
    (before !== undefined &&
      (before.person.id !== me.person.id || before.person.role !== me.person.role)) ||
    missed;
  missed = false;
  // What was given up is told to the one who came in after it, and to nobody later. Rule 5.
  if (before?.person.id !== me.person.id) given.up = [];
  app.me = me;
  // A change of person is said, unless this page's own sign-in made it.
  const changed =
    before !== undefined && before.person.id !== me.person.id && signing === 0
      ? `You're signed in here as ${me.person.email} now, not ${before.person.email}.`
      : undefined;
  if (changed !== undefined) app.changed = changed;
  signedIn(me.person.id);
  if (isOther) startOver();
  if (app.signedOut) {
    app.signedOut = false;
    void redraw();
  }
  watch(me);
  if (changed !== undefined) say(changed);
}

/** Nothing that the one before was shown is for whoever comes next. */
function startOver(): void {
  forget();
  forgetPeople();
  // A link opened by the one before is not for whoever comes next, unless this is its own page.
  if (app.link?.path !== app.path) app.link = undefined;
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
  forgetPeople();
  // On Help, or at a link's page, it is news only to somebody who was signed in.
  const isNews = app.me !== undefined || needsSignIn(app.path);
  // A link opened by somebody who was signed in is no sign-in for whoever comes next.
  if (app.me !== undefined) app.link = undefined;
  app.me = app.ending = app.changed = undefined;
  // What was given up is for the one who was signed in: the next one is not told of it. Rule 5.
  given.up = [];
  if (app.signedOut) return;
  app.signedOut = true;
  if (isNews) say("You're not signed in");
  void redraw();
}

/**
 * The codes that a second finish gets, when the first one arrived and its answer was lost: an
 * invite's or a link's use, a mailed code, and setup once it is closed. Rule 18 of
 * docs/tasks/18-sign-in-screens.md.
 */
const SECOND = ["link_used", "code_refused", "not_found"];

/**
 * Ends every way of signing in: what the server said, and then who that is. `email` is the address
 * the sign-in is for; a passkey's sign-in gives none. Rule 18 of docs/tasks/18-sign-in-screens.md.
 */
export async function signIn(answer: Answer<unknown>, email?: string): Promise<Answer<unknown>> {
  signing += 1;
  try {
    const done = await settle(answer, email);
    // What is said of a change before this sign-in is not true of it: the page shows the one who came in.
    if (done.kind === "ok") app.changed = undefined;
    return done;
  } finally {
    signing -= 1;
  }
}

async function settle(
  answer: Answer<unknown>,
  email: string | undefined,
): Promise<Answer<unknown>> {
  if (answer.kind !== "ok") {
    // The first finish may have signed the address in, and its answer was lost: then it is in.
    const again = answer.kind === "refused" && SECOND.includes(answer.code ?? "");
    if (!again || email === undefined) return answer;
    const same = (given: string) => given.trim().toLowerCase() === email.trim().toLowerCase();
    // A code refused, already as that address before the press: this session is the one before, and
    // no answer was lost, so a wrong code stays a refusal (rule 18, and X11). A used link or a code
    // that is gone goes on to ask who is there (R1, R1b).
    if (answer.code === "code_refused" && app.me !== undefined && same(app.me.person.email)) {
      return answer;
    }
    // Asked without learning it: a refused code does not move the page to whoever is there.
    const who = await ask<Me>("me", AbortSignal.timeout(LONGEST));
    if (who.kind !== "ok" || !same(who.value.person.email)) return answer;
    // Learned as every answer is: somebody else may have come since this one was asked.
    const now = await askWho();
    if (now.kind !== "ok" || !same(now.value.person.email)) return answer;
    return { kind: "ok", value: undefined };
  }
  const who = await askWho();
  if (who.kind === "signedOut") return { kind: "refused", message: NO_COOKIE };
  if (who.kind === "ok") know(who.value);
  else {
    // They are in, and we could not learn as whom: maybe as somebody else.
    app.me = undefined;
    given.up = [];
    app.signedOut = false;
    startOver();
  }
  return answer;
}
