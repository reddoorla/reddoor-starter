// The working copy of a page: what the person has made of it, and the saving of that. Every change to
// a page goes through `change`. docs/tasks/24-working-copy.md, whose rule numbers are cited here.
import type { DocumentDetail } from "@reddoorla/cms-core";
import { isRecord } from "@reddoorla/cms-core/guards";
import { createSubscriber } from "svelte/reactivity";
import type { Answer } from "./api.ts";

/** What a person can change of a page. Never changed in place: a change makes a new one. */
export interface Content {
  readonly uid: string | null;
  readonly data: unknown;
  readonly meta: unknown;
}

/** What is said of saving, beside "Saving" and "Saved". All but `published` mean: not saved. */
export interface Notice {
  kind: "failed" | "refused" | "signedOut" | "moved" | "published";
  words: string;
}

/** A save's answer: never `missing`, which only a read gives. */
export type Saving = Exclude<Answer<DocumentDetail>, { kind: "missing" }>;

/** How a copy reaches the API, and who is signed in. */
export interface Wire {
  /** Saves a copy, for `person`: the server refuses it when somebody else is signed in. Rule 8. */
  put(id: string, body: object, person: string): Promise<Saving>;
  /** The id of who is signed in, as far as the app knows. */
  me(): string | undefined;
  /** Asks who it is, and lets the app know. */
  who(): Promise<Answer<{ person: { id: string } }>>;
}

/** A change is sent this long after it was made, and two saves start no closer together. */
export const DELAY = 700;
/** The waits after a save that failed. The last one is kept to. */
export const WAITS = [2_000, 4_000, 8_000, 16_000, 30_000] as const;
/** "Saved" is said aloud once nothing was typed for this long. */
export const QUIET = 2_000;

const NEXT_PUBLISH = "next-publish";
const PUBLISHED = "This page was just published. You are now editing the next version.";
const FAILED = "Not saved yet. Trying again.";
const SIGNED_OUT = "What you typed isn't saved yet. Sign in again, and it will be.";

type Timer = ReturnType<typeof setTimeout>;
type Step =
  /** Nothing is planned: all is saved, or a notice says why not. */
  | { at: "still" }
  | { at: "due"; timer: Timer }
  | { at: "out"; sent: Content; tries: number; from: number }
  /** No answer came, so it may be there. The same one goes again; with no timer, once asked who is there. */
  | { at: "lost"; sent: Content; tries: number; timer: Timer | undefined };

const shownOf = ({ draft, live }: DocumentDetail) => draft ?? live;
// The server's word on the content alone: 400 (the body, or a text that is not allowed) and 413 (too large).
const refusesContent = (status: number | undefined): boolean => status === 400 || status === 413;

