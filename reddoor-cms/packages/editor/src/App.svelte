<script lang="ts">
  import Account from "./Account.svelte";
  import { needsSignIn, screenAt } from "./addresses.ts";
  import { app, onclick, onpopstate } from "./app.svelte.ts";
  import { onbeforeunload, saveAll } from "./copies.svelte.ts";
  import door from "./door.png";
  import Ending from "./Ending.svelte";
  import Help from "./Help.svelte";
  import Invite from "./Invite.svelte";
  import NotFound from "./NotFound.svelte";
  import Notices from "./Notices.svelte";
  import Page from "./Page.svelte";
  import Pages from "./Pages.svelte";
  import { mayGive } from "./people.ts";
  import People from "./People.svelte";
  import Person from "./Person.svelte";
  import { askWho } from "./session.svelte.ts";
  import Setup from "./Setup.svelte";
  import SignIn from "./SignIn.svelte";

  const screen = $derived(screenAt(app.path));
  let menu: HTMLElement;

  // Media and Releases go after the first, as they are built.
  const items = $derived([
    { href: "/cms", label: "Pages" },
    ...(mayGive(app.me?.person.role).length > 0 ? [{ href: "/cms/people", label: "People" }] : []),
    { href: "/cms/help", label: "Help" },
    ...(app.me ? [{ href: "/cms/account", label: "Account" }] : []),
    ...(app.signedOut ? [{ href: "/cms/sign-in", label: "Sign in" }] : []),
  ]);
  // Where the person is, or the list that the open page is in.
  const list = $derived(
    screen?.name === "page" ? "/cms" : screen?.name === "person" ? "/cms/people" : undefined,
  );
  const current = (href: string) =>
    href === app.path ? "page" : href === list ? "true" : undefined;

  void askWho();
  // Another tab may have signed in, out, or in as somebody else.
  const onvisibilitychange = () => {
    if (document.visibilityState === "visible") void askWho();
    else saveAll();
  };
</script>

<!-- Another window may have signed in as somebody else: a focus asks who is signed in too. -->
<svelte:window {onclick} {onpopstate} {onbeforeunload} onfocus={() => void askWho()} />
<svelte:document {onvisibilitychange} />

<header>
  <img src={door} alt="Reddoor CMS" width="48" height="30" />
  <button class="plain" popovertarget="menu">Menu</button>
  <nav id="menu" popover aria-label="Reddoor CMS" bind:this={menu}>
    {#each items as { href, label } (href)}
      <a {href} aria-current={current(href)} onclick={() => menu.hidePopover()}>{label}</a>
    {/each}
  </nav>
</header>

<Notices open={screen?.name === "page" && !app.signedOut ? screen.id : undefined} />

<main>
  <!-- At a page, where there is no room in here, Notices has it. -->
  {#if app.changed && screen?.name !== "page"}<p>{app.changed}</p>{/if}
  {#if screen === undefined}
    <NotFound />
  {:else if screen.name === "help"}
    <Help />
  {:else if screen.name === "invite"}
    {#key app.link}<Invite />{/key}
  {:else if screen.name === "setup"}
    <Setup />
  {:else if screen.name === "signIn" || (app.signedOut && needsSignIn(app.path))}
    {#key app.path}{#key app.link}<SignIn />{/key}{/key}
  {:else}
    {#key app.people}
      {#if screen.name === "account"}
        <Account />
      {:else if screen.name === "page"}
        {#key screen.id}<Page id={screen.id} />{/key}
      {:else if screen.name === "people"}
        <People />
      {:else if screen.name === "person"}
        {#key screen.id}<Person id={screen.id} />{/key}
      {:else}
        <Pages />
      {/if}
    {/key}
  {/if}
</main>

{#if app.ending}<Ending at={app.ending} />{/if}

<div class="said" role="status">{app.said}</div>
