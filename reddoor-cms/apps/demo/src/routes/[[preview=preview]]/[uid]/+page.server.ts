import { cms } from "../../../lib/server/cms";
import { loadPage, pageHead } from "../../../lib/page";
import type { AllDocumentTypes } from "../../../../prismicio-types";
import type { EntryGenerator, PageServerLoad } from "./$types";

export const load: PageServerLoad = async (event) => {
  const client = cms.createClient<AllDocumentTypes>(event);
  const page = await loadPage(client, event.params.uid);
  const home = await client.getSingle("home");

  // Never the whole page document: the page's own title and slices only, and its head (rule 16).
  return {
    page: { data: { title: page.data.title, slices: page.data.slices } },
    ...pageHead(home, page),
  };
};

export const entries: EntryGenerator = async () => {
  const client = cms.createClient<AllDocumentTypes>();
  const pages = await client.getAllByType("page");
  return pages.flatMap((page) => (page.uid ? [{ uid: page.uid }] : []));
};
