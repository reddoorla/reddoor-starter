<script lang="ts">
  import { screenAt } from "./addresses.ts";
  import { app, onclick, onpopstate } from "./app.svelte.ts";
  import door from "./door.png";
  import Help from "./Help.svelte";
  import NotFound from "./NotFound.svelte";
  import Page from "./Page.svelte";
  import Pages from "./Pages.svelte";
  import SignedOut from "./SignedOut.svelte";

  const screen = $derived(screenAt(app.path));
  let menu: HTMLElement;

  // Media, Releases and People go between these two, and Account after Help, as they are built.
  const items = [
    { href: "/cms", label: "Pages" },
    { href: "/cms/help", label: "Help" },
  ];
  // Where the person is, or the list that the open page is in.
  const current = (href: string) =>
    href === app.path ? "page" : href === "/cms" && screen?.name === "page" ? "true" : undefined;
</script>

<svelte:window {onclick} {onpopstate} />

<header>
  <img src={door} alt="Reddoor CMS" width="48" height="30" />
  <button class="plain" popovertarget="menu">Menu</button>
  <nav id="menu" popover aria-label="Reddoor CMS" bind:this={menu}>
    {#each items as { href, label } (href)}
      <a {href} aria-current={current(href)} onclick={() => menu.hidePopover()}>{label}</a>
    {/each}
  </nav>
</header>

<main>
  {#if screen === undefined}
    <NotFound />
  {:else if screen.name === "help"}
    <Help />
  {:else if app.signedOut}
    <SignedOut />
  {:else if screen.name === "page"}
    {#key screen.id}<Page id={screen.id} />{/key}
  {:else}
    <Pages />
  {/if}
</main>

<div class="said" role="status">{app.said}</div>
