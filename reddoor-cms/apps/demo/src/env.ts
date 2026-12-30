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
  CMS_SETUP_CODE: {
    schema: (value) => value,
    description:
      "Opens setup once, for the first admin: `openssl rand -hex 32`. Optional; without it setup is closed.",
  },
  CMS_SECRET: {
    schema: (value) => value,
    description:
      "Hashes what is stored of emailed codes: `openssl rand -hex 32`. Needed as soon as there is mail.",
  },
  RESEND_API_KEY: {
    schema: (value) => value,
    description:
      "Sends the mails that sign people in. Optional; without it there is no mail. With it, CMS_SECRET and CMS_MAIL_FROM must be set too, or the build fails.",
  },
  CMS_MAIL_FROM: {
    schema: (value) => value,
    description: "Whom those mails are from, such as Example <cms@example.com>.",
  },
  CMS_CONTENT_DIR: {
    schema: (value) => value,
    description: "The folder with the seeded site.db. Optional; otherwise content/ is looked in.",
  },
});
