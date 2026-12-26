<script lang="ts" module>
  export const VIDEO_REVEAL_HARD_CAP_MS = 6000; // the poster's longest wait for the video
</script>

<script lang="ts">
  import { PrismicImage } from "@prismicio/svelte";
  import { cappedWidths } from "@reddoorla/maintenance/images";
  import Img from "@zerodevx/svelte-img";
  import { onMount } from "svelte";
  import VideoToggle from "$lib/components/VideoToggle.svelte";
  import { backgroundEmbedSrc, VimeoBackground } from "$lib/utils/vimeoBackground.svelte";
  import { viewport } from "$stores/viewport.svelte";

  // The player.js SDK type lives on window (src/global.d.ts) — derive the
  // instance type from there so this file has no ambient type references
  // (which ESLint's no-undef can't resolve in .svelte files).
  type Player = InstanceType<NonNullable<(typeof window)["Vimeo"]>["Player"]>;

  // `label` names the clip for the pause control: "Pause the {label}".
  let {
    src = "",
    field = undefined,
    altText = "background image",
    vimeoId = "",
    label = "background video",
    darken = false,
    backdrop = false,
    percentHeight = 80,
    class: passedClasses = "",
    children = undefined,
  } = $props();

  let videoError: boolean = $state(false);
  // Empty until the browser goes idle — the iframe doesn't exist before then.
  let videoSrc: string = $state("");
  // Keeps the iframe transparent (poster showing through) until the player has
  // ramped past its grainy low-bitrate startup rendition.
  let videoReady: boolean = $state(false);
  let iframeElement: HTMLIFrameElement | undefined = $state();

  // WCAG 2.2.2 (#174): the embed loops, so it needs a pause control. The
  // controller supplies it: `watch` latches `offered` on the first real
  // heartbeat, and `toggle` posts pause/play AND holds the iframe hidden. The
  // SDK below owns the quality reveal, but its caps are only timers, so the
  // video shows on both: a player that never beat stays under the poster, and
  // no video is ever on screen without its button.
  const video = new VimeoBackground();
  $effect(() => {
    const el = iframeElement;
    if (!el) return;
    return video.watch(el);
  });
  const playable = $derived(!videoError && videoReady && video.offered);

  const coverStyle = $derived(
    ((viewport.height * percentHeight) / 100) * 16 > viewport.width * 9
      ? `height: ${percentHeight}lvh; min-width: 100%`
      : `width: 100vw; min-height: ${percentHeight}lvh`,
  );

  onMount(() => viewport.subscribe());

  // Defer the heavy Vimeo iframe until the browser is idle so the poster and
  // page content paint first instead of competing with the video stream for
  // bandwidth. Autoplay still starts a beat later — imperceptible on fast
  // connections. Under prefers-reduced-motion the video is never created at
  // all: the poster is the rendering for that visitor, and everyone else gets
  // the pause control above. Both defer paths are cancelled on destroy so a
  // late idle period can't touch state after unmount.
  onMount(() => {
    if (!vimeoId) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      return;
    }
    const load = () => {
      videoSrc = backgroundEmbedSrc(vimeoId);
    };
    if ("requestIdleCallback" in window) {
      const idleId = window.requestIdleCallback(load, { timeout: 2000 });
      return () => window.cancelIdleCallback(idleId);
    }
    // Safari has no requestIdleCallback; approximate with a short delay.
    const timeoutId = setTimeout(load, 1200);
    return () => clearTimeout(timeoutId);
  });

  // Runs once the deferred iframe exists. Background embeds start at a grainy
  // low-bitrate rendition and ramp up, so the iframe stays transparent until a
  // 1080p request has buffered (`bufferend`), with a 1.2s soft cap after
  // setQuality is accepted and a 6s hard cap so the poster never sticks. The
  // player.js SDK is loaded on demand and shared across instances; teardown
  // clears every timer, drops script listeners, and destroys the Player so SPA
  // navigation doesn't leak SDK instances. Player errors fall back to the
  // poster by removing the iframe entirely.
  $effect(() => {
    const el = iframeElement;
    if (!el) return;

    let disposed = false;
    let player: Player | undefined;
    const timers: ReturnType<typeof setTimeout>[] = [];

    const reveal = () => {
      videoReady = true;
    };
    const hardCap = setTimeout(reveal, VIDEO_REVEAL_HARD_CAP_MS);
    timers.push(hardCap);

    const initPlayer = () => {
      if (disposed || !window.Vimeo?.Player) return;
      try {
        player = new window.Vimeo.Player(el);
      } catch {
        return; // SDK init failed — the hard cap still reveals
      }
      player.on("error", () => {
        videoError = true;
      });
      player.ready().catch(() => {
        videoError = true;
      });
      player
        .setQuality("1080p")
        .then(() => {
          // The quality change was accepted after teardown began — don't
          // start a timer nothing will ever clear.
          if (disposed) return;
          const onReady = () => {
            clearTimeout(hardCap);
            reveal();
          };
          player?.on("bufferend", onReady);
          timers.push(setTimeout(onReady, 1200));
        })
        .catch(() => {
          /* some background embeds refuse setQuality — the hard cap still reveals */
        });
    };

    let scriptEl: Element | undefined;
    if (window.Vimeo?.Player) {
      initPlayer();
    } else {
      const existing = document.querySelector(
        'script[src="https://player.vimeo.com/api/player.js"]',
      );
      if (existing) {
        scriptEl = existing;
      } else {
        const script = document.createElement("script");
        script.src = "https://player.vimeo.com/api/player.js";
        document.head.appendChild(script);
        scriptEl = script;
      }
      scriptEl.addEventListener("load", initPlayer);
    }

    return () => {
      disposed = true;
      for (const timer of timers) clearTimeout(timer);
      scriptEl?.removeEventListener("load", initPlayer);
      player?.destroy().catch(() => {});
    };
  });
