<script lang="ts">
  import { tick } from "svelte";
  import type { ListedInvite, Role } from "@reddoorla/cms-core";
  import { Act } from "./act.svelte.ts";
  import { app, focusHeading, redraw, say } from "./app.svelte.ts";
  import Busy from "./Busy.svelte";
  import Came from "./Came.svelte";
  import Dialog from "./Dialog.svelte";
  import { EverybodyLoad } from "./everybody.svelte.ts";
  import LinkOnce from "./LinkOnce.svelte";
  import {
    called,
    failedWords,
    hasFailed,
    howMany,
    linkOf,
    mailOf,
    maker,
    mayGive,
    roleWord,
  } from "./people.ts";
  import { after, focusButton, lookFirst, write, type Made } from "./people.svelte.ts";
  import Roles from "./Roles.svelte";
  import SignInAgain from "./SignInAgain.svelte";
  import Trouble from "./Trouble.svelte";
  import { when } from "./when.ts";

  // Rules 2 to 7 of docs/tasks/19-people-screen.md.
  const me = $derived(app.me?.person);
  const may = $derived(mayGive(me?.role));
  /** What was done, for whoever looks and whoever listens. */
  let note = $state("");
  /** The address of the mail that `note` says is on its way. */
  let mailed = $state("");
  let isFirst = true;
  const load = new EverybodyLoad((now) => {
    if (!isFirst) return hasFailed(mailed, now) ? failedWords(mailed) : undefined;
    isFirst = false;
    const gone = after.removed.at(-1);
    return gone ? `${removed(gone.name)} ${howMany(now)}` : howMany(now);
  });
  const all = $derived(load.answer?.kind === "ok" ? load.answer.value : undefined);
  const removed = (name: string) => `${name} was removed.`;
  /** What the press that went to sign-in again said, and which button it was: the one to press again. */
  let resume = { words: "", label: "", where: "form" };

  const act = new Act();
  /** What the last answer belongs to: the form, the question, or an invite, by its id. */
  let at = $state("form");
  let isOpen = $state(false);
  let email = $state("");
  let role = $state<Role>("editor");
  let field = $state<HTMLInputElement>();
  let opener = $state<HTMLButtonElement>();
  let cancelling = $state<ListedInvite>();
  /** The one link that is shown, and whose. Nowhere else: rule 7. */
  let once = $state.raw<{ link: string; email: string }>();
  let again = $state(false);

  function tell(words: string, to = ""): void {
    // At the top of the screen, unless the press that came back is beside its row (rule 16).
    at = "form";
    note = words;
    mailed = to;
    say(words);
    load.refresh();
  }
  const refused = (code: string | undefined): boolean => {
    if (code === "sign_in_again") {
      again = true;
      say("Sign in again");
    } else if (
      code === "not_found" ||
      code === "not_allowed" ||
      code === "changed" ||
      // The form's own field says it. Beside an invite it is news: they have joined since.
      (code === "address_taken" && at !== "form")
    ) {
      tell("Somebody else changed this. The list shows how it is now.");
    } else return false;
    cancelling = undefined;
    // What was pressed may be gone: the heading is there.
    void tick().then(focusHeading);
    return true;
  };

  function invite(where: string, whom: string, as: Role, label: string): void {
    if (act.busy) return;
    at = where;
    note = "";
    mailed = "";
    resume = {
      words:
        where === "form"
          ? `You're signed in. Nothing is done yet: what you typed is still here, so press "${label}" again.`
          : `You're signed in. Nothing is done yet: press "${label}" again.`,
      label,
      where,
    };
    const address = whom.trim().toLowerCase();
    const before = new Set(all?.invites.map(({ id }) => id));
    const older = all?.invites.some((one) => one.email === address);
    const mine = me?.id;
    let isLost = false;
    void act
      .run<Made | undefined>(
        async () => {
          // An act on a row: the invite is looked for by its id, in the role on the screen.
          if (where !== "form") {
            const look = await lookFirst((now) => now.invites.find((one) => one.id === where));
            if (look.kind !== "ok") return look;
          }
          return write("POST", "invites", { email: whom, role: as }, ({ invites }) => {
            const made = invites.find(
              (one) =>
                one.email === address &&
                !before.has(one.id) &&
                one.role === as &&
                one.sent.by === mine,
            );
            isLost = made?.mail === null;
            return made;
          });
        },
        (made) => {
          if (where === "form") {
            isOpen = false;
            email = "";
            role = "editor";
          }
          const end = older ? " The link they had before doesn't work any more." : "";
          if (isLost) {
            tell(
              `The invite for ${address} is made, but its link didn't reach this page. Press "Make a new link" beside it.`,
            );
          } else if (made?.link === undefined) {
            tell(`The invite is on its way to ${address}.${end}`, address);
          } else {
            once = { link: made.link, email: address };
            tell(`The invite for ${address} is made. Send them its link yourself.${end}`);
          }
        },
        refused,
      )
      // A mistake in the address is seen where it is typed.
      .then(() => {
        if (where === "form" && act.field === "email") void tick().then(() => field?.focus());
      });
  }
  function cancel(): void {
    const one = cancelling;
    if (one === undefined || act.busy) return;
    at = "question";
    const isGone = { done: true };
    void act.run(
      () =>
        write("DELETE", `invites/${one.id}`, {}, ({ invites, people }) =>
          // Not there any more, and not because it was used.
          invites.some(({ email }) => email === one.email) ||
          people.some((p) => p.email === one.email)
            ? undefined
            : isGone,
        ),
      () => {
        cancelling = undefined;
        tell(`The invite for ${one.email} is cancelled. Its link doesn't work any more.`);
      },
      refused,
    );
  }

  async function open(): Promise<void> {
    if (act.busy) return;
    note = act.words = mailed = "";
    at = "form";
    isOpen = true;
    await tick();
    field?.focus();
  }
  async function close(): Promise<void> {
    if (act.busy) return;
    isOpen = false;
    mailed = "";
    await tick();
    opener?.focus();
  }
  function back(words = "", label = "", where = "form"): void {
    again = false;
    mailed = "";
    note = words;
    // Beside the button to press again, in its row, if the invite is still there; else at the top.
    if (words !== "") at = where;
    if (words !== "") say(words);
    void redraw().then(() => {
      focusButton(label);
      // The words are brought into view as the button is.
      document.querySelector("main p.told")?.scrollIntoView({ block: "nearest" });
    });
  }
  const title = $derived(again ? "Sign in again" : "People");
  /** The words that are beside an invite's button, when that invite is still there. */
  const isBeside = $derived(all?.invites.some(({ id }) => id === at) ?? false);
  const isWrong = $derived(at === "form" && act.words !== "");
