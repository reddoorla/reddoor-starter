import { cms } from "./lib/server/cms";

// Rule 15. Everything under /cms and /preview is the CMS's; the rest is the site's.
export const handle = cms.handle;
