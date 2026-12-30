<script lang="ts">
  import { Act } from "./act.svelte.ts";
  import { send, type Answer } from "./api.ts";
  import { land } from "./app.svelte.ts";
  import Busy from "./Busy.svelte";
  import { Load } from "./load.svelte.ts";
  import { Ceremony } from "./passkey.ts";
  import SavePasskey from "./SavePasskey.svelte";
  import { signIn } from "./session.svelte.ts";
  import Trouble from "./Trouble.svelte";

  // Rule 9 of docs/tasks/18-sign-in-screens.md.
  async function readOpen(signal: AbortSignal): Promise<Answer<boolean>> {
    // While setup is closed whatever is sent is a 404. A list is no body, so it counts as no try.
    const answer = await send("POST", "setup", [], signal);
    if (answer.kind !== "refused")
      return answer.kind === "ok" ? { ...answer, value: true } : answer;
    return { kind: "ok", value: answer.code !== "not_found" };
  }
  const look = new Load<boolean>(readOpen, {
    loading: "One moment…",
    missing: "",
    done: (isOpen) => (isOpen ? "Set up this site" : "Setup is closed."),
  });
  const isOpen = $derived(look.answer?.kind === "ok" ? look.answer.value : undefined);

  let code = $state("");
  let email = $state("");
  let form = $state<HTMLFormElement>();
  const act = new Act();
  const passkey = new Ceremony("create");

  async function save(): Promise<void> {
    await act.run(
      async () => signIn(await passkey.run("setup", "setup/finish", { code, email }), email),
      () => land("/cms"),
      (code) => {
        if (code !== "not_found") return false;
        look.again();
        return true;
      },
    );
    if (act.field) form?.querySelector<HTMLElement>(`#${CSS.escape(act.field)}`)?.focus();
  }
  const wrong = (field: string) => act.words !== "" && act.field === field;
  // Invalid only when the server refused what was typed (rule 16 of docs/tasks/18-sign-in-screens.md).
  const invalid = (field: string) => wrong(field) && act.refused;
</script>

<svelte:head>
  <title>{isOpen === false ? "Setup is closed" : "Set up this site"} · Reddoor CMS</title>
</svelte:head>

<h1 tabindex="-1">{isOpen === false ? "Setup is closed." : "Set up this site"}</h1>

<div class="door">
  {#if isOpen === undefined && look.slow}
    <p class="quiet">One moment…</p>
  {:else if isOpen}
    <p>This makes you the site's first admin. You need the setup code you were given.</p>
    <form
      novalidate
      bind:this={form}
      onsubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <label for="code">Setup code</label>
      <div class="field">
        <input
          id="code"
          autocomplete="off"
          autocapitalize="none"
          spellcheck="false"
          aria-invalid={invalid("code")}
          aria-describedby={wrong("code") ? "wrong" : undefined}
          bind:value={code}
        />
      </div>
      <label for="email">Your email</label>
      <div class="field">
        <input
          id="email"
          type="email"
          autocomplete="email"
          aria-invalid={invalid("email")}
          aria-describedby={wrong("email") ? "wrong" : undefined}
          bind:value={email}
        />
      </div>
      <SavePasskey busy={act.busy} instead="Open this page in an up-to-date Safari or Chrome." />
    </form>
    <Busy {act} id="wrong" />
  {:else if isOpen === false}
    <p>Whoever has an account can sign in.</p>
    <p class="link"><a href="/cms/sign-in">Sign in</a></p>
  {:else if look.answer?.kind === "failed"}
    <Trouble answer={look.answer} missing="" again={look.again} />
  {/if}
</div>
