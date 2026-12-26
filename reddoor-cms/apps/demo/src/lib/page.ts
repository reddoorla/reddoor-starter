// The loaders' shared work. It imports no $app module, so the unit tests can call it directly.
import { asText } from "@prismicio/client";
import { error } from "@sveltejs/kit";
import { NotFoundError, type ContentClient } from "@reddoorla/cms-sveltekit";
import type { AllDocumentTypes, HomeDocument, PageDocument } from "../../prismicio-types";

const SITE_NAME = "Caltex Medical";

/** Rule 17: a missing page is a 404 with the page's message. Every other error passes on. */
export async function loadPage(
  client: Pick<ContentClient<AllDocumentTypes>, "getByUID">,
  uid: string,
): Promise<PageDocument> {
  try {
    return await client.getByUID("page", uid);
  } catch (caught) {
    if (caught instanceof NotFoundError) error(404, "Page not found");
    throw caught;
  }
}

/** The values the layout's head reads: rule 18. */
export interface PageHead {
  title: string;
  meta_title: string | null;
  meta_description: string | null;
  meta_image: string | null;
}

/**
 * The head of the home page, or of a page with its own values. Each meta value is the page's own
 * when it is filled, else home's. The title is the page's, with the site's name after it.
 */
export function pageHead(home: HomeDocument, page?: PageDocument): PageHead {
  if (page === undefined) {
    return {
      title: SITE_NAME,
      meta_title: home.data.meta_title,
      meta_description: home.data.meta_description,
      meta_image: home.data.meta_image.url ?? null,
    };
  }
  return {
    title: `${asText(page.data.title)} | ${SITE_NAME}`,
    meta_title: page.data.meta_title || home.data.meta_title,
    meta_description: page.data.meta_description || home.data.meta_description,
    meta_image: page.data.meta_image.url || home.data.meta_image.url || null,
  };
}
