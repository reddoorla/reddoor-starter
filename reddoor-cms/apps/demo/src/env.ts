// The only environment variables this site gets, through $app/env/private (SvelteKit 3). None
// has a value or a default in this repository.
import { defineEnvVars } from "@sveltejs/kit/env";

export const variables = defineEnvVars({
  CMS_IMAGE_KEY: {
    description: "Signs the crops of pictures. 32 random bytes or more, as text.",
  },
  CMS_PUBLIC_ORIGIN: {
    description: "The public origin, which goes in front of every picture's address.",
  },
  CMS_EDITOR_ORIGIN: {
    description: "The editor's origin. Its host answers /cms; the public host does not.",
  },
  CMS_CONTENT_DIR: {
    schema: (value) => value,
    description: "The folder with the seeded site.db. Optional; otherwise content/ is looked in.",
  },
});
