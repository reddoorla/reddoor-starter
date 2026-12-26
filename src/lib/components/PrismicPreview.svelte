<script lang="ts">
  // A copy of `@prismicio/svelte/kit`'s PrismicPreview, kept because upstream
  // (3.3.0) still prefixes every link followed during a preview: an external
  // one then does nothing (#190), and one to a static route such as /privacy
  // becomes /preview/privacy, a 404 (#191). Switch back once it does not (#228).
  import { beforeNavigate, goto, refreshAll } from "$app/navigation";
  import { getToolbarSrc } from "@prismicio/client";
  import { onMount } from "svelte";

  type Props = {
    repositoryName: string;
    routePrefix?: string;
    routePrefixName?: string;
  };

  const {
    repositoryName,
    routePrefix = "preview",
    routePrefixName = routePrefix,
  }: Props = $props();

  const toolbarSrc = $derived(getToolbarSrc(repositoryName));

  let endingPreview = $state(false);

  onMount(() => {
    const controller = new AbortController();

    window.addEventListener(
      "prismicPreviewUpdate",
      (event) => {
        event.preventDefault();
        refreshAll();
      },
      { signal: controller.signal },
    );
    window.addEventListener(
      "prismicPreviewEnd",
      (event) => {
        event.preventDefault();
        endingPreview = true;
        goto(
          new URL(
            window.location.pathname.replace(
              new RegExp(`^(/${routePrefix}/?$|/${routePrefix}/)`),
              "/",
            ),
            window.location.origin,
          ),
          // `reset: false` keeps the editor's scroll position, but Back to an
          // entry left that way does not restore its own. `replace` leaves no
          // such entry: the ended preview's page is not one to go back to (#192).
          { refreshAll: true, reset: false, replace: true },
        );
      },
      { signal: controller.signal },
    );

    return () => controller.abort();
  });

  beforeNavigate((navigation) => {
    const fromParams: Record<string, string | undefined> = navigation.from?.params ?? {};
    if (
      navigation.to &&
      fromParams[routePrefixName] === routePrefix &&
      !(routePrefixName in (navigation.to.params || {})) &&
      // Only a route that declares the preview param has a preview to go to.
      // An external or `data-sveltekit-reload` link has no route here.
      navigation.to.route.id?.includes(`[[${routePrefixName}`)
    ) {
      if (endingPreview) {
        endingPreview = false;
        return;
      }

      navigation.cancel();
      goto(new URL(routePrefix + navigation.to.url.pathname, navigation.to.url.origin));
    }
  });
</script>

<svelte:head>
  <script defer src={toolbarSrc}></script>
</svelte:head>
