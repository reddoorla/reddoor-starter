<script lang="ts">
  import { tick } from "svelte";
  import { Act, noRepeat } from "./act.svelte.ts";
  import type { Answer } from "./api.ts";
  import { say } from "./app.svelte.ts";
  import Busy from "./Busy.svelte";

  // A name with "Change" beside it: one's own, or somebody else's. Rule 15 of
  // docs/tasks/19-people-screen.md. The same name sent twice is the same name, so a lost answer may be
  // pressed again: the words say so (rule 19).
  interface Props {
    name: string | null;
    save: (name: string | null) => Promise<Answer<unknown>>;
    done: (name: string | null) => void;
    refused?: (code: string | undefined) => boolean;
    /** What is typed, for a screen that is drawn anew after "Sign in again". */
    typed?: string | undefined;
  }
  let { name, save, done, refused, typed = $bindable() }: Props = $props();

  const act = new Act();
  let field = $state<HTMLInputElement>();
  let opener = $state<HTMLButtonElement>();

  async function open(): Promise<void> {
    typed = name ?? "";
    await tick();
    field?.select();
  }
  async function close(): Promise<void> {
    if (act.busy) return;
    typed = undefined;
    act.words = "";
    await tick();
    opener?.focus();
  }
  function press(): void {
    const given = typed?.trim() || null;
    void act.run(
      () => save(given),
      () => {
        done(given);
        say(given === null ? "There is no name now." : "The name is saved.");
        void close();
      },
      refused,
    );
  }
</script>

{#if typed === undefined}
  {name ?? "None yet"}
  <button class="plain change" bind:this={opener} aria-label="Change the name" onclick={open}>
    Change
  </button>
{:else}
  <form
    novalidate
    onsubmit={(event) => {
      event.preventDefault();
      press();
    }}
  >
    <label for="name">Name (you can leave this empty)</label>
    <div class="field">
      <input
        id="name"
        autocomplete="off"
        enterkeyhint="done"
        onkeydown={noRepeat}
        aria-invalid={act.words !== "" && act.refused}
        aria-describedby={act.words === "" ? undefined : "name-wrong"}
        bind:value={typed}
        bind:this={field}
      />
    </div>
    <Busy {act} id="name-wrong" />
    <p>
      <button aria-disabled={act.busy}>Save the name</button>
      <button type="button" class="plain" aria-disabled={act.busy} onclick={close}>Not now</button>
    </p>
  </form>
{/if}
