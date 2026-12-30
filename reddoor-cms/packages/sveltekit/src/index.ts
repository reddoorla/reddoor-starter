// The client's names, as a site imports them. The code lives in @reddoorla/cms-core.
export { createClient, NotFoundError, QueryError } from "@reddoorla/cms-core";
export {
  createMediaHandler,
  type MediaHandler,
  type MediaHandlerOptions,
} from "@reddoorla/cms-core";
export type {
  AlternateLanguage,
  ClientOptions,
  CmsDocument,
  ContentClient,
  DocumentLink,
  LinkResolver,
  ListParams,
  Locale,
  Ordering,
  QueryParams,
  RepositoryInfo,
  Route,
} from "@reddoorla/cms-core";
export { resend, type Mail, type MailMessage } from "@reddoorla/cms-core";
export { createCms, type Cms, type CmsOptions } from "./create-cms.ts";
export { editorHostRedirect } from "./editor-host.ts";
