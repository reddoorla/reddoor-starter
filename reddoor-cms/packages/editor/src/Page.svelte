<script lang="ts">
  import type { DocumentDetail } from "@reddoorla/cms-core";
  import { ask } from "./api.ts";
  import Facts from "./Facts.svelte";
  import { Load } from "./load.svelte.ts";
  import { listed } from "./pages.ts";
  import Trouble from "./Trouble.svelte";

  // Task 17 puts the page's editor here. Until then: what the page is, and how it stands.
  let { id }: { id: string } = $props();
  const MISSING = "There is no page at this address.";

  const load = new Load<DocumentDetail>((signal) => ask(`documents/${id}`, signal), {
    loading: "Loading the page…",
    missing: MISSING,
    done: ({ title }) => title,
  });
  // What the list said is shown until the page itself has come.
  const seen = $derived(listed(id));
  const page = $derived(load.answer?.kind === "ok" ? load.answer.value : seen);
  const title = $derived(
    load.answer?.kind === "missing" ? "Page not found" : (page?.title ?? "Page"),
  );
</script>

<svelte:head><title>{title} · Reddoor CMS</title></svelte:head>

<p class="back"><a href="/cms">All pages</a></p>
<h1 tabindex="-1">{title}</h1>

{#if load.answer && load.answer.kind !== "ok"}
  <Trouble answer={load.answer} missing={MISSING} again={load.again} />
{:else if page}
  <div class="facts">
    {#if page.url}<span class="address">{page.url}</span>{/if}
    <Facts document={page} />
  </div>
  <p>Its blocks and fields can't be edited here yet.</p>
{:else if load.slow}
  <p class="count">Loading the page…</p>
{/if}