export class Copy {
  readonly id: string;
  #wire: Wire;
  #tell: (copy: Copy) => void;
  #opened: Content;
  #page: Content;
  #saved: Content;
  #document: DocumentDetail;
  #step: Step = { at: "still" };
  #notice: Notice | undefined;
  /** Whose the typing is: undefined while not known, null once a 401 came before it was known. */
  #who: string | null | undefined;
  #update = (): void => undefined;
  #watched = createSubscriber((update) => {
    this.#update = update;
  });

  /** `tell` hears of every change of state. Undefined for a page with nothing to change. */
  static of(document: DocumentDetail, wire: Wire, tell: (copy: Copy) => void): Copy | undefined {
    const shown = shownOf(document);
    return shown === null ? undefined : new Copy(document, shown, wire, tell);
  }

  private constructor(
    document: DocumentDetail,
    { uid, data, meta }: Content,
    wire: Wire,
    tell: (copy: Copy) => void,
  ) {
    this.id = document.id;
    this.#document = document;
    this.#opened = this.#page = this.#saved = { uid, data, meta };
    this.#wire = wire;
    this.#tell = tell;
  }

  get page(): Content {
    this.#watched();
    return this.#page;
  }
  /** The page as the server last gave it: its title, its status, its release. */
  get document(): DocumentDetail {
    this.#watched();
    return this.#document;
  }
  get notice(): Notice | undefined {
    this.#watched();
    return this.#notice;
  }
  /** Whose the unsaved typing is, as far as is known. */
  get owner(): string | undefined {
    this.#watched();
    return this.#who ?? undefined;
  }
  /** Also while a save has no answer: a change that was taken back meanwhile may still arrive. */
  get unsaved(): boolean {
    this.#watched();
    const { at } = this.#step;
    return this.#page !== this.#saved || at === "out" || at === "lost";
  }
  /** One word for the top bar. None until something was changed, nor beside a notice of trouble. */
  get word(): "" | "Saving" | "Saved" {
    if (this.#notice?.kind === "moved") return "";
    if (!this.unsaved) return this.#saved === this.#opened ? "" : "Saved";
    return this.#notice === undefined || this.#notice.kind === "published" ? "Saving" : "";
  }

  /**
   * The one way to change the page. `edit` gets the newest page and gives the one to have instead; the
   * same one back is no change. What it does not touch it passes on as it is, so an undo is
   * `change(() => before)`. Rule 1.
   */
  change(edit: (page: Content) => Content): void {
    const page = edit(this.#page);
    if (page === this.#page) return;
    // Whose it is, is settled when it is typed. Rule 8.
    if (!this.unsaved) this.#who = this.#wire.me();
    this.#page = page;
    if (this.#step.at === "still" && this.#notice?.kind !== "moved") this.#plan(DELAY);
    this.#changed();
  }

  /** Sends what is unsaved without the wait: for "Try now", and for leaving the page. */
  now(): void {
    const step = this.#step;
    if (step.at === "due") {
      clearTimeout(step.timer);
      void this.#send(this.#page, 0);
    } else if (step.at === "lost") {
      // Without a timer, a sign-in resumes it: asking who is there is what "Try now" can do.
      if (step.timer === undefined) void this.#wire.who();
      else {
        clearTimeout(step.timer);
        void this.#send(step.sent, step.tries);
      }
    } else if (step.at === "still" && this.unsaved && this.#notice?.kind !== "moved") {
      void this.#send(this.#page, 0);
    }
  }

  /** The session ended. Typing of nobody known is then not the next one's to sign in. Rule 8. */
  signedOut(): void {
    if (this.unsaved && this.#who === undefined) this.#who = null;
  }

  /** Somebody is signed in. Says whether this was somebody else's, and is given up. Rule 8. */
  signedIn(person: string): boolean {
    // A 401 came before whose it was known: the next one to sign in does not get it.
    if (this.#who === null) return this.#giveUp();
    this.#who ??= person;
    if (this.#who !== person) return this.#giveUp();
    const step = this.#step;
    if (step.at === "lost" && step.timer === undefined) this.#lose(step.sent, step.tries, WAITS[0]);
    return false;
  }

  #giveUp(): boolean {
    const step = this.#step;
    if (step.at === "due" || step.at === "lost") clearTimeout(step.timer);
    this.#step = { at: "still" };
    this.#notice = undefined;
    this.#page = this.#saved;
    this.#changed();
    return true;
  }

  #changed(): void {
    this.#update();
    this.#tell(this);
  }

  #plan(wait: number): void {
    if (this.#step.at === "due") clearTimeout(this.#step.timer);
    this.#step = { at: "due", timer: setTimeout(() => void this.#send(this.#page, 0), wait) };
  }

  #lose(sent: Content, tries: number, wait?: number): void {
    const timer = wait === undefined ? wait : setTimeout(() => void this.#send(sent, tries), wait);
    this.#step = { at: "lost", sent, tries, timer };
  }

  // One save at a time: this is called from a step that is none, and the step is then `out`.
  async #send(sent: Content, tries: number): Promise<void> {
    if (sent === this.#saved) {
      // Changed, and changed back.
      this.#step = { at: "still" };
      this.#notice = undefined;
      return this.#changed();
    }
    // No owner known: nothing goes until who is there is asked. Rule 8.
    if (typeof this.#who !== "string") return this.#askOwner(sent, tries);
    const step: Step = { at: "out", sent, tries, from: performance.now() };
    this.#step = step;
    const answer = await this.#wire.put(this.id, this.#body(sent), this.#who);
    // Given up meanwhile.
    if (this.#step !== step) return;
    this.#take(step, answer);
    this.#changed();
  }

  // The first one who answers is the owner, unless a 401 came since the typing: then it is given up by the
  // next sign-in (`#who` null). A failed question is asked again by the app, which then resumes this.
  async #askOwner(sent: Content, tries: number): Promise<void> {
    const step: Step = { at: "out", sent, tries, from: performance.now() };
    this.#step = step;
    const answer = await this.#wire.who();
    if (this.#step !== step) return;
    if (answer.kind === "ok") {
      if (this.#who === undefined) this.#who = answer.value.person.id;
      if (typeof this.#who === "string") return this.#send(sent, tries);
    }
    if (answer.kind === "signedOut") {
      this.signedOut();
      this.#notice = { kind: "signedOut", words: SIGNED_OUT };
    } else this.#notice = { kind: "failed", words: FAILED };
    this.#lose(sent, tries);
    this.#changed();
  }

  #body({ uid, data, meta }: Content): object {
    const { draft, live } = this.#document;
    return {
      ...(draft === null
        ? { base_revision: live?.revision ?? null, release: NEXT_PUBLISH }
        : { version: draft.version }),
      ...(uid === this.#saved.uid ? {} : { uid }),
      data,
      ...(meta === this.#saved.meta ? {} : { meta }),
    };
  }

  #take(step: Step & { at: "out" }, answer: Saving): void {
    const { sent, tries } = step;
    if (answer.kind === "ok") return this.#land(step, answer.value, sent);
    if (answer.kind === "failed") {
      this.#notice = { kind: "failed", words: FAILED };
      return this.#lose(sent, tries + 1, WAITS[Math.min(tries, WAITS.length - 1)]);
    }
    // Signed out, or somebody else is: the sign-in, or who is asked, decides. Rule 8.
    if (
      answer.kind === "signedOut" ||
      (answer.kind === "refused" && answer.code === "someone_else")
    ) {
      this.#notice = { kind: "signedOut", words: SIGNED_OUT };
      this.#lose(sent, tries + 1);
      void this.#wire.who();
      return;
    }
    const { message, code, document, status } = answer;
    this.#step = { at: "still" };
    if (code !== "stale" && code !== "published" && code !== "discarded") {
      this.#notice = { kind: "refused", words: `${message} What you typed isn't saved yet.` };
      // An earlier try of this text may have landed with its answer lost: then it is still maybe there,
      // and the next try sends that first. Rule 5. Not when the server refuses the content itself: the
      // same text would have been refused the first time too, so it is not there.
      if (tries > 0 && !refusesContent(status)) return this.#lose(sent, tries);
      return this.#next(step, sent);
    }
    // Rule 6. What is there is this very save, whose answer was lost, or what was there before it: then
    // there is no text of anybody's to lose, and it goes on from there.
    const there = document as DocumentDetail;
    const shown = shownOf(there);
    const isSent = shown !== null && holds(shown, sent);
    if (isSent || (shown !== null && holds(shown, this.#saved))) {
      this.#land(step, there, isSent ? sent : this.#saved);
      if (code === "published") this.#notice = { kind: "published", words: PUBLISHED };
      return;
    }
    const words = `${message} What you typed since isn't saved. Copy what you need, then reload to see the page as it is now.`;
    this.#notice = { kind: "moved", words };
  }

  #land(step: Step & { at: "out" }, document: DocumentDetail, saved: Content): void {
    this.#document = document;
    this.#saved = saved;
    if (this.#notice?.kind !== "published") this.#notice = undefined;
    this.#step = { at: "still" };
    this.#next(step, saved);
  }

  // What was typed since is at least as young as the save: counted from its start, it is in time.
  #next({ from }: Step & { at: "out" }, answered: Content): void {
    if (this.#page !== answered) this.#plan(Math.max(0, from + DELAY - performance.now()));
  }
}

const isEmpty = (value: unknown): boolean =>
  value === null ||
  value === false ||
  (Array.isArray(value) && value.length === 0) ||
  (isRecord(value) &&
    Object.entries(value).every(
      ([key, one]) => isEmpty(one) || (key === "link_type" && one === "Any"),
    ));

/**
 * What a link to a page keeps on the server: the keys of `LINKS.Document` in `storedForm`, which a test
 * compares with this list. Any other key of such a link is dropped, so it may be missing from what is there.
 */
export const PAGE_LINK_KEYS = ["id", "link_type", "key", "text", "variant", "target"];

// `there` came from the server, and `sent` may not have been there yet. The server fills in what is
// left out, in its empty form, and drops what a link to a page says beside its page (`storedForm`).
function covers(there: unknown, sent: unknown): boolean {
  if (Array.isArray(there) && Array.isArray(sent)) {
    return there.length === sent.length && there.every((one, index) => covers(one, sent[index]));
  }
  if (!isRecord(there) || !isRecord(sent)) return there === sent;
  const isLink = sent.link_type === "Document";
  return (
    Object.entries(sent).every(([key, one]) =>
      Object.hasOwn(there, key)
        ? covers(there[key], one)
        : (isLink && !PAGE_LINK_KEYS.includes(key)) || one === undefined,
    ) && Object.entries(there).every(([key, one]) => Object.hasOwn(sent, key) || isEmpty(one))
  );
}

/** Whether the server has what was sent, in the form it stores. Rule 6. */
export const holds = (there: Content, sent: Content): boolean =>
  there.uid === sent.uid &&
  covers(there.data, sent.data) &&
  covers(there.meta ?? {}, sent.meta ?? {});

/**
 * Says what stands in the bar or the line, once: not again while it stays, and "Saved" only once the
 * typing has stopped. No words: nothing stands there, and what comes next is news. Rule 4.
 */
export function teller(say: (words: string) => void): (words: string) => void {
  let told = "";
  let timer: Timer | undefined;
  return (words) => {
    clearTimeout(timer);
    if (words === told) return;
    const tell = () => {
      told = words;
      if (words !== "") say(words);
    };
    if (words === "Saved") timer = setTimeout(tell, QUIET);
    else tell();
  };
}
