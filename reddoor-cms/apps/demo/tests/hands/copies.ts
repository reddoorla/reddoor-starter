// Stands in for the editor's copies.svelte.ts where its Page.svelte asks for it, in a build that the
// browser tests alone make (build.ts beside this). It hands the open page's working copy to the test,
// for no control changes a page yet. Nothing in packages/editor knows of it.
import {
  openPage as real,
  hold,
  type Editing,
} from "../../../../packages/editor/src/copies.svelte.ts";

export { hold, type Editing };

export const openPage: typeof real = async (...asked) => {
  const answer = await real(...asked);
  if (answer.kind === "ok") Object.assign(window, { cmsHands: answer.value.copy });
  return answer;
};
