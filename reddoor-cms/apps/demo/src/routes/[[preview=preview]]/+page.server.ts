import { cms } from "../../lib/server/cms";
import type { AllDocumentTypes } from "../../../prismicio-types";
import type { PageServerLoad } from "./$types";

// The slice zone only: the head is the layout's (rule 16).
export const load: PageServerLoad = async (event) => {
  const client = cms.createClient<AllDocumentTypes>(event);
  const home = await client.getSingle("home");
  return { page: { data: { slices: home.data.slices } } };
};
