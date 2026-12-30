<script lang="ts">
  import { onMount, type Snippet } from "svelte";
  import { app } from "./app.svelte.ts";

  // A question that has to be answered first. Draw it when it is asked, and stop at `onclose`: Escape
  // and its own Close go there, and the browser gives the focus back to what opened it.
  interface Props {
    title: string;
    /** What Close is called here, such as "Keep it". */
    close?: string;
    onclose: () => void;
    children: Snippet;
  }
  let { title, close = "Close", onclose, children }: Props = $props();
  let dialog: HTMLDialogElement;
  onMount(() => dialog.showModal());
</script>

<dialog bind:this={dialog} aria-labelledby="asked" {onclose}>
  <h2 id="asked">{title}</h2>
  {@render children()}
  <button class="plain" onclick={() => dialog.close()}>{close}</button>
  <!-- The app's own live region cannot be heard from behind this. -->
  <div class="said" role="status">{app.said}</div>
</dialog>
