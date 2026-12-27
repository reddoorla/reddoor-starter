<script lang="ts">
  import type { DocumentSummary } from "@reddoorla/cms-core";
  import { changedBy, statusWord, waitingIn } from "./pages.ts";
  import { when } from "./when.ts";

  // How a page stands, as the list and the page's own screen both say it.
  let { document }: { document: DocumentSummary } = $props();
  const word = $derived(statusWord(document));
  const release = $derived(waitingIn(document));
  const time = $derived(when(document.changed.at));
</script>

<span class="status">
  <span class="mark {word.toLowerCase()}"></span>{word}
  {#if release}<span class="release">{release}</span>{/if}
</span>
<span class="edited">
  Edited {#if time}<time datetime={document.changed.at}>{time}</time>{/if}
  by {changedBy(document)}
</span>
