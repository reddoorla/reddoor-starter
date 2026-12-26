// Stands in for the demo's $lib/slices in the tests' own build: the same, and one made to be attacked.
import { components as site } from "../../src/lib/slices/index.ts";
import RawHtml from "../raw-html/RawHtml.svelte";

export const components = { ...site, raw_html: RawHtml };
