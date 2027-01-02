import { LONGEST, trouble, type Answer } from "./api.ts";
import { redraw, say } from "./app.svelte.ts";
import { endSession } from "./session.svelte.ts";

export const SLOW = 500;

interface Words<T> {
  loading: string;
  /** For a 404. */
  missing: string;
  /** Left out, or no words: its coming is not said. */
  done?: (value: T) => string | undefined;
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
      // Cut at LONGEST, which is a failure: the answer of a question that is still open is shown. Rule 19
      // of docs/tasks/18-sign-in-screens.md: the time limit is the same for every load.
      const cut = setTimeout(() => control.abort(), LONGEST);
      const timer = setTimeout(() => {
        // Said once, though the question may be asked anew while it is slow.
        if (!this.slow) say(words.loading);
        this.slow = true;
      }, SLOW);
      // Set in the cleanup: an answer after that is to a question that is over, and is dropped.
      let over = false;
      void read(control.signal).then((answer) => {
        if (over) return;
        clearTimeout(timer);
        clearTimeout(cut);
        this.slow = false;
        if (answer.kind === "signedOut") return endSession();
        void this.show(answer);
        const said =
          answer.kind === "ok" ? words.done?.(answer.value) : trouble(answer, words.missing);
        if (said !== undefined) say(said);
      });
      return () => {
        over = true;
        control.abort();
        clearTimeout(timer);
        clearTimeout(cut);
      };
    });
  }

  /** The one way in for an answer, new or kept: what it replaces may have had the focus. */
  async show(answer: Answer<T>): Promise<void> {
    this.answer = answer;
    await redraw();
  }

  again = (): void => {
    this.#tries += 1;
  };
}
