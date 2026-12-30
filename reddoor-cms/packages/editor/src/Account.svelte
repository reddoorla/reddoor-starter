<script lang="ts">
  import { untrack } from "svelte";
  import { Act } from "./act.svelte.ts";
  import { ask, LONGEST, send, type Answer } from "./api.ts";
  import { app, land, redraw, say } from "./app.svelte.ts";
  import Busy from "./Busy.svelte";
  import Dialog from "./Dialog.svelte";
  import { Load } from "./load.svelte.ts";
  import NameLine from "./NameLine.svelte";
  import { canPasskey, Ceremony } from "./passkey.ts";
  import { ROLES } from "./people.ts";
  import { UNSURE } from "./people.svelte.ts";
  import { askWho, endSession } from "./session.svelte.ts";
  import SignInAgain from "./SignInAgain.svelte";
  import Trouble from "./Trouble.svelte";
  import { when } from "./when.ts";

  // Rule 12 of docs/tasks/18-sign-in-screens.md.
  interface Passkey {
    id: string;
    name: string | null;
    created_at: string;
    last_used_at: string | null;
  }
  const person = $derived(app.me?.person);
  const role = $derived(ROLES.find((one) => one.role === person?.role));
  /** What was done, for whoever looks and whoever listens. */
  let note = $state("");

  const load = new Load<Passkey[]>(
    async (signal) => {
      // Known from the start of the app, unless that question failed. Not a reason to read again.
      if (untrack(() => app.me) === undefined) {
        const who = await askWho();
        if (who.kind !== "ok") return who;
      }
      const answer = await ask<{ passkeys: Passkey[] }>("me/passkeys", signal);
      return answer.kind === "ok" ? { kind: "ok", value: answer.value.passkeys } : answer;
    },
    {
      loading: "Loading your account…",
      missing: "",
      done: ({ length }) => `${note} ${length === 1 ? "1 passkey" : `${length} passkeys`}`.trim(),
    },
  );
  const passkeys = $derived(load.answer?.kind === "ok" ? load.answer.value : undefined);

  let removing = $state<Passkey>();
  let again = $state(false);
  /** A new name that is not saved yet. */
  let typed = $state<string>();
  const act = new Act();
  // Made anew after a removal: what the last prompt kept names a passkey that is gone now.
  let passkey = new Ceremony("create");
  /** Which part of the screen the last answer belongs to. */
  let at = $state<"passkeys" | "session">("passkeys");

  function start(where: typeof at): boolean {
    if (act.busy) return false;
    at = where;
    note = "";
    return true;
  }
  const refused = (code: string | undefined): boolean => {
    // Somebody else is signed in here: said where it is made, by the sentence of the change (rule 17).
    if (code === "someone_else") return true;
    // Removed in another tab.
    const isGone = code === "not_found";
    if (code !== "sign_in_again" && !isGone) return false;
    removing = undefined;
    if (isGone) load.again();
    else {
      again = true;
      say("Sign in again");
    }
    return true;
  };
  const changed = (words: string) => {
    note = words;
    load.again();
  };

  function add(): void {
    if (!start("passkeys")) return;
    const before = passkeys?.length ?? 0;
    // Rule 17: whose it is, is settled at the press. The options must be for that address.
    const mine = app.me?.person.email;
    const same = (options: { user?: unknown }) =>
      (options.user as { name?: string } | undefined)?.name === mine;
    void act.run(
      async () => {
        const answer = await passkey.run("me/passkeys", "me/passkeys/new/finish", {}, same);
        // Here the device's words are shorter: the sign-in form's are not for this screen.
        if (answer.kind === "refused" && answer.code === "has_passkey") {
          return { ...answer, message: "This device has a passkey already." };
        }
        if (
          answer.kind !== "refused" ||
          (answer.code !== "challenge_over" && answer.code !== "someone_else")
        ) {
          return answer;
        }
        // Whose it is comes first (rule 17). For another person the act ends with no words of its own:
        // the sentence of the change on the screen says it.
        const who = await askWho();
        if (who.kind !== "ok") return { kind: "failed" };
        if (who.value.person.email !== mine)
          return { kind: "refused", code: "someone_else", message: "" };
        // The same person, but the options were not theirs: nothing is known of what was saved.
        if (answer.code === "someone_else") return { kind: "failed" };
        // Saved, if the same person's list has one that was not there before.
        const list = await ask<{ passkeys: Passkey[] }>(
          "me/passkeys",
          AbortSignal.timeout(LONGEST),
        );
        return list.kind === "ok" && list.value.passkeys.length > before
          ? { kind: "ok", value: undefined }
          : answer;
      },
      () => changed("The passkey is saved."),
      refused,
    );
  }
  function remove(): void {
    const id = removing?.id;
    if (!start("passkeys")) return;
    void act.run(
      () => send("DELETE", `me/passkeys/${id}`),
      () => {
        removing = undefined;
        passkey = new Ceremony("create");
        // With others left, a copy of one may be among them: the person is asked to look.
        const left = (passkeys?.length ?? 1) - 1;
        changed(
          left > 0
            ? "The passkey is removed. You're signed out everywhere else. Look at the ones that are left, and remove any you don't know."
            : "The passkey is removed. You're signed out everywhere else.",
        );
      },
      refused,
    );
  }
  function signOut(where: "sign-out" | "sign-out-everywhere"): void {
    if (!start("session")) return;
    void act.run(
      async () => {
        const answer = await send("POST", `auth/${where}`);
        // It has happened, wherever the person has gone since.
        if (answer.kind === "ok") {
          endSession();
          if (app.path === "/cms/account") land("/cms/sign-in");
          say("You're signed out.");
        }
        return answer;
      },
      () => undefined,
    );
  }
  function back(words = ""): void {
    again = false;
    note = words;
    if (words !== "") say(words);
    void redraw();
  }
  /** Whose name it is, is settled at the press: another tab may have signed somebody else in. */
  async function rename(name: string | null): Promise<Answer<unknown>> {
    const mine = app.me?.person.id;
    const who = await askWho();
    if (who.kind !== "ok") return who;
    if (who.value.person.id !== mine) {
      return {
        kind: "refused",
        message: "Somebody else is signed in here now. Nothing was changed.",
      };
    }
    const answer = await send("PATCH", "me", { name });
    if (answer.kind !== "failed" || answer.code !== undefined) return answer;
    // No answer came: whoever is signed in now says whether the name was saved (a viewer cannot read the list).
    const now = await askWho();
    if (now.kind === "signedOut") return now;
    const saved =
      now.kind === "ok" && now.value.person.id === mine && now.value.person.name === name;
    return saved ? { kind: "ok", value: undefined } : { kind: "failed", message: UNSURE };
  }
  /** The name in the app's own memory follows. The question drops the answer to any before it. */
  function named(name: string | null): void {
    if (app.me) app.me.person.name = name;
    void askWho();
  }
  const made = (one: Passkey) => `Made ${when(one.created_at)}`;
