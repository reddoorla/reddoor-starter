<script lang="ts">
  // Full-bleed background-video banner. A static poster sits underneath; the
  // muted/looping Vimeo iframe is layered on top and only revealed while
  // playback is actually progressing. The gate, the playback heartbeat and the
  // pause control live in $lib/utils/vimeoBackground.svelte (shared with
  // ScreenWidthMedia).
  //
  // WCAG 2.2.2: the embed loops, so it carries a pause control. It appears only
  // once the video has proved it moves, so reduced motion and a blocked player
  // render none.
  import Img from "$lib/components/Img.svelte";
  import VideoToggle from "$lib/components/VideoToggle.svelte";
  import { backgroundEmbedSrc, VimeoBackground } from "$lib/utils/vimeoBackground.svelte";

  interface Props {
    vimeoId: string;
    poster: unknown; // ?as=run import
    alt: string;
    /** Names the clip: "Pause the {label}" / "Play the {label}". */
    label?: string;
  }
  let { vimeoId, poster, alt, label = "background video" }: Props = $props();

  const video = new VimeoBackground();
  const src = $derived(backgroundEmbedSrc(vimeoId));

  let sectionEl: HTMLElement | undefined = $state();
  let iframeEl: HTMLIFrameElement | undefined = $state();

  // Two effects, each owning one teardown: the gate watches the banner's box,
  // and the heartbeat can only start once the iframe it listens for exists.
  $effect(() => {
    const el = sectionEl;
    if (!el) return;
    return video.gate(el);
  });

  $effect(() => {
    const el = iframeEl;
    if (!el) return;
    return video.watch(el);
  });
</script>

<section bind:this={sectionEl} class="w-screen aspect-video relative overflow-hidden bg-black">
  <!-- Poster (fallback: pre-play, reduced-motion, iOS suspension) -->
  <Img
    src={poster}
    {alt}
    class="absolute inset-0 h-full w-full object-cover"
    loading="eager"
    fetchpriority="high"
  />

  {#if video.mounted}
    <!-- The 16:9 iframe fills the now-16:9 frame exactly, so the video keeps
         its native aspect ratio with no cropping on any breakpoint. -->
    <div
      class="absolute inset-0 h-full w-full transition-opacity duration-700 {video.visible
        ? 'opacity-100'
        : 'opacity-0'}"
    >
      <iframe
        bind:this={iframeEl}
        title={alt}
        {src}
        class="w-full h-full border-0"
        allow="autoplay; fullscreen; picture-in-picture"
        tabindex="-1"
        aria-hidden="true"
      ></iframe>
    </div>
  {/if}

  <!-- The control's seat: bottom-right, over the video, and never
       `aria-hidden`. -->
  <div data-vimeo-banner-controls class="absolute right-5 bottom-5 z-10 flex">
    {#if video.controllable}
      <VideoToggle
        data-vimeo-banner-toggle=""
        paused={video.paused}
        {label}
        onclick={() => video.toggle()}
      />
    {/if}
  </div>
</section>
