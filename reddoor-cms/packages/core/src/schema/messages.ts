// The validator's messages for these codes repeat text from the document. Where a document comes
// from outside, these are said instead.
import type { Issue } from "./validate.ts";

const OWN_MESSAGES = new Map([
  ["unknown_type", "This document's type is not in the schema."],
  ["unknown_block", "This block's type is not one Prismic serves."],
  ["unknown_span", "This span's type is not strong, em, hyperlink or label."],
  ["slice_not_allowed", "This slice's type is not in its zone's choices."],
  ["unknown_variation", "This variation is not in its slice."],
  ["bad_option", "This value is not one of the Select's options."],
  ["span_range", "This span starts or ends outside its text."],
]);

export const messageOf = ({ code, message }: Issue): string => OWN_MESSAGES.get(code) ?? message;
