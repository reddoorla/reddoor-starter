// The hidden tag in a text that a preview draws: it says which field the text is from. Each letter
// of `document id / field path` with 0xE0100 added, between two U+034F. All of them join the letter
// before them and show nothing, so no browser breaks a line or adds space there (trial B of task 21).
// Rules 1 to 3 of docs/tasks/22-tags.md. A browser loads this file, so it imports nothing.

const ENDS = "\u034F";
const SHIFT = 0xe0100;
const TAG = /\u034F([\u{E0120}-\u{E017E}]+)\u034F/gu;

/** The tag for a path, or "" for one with a letter outside U+0020 to U+007E: it cannot be written. */
export function encode(path: string): string {
  if (!/^[ -~]+$/.test(path)) return "";
  const signs = Array.from(path, (letter) => String.fromCodePoint(letter.charCodeAt(0) + SHIFT));
  return ENDS + signs.join("") + ENDS;
}

/** The text without its tags, as it was before. What is not a whole tag stays. */
export const strip = (text: string): string => text.replace(TAG, "");

/** The path of each tag in a text, in order: a page's title may be made of two fields. */
export const pathsIn = (text: string): string[] =>
  Array.from(text.matchAll(TAG), ([, signs = ""]) =>
    Array.from(signs, (sign) => String.fromCharCode((sign.codePointAt(0) ?? 0) - SHIFT)).join(""),
  );