</script>

<section
  class="w-screen overflow-clip {backdrop ? 'fixed -z-10 top-0 left-0' : 'relative'}"
  style="height: {percentHeight}lvh"
>
  <div
    class="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 aspect-video"
    style={coverStyle}
  >
    {#if !field && typeof src === "string" && src}
      <img
        {src}
        alt={altText}
        class="absolute bottom-0 left-0 h-full w-full object-cover {passedClasses} -z-10"
      />
    {:else if src}
      <Img
        {src}
        alt={altText}
        class="absolute bottom-0 left-0 h-full w-full object-cover {passedClasses} -z-10"
      />
    {:else if field}
      <!-- Full-bleed backdrop: genuinely 100vw, and usually the LCP element, so
           it stays eager and gets fetch priority. -->
      <PrismicImage
        {field}
        widths={cappedWidths(field)}
        sizes="100vw"
        fetchpriority="high"
        class="absolute h-full w-full object-cover -z-10 {passedClasses}"
      />
    {/if}

    {#if vimeoId && videoSrc && !videoError}
      <!-- Decorative background player: tabindex="-1" + aria-hidden keep
           keyboard/AT users from landing inside a -z-10 iframe they can't
           even see (the chrome-less ?background=1 embed has no controls). -->
      <iframe
        bind:this={iframeElement}
        title="background video"
        src={videoSrc}
        class="aspect-video absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 contrast-[1.15] -z-10 border-0 transition-opacity duration-700 {playable &&
        !video.paused
          ? 'opacity-100'
          : 'opacity-0'}"
        style="width: max(100%, 1000px)"
        allow="autoplay; fullscreen"
        tabindex="-1"
        aria-hidden="true"
      ></iframe>
    {/if}

    {#if darken}
      <div
        class="bg-darken-gradient pointer-events-none absolute w-full h-full top-0 left-0 -z-10"
      ></div>
    {/if}
  </div>
  {@render children?.()}
  {#if !backdrop}{@render control("absolute")}{/if}
</section>
<!-- A backdrop is `fixed -z-10`, under the page, so its control cannot sit
     inside it and still take a click: it is seated beside it instead. -->
{#if backdrop}{@render control("fixed")}{/if}

{#snippet control(position: "absolute" | "fixed")}
  {#if vimeoId}
    <!-- A backdrop shorter than the window ends above the window's bottom edge,
         and its control stays on it. -->
    <div
      data-screen-media-controls
      class="{position} right-5 bottom-5 z-10 flex"
      style:bottom={backdrop ? `max(1.25rem, 100% - ${percentHeight}lvh + 1.25rem)` : undefined}
    >
      {#if playable}
        <VideoToggle
          data-screen-media-toggle=""
          paused={video.paused}
          {label}
          onclick={() => video.toggle()}
        />
      {/if}
    </div>
  {/if}
{/snippet}

<style>
  .bg-darken-gradient {
    background:
      linear-gradient(0deg, rgba(0, 38, 62, 0.5) 0%, rgba(0, 38, 62, 0.5) 100%),
      linear-gradient(180deg, rgba(0, 38, 62, 0.75) -3.96%, rgba(0, 38, 62, 0) 49.92%);
  }
</style>
