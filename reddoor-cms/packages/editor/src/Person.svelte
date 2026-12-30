<script lang="ts">
  import { flushSync, tick, untrack } from "svelte";
  import type { Role } from "@reddoorla/cms-core";
  import { Act, noRepeat } from "./act.svelte.ts";
  import { send } from "./api.ts";
  import { app, focusHeading, land, redraw, say } from "./app.svelte.ts";
  import Busy from "./Busy.svelte";
  import Came from "./Came.svelte";
  import Dialog from "./Dialog.svelte";
  import { EverybodyLoad } from "./everybody.svelte.ts";
  import LinkOnce from "./LinkOnce.svelte";
  import NameLine from "./NameLine.svelte";
  import {
    aRole,
    called,
    failedWords,
    hasFailed,
    isLower,
    linkOf,
    maker,
    mayGive,
    roleWord,
  } from "./people.ts";
  import { after, focusButton, leftOut, readNow, write, type Made } from "./people.svelte.ts";
  import Roles from "./Roles.svelte";
  import SignInAgain from "./SignInAgain.svelte";
  import Trouble from "./Trouble.svelte";
  import { when } from "./when.ts";

  // Rules 8 to 14 of docs/tasks/19-people-screen.md. Made anew for each person.
  let { id }: { id: string } = $props();
  // Read after a wait, when the screen may be gone and `id` with it: this is the one of this screen.
  const who = untrack(() => id);
  const CHANGED = "Somebody else changed this.";

  const me = $derived(app.me?.person);
  const may = $derived(mayGive(me?.role));
  const isAdmin = $derived(me?.role === "admin");

  /** What they were called when they were last seen here: they may be gone now. */
  let known = $state<string>();
  const NOBODY = "There is nobody here. They may have been removed.";
  let isFirst = true;
  // The role saved, shown until the lists say it: then they say it, or they say somebody else's.
  let wanted = $state<Role>();
  const load = new EverybodyLoad((lists) => {
    wanted = undefined;
    const now = lists.people.find((one) => one.id === id);
    if (now === undefined) return known === undefined ? NOBODY : undefined;
    known = called(now);
    if (!isFirst) return hasFailed(mailed, lists) ? failedWords(mailed) : undefined;
    isFirst = false;
    return `${known}, ${roleWord(now.role)}`;
  });
  const all = $derived(load.answer?.kind === "ok" ? load.answer.value : undefined);
  const person = $derived(all?.people.find((one) => one.id === id));
  const name = $derived(person ? called(person) : "");
  // The list may have shown them already.
  untrack(() => person && (known = name));
  const isMine = $derived(person !== undefined && person.id === me?.id);
  const canTouch = $derived(person !== undefined && !isMine && may.includes(person.role));
  const isLost = $derived(after.lost.some((one) => one.id === id));

  /** Seen here, and not in the lists any more. */
  const isGone = $derived(all !== undefined && person === undefined && known !== undefined);
  // People says it, whoever removed them: this screen is left for it. Rule 12.
  $effect(() => {
    if (!isGone) return;
    untrack(() => {
      asking = undefined;
      leftOut(after.removed, { id, name: known ?? "" });
      land("/cms/people");
    });
  });
  /** The role that is there, as far as this screen knows. */
  const is = $derived(wanted ?? person?.role);

  const act = new Act();
  /** Which part of the screen the last press, and what is said of it, belongs to. */
  let at = $state<"top" | "role" | "help" | "remove">("top");
  let note = $state("");
  /** The address of the mail that `note` says is on its way. */
  let mailed = $state("");
  /** What the person picked, while it is not the role that is there. */
  let picked = $state<Role>();
  /** The role that was there when the question opened: what a save is checked against. */
  let from: Role | undefined;
  /** What the person typed for their name, kept when the screen is drawn anew. */
  let typed = $state<string>();
  let asking = $state<"role" | "lost" | "remove">();
  /** What a press that went to "Sign in again" said, and the button to press again. */
  let resume = { words: "", label: "" };
  const doing = (
    label: string,
    words = `You're signed in. Nothing is done yet: press "${label}" again.`,
  ) => (resume = { words, label });
  /** Whether a mail goes out: then a lost phone's owner may still come in by a link, sent to the mail. */
  let mailUp = $state<boolean>();
  /** Asked for when the question is, and not before: a viewer is asked nothing of the kind. */
  function asksMail(): void {
    void send<{ mail_set_up: boolean }>("GET", "health").then((answer) => {
      if (answer.kind === "ok") mailUp = answer.value.mail_set_up;
    });
  }
  $effect(() => {
    if (asking === "lost" || isLost) untrack(asksMail);
  });
  let opener: HTMLElement | undefined;
  let result = $state<HTMLElement>();
  /** The one link that is shown. Nowhere else: rule 7. */
  let once = $state.raw<{ link: string; email: string }>();
  let again = $state(false);

  function start(where: typeof at): boolean {
    if (act.busy) return false;
    at = where;
    note = act.words = mailed = "";
    return true;
  }
  function ask(what: NonNullable<typeof asking>, event: MouseEvent): void {
    if (!start(what === "lost" ? "help" : what)) return;
    opener = event.currentTarget as HTMLElement;
    asking = what;
  }
  const close = () => (asking = undefined);
  /** Back to what opened the question, where the answer is told. */
  function answered(): void {
    if (asking === undefined) return;
    asking = undefined;
    flushSync();
    opener?.focus();
  }
  function tell(words: string, to = ""): void {
    note = words;
    mailed = to;
    say(words);
    load.refresh();
  }
  const refused = (code: string | undefined): boolean => {
    if (code === "sign_in_again") {
      again = true;
      say("Sign in again");
    } else if (["not_found", "changed", "not_allowed", "held"].includes(code ?? "")) {
      at = "top";
      picked = undefined;
      tell(`${CHANGED} This is how it is now.`);
    } else return false;
    asking = undefined;
    void tick().then(focusHeading);
    return true;
  };

  const role = $derived(picked ?? is ?? "viewer");
  function pick(to: Role): void {
    picked = to === is ? undefined : to;
  }
  function askRole(event: MouseEvent): void {
    if (is === undefined || act.busy) return;
    if (picked === undefined) {
      if (!start("role")) return;
      note = `${name} is ${aRole(is)} already. Choose another role first.`;
      return say(note);
    }
    from = is;
    doing(
      "Save the role",
      `You're signed in. Nothing is done yet: what you chose is still here, so press "Save the role" again.`,
    );
    if (isLower(picked, is) || picked === "admin") ask("role", event);
    else if (start("role")) saveRole();
  }
  function saveRole(): void {
    const [to, whom] = [picked, name];
    if (to === undefined || act.busy) return;
    void act.run<unknown>(
      async () => {
        // Somebody may have changed it since it was drawn: then nothing is sent over theirs.
        const now = await readNow();
        if (now.kind !== "ok") return now;
        const there = now.value.people.find((one) => one.id === who);
        // Gone, or another role: somebody else's change, as the same words say.
        if (there?.role === to) return { kind: "ok", value: undefined };
        if (there?.role !== from) return { kind: "refused", code: "changed", message: "" };
        return write("PATCH", `users/${who}`, { role: to }, ({ people }) =>
          people.some((one) => one.id === who && one.role === to) ? {} : undefined,
        );
      },
      () => {
        picked = undefined;
        wanted = to;
        answered();
        tell(`${whom} is ${aRole(to)} now. They're signed out, and sign in again.`);
      },
      refused,
    );
  }

  function sendLink(): void {
    if (person === undefined || !start("help")) return;
    doing(`Send ${name} a new sign-in link`);
    const { email, sign_in_link: before } = person;
    let isUnseen = false;
    void act.run<Made | undefined>(
      () =>
        write("POST", `users/${who}/sign-in-link`, {}, ({ people }) => {
          const made = people.find((one) => one.id === who)?.sign_in_link;
          if (!made || made.expires_at === before?.expires_at) return undefined;
          isUnseen = made.mail === null;
          return { id: who, expires_at: made.expires_at };
        }),
      (made) => {
        if (isUnseen) tell("The link is made, but it didn't reach this page. Make another one.");
        else if (made?.link === undefined) tell(`A sign-in link is on its way to ${email}.`, email);
        else {
          once = { link: made.link, email };
          tell(`The link for ${email} is made. Send it to them yourself.`);
        }
      },
      refused,
    );
  }
  function takePasskeys(): void {
    if (act.busy) return;
    // The words name the button that opened the question, not the one inside it.
    const opener = `${name}'s phone or computer was lost or stolen`;
    doing(opener, `You're signed in. Nothing is taken away yet: press "${opener}" again.`);
    const [had, whom, list] = [person?.has_passkey, name, after.lost];
    void act.run<unknown>(
      () =>
        write("DELETE", `users/${who}/passkeys`, {}, ({ people }) =>
          had && people.some((one) => one.id === who && !one.has_passkey) ? {} : undefined,
        ),
      () => {
        leftOut(list, { id: who, name: whom });
        asking = undefined;
        say(`${whom} is signed out everywhere, and has no passkey now.`);
        load.refresh();
        void tick().then(() => result?.focus());
      },
      refused,
    );
  }
  function remove(): void {
    if (act.busy) return;
    const label = person?.held && isAdmin ? "Remove" : `Remove ${name}`;
    doing(label, `You're signed in. ${name} is not removed yet: press "${label}" again.`);
    const [whom, list] = [name, after.removed];
    void act.run<unknown>(
      async () => {
        const answer = await write("DELETE", `users/${who}`, {}, ({ people }) =>
          people.some((one) => one.id === who) ? undefined : {},
        );
        // It has happened, also when the person has gone back to the list since.
        if (answer.kind === "ok") leftOut(list, { id: who, name: whom });
        return answer;
      },
      () => land("/cms/people"),
      refused,
    );
  }
  function confirm(): void {
    if (!start("top")) return;
    const whom = name;
    void act.run<unknown>(
      () =>
        write("POST", `users/${who}/confirm`, {}, ({ people }) =>
          people.some((one) => one.id === who && !one.held) ? {} : undefined,
        ),
      () => tell(`${whom} is confirmed, and can sign in again.`),
      refused,
    );
  }

  // `at` stays where the act was, so the words stand beside the button that opened the question.
  function back(words = "", label = ""): void {
    again = false;
    mailed = "";
    note = words;
    if (words !== "") say(words);
    void redraw().then(() => {
      focusButton(label);
      // Below the screen, or under the button's place: the words are seen too.
      document.querySelector("main p.told")?.scrollIntoView({ block: "nearest" });
    });
  }
  const title = $derived.by(() => {
    if (again) return "Sign in again";
    if (person) return name;
    return all ? (known ?? "Nobody here") : (untrack(() => known) ?? "People");
  });
