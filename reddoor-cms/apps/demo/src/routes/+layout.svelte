<script lang="ts">
  import type { LayoutProps } from "./$types";
  import { page } from "$app/state";
  import "../app.css";
  import "../fonts.css";
  import ContentWidth from "$lib/components/ContentWidth/ContentWidth.svelte";
  import ScreenWidthImage from "$lib/components/ScreenWidth/ScreenWidthImage.svelte";
  import SiteLogo from "$lib/components/SiteLogo.svelte";
  import RequestInfoModal from "$lib/components/RequestInfoModal.svelte";
  import { asLink } from "@prismicio/client";
  import DefaultButton from "$lib/components/Buttons/DefaultButton.svelte";
  import { fade } from "svelte/transition";
  import { Menu } from "@lucide/svelte";
  import { requestModal } from "$lib/stores/requestModal.svelte";
  import { CONTACT } from "$lib/constants/contact";

  let { children, data }: LayoutProps = $props();

  let showNav = $state(false);

  let content = $derived(data.page.data);
  let navigation = $derived(
    (content.navigation ?? []).flatMap((item) => {
      const href = asLink(item.link);
      return href ? [{ label: item.label, href }] : [];
    }),
  );

  // Fallback only — a non-empty per-page Prismic meta_description always wins.
  // Copy taken verbatim from the live homepage subtitle.
  const DEFAULT_DESCRIPTION =
    "Caltex Medical: AEDs and program management currently serving the Texas Hill Country and San Antonio area.";

  let description = $derived(page.data.meta_description || DEFAULT_DESCRIPTION);
</script>

<svelte:head>
  <title>{page.data.title}</title>
  <meta name="description" content={description} />
  <meta name="robots" content="noindex" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="Caltex Medical" />
  <meta property="og:title" content={page.data.meta_title || page.data.title} />
  <meta property="og:description" content={description} />
  {#if page.data.meta_image}
    <meta property="og:image" content={page.data.meta_image} />
    <meta name="twitter:card" content="summary_large_image" />
  {/if}
</svelte:head>

<main>
  <nav class="w-screen absolute top-0 left-0 z-20">
    <ContentWidth class="flex flex-row justify-between items-center h-36">
      <a href="/" onclick={() => (showNav = false)}>
        <SiteLogo
          logo={content.logo}
          mark={content.logo_mark}
          loading="eager"
          fetchpriority="high"
        />
      </a>
      <div class="flex flex-row justify-between gap-6 items-center">
        <DefaultButton onclick={() => requestModal.open()}>Request Info</DefaultButton>
        <button onclick={() => (showNav = !showNav)} aria-label="toggle nav">
          <Menu size={24} />
        </button>
      </div>
    </ContentWidth>
  </nav>

  <RequestInfoModal />

  <ScreenWidthImage
    field={content.background_image}
    class="flex justify-between"
    backdrop
    priority
  />
  {#if showNav}
    <div class="absolute w-screen h-lvh top-0 left-0 pt-48" transition:fade>
      <ContentWidth class="gap-8 md:gap-20 flex flex-col items-end">
        {#each navigation as item, i (i)}
          <a
            class="text-primary hover:brightness-75 transition duration-300"
            onclick={() => (showNav = false)}
            href={item.href}
          >
            <h1 class="bump">{item.label}</h1>
          </a>
        {/each}
      </ContentWidth>
    </div>
  {:else}
    <div in:fade={{ delay: 500 }} out:fade>
      {@render children?.()}
    </div>

    <footer class="md:h-36 w-screen py-12 bg-white mt-48" in:fade={{ delay: 500 }} out:fade>
      <ContentWidth class="flex flex-col md:flex-row justify-between items-center gap-8">
        <a href="/" onclick={() => (showNav = false)}>
          <SiteLogo logo={content.logo} mark={content.logo_mark} />
        </a>
        <div class="flex flex-col md:flex-row gap-8">
          <a href="mailto:{CONTACT.email}">{CONTACT.email}</a>
          <a href="tel:{CONTACT.phoneTel}">{CONTACT.phoneDisplay}</a>
        </div>
        <div class="flex flex-col md:flex-row gap-8">
          {"©" + new Date().getFullYear() + "  |   All right reserved"}
        </div>
      </ContentWidth>
    </footer>
  {/if}
</main>
