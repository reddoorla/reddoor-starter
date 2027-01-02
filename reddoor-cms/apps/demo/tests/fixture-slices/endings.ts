// Texts that end in all the ways a tag could harm: it goes right after the last letter.
export const ENDINGS = [
  "It ends in a space ",
  "In two, and a line\n  \n",
  "In a space that does not break\u00a0",
  "In a full stop.",
  "A wordwiderthanitsbox",
  "A heart \u2764\ufe0f",
  "A thumb \u{1f44d}\u{1f3fd}",
  "A family \u{1f468}\u200d\u{1f469}\u200d\u{1f467}",
  "A flag \u{1f1fa}\u{1f1f8}",
  // Texas: made of U+E0020 to U+E007F, tags of another kind.
  "Its state \u{1f3f4}\u{e0075}\u{e0073}\u{e0074}\u{e0078}\u{e007f}",
  "A key 1\ufe0f\u20e3",
  "An accent put on the last letter, Cafe\u0301",
  // Hebrew with its points, Arabic, Hindi, Thai and Japanese.
  "\u05e9\u05b8\u05c1\u05dc\u05d5\u05b9\u05dd",
  "\u0645\u0631\u062d\u0628\u0627",
  "\u0928\u092e\u0938\u094d\u0924\u0947",
  "\u0e2a\u0e27\u0e31\u0e2a\u0e14\u0e35",
  // Its last letter has a rare form, chosen by U+E0100.
  "\u65e5\u672c\u8a9e \u845b\u{e0100}",
];
