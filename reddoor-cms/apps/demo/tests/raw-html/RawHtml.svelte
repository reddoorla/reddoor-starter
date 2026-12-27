<!-- A slice that draws a field with {@html}: what the preview's policy is there for. It is in the
     tests' own build alone. One button has the browser draw the same HTML, after the page is alive;
     the other runs the page's load again, as the editor will. -->
<script lang="ts">
  import { invalidateAll } from "$app/navigation";
  let { slice }: { slice: { primary: { html: string } } } = $props();
  let again = $state(false);
</script>

<section>{@html slice.primary.html}</section>
<button id="again" onclick={() => (again = true)}>Draw it again</button>
<button id="reload" onclick={() => invalidateAll()}>Load it again</button>
{#if again}<section>{@html slice.primary.html}</section>{/if}
