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
      void read(control.signal).then(async (answer) => {
        if (control.signal.aborted) return;
        clearTimeout(timer);
        this.slow = false;
        const focused = document.activeElement !== document.body;
        if (answer.kind === "signedOut") forget();
        this.answer = answer;
        if (answer.kind === "signedOut") {
          // The screen goes, and with it whatever had the focus.
          app.signedOut = true;
          say("You're not signed in");
          await tick();
          if (focused) focusHeading();
          return;
        }
        say(answer.kind === "ok" ? words.done(answer.value) : trouble(answer, words.missing));
        await tick();
        // What had the focus went with the last answer: "Try again", or a row.
        if (focused && document.activeElement === document.body) focusHeading();
      });
      return () => {
        control.abort();
        clearTimeout(timer);
      };
    });
  }

  again = (): void => {
    this.#tries += 1;
  };
}
