<!-- A field of each kind, each used as a site would: as words, and as a class, a style, an address,
     a number, a comparison, an id and a title. -->
<script lang="ts">
  import type { ImageField, LinkField, RichTextField } from "@prismicio/client";
  import { PrismicImage, PrismicLink, PrismicRichText } from "@prismicio/svelte";

  interface Props {
    slice: {
      primary: {
        text: string | null;
        rich: RichTextField;
        picture: ImageField<"Phone">;
        link: LinkField;
        side: string | null;
        loud: boolean;
        size: number | null;
        tint: string | null;
        day: string | null;
        moment: string | null;
        rows: { label: string | null }[];
        anchor: string | null;
        hint: string | null;
      };
      items: { note: string | null }[];
    };
  }
  let { slice }: Props = $props();
  let it = $derived(slice.primary);
</script>

<section
  data-slice-type="every_kind"
  id={it.anchor}
  title={it.hint}
  class="px-6 py-10 {it.side === 'right' ? 'text-right' : 'text-left'}"
  style:border-top="{it.size ?? 1}px solid {it.tint ?? 'black'}"
>
  {#if it.text}<h2>{it.text}</h2>{/if}
  <div class="rich-text"><PrismicRichText field={it.rich} /></div>
  {#if it.picture.url}
    <PrismicImage class="w-40" field={it.picture} />
    <PrismicImage class="w-20" field={it.picture.Phone} />
  {/if}
  {#if it.loud}<strong>Loud</strong>{/if}
  {#if it.day}<time datetime={it.day}>{it.day}</time>{/if}
  {#if it.moment}<time datetime={it.moment}>{it.moment}</time>{/if}
  <PrismicLink field={it.link}>More</PrismicLink>
  <!-- Keyed by the object, as the starter's SectionGrid is: a redraw makes each row anew. -->
  <ul class="w-40">
    {#each it.rows as row (row)}<li>{row.label}</li>{/each}
  </ul>
  <ul class="w-60" style="letter-spacing:2px;text-transform:uppercase">
    {#each it.rows as row (row)}<li>{row.label}</li>{/each}
  </ul>
  {#each slice.items as item, i (i)}<p>{item.note}</p>{/each}
</section>
