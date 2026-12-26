<script lang="ts">
  // The WCAG 2.2.2 pause / play button for a background video. Its seat (the
  // corner it sits in) belongs to the caller: a wrapper places it, because
  // placement classes on the button itself lose to the button's own `relative`.
  import Pause from "@lucide/svelte/icons/pause";
  import Play from "@lucide/svelte/icons/play";
  import type { HTMLButtonAttributes } from "svelte/elements";

  interface Props extends HTMLButtonAttributes {
    /** True while the visitor holds the video stopped: the button offers Play. */
    paused: boolean;
    /** Names the clip: "Pause the {label}" / "Play the {label}". */
    label: string;
  }
  let { paused, label, onclick, ...rest }: Props = $props();
</script>

<button
  {...rest}
  type="button"
  aria-label={paused ? `Play the ${label}` : `Pause the ${label}`}
  {onclick}
  class="flex h-11 w-11 items-center justify-center rounded-full bg-black/70 text-white focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black focus-visible:outline-hidden"
>
  {#if paused}
    <Play aria-hidden="true" class="size-5" fill="currentColor" />
  {:else}
    <Pause aria-hidden="true" class="size-5" fill="currentColor" />
  {/if}
</button>
