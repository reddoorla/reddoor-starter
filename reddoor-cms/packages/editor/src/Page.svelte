<script lang="ts">
  import { previewAt } from "./addresses.ts";
  import { app, say } from "./app.svelte.ts";
  import { hold, openPage, type Editing } from "./copies.svelte.ts";
  import { teller } from "./copy.ts";
  import Facts from "./Facts.svelte";
  import Frame from "./Frame.svelte";
  import { Load } from "./load.svelte.ts";
  import { outlineOf } from "./outline.ts";
  import { listed } from "./pages.ts";
  import Rows from "./Rows.svelte";
  import { askWho } from "./session.svelte.ts";
  import Trouble from "./Trouble.svelte";

  // Rules 1 to 5 and 9 of docs/tasks/17-page-in-frame.md.
  let { id }: { id: string } = $props();
  const MISSING = "There is no page at this address.";

  // Opened again once it is known who is there, whichever question told it: this one's may hang.
  const known = $derived(app.me !== undefined);
  const load = new Load<Editing>((signal) => (void known, openPage(id, signal, askWho)), {
    loading: "Loading the page…",
    missing: MISSING,
    done: ({ document }) => document.title,
  });
  // What the list said is shown until the page itself has come.
  const seen = $derived(listed(id));
  const opened = $derived(load.answer?.kind === "ok" ? load.answer.value : undefined);
  // All that the screen shows of the page comes from its working copy, and is changed through it alone.
  // Rules 1 and 7 of docs/tasks/24-working-copy.md.
  const copy = $derived(opened?.copy);
  const document = $derived(copy?.document ?? opened?.document);
  const page = $derived(document ?? seen);
  const title = $derived(
    load.answer?.kind === "missing" ? "Page not found" : (page?.title ?? "Page"),
  );

  // A page that is neither live nor has a draft comes with nothing.
  const shown = $derived(copy?.page);
  const outline = $derived(
    opened && document && shown && outlineOf(opened.schema, document.type, shown),
  );
  const src = $derived(document && previewAt(document.url));
  // Why there is no frame. The preview would answer each of these with a 404.
  const none = $derived.by(() => {
    if (document?.archived) return "This page is archived, so it has no preview.";
    if (!shown) return "This page is not on the site and has no draft, so it has no preview.";
    return src === undefined ? "This page has no address, so it has no preview." : undefined;
  });

  $effect(() => copy && hold(copy));
  const tell = teller(say);
  const word = $derived(copy?.word ?? "");
  // What went wrong is said, in full, by Notices.
  $effect(() => tell(word));

  // Below 900 one of the two is up. The other stays as it is, so the frame is not loaded again.
  let up = $state<"page" | "outline">("page");
</script>

<svelte:head><title>{title} · Reddoor CMS</title></svelte:head>

<p class="back"><a href="/cms">All pages</a></p>
<h1 tabindex="-1">{title}</h1>
{#if word}<p class="word">{word}</p>{/if}

{#if load.answer && load.answer.kind !== "ok"}
  <Trouble answer={load.answer} missing={MISSING} again={load.again} />
{:else if page}
  <div class="work">
    <div class={["frame", { up: up === "page" }]}>
      {#if load.slow}
        <p class="wait">Loading the page…</p>
      {:else if opened && none !== undefined}
        <div class="note"><p>{none}</p></div>
      {:else if src !== undefined}
        <Frame {src} title="{title}, page preview" />
      {/if}
    </div>
    <div class={["side", { up: up === "outline" }]}>
      <!-- Phase 2: undo, redo, the width switch, Edit or Preview, and Checks after. -->
      <div class="facts"><Facts document={page} /></div>
      <!-- Phase 2: this is the sheet on a phone, with its heights; Outline becomes one of three tabs. -->
      <section class="panel" aria-label="Outline">
        {#if outline}
          {#each outline.zones as { label, rows }, index (index)}
            <h2>{label}</h2>
            {#if rows.length > 0}<Rows {rows} />{:else}<p>This page has no blocks yet.</p>{/if}
          {/each}
          {#if outline.tabs.length > 0}
            <h2>Page fields</h2>
            <Rows rows={outline.tabs} />
          {/if}
        {:else if shown}
          <p>The site has no page type of this kind, so its blocks and fields can't be listed.</p>
        {:else if opened}
          <p>Its blocks and fields are kept, but can't be listed here yet.</p>
        {/if}
      </section>
    </div>
  </div>
  <!-- Phase 2: this bar follows what is selected, and ends with "More". -->
  <div class="switch" role="group" aria-label="Show">
    <button class="plain" aria-pressed={up === "page"} onclick={() => (up = "page")}>Page</button>
    <button class="plain" aria-pressed={up === "outline"} onclick={() => (up = "outline")}>
      Outline
    </button>
  </div>
{:else if load.slow}
  <p class="count">Loading the page…</p>
{/if}
