<script lang="ts">
  import SignInForm from "./SignInForm.svelte";
  import { app } from "./app.svelte.ts";

  // For a 403 `sign_in_again`: draw it in place of what asked, which is still at its own address.
  // `done` goes back to it. What was asked for is not done by itself: it is pressed again.
  let { to, done, back }: { to: string; done: () => void; back: () => void } = $props();
</script>

<p>
  You signed in more than 15 minutes ago. This is a change that we only make for somebody who has
  just signed in, in case this device was left open.
</p>
<SignInForm {to} {done} email={app.me?.person.email ?? ""} />
<p><button class="plain" onclick={back}>Not now</button></p>
