import { refusal, type Answer } from "./api.ts";
import { redraw, say } from "./app.svelte.ts";
import { prompting } from "./passkey.ts";
import { SLOW } from "./load.svelte.ts";
import { endSession } from "./session.svelte.ts";

/** An Enter held down repeats its press: a repeat is not one, so it is taken away. */
export const noRepeat = (event: KeyboardEvent): void => {
  if (event.key === "Enter" && event.repeat) event.preventDefault();
};

/**
 * What a screen does at a press: one thing at a time, and every answer comes in through `run`. An
 * answer to a screen that is gone is dropped. Made while a component is set up. Rule 10 of
 * docs/tasks/18-sign-in-screens.md.
 */
export class Act {
  /** The buttons are off meanwhile, by `aria-disabled`: `disabled` would drop the focus. */
  busy = $state(false);
  slow = $state(false);
  /** Why it came to nothing, until the next press. */
  words = $state("");
  field = $state<string>();
  /** Whether the server refused what was typed: only then is the field invalid. */
  refused = $state(false);
  #gone = false;

  constructor() {
    $effect(() => () => {
      this.#gone = true;
    });
  }

  /** `refused` may take a refusal over, by its code: then nothing is said here. */
  async run<T>(
    work: () => Promise<Answer<T>>,
    done: (value: T) => void,
    refused?: (code: string | undefined) => boolean,
  ): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.words = "";
    this.field = undefined;
    this.refused = false;
    // Said too, unless a passkey's prompt is open: then the person is looking at that.
    const timer = setTimeout(() => {
      this.slow = true;
      if (!prompting.open) say("One moment…");
    }, SLOW);
    const answer = await work();
    clearTimeout(timer);
    this.busy = this.slow = false;
    if (this.#gone) return;
    if (answer.kind === "signedOut") return endSession();
    if (answer.kind === "ok") done(answer.value);
    else if (answer.kind === "missing" || !refused?.(answer.code)) {
      this.words = refusal(answer);
      this.refused = answer.kind === "refused";
      this.field = answer.kind === "refused" ? answer.field : undefined;
      say(this.words);
    }
    await redraw();
  }
}
