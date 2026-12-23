<script lang="ts">
  // PROOF OF CONCEPT (branch claude/cms-own-poc, never merged). The question:
  // can an on-page editing overlay work on a SvelteKit page that renders our
  // real slices through the real SliceZone, WITHOUT changing any slice
  // component? See reddoor-workspace briefs/2026-12-23-cms-options/build-scope.md.
  import { SliceZone } from "@prismicio/svelte";
  import { components } from "$lib/slices";
  import { decode, getAt, setAt, strip, tagSlices } from "$lib/cms-poc/stega";
  import heroModel from "$lib/slices/Hero/model.json";
  import leadTextModel from "$lib/slices/LeadText/model.json";
  import mediaTextModel from "$lib/slices/MediaText/model.json";
  import ctaBannerModel from "$lib/slices/CtaBanner/model.json";
  import textColumnsModel from "$lib/slices/TextColumns/model.json";
  import { onMount, tick } from "svelte";

  const models = [heroModel, leadTextModel, mediaTextModel, ctaBannerModel, textColumnsModel];
  const pixel = "data:image/gif;base64,R0lGODlhAQABAAAAACw=";
  const image = (alt: string) => ({ url: pixel, alt, dimensions: { width: 1920, height: 1080 } });
  const p = (text: string, spans: unknown[] = []) => ({ type: "paragraph", text, spans });

  // The document, in the shape Prismic's API returns today.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let slices = $state<any[]>([
    {
      slice_type: "hero",
      variation: "default",
      primary: {
        heading: [{ type: "heading1", text: "A page edited where it is read", spans: [] }],
        body: [p("Click any text on this page to change it.")],
        background_image: image("Hero photo"),
        cta_label: "Explore",
        cta_link: { link_type: "Web", url: "https://example.com" },
      },
      items: [],
    },
    {
      slice_type: "lead_text",
      variation: "default",
      primary: {
        eyebrow: "The challenge",
        body: [
          p("A plain paragraph edits in place."),
          p("A paragraph with bold text needs a real rich-text editor.", [
            { type: "strong", start: 17, end: 26 },
          ]),
        ],
      },
    },
    {
      slice_type: "media_text",
      variation: "imageRight",
      primary: {
        heading: [{ type: "heading2", text: "Copy beside an image", spans: [] }],
        body: [p("The image is addressable through its alt text.")],
        media: image("A placeholder photo"),
      },
      items: [],
    },
    {
      slice_type: "cta_banner",
      variation: "default",
      primary: {
        heading: [{ type: "heading2", text: "Ready to talk?", spans: [] }],
        buttonLabel: "Contact us",
        buttonLink: { link_type: "Web", url: "https://example.com/contact" },
        background: "dark",
      },
      items: [],
    },
  ]);

  let editing = $state(true);
  let rev = $state(0);
  let root: HTMLElement;
  let hover = $state<{ rect: DOMRect; label: string } | null>(null);
  let bar = $state<{ rect: DOMRect; index: number } | null>(null);
  let log = $state<string[]>([]);
  let view = $derived(editing ? tagSlices(slices, models) : slices);

  // Which field did this element come from? Read the hidden path from the
  // element's own text nodes, or from an image's alt.
  function fieldOf(el: Element | null): { el: HTMLElement; path: string } | null {
    for (let node = el; node && node !== root; node = node.parentElement) {
      if (node instanceof HTMLImageElement) {
        const path = decode(node.alt);
        if (path) return { el: node, path };
      }
      for (const child of node.childNodes) {
        const path = child.nodeType === 3 ? decode(child.nodeValue) : null;
        if (path) return { el: node as HTMLElement, path };
      }
    }
    return null;
  }

  const sectionOf = (el: Element | null) => el?.closest<HTMLElement>("[data-slice-type]") ?? null;
  const indexOf = (section: HTMLElement) =>
    [...root.querySelectorAll("[data-slice-type]")].indexOf(section);

  function note(message: string) {
    log = [message, ...log].slice(0, 6);
    // A real editor is another origin framing this page: it hears every edit.
    window.parent?.postMessage(
      { source: "cms-poc", message, slices: $state.snapshot(slices) },
      "*",
    );
  }

  async function commit(message: string) {
    rev += 1; // remount the zone: the browser rewrote text nodes Svelte owned
    hover = bar = null;
    note(message);
    await tick();
  }

  function onpointerover(event: PointerEvent) {
    if (!editing) return;
    const section = sectionOf(event.target as Element);
    bar = section ? { rect: section.getBoundingClientRect(), index: indexOf(section) } : null;
    const field = fieldOf(event.target as Element);
    hover = field ? { rect: field.el.getBoundingClientRect(), label: field.path } : null;
  }

  function onclick(event: MouseEvent) {
    if (!editing) return;
    const field = fieldOf(event.target as Element);
    if (!field) return;
    event.preventDefault(); // a link's text is edited, not followed
    const { el, path } = field;
    if (path.endsWith("/alt")) {
      const next = window.prompt("Alt text", strip(String(getAt(slices, path) ?? "")));
      if (next !== null) {
        setAt(slices, path, next);
        commit(`set ${path}`);
      }
      return;
    }
    const block = getAt(slices, path.replace(/\/text$/, "")) as { spans?: unknown[] };
    if (path.endsWith("/text") && block.spans?.length) {
      note(`${path}: has inline marks, opens the rich-text editor`);
      return;
    }
    el.contentEditable = "plaintext-only";
    el.focus();
    el.addEventListener(
      "blur",
      () => {
        setAt(slices, path, strip(el.textContent ?? "").trim());
        commit(`set ${path}`);
      },
      { once: true },
    );
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === "Escape") {
        e.preventDefault();
        el.blur();
      }
    });
  }

  function move(index: number, by: number) {
    const to = index + by;
    if (to < 0 || to >= slices.length) return;
    slices.splice(to, 0, ...slices.splice(index, 1));
    commit(`moved slice ${index} to ${to}`);
  }
  function duplicate(index: number) {
    slices.splice(index + 1, 0, $state.snapshot(slices[index]));
    commit(`duplicated slice ${index}`);
  }
  function remove(index: number) {
    slices.splice(index, 1);
    commit(`removed slice ${index}`);
  }

  // The other direction: a form panel in the framing editor sets a field
  // (a Select, a Boolean, a Link: values with no text on the page to click).
  onMount(() => {
    const onmessage = (event: MessageEvent) => {
      if (event.data?.source !== "cms-editor") return;
      if (event.data.type === "set") {
        setAt(slices, event.data.path, event.data.value);
        commit(`panel set ${event.data.path}`);
      }
      if (event.data.type === "editing") editing = event.data.value;
    };
    window.addEventListener("message", onmessage);
    return () => window.removeEventListener("message", onmessage);
  });
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div bind:this={root} data-cms-root {onpointerover} {onclick}>
  {#key rev}
    <SliceZone slices={view} {components} />
  {/key}
</div>

{#if editing && hover}
  <div
    data-cms-outline
    style="position:fixed;pointer-events:none;z-index:50;outline:2px solid #e11d48;left:{hover.rect
      .left}px;top:{hover.rect.top}px;width:{hover.rect.width}px;height:{hover.rect.height}px"
  >
    <span
      style="position:absolute;left:0;top:-1.4rem;background:#e11d48;color:#fff;font:12px/1.4 system-ui;padding:0 .4rem;white-space:nowrap"
    >
      {hover.label}
    </span>
  </div>
{/if}
{#if editing && bar}
  {@const b = bar}
  <div
    data-cms-bar
    style="position:fixed;z-index:51;right:.5rem;top:{Math.max(
      b.rect.top,
      0,
    )}px;display:flex;gap:2px;font:14px system-ui"
  >
    {#each [["↑", () => move(b.index, -1), "Move slice up"], ["↓", () => move(b.index, 1), "Move slice down"], ["⧉", () => duplicate(b.index), "Duplicate slice"], ["✕", () => remove(b.index), "Remove slice"]] as const as [glyph, action, name] (name)}
      <button
        type="button"
        aria-label={name}
        onclick={action}
        style="background:#111;color:#fff;min-width:2.75rem;min-height:2.75rem"
      >
        {glyph}
      </button>
    {/each}
  </div>
{/if}

<aside
  data-cms-status
  style="position:fixed;left:.5rem;bottom:.5rem;z-index:52;background:#111;color:#fff;font:12px/1.5 system-ui;padding:.5rem .75rem;max-width:min(26rem,calc(100vw - 1rem))"
>
  <label style="display:block">
    <input type="checkbox" bind:checked={editing} /> Edit on the page (rev {rev})
  </label>
  {#each log as line, i (i)}<div>{line}</div>{/each}
</aside>
