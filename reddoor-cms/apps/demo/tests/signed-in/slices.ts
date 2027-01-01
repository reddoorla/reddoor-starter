// Stands in for the demo's $lib/slices in the tests' own build: the same, one made to be attacked,
// and three with what CalTex has not (models.ts in tests/fixture-slices).
import { components as site } from "../../src/lib/slices/index.ts";
import Accordion from "../fixture-slices/Accordion.svelte";
import CtaBanner from "../fixture-slices/CtaBanner.svelte";
import EveryKind from "../fixture-slices/EveryKind.svelte";
import RawHtml from "../raw-html/RawHtml.svelte";

export const components = {
  ...site,
  raw_html: RawHtml,
  accordion: Accordion,
  cta_banner: CtaBanner,
  every_kind: EveryKind,
};
