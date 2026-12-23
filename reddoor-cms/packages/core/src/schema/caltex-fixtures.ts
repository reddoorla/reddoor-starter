import { readFileSync } from "node:fs";
import { join } from "node:path";

// The CalTex fixtures the tests load. Plain JSON read with node:fs, so the
// tests do not depend on a JSON import config.
const root = join(import.meta.dirname, "..", "..", "..", "..", "fixtures", "caltex");

export function readFixture(relativePath: string): unknown {
  return JSON.parse(readFileSync(join(root, relativePath), "utf8")) as unknown;
}

export function caltexInput(): { customTypes: unknown[]; slices: unknown[] } {
  const customTypes = ["home", "page"].map((id) => readFixture(`customtypes/${id}/index.json`));
  return { customTypes, slices: readSliceModels() };
}

// The nine shared slices, read by their folder name.
export function readSliceModels(): unknown[] {
  return [
    "CommunityFeature",
    "ImageBanner",
    "IconGrid",
    "ImageAndText",
    "RichText",
    "ContentWidth",
    "Hero",
    "ThreeStepPlan",
    "HomeHero",
  ].map((folder) => readFixture(`slices/${folder}/model.json`));
}

export interface CaltexDocument {
  uid: string | null;
  type: string;
  data: Record<string, unknown>;
}

// The five documents Prismic serves today, as validation takes them.
export function caltexDocuments(): CaltexDocument[] {
  const all = readFixture("content/documents.json");
  if (!Array.isArray(all)) throw new Error("documents.json is not an array");
  return all.map((doc: { uid: string | null; type: string; data: Record<string, unknown> }) => ({
    uid: doc.uid,
    type: doc.type,
    data: doc.data,
  }));
}

// One of the five documents, by its uid (null for the home document).
export function caltexDocument(uid: string | null): CaltexDocument {
  const doc = caltexDocuments().find((d) => d.uid === uid);
  if (!doc) throw new Error("no CalTex document with uid " + String(uid));
  return doc;
}
