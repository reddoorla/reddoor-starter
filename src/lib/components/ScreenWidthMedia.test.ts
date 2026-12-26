import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, cleanup } from "@testing-library/svelte";
import { tick } from "svelte";
import ScreenWidthMedia, { VIDEO_REVEAL_HARD_CAP_MS } from "./ScreenWidthMedia.svelte";

class MockPlayer {
  static instances: MockPlayer[] = [];
  handlers = new Map<string, (data?: { method?: string }) => void>();
  destroyed = false;
  resolveQuality!: () => void;
  private qualityPromise: Promise<string>;
  constructor(public el: HTMLIFrameElement) {
    MockPlayer.instances.push(this);
    this.qualityPromise = new Promise((resolve) => {
      this.resolveQuality = () => resolve("1080p");
    });
  }
  on(event: string, callback: (data?: { method?: string }) => void) {
    this.handlers.set(event, callback);
  }
  ready() {
    return Promise.resolve();
  }
  setQuality() {
    return this.qualityPromise;
  }
  destroy() {
    this.destroyed = true;
    return Promise.resolve();
  }
}

function mockMatchMedia(reducedMotion: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query === "(prefers-reduced-motion: reduce)" ? reducedMotion : false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    onchange: null,
    dispatchEvent: () => false,
  }));
}

const props = {
  src: "data:image/gif;base64,R0lGODlhAQABAAAAACw=",
  altText: "poster",
  vimeoId: "76979871",
};

/** Fire the setTimeout defer fallback (no rIC in jsdom), whatever its delay. */
async function advancePastDefer() {
  vi.runOnlyPendingTimers();
  await tick();
}

/** A heartbeat as the component's own player would post it. */
function beat(iframe: HTMLIFrameElement) {
  window.dispatchEvent(
    new MessageEvent("message", {
      origin: "https://player.vimeo.com",
      source: iframe.contentWindow as unknown as MessageEventSource,
      data: JSON.stringify({ event: "playProgress" }),
    }),
  );
}

beforeEach(() => {
  MockPlayer.instances = [];
  mockMatchMedia(false);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  delete window.Vimeo;
});

