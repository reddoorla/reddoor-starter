import { tick } from "svelte";
import { trouble, type Answer } from "./api.ts";
import { forget } from "./pages.ts";
import { app, focusHeading, say } from "./app.svelte.ts";

const SLOW = 500;

interface Words<T> {
  loading: string;
  /** For a 404. */
  missing: string;
  done: (value: T) => string;
}

// A new answer takes the focus with what it replaces, and from a row it only moves. The row takes
// it again, where the person is; for what is gone the heading does.
function refocus(had: HTMLElement): void {
  if (had === document.body || document.activeElement !== document.body) return;
  if (had.isConnected) had.focus({ preventScroll: true });
  else focusHeading();
}

/**
 * What a screen loads. It loads again when a value that `read` looks at before its first `await`
 * changes, and an answer to the question before that one is dropped, however late it comes.
 * Made while a component is set up. Rules 7 and 8 of docs/tasks/15-editor-app.md.
 */
export class Load<T> {
  answer = $state.raw<Answer<T>>();
  /** True once an answer has been half a second in coming. */
  slow = $state(false);
  #tries = $state(0);

  constructor(read: (signal: AbortSignal) => Promise<Answer<T>>, words: Words<T>) {
    $effect(() => {
      void this.#tries;
      const control = new AbortController();
      const timer = setTimeout(() => {
        this.slow = true;
        say(words.loading);
      }, SLOW);
      void read(control.signal).then((answer) => {
        if (control.signal.aborted) return;
        clearTimeout(timer);
        this.slow = false;
        void this.show(answer);
        if (answer.kind === "signedOut") {
          forget();
          app.signedOut = true;
          say("You're not signed in");
        } else {
          say(answer.kind === "ok" ? words.done(answer.value) : trouble(answer, words.missing));
        }
      });
      return () => {
        control.abort();
        clearTimeout(timer);
      };
    });
  }

  /** The one way in for an answer, new or kept: what it replaces may have had the focus. */
  async show(answer: Answer<T>): Promise<void> {
    const had = document.activeElement as HTMLElement;
    this.answer = answer;
    await tick();
    refocus(had);
  }

  again = (): void => {
    this.#tries += 1;
  };
}
