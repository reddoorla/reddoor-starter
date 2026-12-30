<script lang="ts">
  import { closeMenu, redraw, say } from "./app.svelte.ts";
  import { SLOW } from "./load.svelte.ts";
  import { endSession } from "./session.svelte.ts";

  // The site's own page, as its preview draws it. Rules 4 to 8 of docs/tasks/17-page-in-frame.md.
  // Rule 7 and the sandbox: see `hold`.
  let { src, title }: { src: string; title: string } = $props();
  // The Navigation API, where the browser has it. The compiler's library may not describe it.
  interface NavigateEvent extends Event {
    readonly hashChange: boolean;
    readonly destination: { readonly sameDocument: boolean };
  }
  interface NavigationLike {
    addEventListener(type: "navigate", listener: (event: NavigateEvent) => void): void;
  }
  const LOADING = "Loading the page…";
  // Phase 2, when the panel can edit: "The preview couldn't load. You can still edit in the panel."
  const FAILED = "The preview couldn't load. Its blocks and fields are still in the outline.";

  let tries = $state(0);
  let now = $state<"loading" | "shown" | "failed">("loading");
  let slow = $state(false);

  $effect(() => {
    void tries;
    const timer = setTimeout(() => {
      if (now !== "loading") return;
      slow = true;
      say(LOADING);
    }, SLOW);
    return () => clearTimeout(timer);
  });

  /** The status of what the frame now holds. The browser's own page for an error cannot be read. */
  function statusOf(page: Window): number {
    const [entry] = page.performance.getEntriesByType(
      "navigation",
    ) as Partial<PerformanceNavigationTiming>[];
    // Safari does not tell it. What the gate refuses with is never HTML.
    return entry?.responseStatus || (page.document.contentType === "text/html" ? 200 : 0);
  }

  function onload(event: Event): void {
    let status = 0;
    try {
      const page = (event.currentTarget as HTMLIFrameElement).contentWindow as Window;
      status = statusOf(page);
      if (status === 200) hold(page);
    } catch {
      // It is of another origin, so it is not the preview.
      status = 0;
    }
    if (status === 401) return endSession();
    now = status === 200 ? "shown" : "failed";
    if (now === "failed") say(FAILED);
    else if (slow) say(title);
    slow = false;
    // The button that was pressed may be gone.
    void redraw();
  }

  /** What the app does to the page in its frame, until the bridge takes the clicks. */
  function hold(page: Window): void {
    // A move of the frame to a hash, or to another document, is cancelled. Where the browser has
    // no Navigation API, what a page does to its own frame is held at its load alone.
    const held = (event: NavigateEvent): void => {
      if (event.cancelable && (event.hashChange || !event.destination.sameDocument)) {
        event.preventDefault();
      }
    };
    // Before any listener of the site's. A menu made of links still opens: they only lead nowhere.
    const stay = (event: MouseEvent): void => {
      // With the middle button or a key held the browser itself opens a tab, sandbox or not, also
      // for a link in a closed shadow root, which the path does not name.
      const { button, altKey, ctrlKey, metaKey, shiftKey } = event;
      const aside = button === 1 || altKey || ctrlKey || metaKey || shiftKey;
      const names = event.composedPath().map((one) => (one as Element).localName);
      if (aside || names.includes("a") || names.includes("area")) event.preventDefault();
    };
    // Also on each frame in the page, and in those: one with an `srcdoc`, for the policy stops the
    // others, has the same history and links of its own.
    const reach = (one: Window): void => {
      try {
        (one as { navigation?: NavigationLike }).navigation?.addEventListener("navigate", held);
        one.addEventListener("click", stay, true);
        one.addEventListener("auxclick", stay, true);
        for (let at = 0; at < one.length; at += 1) reach(one[at] as Window);
      } catch {
        // It is of another origin.
      }
    };
    reach(page);
    page.addEventListener(
      "submit",
      (event) => {
        event.preventDefault();
        // The site's own script may be what sends it.
        event.stopImmediatePropagation();
      },
      true,
    );
    // The browser closes the menu for a click in this document alone.
    page.addEventListener("pointerdown", closeMenu, true);
    try {
      const { style } = page.document.documentElement;
      style.scrollbarWidth = "thin";
      style.scrollbarColor = "#6e6f72 transparent";
    } catch {
      // A name in the page can stand in for the element. The page keeps its own scrollbar.
    }
  }

  /** While it is slow the words and the button stay, so the focus does too. */
  function reload(): void {
    tries += 1;
    now = "loading";
    void redraw();
  }
</script>

{#if now === "failed"}
  <div class="note">
    <p>{FAILED}</p>
    <button onclick={reload}>Reload preview</button>
  </div>
{:else}
  {#if slow}
    <!-- A connection that drops may tell nobody. Asking again is the person's to do, never a timer's. -->
    <div class="wait">
      <p>{LOADING}</p>
      <button onclick={reload}>Reload preview</button>
    </div>
  {/if}
  <!-- Until it has loaded nothing in it answers: a link would still lead away. -->
  {#key tries}
    <!--
      No barrier to a script that runs, for it is of this origin; one to HTML that needs no script.
      Nothing may open a window, start a download, send a form or move the editor's own page.
    -->
    <iframe
      sandbox="allow-same-origin allow-scripts"
      {src}
      {title}
      {onload}
      inert={now === "loading"}
    ></iframe>
  {/key}
{/if}
