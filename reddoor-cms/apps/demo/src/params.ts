import { defineParams } from "@sveltejs/kit/params";

// `[[preview=preview]]` matches the one segment "preview": /preview/contact is the page /contact,
// drawn from the drafts. The hook lets nobody there who is not signed in.
export const params = defineParams({
  preview: (param) => (param === "preview" ? param : undefined),
});
