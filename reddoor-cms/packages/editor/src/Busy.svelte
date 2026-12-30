<script lang="ts">
  import type { Act } from "./act.svelte.ts";

  // Under the button that was pressed: that it takes a while, or why it came to nothing. `id` is
  // given by one form only: the field that describes itself by it is that form's own.
  let { act, id }: { act: Act; id?: string } = $props();
</script>

{#if act.slow}<p class="quiet">One moment…</p>{/if}
{#if act.words}<p class="wrong" {id}>{act.words}</p>{/if}
