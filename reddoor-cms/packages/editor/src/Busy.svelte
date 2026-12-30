<script lang="ts">
  import type { Act } from "./act.svelte.ts";

  // Under the button that was pressed: that it takes a while, or why it came to nothing.
  let { act }: { act: Act } = $props();
</script>

{#if act.slow}<p class="quiet">One moment…</p>{/if}
{#if act.words}<p class="wrong" id="wrong">{act.words}</p>{/if}
