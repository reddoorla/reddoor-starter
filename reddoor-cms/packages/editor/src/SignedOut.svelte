<script lang="ts">
  import { tick } from "svelte";
  import { app, focusHeading } from "./app.svelte.ts";

  async function again(): Promise<void> {
    app.signedOut = false;
    await tick();
    focusHeading();
  }
</script>

<svelte:head><title>Not signed in · Reddoor CMS</title></svelte:head>

<!-- The sign-in form goes here. The address stays the one the person asked for. -->
<h1 tabindex="-1">You're not signed in</h1>
<p>Sign in to see this site's pages. If you were signed in before, your session has ended.</p>
<p><button onclick={again}>Try again</button></p>
