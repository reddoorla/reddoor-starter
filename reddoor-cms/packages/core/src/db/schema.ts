// The Kysely types of every table. JSON columns are `string`:
// the caller parses and stringifies.

import type { Generated } from "kysely";

export interface SettingsTable {
  key: string;
  value: string;
}

export interface MigrationsTable {
  id: string;
  applied_at: string;
}

export interface MigrationClaimTable {
  lock: number;
  holder: string;
  expires_at: string;
}

export type Flag = 0 | 1;
export type Role = "viewer" | "editor" | "publisher" | "admin";
export type TokenScope = "full" | "export";
export type RevisionReason =
  | "import"
  | "edit"
  | "review"
  | "approve"
  | "schedule"
  | "publish"
  | "unpublish"
  | "restore"
  | "conflict";
export type ReleaseStatus =
  | "open"
  | "in_review"
  | "approved"
  | "scheduled"
  | "publishing"
  | "published"
  | "failed"
  | "closed";
export type ReviewOutcome = "approved" | "changes_asked";

export interface DocumentsTable {
  id: string;
  type: string;
  uid: string | null;
  lang: string;
  locale_group: string;
  published_revision: number | null;
  last_draft_version: Generated<number>;
  first_published_at: string | null;
  last_published_at: string | null;
  archived_at: string | null;
  created_at: string;
  created_by: string;
}

export interface RevisionsTable {
  id: Generated<number>;
  document_id: string;
  data: string;
  meta: Generated<string>;
  uid: string | null;
  tags: Generated<string>;
  reason: RevisionReason;
  release_id: string | null;
  author: string;
  created_at: string;
}

export interface DraftsTable {
  document_id: string;
  release_id: string;
  base_revision: number | null;
  data: string;
  uid: string | null;
  version: number;
  meta: Generated<string>;
  unpublish: Generated<Flag>;
  updated_by: string;
  updated_at: string;
}

export interface ReleasesTable {
  id: string;
  name: string;
  standing: Generated<Flag>;
  made_from: string | null;
  status: ReleaseStatus;
  review_asked_by: string | null;
  reviewer: string | null;
  review_outcome: ReviewOutcome | null;
  review_note: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  recorded_versions: string | null;
  scheduled_for: string | null;
  scheduled_by: string | null;
  claimed_at: string | null;
  published_by: string | null;
  published_at: string | null;
  created_at: string;
  created_by: string | null;
}

export interface DeploysTable {
  id: string;
  release_id: string;
  target_revision: number;
  requested_at: string;
  hook_sent_at: string | null;
  hook_status: number | null;
  attempts: Generated<number>;
  live_at: string | null;
}

export interface AssetsTable {
  id: string;
  filename: string;
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
  sha256: string;
  alt: string | null;
  decorative: Generated<Flag>;
  credit: string | null;
  tags: Generated<string>;
  store_key: string;
  replaced_by: string | null;
  created_by: string;
  created_at: string;
  hidden_at: string | null;
}

export interface AssetVariantsTable {
  asset_id: string;
  variant: string;
  signed: Flag;
  store_key: string;
  created_at: string;
}

export interface UploadsTable {
  id: string;
  filename: string;
  declared_size: number;
  parts_received: Generated<number>;
  bytes_received: Generated<number>;
  created_by: string;
  expires_at: string;
}

export interface CommentsTable {
  id: string;
  document_id: string;
  release_id: string | null;
  slice_id: string | null;
  field_path: string | null;
  body: string;
  author: string;
  created_at: string;
  resolved_at: string | null;
  resolved_by: string | null;
  parent_id: string | null;
}

export interface LocksTable {
  document_id: string;
  holder: string;
  tab: string;
  expires_at: string;
}

export interface TokensTable {
  id: string;
  name: string;
  hash: string;
  prefix: string;
  scope: TokenScope;
  role: Role;
  expires_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
  held: Generated<Flag>;
  created_by: string;
  created_at: string;
}

export interface InvitesTable {
  id: string;
  hash: string;
  email: string;
  emailed: Flag;
  role: Role | null;
  user_id: string | null;
  expires_at: string;
  used_at: string | null;
  created_by: string;
  /** What became of its mail. Null when it was handed over. */
  mail: "sending" | "sent" | "failed" | null;
}

export interface SetupCodesTable {
  hash: string;
  used_at: string;
  user_id: string | null;
}

export interface LimitsTable {
  key: string;
  count: number;
  window_ends_at: string;
}

export interface AuditTable {
  id: string;
  at: string;
  actor: string;
  action: string;
  object: string | null;
  detail: Generated<string>;
  result: string;
}

export interface PeopleTable {
  id: string;
  /** In the form `normalEmail` gives. */
  email: string;
  name: string | null;
  role: Role;
  held: Generated<Flag>;
  created_at: string;
  created_by: string;
  /** Set when the person is removed. The row stays: history names people by id. */
  removed_at: string | null;
}

export interface SessionsTable {
  /** The SHA-256 of the token, which is in the cookie alone. */
  hash: string;
  person_id: string;
  started_at: string;
  seen_at: string;
}

export interface PasskeysTable {
  /** Ours, for addresses and the audit. */
  id: string;
  /** The browser's id for it. */
  credential_id: string;
  person_id: string;
  /** base64url. */
  public_key: string;
  counter: number;
  /** A JSON array of the transports the browser named. */
  transports: string;
  name: string | null;
  created_at: string;
  last_used_at: string | null;
}

export type ChallengePurpose = "setup" | "link" | "add" | "sign_in";

export interface ChallengesTable {
  /** The SHA-256 of the challenge, as text in base64url. */
  hash: string;
  purpose: ChallengePurpose;
  /** What the answer must come with again. */
  subject: string;
  person_id: string | null;
  email: string | null;
  ends_at: string;
}

export interface EmailedLinksTable {
  /** Ours, for the audit and the mail service. */
  id: string;
  /** The SHA-256 of the link's token. */
  hash: string;
  /** The code, hashed with a key that is not in the database. */
  code_hash: string;
  person_id: string;
  ends_at: string;
  tries: Generated<number>;
  used_at: string | null;
}

export interface Database {
  settings: SettingsTable;
  cms_migrations: MigrationsTable;
  cms_migration_claim: MigrationClaimTable;
  documents: DocumentsTable;
  revisions: RevisionsTable;
  drafts: DraftsTable;
  releases: ReleasesTable;
  deploys: DeploysTable;
  assets: AssetsTable;
  asset_variants: AssetVariantsTable;
  uploads: UploadsTable;
  comments: CommentsTable;
  locks: LocksTable;
  tokens: TokensTable;
  invites: InvitesTable;
  setup_codes: SetupCodesTable;
  limits: LimitsTable;
  audit: AuditTable;
  people: PeopleTable;
  sessions: SessionsTable;
  passkeys: PasskeysTable;
  challenges: ChallengesTable;
  emailed_links: EmailedLinksTable;
}
