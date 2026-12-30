<script lang="ts">
  import { send } from "./api.ts";
  import { untrack } from "svelte";
  import { app, land } from "./app.svelte.ts";
  import { Act } from "./act.svelte.ts";
  import Busy from "./Busy.svelte";
  import { Load } from "./load.svelte.ts";
  import { signIn } from "./session.svelte.ts";
  import SignInForm from "./SignInForm.svelte";

  // Rules 3, 6 and 7 of docs/tasks/18-sign-in-screens.md. The form in place of a screen, the form at
  // /cms/sign-in, and the page of an emailed link, which is there too. Made anew for each link.
  const link = app.link?.path === app.path ? app.link : undefined;
  const isHere = app.path === "/cms/sign-in";
  const wasLink = isHere && (history.state as { link?: true } | null)?.link === true;
  const to = link?.to ?? (isHere ? app.wanted : app.path) ?? "/cms";

  // In place of a screen there is nothing to do: that screen is drawn again, at its own address.
  const done = () => {
    if (isHere) land(to);
  };
  const look =
    link &&
    new Load<{ state: "usable" | "expired"; email: string }>(
      (signal) => send("POST", "auth/link", { token: link.token }, signal),
      {
        loading: "Looking at your link…",
        missing: "",
        done: ({ state, email }) =>
          state === "expired" ? "This link has expired." : `Sign in as ${email}`,
      },
    );
  const found = $derived(look?.answer?.kind === "ok" ? look.answer.value : undefined);
  // Over when it was first looked at. A press that finds it over later keeps the page (rule 6).
  let overAtLook = $state<boolean>();
  const ended = $derived(look?.answer?.kind === "refused" || found?.state === "expired");
  $effect(() => {
    if (look?.answer !== undefined && untrack(() => overAtLook) === undefined) overAtLook = ended;
  });

  // Signed in already, here or in another tab; and a link that was over when it was looked at.
  $effect(() => {
    if (isHere && (link === undefined || overAtLook) && app.me) land(to);
  });

  const act = new Act();
  const press = () =>
    act.run(
      async () =>
        signIn(await send("POST", "auth/link/finish", { token: link?.token }), found?.email),
      done,
      // It ended since it was looked at, or was used elsewhere: the look says which.
      (code) => {
        if (code?.startsWith("link_") !== true) return false;
        look?.again();
        return true;
      },
    );
</script>

<svelte:head><title>Sign in · Reddoor CMS</title></svelte:head>

<h1 tabindex="-1">Sign in</h1>

<div class="door">
  {#if look === undefined}
    {#if wasLink}
      <p>Open the link again, from the mail it came in. Or sign in here.</p>
    {:else if !isHere}
      <p>Sign in to see this site's pages. If you were signed in before, your session has ended.</p>
    {/if}
    <SignInForm {to} {done} />
  {:else if found?.state === "usable"}
    <p>Sign in as <strong>{found.email}</strong></p>
    <p><button aria-disabled={act.busy} onclick={press}>Sign in</button></p>
    <Busy {act} />
    <p class="quiet">If that isn't your address, close this page.</p>
  {:else if found}
    <p>This link has expired.</p>
    <SignInForm {to} {done} email={found.email} label="Send a new one" />
  {:else if look.answer?.kind === "refused"}
    <p>{look.answer.message}</p>
    <SignInForm {to} {done} />
  {:else if look.answer?.kind === "failed"}
    <p>{look.answer.message ?? "We couldn't look at your link. Check your connection."}</p>
    <p><button onclick={look.again}>Try again</button></p>
  {:else if look.slow}
    <p>Looking at your link…</p>
  {/if}
</div>
