<script lang="ts">
  import { canPasskey } from "./passkey.ts";

  // What a passkey is, for somebody who never had one, and the button. `instead` is what a browser
  // that has none can do.
  let { busy, instead, onclick }: { busy: boolean; instead: string; onclick?: () => void } =
    $props();
</script>

{#if canPasskey}
  <p>
    Your phone or computer will ask for your face, your fingerprint or your PIN. There is no
    password.
  </p>
  <p><button aria-disabled={busy} {onclick}>Save a passkey</button></p>
{:else}
  <p>This browser can't save a passkey. {instead}</p>
{/if}
