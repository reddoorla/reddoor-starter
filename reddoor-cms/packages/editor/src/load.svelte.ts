import { trouble, type Answer } from "./api.ts";
import { redraw, say } from "./app.svelte.ts";
import { endSession } from "./session.svelte.ts";

export const SLOW = 500;

interface Words<T> {
  loading: string;
  /** For a 404. */
  missing: string;
  /** Left out: its coming is not said. */
  done?: (value: T) => string;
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
        if (answer.kind === "signedOut") return endSession();
        void this.show(answer);
        const said =
          answer.kind === "ok" ? words.done?.(answer.value) : trouble(answer, words.missing);
        if (said !== undefined) say(said);
      });
      return () => {
        control.abort();
        clearTimeout(timer);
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
