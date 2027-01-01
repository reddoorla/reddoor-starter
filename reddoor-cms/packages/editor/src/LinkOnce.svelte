<script lang="ts">
  import { onMount, tick } from "svelte";
  import { focusHeading, say } from "./app.svelte.ts";
  import Dialog from "./Dialog.svelte";

  // A link that nobody can be shown again. Rule 7 of docs/tasks/19-people-screen.md. It is in the
  // variable of whoever draws this, and `onclose` empties that.
  let { link, email, onclose }: { link: string; email: string; onclose: () => void } = $props();

  const COPIED = "The link is copied. Paste it into a message to them.";
  // The error may hold anything, so it is not looked at.
  const NOT_COPIED =
    "The browser didn't let us copy it. The link is selected: press Ctrl+C, or Command+C on a Mac. On a phone, hold your finger on it and choose Copy.";

  let field: HTMLInputElement;
  let words = $state("");

  function select(): void {
    field.focus();
    // `select()` alone selects nothing on an iPhone.
    field.setSelectionRange(0, link.length);
  }
  // After the dialog has put the focus on its Close: an Enter held down on what made the link would
  // press that, and the link would be gone.
  onMount(async () => {
    await tick();
    select();
  });

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(link);
      words = COPIED;
    } catch {
      select();
      words = NOT_COPIED;
    }
    say(words);
  }
  function close(): void {
    onclose();
    // What opened this may be gone with the list it was in.
    if (document.activeElement === document.body) focusHeading();
  }
</script>

<!-- A browser may keep the whole page, and this with it, for a Back from another site. -->
<svelte:window onpagehide={onclose} />

<Dialog title="The link for {email}" onclose={close}>
  <p>
    Copy it and send it to them yourself. It works for seven days and for one person: whoever opens
    it first gets in, so give it to nobody else.
  </p>
  <label for="once">The link</label>
  <div class="field">
    <input id="once" readonly autocomplete="off" value={link} bind:this={field} />
  </div>
  <p><button onclick={copy}>Copy the link</button></p>
  {#if words}<p>{words}</p>{/if}
  <p><strong>We can't show it again.</strong> Once you close this, you can only make a new one.</p>
</Dialog>
