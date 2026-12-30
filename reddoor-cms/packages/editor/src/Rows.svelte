<script lang="ts">
  import type { Row } from "./outline.ts";
  import Rows from "./Rows.svelte";

  // Blocks, fields, or the rows of a group. What a row opens to is drawn when it is open: a page can
  // hold thousands of fields. By place, since two blocks may be stored with one id.
  let { rows }: { rows: Row[] } = $props();
  let open = $state<Record<number, boolean>>({});
</script>

{#snippet line({ label, text }: Row)}
  <span class="label">{label}</span>
  {#if text !== ""}<span class={["value", { none: text === undefined }]}>
      {text ?? "Empty"}
    </span>{/if}
{/snippet}

<ul class="rows">
  {#each rows as row, index (index)}
    <li>
      {#if row.rows?.length}
        <details bind:open={open[index]}>
          <summary><span class="line">{@render line(row)}</span></summary>
          {#if open[index]}<Rows rows={row.rows} />{/if}
        </details>
      {:else}
        <div class="line">{@render line(row)}</div>
      {/if}
    </li>
  {/each}
</ul>
