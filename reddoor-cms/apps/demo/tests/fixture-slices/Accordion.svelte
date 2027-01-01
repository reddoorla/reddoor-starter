<!-- The starter's Accordion slice and the component it draws, less its looks: an answer is on the
     page only while it is open. -->
<script lang="ts">
  import { SvelteSet } from "svelte/reactivity";

  interface Props {
    slice: {
      primary: {
        items: { title: string | null; body: string | null }[];
        allowMultiple: boolean | null;
      };
    };
  }
  let { slice }: Props = $props();
  const open = new SvelteSet<number>();
  const uid = $props.id();

  function toggle(i: number) {
    if (open.delete(i)) return;
    if (!(slice.primary.allowMultiple ?? true)) open.clear();
    open.add(i);
  }
</script>

<section data-slice-type="accordion" class="mx-auto max-w-3xl px-6 py-10">
  {#each slice.primary.items as item, i (i)}
    <button
      type="button"
      id="{uid}-trigger-{i}"
      class="w-full cursor-pointer p-8 text-left"
      aria-expanded={open.has(i)}
      aria-controls="{uid}-panel-{i}"
      onclick={() => toggle(i)}
    >
      <p>{item.title ?? ""}</p>
    </button>
    {#if open.has(i)}
      <div id="{uid}-panel-{i}" role="region" aria-labelledby="{uid}-trigger-{i}">
        <p class="p-8 pt-0">{item.body ?? ""}</p>
      </div>
    {/if}
  {/each}
</section>
