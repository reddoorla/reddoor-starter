/**
 * PLACEHOLDERS. Every value here is made up, and the real file is never committed to this
 * repository. The lead puts the real file in place in the deploy checkout before a deploy
 * (docs/tasks/07-demo.md, "The deploy"). The names and the shape of each value are the site's own,
 * so the components and the tests work with either file.
 *
 * Single source of truth for the site's public contact info.
 *
 * Until this graduates to a Prismic global doc, edits here ship via a
 * code release. Keep `email` and `phoneTel` in sync with their display
 * forms.
 */
export const CONTACT = {
  name: "Jane Doe",
  email: "contact@example.com",
  phoneDisplay: "210.555.0100",
  phoneTel: "210-555-0100",
} as const;
