<script lang="ts">
  import { trouble, type Answer } from "./api.ts";

  let { answer, missing, again }: { answer: Answer<unknown>; missing: string; again: () => void } =
    $props();
</script>

<div class="note">
  <p>{trouble(answer, missing)}</p>
  {#if answer.kind === "failed"}<button onclick={again}>Try again</button>{/if}
</div>
