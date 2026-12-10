// The privacy policy's switches: final since the lawyer's 12-10 review (decision 2026-12-10-1959, answer 2(a)), so no DRAFT banner and no noindex.
// A site fills src/lib/site-config.json privacy before its first promotion to main; once its content-check workflow carries the privacy gate (reddoor-maintenance#2367), a pull request into main fails while they are empty.
export const PRIVACY_POLICY_DRAFT = false;

export const PRIVACY_PATH = "/privacy";

export function formatEffectiveDate(iso: string | undefined): string | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const date = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso) return null;
  return date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}
