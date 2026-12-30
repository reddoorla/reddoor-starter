<script lang="ts">
  import { Act } from "./act.svelte.ts";
  import { send } from "./api.ts";
  import { app, say, type Me } from "./app.svelte.ts";
  import Busy from "./Busy.svelte";
  import { know } from "./session.svelte.ts";
  import { clock } from "./when.ts";

  // Rule 13 of docs/tasks/18-sign-in-screens.md. It takes no focus, and what had it gets it back.
  let { at }: { at: Date } = $props();
  let before: HTMLElement | undefined;
  const act = new Act();

  const stay = () =>
    act.run(
      () => send<Me>("POST", "auth/stay"),
      (me) => {
        before?.focus({ preventScroll: true });
        know(me);
        if (app.ending === undefined) say("You're still signed in.");
      },
    );
</script>

<div class="ending">
  <p>You'll be signed out at {clock(at)}.</p>
  {#if app.me?.session.can_stay}
    <button
      aria-disabled={act.busy}
      onfocus={({ relatedTarget }) => (before = (relatedTarget as HTMLElement) ?? undefined)}
      onclick={stay}
    >
      Stay signed in
    </button>
  {:else}
    <p>That is 30 days after you signed in. You can sign in again right away.</p>
  {/if}
  <Busy {act} />
</div>
