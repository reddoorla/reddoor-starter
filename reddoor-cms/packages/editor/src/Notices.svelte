<script lang="ts">
  import { untrack } from "svelte";
  import { app, redraw, say } from "./app.svelte.ts";
  import { copies, given } from "./copies.svelte.ts";
  import { teller } from "./copy.ts";

  // What is not saved, on every screen: of the open page, and of pages that were left. Rule 5 of
  // docs/tasks/24-working-copy.md.
  let { open }: { open: string | undefined } = $props();
  const lines = $derived(
    [...copies.values()].flatMap((copy) => {
      const { notice } = copy;
      if (notice === undefined) return [];
      // While nobody is known, no name, no link and no words of the server: only the sentence that is
      // true of the text. Rule 5.
      const known = app.me !== undefined;
      const title = copy.id === open || !known ? undefined : copy.document.title;
      const words =
        !known && (notice.kind === "refused" || notice.kind === "moved")
          ? "What you typed isn't saved yet."
          : notice.words;
      return [{ copy, title, kind: notice.kind, words }];
    }),
  );
  const GONE = "Somebody else was signed in here before. What they typed last on";
  const up = $derived(given.up.map((title) => `'${title}'`).join(" and "));
  const before = $derived(up && `${GONE} ${up} may not be saved.`);

  // It is said by who finds it. Rule 14 of docs/tasks/18-sign-in-screens.md.
  const changed = $derived(open === undefined ? undefined : app.changed);

  function close(): void {
    given.up = [];
    void redraw();
  }

  const tell = teller(say);
  // What was given up is spoken as it is known: the sentence of the sign-in first, then the line. Rule 5.
  $effect(() =>
    tell(
      [
        before && untrack(() => app.changed),
        before,
        ...lines.map(({ title, words }) => `${title ? `${title}: ` : ""}${words}`),
      ]
        .join(" ")
        .trim(),
    ),
  );
</script>

{#if before || lines.length > 0 || changed}
  <div class="notices">
    {#if changed}<p>{changed}</p>{/if}
    {#if before}
      <p>
        {GONE}
        {#each given.up as title, n}{n > 0 ? " and " : ""}'<bdi>{title}</bdi>'{/each} may not be saved.
        <button class="plain" onclick={close}>Close</button>
      </p>
    {/if}
    {#each lines as { copy, title, kind, words } (copy.id)}
      <p>
        {#if title}<a href="/cms/pages/{copy.id}"><bdi>{title}</bdi></a>:{/if}
        {words}
        {#if kind === "failed" || kind === "refused"}
          <button class="plain" onclick={() => copy.now()}>Try now</button>
        {/if}
      </p>
    {/each}
  </div>
{/if}