</script>

<svelte:head><title>{again ? "Sign in again" : "Account"} · Reddoor CMS</title></svelte:head>

<h1 tabindex="-1">{again ? "Sign in again" : "Account"}</h1>

{#if again}
  <div class="door">
    <SignInAgain
      to="/cms/account"
      done={() => back("You're signed in. You can change your passkeys now.")}
      back={() => back()}
    />
  </div>
{:else if passkeys && person}
  <section>
    <h2>You</h2>
    <dl>
      <dt>Name</dt>
      <dd><NameLine name={person.name} save={rename} done={named} bind:typed /></dd>
      <dt>Email</dt>
      <dd>{person.email}</dd>
      <dt>Role</dt>
      <dd>{role ? `${role.label}: ${role.may}` : person.role}</dd>
    </dl>
  </section>
  <section>
    <h2>Passkeys</h2>
    <div>
      {#if passkeys.length === 0}
        <p>You have none. With one, you sign in with your face, your fingerprint or your PIN.</p>
      {:else}
        <ul class="keys">
          {#each passkeys as one (one.id)}
            <li>
              <div>
                {one.name ?? "Passkey"}
                <span class="edited">
                  {made(one)}. {one.last_used_at
                    ? `Last used ${when(one.last_used_at)}.`
                    : "Not used yet."}
                </span>
              </div>
              <button
                class="plain"
                aria-label="Remove the passkey made {when(one.created_at)}"
                aria-disabled={act.busy}
                onclick={() => {
                  if (!start("passkeys")) return;
                  act.words = "";
                  removing = one;
                }}
              >
                Remove
              </button>
            </li>
          {/each}
        </ul>
      {/if}
      {#if note}<p>{note}</p>{/if}
      {#if canPasskey}
        <p><button aria-disabled={act.busy} onclick={add}>Add a passkey</button></p>
      {:else}
        <p>This browser can't save a passkey. An up-to-date Safari or Chrome can.</p>
      {/if}
      {#if at === "passkeys" && !removing}<Busy {act} />{/if}
    </div>
  </section>
  <section>
    <h2>Sign out</h2>
    <div>
      <p>
        <button aria-disabled={act.busy} onclick={() => signOut("sign-out")}>Sign out</button>
      </p>
      <p>
        <button aria-disabled={act.busy} onclick={() => signOut("sign-out-everywhere")}>
          Sign out everywhere
        </button>
      </p>
      <p class="quiet">Everywhere is every phone and computer you signed in on, this one too.</p>
      {#if at === "session"}<Busy {act} />{/if}
    </div>
  </section>
{:else if load.answer && load.answer.kind !== "ok"}
  <Trouble answer={load.answer} missing="" again={load.again} />
{:else if load.slow}
  <p class="count">Loading your account…</p>
{/if}

{#if removing}
  <Dialog title="Remove this passkey?" close="Keep it" onclose={() => (removing = undefined)}>
    <p>{removing.name ?? "Passkey"}. {made(removing)}.</p>
    <p>It will not sign you in any more. You will also be signed out everywhere but here.</p>
    <p>Invites and sign-in links you made that nobody has used yet will stop working.</p>
    <p><button aria-disabled={act.busy} onclick={remove}>Remove it</button></p>
    <Busy {act} />
  </Dialog>
{/if}
