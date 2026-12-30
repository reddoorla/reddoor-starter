<script lang="ts">
  import { Act } from "./act.svelte.ts";
  import { send } from "./api.ts";
  import { untrack } from "svelte";
  import { app, land } from "./app.svelte.ts";
  import Busy from "./Busy.svelte";
  import { Load } from "./load.svelte.ts";
  import { Ceremony } from "./passkey.ts";
  import SavePasskey from "./SavePasskey.svelte";
  import { signIn } from "./session.svelte.ts";
  import SignInForm from "./SignInForm.svelte";

  // An invite, or an admin's sign-in link. Rule 8 of docs/tasks/18-sign-in-screens.md. Made anew for
  // each link.
  interface Found {
    kind: "invite" | "sign_in";
    email: string;
    without_passkey: boolean;
  }
  const link = app.link?.path === app.path ? app.link : undefined;
  const look =
    link &&
    new Load<Found>((signal) => send("POST", "auth/invite", { token: link.token }, signal), {
      loading: "Looking at your link…",
      missing: "",
      done: ({ email }) => `This link is for ${email}`,
    });
  const answer = $derived(look?.answer);
  const found = $derived(answer?.kind === "ok" ? answer.value : undefined);
  const isUsed = $derived(answer?.kind === "refused" && answer.code === "link_used");
  // Used when it was first looked at. A press that finds it used later keeps the page (rule 8 of docs/tasks/18-sign-in-screens.md).
  let usedAtLook = $state<boolean>();
  $effect(() => {
    if (answer !== undefined && untrack(() => usedAtLook) === undefined) usedAtLook = isUsed;
  });

  /** "Continue without a passkey" made the account. The mail is asked for by the form. */
  let mailed = $state(false);
  /** The device holds one of the person's passkeys: they can sign in with it. */
  let hasOne = $state(false);
  // For the form, once the link is used and says no more whose it was.
  let email = $state("");

  const act = new Act();
  const passkey = new Ceremony("create");
  const done = () => land("/cms");
  // A link gone, or used when it was first looked at, and signed in already: the pages (rule 8 of docs/tasks/18-sign-in-screens.md).
  $effect(() => {
    if (app.me && (link === undefined || usedAtLook)) land("/cms");
  });
  const refused = (code: string | undefined): boolean => {
    if (code === "has_passkey") hasOne = true;
    // It was used elsewhere, or ended, since it was looked at: the look says which.
    if (code?.startsWith("link_") !== true) return false;
    look?.again();
    return true;
  };
  const body = { token: link?.token };

  function save(): void {
    email = found?.email ?? "";
    const ceremony = () => passkey.run("auth/invite/passkey", "auth/invite/finish", body);
    void act.run(async () => signIn(await ceremony(), email), done, refused);
  }
  function goWithout(): void {
    email = found?.email ?? "";
    void act.run(
      () => send("POST", "auth/invite/continue", body),
      () => (mailed = true),
      refused,
    );
  }

  const title = $derived.by(() => {
    if (link === undefined) return "Open the link again";
    if (mailed || isUsed) return "Sign in";
    if (answer?.kind === "refused") return "This link doesn't work any more";
    if (found?.kind === "invite") return "You're invited";
    return found ? "Come back in" : "Your link";
  });
</script>

<svelte:head><title>{title} · Reddoor CMS</title></svelte:head>

<h1 tabindex="-1">{title}</h1>

<div class="door">
  {#if link === undefined}
    <p>This page needs the link you were sent. Open it again, from the message it came in.</p>
  {:else if mailed}
    <p>You have an account now. Sign in with the code we mail you.</p>
    <SignInForm to="/cms" {done} {email} sending />
  {:else if found}
    <p>This link is for <strong>{found.email}</strong></p>
    {#if found.kind === "invite"}
      <p>
        It gives you an account for this site's pages. Save a passkey to sign in with, now and
        later.
      </p>
    {:else}
      <p>
        It saves a new passkey and signs you in. If you lost a device, then remove its passkey under
        Account.
      </p>
    {/if}
    <SavePasskey
      busy={act.busy}
      instead="Open the link you were sent again, in an up-to-date Safari or Chrome."
      onclick={save}
    />
    <Busy {act} />
    {#if hasOne}<SignInForm to="/cms" {done} email={found.email} />{/if}
    {#if found.without_passkey}
      <p>
        <button class="plain" aria-disabled={act.busy} onclick={goWithout}>
          Continue without a passkey
        </button>
      </p>
      <p class="quiet">We then mail you a code each time you sign in.</p>
    {/if}
  {:else if answer?.kind === "refused"}
    <p>{answer.message}</p>
    {#if !isUsed}
      <p class="link">If you have an account already, <a href="/cms/sign-in">sign in</a>.</p>
    {/if}
    {#if isUsed}<SignInForm to="/cms" {done} {email} />{/if}
  {:else if answer?.kind === "failed"}
    <p>{answer.message ?? "We couldn't look at your link. Check your connection."}</p>
    <p><button onclick={look?.again}>Try again</button></p>
  {:else if look?.slow}
    <p>Looking at your link…</p>
  {/if}
</div>