</script>

<svelte:head><title>{title} · Reddoor CMS</title></svelte:head>

{#snippet told(where: typeof at)}
  {#if at === where && note && !(all && hasFailed(mailed, all))}<p class="told">
      {note}
    </p>{/if}
  {#if at === where && asking === undefined}<Busy {act} />{/if}
{/snippet}

{#if !again}<p class="back"><a href="/cms/people">All people</a></p>{/if}
<h1 tabindex="-1">{title}</h1>

{#if again}
  <div class="door">
    <SignInAgain
      to="/cms/people/{id}"
      done={() => back(resume.words, resume.label)}
      back={() => back()}
    />
  </div>
{/if}

<!-- Hidden and not gone, so that what was typed or chosen is still there after signing in again. -->
<div hidden={again}>
  {#if person && me}
    {@render told("top")}
    {#if person.held}
      <section aria-labelledby="held">
        <h2 id="held">Waiting</h2>
        <div>
          <p>
            This site was restored from a backup, and since then nobody has said that {name} should still
            be here. Until an admin confirms them they can't sign in.
          </p>
          {#if isAdmin}
            <p>
              <button aria-disabled={act.busy} onclick={confirm}>Confirm</button>
              <button
                class="plain"
                aria-disabled={act.busy}
                onclick={(event) => ask("remove", event)}
              >
                Remove
              </button>
            </p>
            {@render told("remove")}
          {/if}
        </div>
      </section>
    {/if}
    <section aria-labelledby="who">
      <h2 id="who">Who</h2>
      <dl>
        <dt>Name</dt>
        <dd>
          {#if canTouch}
            <NameLine
              name={person.name}
              save={(given) =>
                write("PATCH", `users/${who}`, { name: given }, ({ people }) =>
                  people.some((one) => one.id === who && (one.name ?? null) === given)
                    ? {}
                    : undefined,
                )}
              done={load.refresh}
              {refused}
              bind:typed
            />
          {:else}{person.name ?? "None yet"}{/if}
        </dd>
        <dt>Email</dt>
        <dd>{person.email}</dd>
        <dt>Role</dt>
        <dd>{roleWord(is ?? person.role)}</dd>
        <dt>Added</dt>
        <dd>{when(person.created.at)}, by {maker(person.created, me.id, all?.people)}</dd>
        <dt>Last sign-in</dt>
        <dd>{person.last_sign_in ? when(person.last_sign_in) : "Never"}</dd>
        <dt>Passkey</dt>
        <dd>{person.has_passkey ? "Yes" : "None"}</dd>
      </dl>
    </section>

    {#if isMine}
      <p class="link">
        This is you. Another admin can change your role. Your name and passkeys are under
        <a href="/cms/account">Account</a>.
      </p>
    {:else if !canTouch}
      <p>Only an admin can change {aRole(person.role)}.</p>
    {:else}
      <section aria-labelledby="as">
        <h2 id="as">Role</h2>
        <div>
          <Roles {may} bind:value={() => role, pick} />
          {#if !isAdmin}
            <p class="quiet">Only an admin can make somebody a publisher or an admin.</p>
          {/if}
          <p>
            <button aria-disabled={act.busy} onkeydown={noRepeat} onclick={askRole}>
              Save the role
            </button>
          </p>
          <p class="quiet">A new role signs them out. They sign in again.</p>
          {@render told("role")}
        </div>
      </section>

      <section aria-labelledby="help">
        <h2 id="help">Signing in</h2>
        <div>
          {#if !isAdmin}
            <p>
              If they can't get in, or lost a phone or computer, ask an admin. Only an admin can
              send a sign-in link or take passkeys away.
            </p>
          {:else}
            {#if isLost}
              <div class="told" tabindex="-1" bind:this={result}>
                {#if !person.has_passkey}
                  <p>
                    {name} is signed out everywhere, and has no passkey now.
                    {mailUp !== false
                      ? "Once their email is safe, send them a new sign-in link, so that they can come back in."
                      : "Send them a new sign-in link, so that they can come back in."}
                  </p>
                {/if}
                <Came by={[{ id, name }]} people={all?.people ?? []} me={me.id} />
              </div>
            {:else if !person.held}
              <p>
                Can't {name} sign in? A new sign-in link lets them save a new passkey.
              </p>
            {/if}
            {#if person.sign_in_link}
              <p class={{ wrong: person.sign_in_link.mail === "failed" }}>
                {linkOf(person)} A new one ends it.
              </p>
            {/if}
            {#if person.held}
              <p>Confirm them first. Then you can send a sign-in link.</p>
            {:else}
              <p>
                <button aria-disabled={act.busy} onclick={sendLink}>
                  Send {name} a new sign-in link
                </button>
              </p>
            {/if}
            {@render told("help")}
            <p>
              <button aria-disabled={act.busy} onclick={(event) => ask("lost", event)}>
                {name}'s phone or computer was lost or stolen
              </button>
            </p>
          {/if}
        </div>
      </section>

      {#if !(person.held && isAdmin)}
        <section aria-labelledby="out">
          <h2 id="out">Remove</h2>
          <div>
            <p>For somebody who has left, or who should not be here.</p>
            <p>
              <button aria-disabled={act.busy} onclick={(event) => ask("remove", event)}>
                Remove {name}
              </button>
            </p>
            {@render told("remove")}
          </div>
        </section>
      {/if}
    {/if}
  {:else if all}
    <p>{NOBODY}</p>
  {:else if load.answer && load.answer.kind !== "ok"}
    <Trouble answer={load.answer} missing="" again={load.again} />
    {#if load.answer.kind === "refused"}<p class="link"><a href="/cms">Go to Pages</a></p>{/if}
  {:else if load.slow}
    <p class="count">Loading people…</p>
  {/if}
</div>

{#if asking && person}
  {#if asking === "role" && picked}
    <Dialog title="Make {name} {aRole(picked)}?" close="Leave it" onclose={close}>
      <p class="quiet">{person.email}</p>
      {#if picked === "admin"}
        <p>An admin can do everything, and can remove anybody, you too.</p>
      {/if}
      <p>They are signed out, and sign in again.</p>
      {#if isLower(picked, is ?? person.role) && is !== "editor"}
        <p>
          {#if picked === "viewer" || picked === "editor"}
            Invites they sent that nobody has used stop working.
          {:else}
            Invites they sent for a publisher or an admin, that nobody has used, stop working.
          {/if}
          {#if is === "admin"}So do sign-in links they made for others.{/if}
        </p>
      {/if}
      <p>
        <button aria-disabled={act.busy} onkeydown={noRepeat} onclick={saveRole}>
          Make them {aRole(picked)}
        </button>
      </p>
      <Busy {act} />
    </Dialog>
  {:else if asking === "lost"}
    <Dialog title="Sign {name} out and take away their passkeys?" close="Leave it" onclose={close}>
      <p class="quiet">{person.email}</p>
      <p>
        The passkeys on it stop working, and {name} is signed out everywhere, on their other devices too.
      </p>
      {#if mailUp !== false}
        <p>
          If their email is open on it, whoever has it can still ask for a sign-in link. {name} should
          change the password of their email first.
        </p>
      {/if}
      <p>
        Every invite and sign-in link they made, and that nobody has used, stops working. If
        somebody is still waiting for one, send it again.
      </p>
      <p>After this you can send them a new sign-in link.</p>
      <p><button aria-disabled={act.busy} onclick={takePasskeys}>Take them away</button></p>
      <Busy {act} />
    </Dialog>
  {:else if asking === "remove"}
    <Dialog title="Remove {name}?" close="Keep them" onclose={close}>
      <p class="quiet">{person.email}</p>
      <p>
        They are signed out at once, and can't sign in any more. Invites and sign-in links they
        made, and that nobody has used, stop working.
      </p>
      <p>What they did here keeps their name. You can invite the address again.</p>
      <p><button aria-disabled={act.busy} onclick={remove}>Remove them</button></p>
      <Busy {act} />
    </Dialog>
  {/if}
{/if}

{#if once}
  <LinkOnce {...once} onclose={() => (once = undefined)} />
{/if}
