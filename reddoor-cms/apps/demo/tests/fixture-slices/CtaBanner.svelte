<!-- The starter's CtaBanner slice, less its looks. Its Select is looked up in a list. -->
<script lang="ts">
  import { isFilled, type LinkField, type RichTextField } from "@prismicio/client";
  import { PrismicLink, PrismicRichText } from "@prismicio/svelte";

  interface Props {
    slice: {
      primary: {
        heading: RichTextField;
        buttonLabel: string | null;
        buttonLink: LinkField;
        background: string | null;
      };
    };
  }
  let { slice }: Props = $props();
  const GROUNDS: Record<string, string> = {
    light: "bg-white text-primary",
    dark: "bg-primary text-white",
    white: "bg-white text-dark",
  };
</script>

<section
  data-slice-type="cta_banner"
  class="px-6 py-16 {GROUNDS[slice.primary.background ?? 'light'] ?? GROUNDS.light}"
>
  {#if isFilled.richText(slice.primary.heading)}
    <PrismicRichText field={slice.primary.heading} />
  {/if}
  {#if isFilled.link(slice.primary.buttonLink) && slice.primary.buttonLabel}
    <PrismicLink field={slice.primary.buttonLink}>{slice.primary.buttonLabel}</PrismicLink>
  {/if}
</section>
