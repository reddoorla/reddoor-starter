<script lang="ts">
  import { onMount, type Snippet } from "svelte";
  import { app } from "./app.svelte.ts";

  // A question that has to be answered first. Draw it when it is asked, and stop at `onclose`: Escape
  // and its own Close go there, and the browser gives the focus back to what opened it. Rule 20 of
  // docs/tasks/18-sign-in-screens.md.
  interface Props {
    title: string;
    /** What Close is called here, such as "Keep it". */
    close?: string;
    onclose: () => void;
    children: Snippet;
  }
  let { title, close = "Close", onclose, children }: Props = $props();
  let dialog: HTMLDialogElement;
  let closer: HTMLButtonElement;
  // The focus is on the way out: an Enter held down on what opened it must not press the first
  // button of the question (a11y 1 of docs/tasks/18-sign-in-screens.md).
  onMount(() => {
    dialog.showModal();
    closer.focus();
  });
</script>

<dialog bind:this={dialog} aria-labelledby="asked" {onclose}>
  <h2 id="asked">{title}</h2>
  {@render children()}
  <button class="plain" bind:this={closer} onclick={() => dialog.close()}>{close}</button>
  <!-- The app's own live region cannot be heard from behind this. -->
  <div class="said" role="status">{app.said}</div>
</dialog>