</script>

<svelte:head><title>{title} · Reddoor CMS</title></svelte:head>

<h1 tabindex="-1">{title}</h1>

{#if again}
  <div class="door">
    <SignInAgain
      to="/cms/people"
      done={() => back(resume.words, resume.label, resume.where)}
      back={() => back()}
    />
  </div>
{:else}
  {#if note && !isBeside && !(all && hasFailed(mailed, all))}<p class="told">{note}</p>{/if}
  {#if all && me}
    {#if after.removed.length > 0}
      <div class="told">
        <p>{removed(after.removed.at(-1)?.name ?? "")}</p>
        <Came by={after.removed} people={all.people} me={me.id} />
      </div>
    {/if}

    {#if isOpen}
      <div class="door">
        <h2>Invite somebody</h2>
        <form
          novalidate
          onsubmit={(event) => {
            event.preventDefault();
            invite("form", email, role, "Invite them");
          }}
        >
          <label for="invited">Their email address</label>
          <div class="field">
            <!-- An Enter held down on "Invite somebody" goes on in here, and must not send the form. -->
            <input
              id="invited"
              type="email"
              autocomplete="off"
              enterkeyhint="send"
              aria-invalid={isWrong && act.field === "email"}
              aria-describedby={isWrong ? "invited-wrong" : undefined}
              onkeydown={(event) => {
                if (event.key === "Enter" && event.repeat) event.preventDefault();
              }}
              bind:value={email}
              bind:this={field}
            />
          </div>
          {#if at === "form"}<Busy {act} id="invited-wrong" />{/if}
          <Roles {may} bind:value={role} />
          <p>
            <button aria-disabled={act.busy}>Invite them</button>
            <button type="button" class="plain" aria-disabled={act.busy} onclick={close}>
              Not now
            </button>
          </p>
        </form>
      </div>
    {:else}
      <p>
        <button bind:this={opener} aria-disabled={act.busy} onclick={open}>Invite somebody</button>
      </p>
    {/if}

    {#if all.invites.length > 0}
      <section aria-labelledby="waiting">
        <h2 id="waiting">Invited</h2>
        <ul class="waiting">
          {#each all.invites as one (one.id)}
            <li>
              <div class="name">
                {one.email}
                <span class="address">{roleWord(one.role)}</span>
              </div>
              <div>
                <span class={{ wrong: one.mail === "failed" }}>{mailOf(one)}</span>
                <span class="edited">
                  Invited by {maker(one.sent, me.id, all.people)}. Works until {when(
                    one.expires_at,
                  )}.
                </span>
              </div>
              <div class="does">
                {#if one.can_cancel}
                  {#if one.mail !== "sending"}
                    <button
                      aria-disabled={act.busy}
                      aria-label="{one.mail === null
                        ? 'Make a new link'
                        : 'Send again'}, for {one.email}"
                      onclick={() =>
                        invite(
                          one.id,
                          one.email,
                          one.role,
                          one.mail === null
                            ? `Make a new link, for ${one.email}`
                            : `Send again, for ${one.email}`,
                        )}
                    >
                      {one.mail === null ? "Make a new link" : "Send again"}
                    </button>
                  {/if}
                  <button
                    class="plain"
                    aria-disabled={act.busy}
                    aria-label="Cancel the invite for {one.email}"
                    onclick={() => {
                      if (act.busy) return;
                      note = act.words = mailed = "";
                      cancelling = one;
                    }}
                  >
                    Cancel
                  </button>
                {:else}
                  <span class="edited">Only an admin can send this again or cancel it.</span>
                {/if}
              </div>
              {#if at === one.id}
                {#if note && !(all && hasFailed(mailed, all))}
                  <p class="told">{note}</p>
                {/if}
                <Busy {act} />
              {/if}
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    <section aria-labelledby="everybody">
      <h2 id="everybody">Everybody</h2>
      <ul class="people">
        {#each all.people as one (one.id)}
          <li>
            <div class="name">
              <a
                href={one.id === me.id ? "/cms/account" : `/cms/people/${one.id}`}
                aria-label={one.name ? `${one.name}, ${one.email}` : undefined}
              >
                {one.name ?? one.email}
              </a>
              {#if one.name}<span class="address">{one.email}</span>{/if}
            </div>
            <span>{roleWord(one.role)}{one.id === me.id ? ", you" : ""}</span>
            <div>
              <span class="edited">
                Last sign-in: {one.last_sign_in ? when(one.last_sign_in) : "Never"}
              </span>
              {#if one.held}<span class="wrong">Waiting for an admin to confirm</span>{/if}
              {#if one.sign_in_link}
                <span class={["edited", { wrong: one.sign_in_link.mail === "failed" }]}>
                  {linkOf(one)}
                </span>
              {/if}
            </div>
          </li>
        {/each}
      </ul>
    </section>
  {:else if load.answer && load.answer.kind !== "ok"}
    <Trouble answer={load.answer} missing="" again={load.again} />
    {#if load.answer.kind === "refused"}<p class="link"><a href="/cms">Go to Pages</a></p>{/if}
  {:else if load.slow}
    <p class="count">Loading people…</p>
  {/if}
{/if}

{#if cancelling}
  <Dialog
    title="Cancel the invite for {cancelling.email}?"
    close="Keep it"
    onclose={() => (cancelling = undefined)}
  >
    <p>The link they were sent stops working. You can invite them again.</p>
    <p><button aria-disabled={act.busy} onclick={cancel}>Cancel the invite</button></p>
    {#if at === "question"}<Busy {act} />{/if}
  </Dialog>
{/if}

{#if once}
  <LinkOnce {...once} onclose={() => (once = undefined)} />
{/if}
