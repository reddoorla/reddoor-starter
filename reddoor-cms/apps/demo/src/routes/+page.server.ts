import { cms } from "../lib/server/cms";
import type { AllDocumentTypes } from "../../prismicio-types";

// The slice zone only: the head is the layout's (rule 16).
export async function load() {
  const client = cms.createClient<AllDocumentTypes>();
  const home = await client.getSingle("home");
  return { page: { data: { slices: home.data.slices } } };
}
