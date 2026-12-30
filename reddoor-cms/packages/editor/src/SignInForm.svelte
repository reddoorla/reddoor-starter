<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import { Act } from "./act.svelte.ts";
  import { send } from "./api.ts";
  import { say } from "./app.svelte.ts";
  import Busy from "./Busy.svelte";
  import { Load } from "./load.svelte.ts";
  import { canPasskey, Ceremony } from "./passkey.ts";
  import { signIn } from "./session.svelte.ts";
  import Trouble from "./Trouble.svelte";

  // The one form, wherever somebody signs in. Rules 3 to 5 of docs/tasks/18-sign-in-screens.md.
  interface Props {
    /** Where the emailed link leads. */
    to: string;
    /** They are signed in, and the screen is still here. */
    done: () => void;
    email?: string;
    label?: string;
    /** Asks for the mail at once: the person has just said so. */
    sending?: boolean;
  }
  let { to, done, email: given = "", label = "Send me a link", sending = false }: Props = $props();

  const SENT = "If that address has an account, a link and a code are on their way.";

  const health = new Load<{ mail_set_up: boolean }>((signal) => send("GET", "health", {}, signal), {
    loading: "One moment…",
    missing: "",
  });
  const mail = $derived(health.answer?.kind === "ok" ? health.answer.value.mail_set_up : undefined);

  let email = $state(untrack(() => given));
  let code = $state("");
  /** The address a mail was asked for. The code goes with this one, whatever is typed since. */
  let asked = $state<string>();
  let sent = $state("");
  let field = $state<HTMLInputElement>();

  const act = new Act();
  const passkey = new Ceremony("get");
  /** Which of the two the last answer belongs to. */
  let at = $state<"form" | "passkey">("form");

  async function focus(): Promise<void> {
    await tick();
    field?.focus();
  }

  function mailTo(address: string, words: string): Promise<void> {
    if (act.busy) return Promise.resolve();
    at = "form";
    const wait = (now: string) => {
      const isNew = asked === undefined;
      asked = address;
      sent = now;
      if (isNew) void focus();
    };
    return act.run(
      () => send("POST", "auth/email", { email: address, to }),
      () => {
        wait(words);
        say(words);
      },
      (code) => {
        // The site's mail was taken away since we asked.
        if (code === "not_found") {
          health.again();
          return true;
        }
        // Too many: "use the last one you got" needs a place for its code.
        if (code === "too_many") wait("");
        return false;
      },
    );
  }

  function tryCode(): void {
    if (act.busy) return;
    at = "form";
    void act.run(
      async () => signIn(await send("POST", "auth/code", { email: asked, code }), asked),
      done,
    );
  }

  function usePasskey(): void {
    if (act.busy) return;
    at = "passkey";
    void act.run(
      async () => signIn(await passkey.run("auth/passkey", "auth/passkey/finish")),
      done,
    );
  }

  function another(): void {
    if (act.busy) return;
    asked = undefined;
    act.words = code = "";
    void focus();
  }

  onMount(() => {
    if (sending) void mailTo(given, SENT);
  });

  const wrong = $derived(at === "form" && act.words !== "");
</script>

{#if asked !== undefined}
  <form
    novalidate
    onsubmit={(event) => {
      event.preventDefault();
      tryCode();
    }}
  >
    {#if sent}<p id="sent">{sent}</p>{/if}
    <p class="quiet">Asked for with {asked}</p>
    <label for="code">Code</label>
    <div class="field">
      <input
        id="code"
        autocomplete="one-time-code"
        autocapitalize="characters"
        spellcheck="false"
        enterkeyhint="go"
        aria-invalid={wrong && act.refused}
        aria-describedby={wrong ? "wrong" : "sent"}
        bind:value={code}
        bind:this={field}
      />
    </div>
    <button aria-disabled={act.busy}>Sign in</button>
  </form>
  {#if at === "form"}<Busy {act} id="wrong" />{/if}
  <p>
    <button
      class="plain"
      aria-disabled={act.busy}
      onclick={() => mailTo(asked ?? "", `Sent again. ${SENT}`)}
    >
      Send again
    </button>
    <button class="plain" aria-disabled={act.busy} onclick={another}>Use another address</button>
  </p>
{:else if health.slow}
  <p class="quiet">One moment…</p>
{:else if mail}
  <form
    novalidate
    onsubmit={(event) => {
      event.preventDefault();
      void mailTo(email, SENT);
    }}
  >
    <label for="email">Email</label>
    <div class="field">
      <input
        id="email"
        type="email"
        autocomplete="email"
        enterkeyhint="send"
        aria-invalid={wrong && act.refused}
        aria-describedby={wrong ? "wrong" : undefined}
        bind:value={email}
        bind:this={field}
      />
    </div>
    <button aria-disabled={act.busy}>{label}</button>
  </form>
  {#if at === "form"}<Busy {act} id="wrong" />{/if}
{:else if health.answer?.kind === "failed"}
  <Trouble answer={health.answer} missing="" again={health.again} />
{/if}

<div class="or">
  {#if canPasskey}
    <p><button aria-disabled={act.busy} onclick={usePasskey}>Use a passkey</button></p>
  {:else}
    <p>This browser can't use a passkey. An up-to-date Safari, Chrome, Edge or Firefox can.</p>
  {/if}
  {#if at === "passkey"}<Busy {act} />{/if}
  {#if mail === false}
    <p class="quiet">No passkey, or lost it? Ask your site's admin for a new link.</p>
  {/if}
</div>
