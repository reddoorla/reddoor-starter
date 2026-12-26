import { cms } from "../lib/server/cms";
import { pageHead } from "../lib/page";
import type { AllDocumentTypes } from "../../prismicio-types";
import type { LayoutServerLoad } from "./$types";

// Both sites of ours prerender this way (rule 16): the pages are built, and an address nobody made
// reaches the loader.
export const prerender = "auto";

// The event is what lets the client read drafts, on a preview alone (docs/tasks/16-preview.md).
export const load: LayoutServerLoad = async (event) => {
  const client = cms.createClient<AllDocumentTypes>(event);
  const home = await client.getSingle("home");

  // Only the fields the layout renders. The whole document would be written into every page's data,
  // including the unused s1_ to s8_ fields (rule 16).
  const { logo, logo_mark, background_image, navigation } = home.data;
  return {
    page: { data: { logo, logo_mark, background_image, navigation } },
    ...pageHead(home),
  };
};