describe("ScreenWidthMedia video deferral", () => {
  it("paints the poster immediately and defers the iframe until idle", async () => {
    const { container } = render(ScreenWidthMedia, props);
    expect(container.querySelector("img")).toBeTruthy();
    expect(container.querySelector("iframe")).toBeNull();

    await advancePastDefer();
    const iframe = container.querySelector("iframe")!;
    expect(iframe).toBeTruthy();
    expect(iframe.getAttribute("src")).toContain("player.vimeo.com/video/76979871");
  });

  // Asserted here rather than on the a11y fixtures page: the iframe only
  // renders with a live player.vimeo.com src (+ SDK script), so the fixture
  // route can't exercise it without network.
  it("hides the decorative background iframe from keyboard and AT users", async () => {
    const { container } = render(ScreenWidthMedia, props);
    await advancePastDefer();
    const iframe = container.querySelector("iframe")!;
    expect(iframe.getAttribute("tabindex")).toBe("-1");
    expect(iframe.getAttribute("aria-hidden")).toBe("true");
  });

  it("prefers requestIdleCallback and cancels it on destroy", () => {
    const ric = vi.fn(() => 42);
    const cancel = vi.fn();
    Object.defineProperty(window, "requestIdleCallback", {
      value: ric,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(window, "cancelIdleCallback", {
      value: cancel,
      configurable: true,
      writable: true,
    });
    try {
      const { unmount } = render(ScreenWidthMedia, props);
      expect(ric).toHaveBeenCalledWith(expect.any(Function), {
        timeout: expect.any(Number),
      });
      unmount();
      expect(cancel).toHaveBeenCalledWith(42);
    } finally {
      // @ts-expect-error — removing the test shim
      delete window.requestIdleCallback;
      // @ts-expect-error — removing the test shim
      delete window.cancelIdleCallback;
    }
  });

  it("cancels the setTimeout fallback on destroy", () => {
    const { unmount } = render(ScreenWidthMedia, props);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("renders the poster only — no iframe, ever — under prefers-reduced-motion", async () => {
    mockMatchMedia(true);
    const { container } = render(ScreenWidthMedia, props);
    vi.advanceTimersByTime(10000);
    await tick();
    expect(container.querySelector("iframe")).toBeNull();
    expect(container.querySelector("img")).toBeTruthy();
  });

  it("does not defer anything when there is no vimeoId", () => {
    render(ScreenWidthMedia, { ...props, vimeoId: "" });
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("ScreenWidthMedia quality reveal", () => {
  beforeEach(() => {
    window.Vimeo = { Player: MockPlayer };
  });

  /** Render and advance until the iframe exists and the player is created. */
  async function renderWithPlayer() {
    const utils = render(ScreenWidthMedia, props);
    await advancePastDefer();
    const iframe = utils.container.querySelector("iframe")!;
    expect(MockPlayer.instances).toHaveLength(1);
    return { ...utils, iframe, player: MockPlayer.instances[0] };
  }

  it("keeps the iframe transparent until 1080p has buffered, then reveals", async () => {
    const { iframe, player } = await renderWithPlayer();
    beat(iframe);
    await tick();
    expect(iframe.className).toContain("opacity-0");

    player.resolveQuality();
    await Promise.resolve(); // flush the setQuality .then()
    await tick();
    expect(iframe.className).toContain("opacity-0"); // accepted but not buffered

    player.handlers.get("bufferend")!();
    await tick();
    expect(iframe.className).not.toContain("opacity-0");
  });

  it("soft cap: reveals once the quality change is accepted, ahead of the hard cap", async () => {
    const { iframe, player } = await renderWithPlayer();
    beat(iframe);
    player.resolveQuality();
    await Promise.resolve();
    await tick();

    // Short of the hard cap: only the soft cap can have revealed it.
    vi.advanceTimersByTime(VIDEO_REVEAL_HARD_CAP_MS - 1);
    await tick();
    expect(iframe.className).not.toContain("opacity-0");
  });

  it("hard cap: reveals even if setQuality never settles", async () => {
    const { iframe } = await renderWithPlayer();
    beat(iframe);
    // Still hidden just short of the exported cap, and shown at it: that is
    // what proves VIDEO_REVEAL_HARD_CAP_MS is the delay the hard cap uses.
    await vi.advanceTimersByTimeAsync(VIDEO_REVEAL_HARD_CAP_MS - 1);
    await tick();
    expect(iframe.className).toContain("opacity-0");
    await vi.advanceTimersByTimeAsync(1);
    await tick();
    expect(iframe.className).not.toContain("opacity-0");
  });

  // The caps used to reveal an embed that never played: a blocked player's
  // empty box over the poster, or a moving video with no way to stop it.
  it("keeps the poster, and offers no control, while its player has sent no heartbeat", async () => {
    const { container, iframe, player } = await renderWithPlayer();
    player.resolveQuality();
    await vi.advanceTimersByTimeAsync(VIDEO_REVEAL_HARD_CAP_MS * 2);
    await tick();
    expect(iframe.className).toContain("opacity-0");
    expect(container.querySelector("[data-screen-media-toggle]")).toBeNull();

    beat(iframe);
    await tick();
    expect(iframe.className).not.toContain("opacity-0");
    expect(container.querySelector("[data-screen-media-toggle]")).toBeTruthy();
  });

  it.each(["play", "pause"])(
    "keeps the video when only a %s command is refused",
    async (method) => {
      const { container } = render(ScreenWidthMedia, props);
      await advancePastDefer();
      container.querySelector("iframe")!.dispatchEvent(new Event("load"));
      await vi.waitFor(() => expect(MockPlayer.instances).toHaveLength(1));
      MockPlayer.instances[0].handlers.get("error")!({ method });
      await tick();
      expect(container.querySelector("iframe")).not.toBeNull();
    },
  );

  it("falls back to the poster and destroys the player on error", async () => {
    const { container, iframe, player } = await renderWithPlayer();
    beat(iframe);
    await vi.advanceTimersByTimeAsync(VIDEO_REVEAL_HARD_CAP_MS);
    expect(container.querySelector("[data-screen-media-toggle]")).toBeTruthy();
    player.handlers.get("error")!({});
    await tick();
    expect(container.querySelector("iframe")).toBeNull();
    expect(container.querySelector("[data-screen-media-toggle]")).toBeNull();
    expect(container.querySelector("img")).toBeTruthy();
    expect(player.destroyed).toBe(true);
  });

  it("destroys the player and clears all timers on unmount", async () => {
    const { unmount, player } = await renderWithPlayer();
    unmount();
    expect(player.destroyed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});

// WCAG 2.2.2 (#174): the embed loops, so the control is offered once the
// video's own player has proved it moves.
describe("ScreenWidthMedia pause control", () => {
  const toggle = (c: HTMLElement) =>
    c.querySelector<HTMLButtonElement>("[data-screen-media-toggle]");

  /** Past the defer, moving, and past the cap: a video on screen. */
  async function showing(iframe: HTMLIFrameElement) {
    beat(iframe);
    await vi.advanceTimersByTimeAsync(VIDEO_REVEAL_HARD_CAP_MS);
    await tick();
  }

  it("offers one with the video, not while it is still hidden", async () => {
    const { container, getByRole } = render(ScreenWidthMedia, props);
    await advancePastDefer();
    const iframe = container.querySelector("iframe")!;
    beat(iframe);
    await tick();
    expect(iframe.className).toContain("opacity-0");
    expect(toggle(container)).toBeNull();

    await showing(iframe);
    expect(iframe.className).not.toContain("opacity-0");
    // By role, so a control hidden from a screen reader fails; and in tab order.
    expect(getByRole("button", { name: "Pause the background video" }).tabIndex).toBe(0);
  });

  it("pauses on press: posts `pause` AND hides a revealed video", async () => {
    window.Vimeo = { Player: MockPlayer };
    const { container } = render(ScreenWidthMedia, props);
    await advancePastDefer();
    const iframe = container.querySelector("iframe")!;
    // Revealed the real way: 1080p accepted, then buffered.
    const player = MockPlayer.instances[0]!;
    player.resolveQuality();
    await Promise.resolve();
    await tick();
    player.handlers.get("bufferend")!();
    beat(iframe);
    await tick();
    expect(iframe.className).not.toContain("opacity-0");

    const posted: string[] = [];
    Object.defineProperty(iframe, "contentWindow", {
      configurable: true,
      value: { postMessage: (data: string) => posted.push(data) },
    });
    const button = toggle(container)!;
    expect(button.getAttribute("aria-label")).toBe("Pause the background video");
    button.click();
    await tick();
    expect(posted.map((p) => JSON.parse(p).method)).toContain("pause");
    expect(iframe.className).toContain("opacity-0");
    expect(toggle(container)!.getAttribute("aria-label")).toBe("Play the background video");
  });

  it("Play after Pause posts `play` and shows the video again", async () => {
    window.Vimeo = { Player: MockPlayer };
    const { container } = render(ScreenWidthMedia, props);
    await advancePastDefer();
    const iframe = container.querySelector("iframe")!;
    const player = MockPlayer.instances[0]!;
    player.resolveQuality();
    await Promise.resolve();
    await tick();
    player.handlers.get("bufferend")!();
    beat(iframe);
    await tick();

    const posted: string[] = [];
    Object.defineProperty(iframe, "contentWindow", {
      configurable: true,
      value: { postMessage: (data: string) => posted.push(data) },
    });
    toggle(container)!.click(); // Pause
    await tick();
    toggle(container)!.click(); // Play
    await tick();
    expect(posted.map((p) => JSON.parse(p).method)).toContain("play");
    expect(iframe.className).not.toContain("opacity-0");
  });

  it("a heartbeat that arrives after Pause does not reveal the video", async () => {
    window.Vimeo = { Player: MockPlayer };
    const { container } = render(ScreenWidthMedia, props);
    await advancePastDefer();
    const iframe = container.querySelector("iframe")!;
    const player = MockPlayer.instances[0]!;
    player.resolveQuality();
    await Promise.resolve();
    await tick();
    player.handlers.get("bufferend")!();
    beat(iframe);
    await tick();
    toggle(container)!.click(); // Pause
    await tick();

    beat(iframe);
    await tick();
    expect(iframe.className).toContain("opacity-0");
  });

  it("names the clip in the control's label when given one", async () => {
    const { container } = render(ScreenWidthMedia, { ...props, label: "hero reel" });
    await advancePastDefer();
    await showing(container.querySelector("iframe")!);
    expect(toggle(container)!.getAttribute("aria-label")).toBe("Pause the hero reel");
  });

  // A backdrop is `fixed -z-10`, under the page: a control inside it would be
  // painted beneath whatever covers it and never take a click.
  it("seats a backdrop's control outside the backdrop", async () => {
    const { container } = render(ScreenWidthMedia, { ...props, backdrop: true });
    await advancePastDefer();
    await showing(container.querySelector("iframe")!);
    const seat = toggle(container)!.parentElement!;
    expect(seat.closest("section")).toBeNull();
  });
});
