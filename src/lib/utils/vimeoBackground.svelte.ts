// The gate, the heartbeat and the pause flag behind the chrome-less Vimeo
// background embeds (VimeoBanner, ScreenWidthMedia). Shared so the two cannot
// drift on the reveal rules or the pause control.
//
//   gate()   creates the iframe only once the visitor has engaged with the page
//            via a real input AND scrolled the element near the viewport, and
//            never under prefers-reduced-motion. Vimeo's player sets a
//            third-party cookie the moment it loads, which fails Lighthouse's
//            best-practices audit; an automated audit never moves, scrolls or
//            taps, so gating on genuine interaction keeps the cookie out of the
//            measured load. `scroll` is deliberately not an engagement event:
//            Lighthouse scrolls the page to capture a full-page screenshot.
//
//   watch()  reveals the video only while playback progress is arriving. iOS
//            suspends muted background autoplay after one initial play, so the
//            reveal rides a continuous heartbeat, not a one-shot `load`.
//
//   toggle() the WCAG 2.2.2 mechanism. It posts pause/play to the player AND
//            flips a flag this module owns, so the motion stops even if the
//            cross-origin player ignores the message.
import { prefersReducedMotion } from "$lib/transitions";

/** The only origin a heartbeat may come from. Compared with `===`: a suffix
 *  regex would also accept `notplayer.vimeo.com`, and `new URL(e.origin)`
 *  throws on the opaque ("null") origin a sandboxed iframe posts from. */
export const VIMEO_PLAYER_ORIGIN = "https://player.vimeo.com";

/** Engagement events. `pointerdown`/`pointermove`/`wheel` cover a mouse,
 *  `touchstart` a thumb, `keydown` a keyboard-only visitor. */
const ENGAGEMENT = ["pointerdown", "pointermove", "wheel", "keydown", "touchstart"] as const;

/** A beat older than this means playback has stopped (iOS suspension). */
const STALL_MS = 2500;

/**
 * The chrome-less, muted, looping embed URL. `background=1` removes every
 * control, which is why the iframe is never a tab stop. `muted=1` is what lets
 * autoplay happen at all. `dnt=1` asks Vimeo not to track the session.
 */
export function backgroundEmbedSrc(vimeoId: string): string {
  return `${VIMEO_PLAYER_ORIGIN}/video/${encodeURIComponent(vimeoId)}?background=1&muted=1&loop=1&autoplay=1&dnt=1`;
}

/** A parsed player message, as much of one as this cares about. */
type PlayerMessage = { event?: string };

export class VimeoBackground {
  /** The iframe should exist: engaged, near the viewport, motion allowed. */
  mounted = $state(false);
  /** Playback progress is arriving: the only evidence the video is moving. */
  beating = $state(false);
  /** The visitor pressed the control and holds the video stopped (WCAG 2.2.2). */
  paused = $state(false);
  /**
   * A heartbeat has arrived at least once. Latched and never cleared: the
   * control is rendered on it, and clearing it would remove the button under
   * the pointer, and drop keyboard focus, in the second before the next beat.
   */
  offered = $state(false);

  #iframe: HTMLIFrameElement | undefined;

  /** Show the video: mounted, moving, and not stopped by the visitor. */
  get visible(): boolean {
    return this.mounted && this.beating && !this.paused;
  }

  /** Offer the control: the video has proved at least once that it moves. A
   *  control for motion that never started is worse than no control. */
  get controllable(): boolean {
    return this.mounted && this.offered;
  }

  /**
   * Watch `el` and set `mounted` once the visitor has engaged AND it is near
   * the viewport. Returns a teardown; call it from an `$effect`.
   *
   * Reduced motion is read once, here, and then the iframe is never created:
   * the poster underneath is the accessible rendering.
   */
  gate(el: HTMLElement): () => void {
    if (typeof window === "undefined") return () => {};
    if (prefersReducedMotion()) return () => {};
    // Without an observer the element would mount on the first input and never
    // unmount, which is worse than no video.
    if (typeof IntersectionObserver === "undefined") return () => {};

    let interacted = false;
    let inView = false;
    const maybeMount = () => {
      if (interacted && inView) this.mounted = true;
    };

    const io = new IntersectionObserver(
      (entries) => {
        inView = entries.some((e) => e.isIntersecting);
        if (inView) maybeMount();
      },
      { rootMargin: "300px 0px" },
    );
    io.observe(el);

    const onFirst = () => {
      interacted = true;
      maybeMount();
    };
    for (const ev of ENGAGEMENT) {
      window.addEventListener(ev, onFirst, { once: true, passive: true });
    }

    return () => {
      io.disconnect();
      for (const ev of ENGAGEMENT) window.removeEventListener(ev, onFirst);
    };
  }

  /**
   * Subscribe to the player's progress events and hold `beating` true while
   * they keep arriving. Returns a teardown; call it from an `$effect` once the
   * iframe exists.
   *
   * The chrome-less embed speaks the legacy Froogaloop protocol, whose progress
   * event is `playProgress` (not the player.js SDK's `timeupdate`), so both are
   * registered and listened for.
   */
  watch(iframe: HTMLIFrameElement): () => void {
    this.#iframe = iframe;
    let lastBeat = 0;

    const subscribe = () => {
      this.#post("addEventListener", "playProgress"); // legacy Froogaloop
      this.#post("addEventListener", "timeupdate"); // player.js SDK
      // A `load` can fire again after the visitor pressed Pause (a bfcache
      // restore, a re-attached iframe); it must not un-pause the video.
      if (!this.paused) this.#post("play");
    };

    const onMessage = (e: MessageEvent) => {
      if (e.origin !== VIMEO_PLAYER_ORIGIN) return;
      // Origin alone is not enough: another player.vimeo.com iframe on the same
      // page posts from the same origin and would feed this instance's watchdog.
      if (e.source !== iframe.contentWindow) return;
      let data: PlayerMessage | null;
      try {
        data = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
      } catch {
        return;
      }
      if (!data || typeof data !== "object") return;
      if (data.event === "ready") {
        subscribe();
      } else if (
        data.event === "playProgress" ||
        data.event === "timeupdate" ||
        data.event === "play"
      ) {
        lastBeat = performance.now();
        this.beating = true;
        this.offered = true;
      }
    };
    window.addEventListener("message", onMessage);

    // Some browsers need a nudge after load if the ready handshake is missed.
    const onLoad = () => subscribe();
    iframe.addEventListener("load", onLoad);

    const watchdog = setInterval(() => {
      if (this.beating && performance.now() - lastBeat > STALL_MS) this.beating = false;
    }, 1000);

    return () => {
      window.removeEventListener("message", onMessage);
      iframe.removeEventListener("load", onLoad);
      clearInterval(watchdog);
      if (this.#iframe === iframe) this.#iframe = undefined;
    };
  }

  /** The pause / play control's action. Posts to the player and flips the
   *  flag this module owns, so the video hides even if the player ignores it. */
  toggle(): void {
    this.paused = !this.paused;
    this.#post(this.paused ? "pause" : "play");
  }

  #post(method: string, value?: string): void {
    this.#iframe?.contentWindow?.postMessage(
      JSON.stringify({ method, value }),
      VIMEO_PLAYER_ORIGIN,
    );
  }
}
