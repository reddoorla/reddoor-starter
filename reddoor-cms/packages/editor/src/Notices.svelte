<script lang="ts">
  import { app, redraw, say } from "./app.svelte.ts";
  import { copies, given } from "./copies.svelte.ts";
  import { teller } from "./copy.ts";

  // What is not saved, on every screen: of the open page, and of pages that were left. Rule 5 of
  // docs/tasks/24-working-copy.md.
  let { open }: { open: string | undefined } = $props();
  const lines = $derived(
    [...copies.values()].flatMap((copy) => {
      const { notice } = copy;
      // A name is for somebody who is signed in.
      const title = copy.id === open || app.signedOut ? undefined : copy.document.title;
      return notice === undefined ? [] : [{ copy, title, ...notice }];
    }),
  );
  const up = $derived(given.up.map((title) => `'${title}'`).join(" and "));
  const before = $derived(
    up &&
      `Somebody else was signed in here before. What they typed last on ${up} may not be saved.`,
  );

  // It is said by who finds it. Rule 14 of docs/tasks/18-sign-in-screens.md.
  const changed = $derived(open === undefined ? undefined : app.changed);

  function close(): void {
    given.up = [];
    void redraw();
  }

  const tell = teller(say);
  $effect(() =>
    tell(
      [before, ...lines.map(({ title, words }) => `${title ? `${title}: ` : ""}${words}`)]
        .join(" ")
        .trim(),
    ),
  );
</script>

{#if before || lines.length > 0 || changed}
  <div class="notices">
    {#if changed}<p>{changed}</p>{/if}
    {#if before}
      <p>{before} <button class="plain" onclick={close}>Close</button></p>
    {/if}
    {#each lines as { copy, title, kind, words } (copy.id)}
      <p>
        {#if title}<a href="/cms/pages/{copy.id}">{title}</a>:{/if}
        {words}
        {#if kind === "failed" || kind === "refused"}
          <button class="plain" onclick={() => copy.now()}>Try now</button>
        {/if}
      </p>
    {/each}
  </div>
{/if}
