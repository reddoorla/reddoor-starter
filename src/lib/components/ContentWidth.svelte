<script lang="ts">
  import { animateIn } from "$lib/actions/animateIn";
  import { viewport } from "$stores/viewport.svelte";
  import { onMount } from "svelte";

  let {
    /** When true, reveals the content block on scroll into view via `use:animateIn`. Viewport-triggered only. */
    animateInOnScroll = false,
    class: passedClasses = "",
    style: passedStyle = "",
    children = undefined,
    edgeFadeColor = "",
  } = $props();

  onMount(() => viewport.subscribe());

  // Width constants mirror the inline classes below; change them here if the
  // content max-width changes so the edge fade math stays in sync.
  // The 1220px cap has no part in it: 92% of the window passes 1220px only above
  // 1326px, and by then `xl:` (1280px) has lifted the cap to 1440px.
  const CONTAINER_MAX_XL = 1440;
  const WIDTH_RATIO = 0.92;

  // Note: keep these as literal strings — Tailwind's JIT doesn't scan template
  // literals with interpolations. If the numbers below change, update the
  // constants above so the edge-fade math stays in sync.
  const baseClasses = "max-w-[1220px] xl:max-w-[1440px] xl:mx-auto mx-[4%] w-[92%]";
  const defaultLayouts = "flex flex-col items-center justify-center relative";

  const edgeWidthPx = $derived(
    (viewport.width - Math.min(CONTAINER_MAX_XL, viewport.width * WIDTH_RATIO)) / 2,
  );
</script>

{#snippet content()}
  {#if animateInOnScroll}
    <div use:animateIn class="{baseClasses} {passedClasses || defaultLayouts}" style={passedStyle}>
      {@render children?.()}
    </div>
  {:else}
    <div class="{baseClasses} {passedClasses || defaultLayouts}" style={passedStyle}>
      {@render children?.()}
    </div>
  {/if}
{/snippet}

{#if edgeFadeColor}
  <div class="w-screen relative">
    <div
      class="absolute h-full top-0 right-0 z-20"
      style="background: linear-gradient(90deg, rgba(0, 0, 0, 0) 0%, {edgeFadeColor} 100%);width:{edgeWidthPx}px;"
    ></div>
    <div
      class="absolute h-full top-0 left-0 z-20"
      style="background: linear-gradient(270deg, rgba(0, 0, 0, 0) 0%, {edgeFadeColor} 100%);width:{edgeWidthPx}px;"
    ></div>
    <div class="w-screen relative">
      {@render content()}
    </div>
  </div>
{:else}
  {@render content()}
{/if}
