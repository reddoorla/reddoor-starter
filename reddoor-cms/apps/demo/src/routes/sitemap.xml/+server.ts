import { CMS_PUBLIC_ORIGIN } from "$app/env/private";
import { cms } from "../../lib/server/cms";
import type { AllDocumentTypes } from "../../../prismicio-types";

// Rule 19. Prerendered, so the file is written at build time; no page links to it.
export const prerender = true;

export async function GET() {
  const client = cms.createClient<AllDocumentTypes>();
  const documents = await client.dangerouslyGetAll();

  const entries = documents.map((doc) => {
    const lastmod = doc.last_publication_date?.slice(0, 10);
    return `\t<url>\n\t\t<loc>${CMS_PUBLIC_ORIGIN}${doc.url}</loc>${
      lastmod ? `\n\t\t<lastmod>${lastmod}</lastmod>` : ""
    }\n\t</url>`;
  });

  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.join("\n")}
</urlset>`;

  return new Response(body, { headers: { "Content-Type": "application/xml" } });
}
