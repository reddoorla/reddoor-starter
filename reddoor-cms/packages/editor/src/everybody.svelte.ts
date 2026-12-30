import { untrack } from "svelte";
import { app, say } from "./app.svelte.ts";
import { Load } from "./load.svelte.ts";
import { isSending, mayGive, news, type Everybody } from "./people.ts";
import { after, inPeople, keep, lastSeen, leavePeople, read } from "./people.svelte.ts";
import { askWho, endSession } from "./session.svelte.ts";

// When the lists are read again while a mail is on its way. The server calls it failed after a minute.
const LOOKS = [2_000, 4_000, 8_000, 16_000, 32_000];

/** The people and the invites. Made while a component is set up. Rules 2 and 5. */
export class EverybodyLoad extends Load<Everybody> {
  #looks = $state(0);

  constructor(done: (now: Everybody) => string | undefined) {
    super(
      async (signal) => {
        // Somebody removed from the screen that was left: the list is read again.
        void after.removed.length;
        let me = untrack(() => app.me);
        if (me === undefined) {
          const who = await askWho();
          if (who.kind !== "ok") return who;
          me = who.value;
        }
        if (mayGive(me.person.role).length === 0) {
          return { kind: "refused", message: "You need to be a publisher to see this." };
        }
        const lists = await read(signal);
        if (lists.kind === "ok" && !signal.aborted) keep(lists.value);
        return lists;
      },
      { loading: "Loading people…", missing: "", done: (now) => done(now) },
    );
    const seen = lastSeen();
    if (seen !== undefined) this.answer = { kind: "ok", value: seen };

    $effect(() => {
      const shown = this.answer;
      const wait = LOOKS[this.#looks];
      if (shown?.kind !== "ok" || !isSending(shown.value) || wait === undefined) return;
      const control = new AbortController();
      const timer = setTimeout(async () => {
        const now = await read(control.signal, true);
        if (control.signal.aborted) return;
        if (now.kind === "signedOut") return endSession();
        this.#looks += 1;
        if (now.kind !== "ok") return;
        keep(now.value);
        void this.show(now);
        const words = news(shown.value, now.value);
        if (words !== "") say(words);
      }, wait);
      return () => {
        clearTimeout(timer);
        control.abort();
      };
    });
    $effect(() => () => {
      if (!inPeople()) leavePeople();
    });
  }

  /** After a write: there may be a new mail to wait for. */
  refresh = (): void => {
    this.#looks = 0;
    this.again();
  };
}
