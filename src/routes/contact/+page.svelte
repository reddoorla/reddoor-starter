<script lang="ts">
  import { enhance } from "$app/forms";
  import Field from "$lib/components/Field.svelte";
  import TurnstileWidget from "$lib/components/TurnstileWidget.svelte";
  import PrivacyNotice from "$lib/components/PrivacyNotice.svelte";
  import type { ActionData, PageData } from "./$types";

  let { data, form }: { data: PageData; form: ActionData } = $props();

  let name = $state("");
  let email = $state("");
  let phone = $state("");
  let message = $state("");
  let submitting = $state(false);

  /** On whichever message a send comes back with. It is also the form action's
   *  fragment, so with scripting off, where nothing can move focus, the browser
   *  itself lands on the message instead of at the top of the page. */
  const STATUS_ID = "contact-status";
  const SEND_ERROR = "We couldn't send that. Check your connection and try again.";

  /** Focused when the confirmation replaces the form. Without this, focus is
   *  left on a submit button that no longer exists, which drops it to <body> —
   *  a keyboard or screen-reader user is then sitting at the top of the
   *  document with no idea the request went through. */
  let confirmationEl = $state<HTMLElement | null>(null);
  $effect(() => {
    if (form?.success) confirmationEl?.focus();
  });

  /** Set when a send got no answer from the action: a dropped connection, or a
   *  proxy's own error page. Applying that result would swap the page, and the
   *  typed message with it, for the site's error page. */
  let sendError = $state("");
  const error = $derived(submitting ? "" : sendError || form?.error);

  /** Focused on a failed send. The error sits just above the submit button, so
   *  focus there shows the explanation without moving the visitor far. `form`
   *  is a new object per result, so a repeat of the same message focuses again.
   *  The alert is gone while a send is in flight, so an old failure is neither
   *  shown nor announced during the retry. */
  let errorEl = $state<HTMLElement | null>(null);
  $effect(() => {
    void form;
    if (error) errorEl?.focus();
  });
</script>

<!--
  Canonical contact form (clone skeleton). EDIT PER SITE:
  - the page title (in +page.server.ts's load → flows to the layout <Seo>),
    <h1>, and subhead copy below
  - the success-message copy
  - the field set (add/remove <Field>s + matching keys in +page.server.ts buildPayload)
  Forwards to the central dashboard ingest via createIngestAction; spam is handled
  by the hidden honeypot + a 2s fill-timing screen, plus optional Cloudflare Turnstile
  (set PUBLIC_TURNSTILE_SITE_KEY to enable — verified centrally by the dashboard).
  Requires FORMS_INGEST_URL + FORMS_INGEST_TOKEN in the deployed site's env (see .env.example).
-->

<div class="max-w-2xl mx-auto px-8 py-16 space-y-8">
  <header class="space-y-2">
    <h1 class="text-3xl font-bold">Contact us</h1>
    <p class="text-secondary">Send us a message and we'll get back to you.</p>
  </header>

  <!-- One-and-done: on success the form unmounts. To allow another submission, keep the form mounted and reset the field state instead. -->
  {#if form?.success}
    <!-- tabindex=-1 so the effect above can move focus here; role=status
         announces it to assistive tech without stealing the reading position
         from someone who is already elsewhere on the page. -->
    <p
      bind:this={confirmationEl}
      id={STATUS_ID}
      role="status"
      tabindex="-1"
      class="scroll-mt-20 border-2 border-green-600 bg-green-50 rounded p-4 text-green-900"
    >
      Thanks — your message is on its way. We'll be in touch soon.
    </p>
  {:else}
    <form
      method="POST"
      action="#{STATUS_ID}"
      class="space-y-4"
      use:enhance={({ cancel }) => {
        // A second submit while one is in flight is dropped, so the message goes out once.
        if (submitting) {
          cancel();
          return;
        }
        submitting = true;
        sendError = "";
        return async ({ result, update }) => {
          try {
            if (result.type === "error") sendError = SEND_ERROR;
            else await update();
          } finally {
            submitting = false;
          }
        };
      }}
    >
      <!-- Anti-bot: per-request timing token + a hidden honeypot. Naive bots
           fill the honeypot; a too-fast fill is caught by the timing screen. -->
      <input type="hidden" name="ts" value={data.formTs} />
      <input
        type="text"
        name="bot-field"
        tabindex="-1"
        autocomplete="off"
        aria-hidden="true"
        class="hidden"
      />

      <Field name="name" label="Name" autocomplete="name" required bind:value={name} />
      <Field
        name="email"
        label="Email"
        type="email"
        autocomplete="email"
        required
        bind:value={email}
      />
      <Field name="phone" label="Phone" type="tel" autocomplete="tel" bind:value={phone} />
      <Field
        name="message"
        label="Message"
        type="textarea"
        maxlength={5000}
        required
        bind:value={message}
      />

      <!-- Optional Cloudflare Turnstile (dark until PUBLIC_TURNSTILE_SITE_KEY is
           set — the component gates itself). Mounted inside the form so the widget
           injects a hidden `cf-turnstile-response` input here, which
           createIngestAction reads and forwards. Verification is central (the
           dashboard holds TURNSTILE_SECRET_KEY; sites carry only the public key). -->
      <TurnstileWidget />

      <PrivacyNotice />

      <!-- Beside the button, where the visitor is: at the top of the form it was
           off screen on a phone. For multi-field summaries see $lib/components/Form.svelte. -->
      {#if error}
        <p
          id={STATUS_ID}
          bind:this={errorEl}
          role="alert"
          tabindex="-1"
          class="scroll-mt-20 border-2 border-red-600 bg-red-50 rounded p-4 text-red-900"
        >
          {error}
        </p>
      {/if}

      <!-- The last click in the flow, and it used to acknowledge the wait by
           DIMMING itself: `disabled:opacity-60` composited the label against a
           faded button at the exact moment someone is waiting on it and
           deciding whether to click again — the least readable state on the
           page, during the only wait it has. The sending state now keeps label
           and background at full strength and says so instead: `aria-busy` so
           the change reaches a screen reader rather than only the accessible
           name silently mutating, and a wait cursor for everyone else.
           `aria-disabled`, not `disabled`: disabling the focused button drops
           keyboard focus to <body>. -->
      <button
        type="submit"
        aria-disabled={submitting ? "true" : undefined}
        aria-busy={submitting}
        class="px-4 py-2 bg-primary text-white rounded bump aria-disabled:cursor-wait"
      >
        {submitting ? "Sending…" : "Send message"}
      </button>
    </form>
  {/if}
</div>
