# Task 02, fix 5: tests only, after review round 5

Round 5 of reddoorla/reddoor-starter#268 reviewed fix 4 only (`eb651ab`). The
correctness and security lenses found no defect in it. The tests lens found
two mutants that survive on a safety or secrecy line, which makes the round
dirty by the review's own rule; the shipped code is right on every input.

**This fix changes tests only.** Do not change `open.ts`, `migrate.ts` or
`dialect.ts` at all (mutations are restored from a kept copy). Work only in
`packages/core/src/db/`. The reviewers' scripts are in
`docs/tasks/02-db-review-5/*.txt`; `tests-zz.test.ts.txt` and
`tests-mutate.mjs.txt` hold the tests lens's own kill tests and mutants. Delete
that folder in your commit.

## Tests to add or change

Messages as literals. Do not weaken, skip or remove an existing assertion.

A. **`open.test.ts`, refused rows** (`BAD_URL`, through `expectRefused`):
`libsql://SECRET.1:8080`, `libsql://xn--SECRET:8080`. The lead ran both: refused.

B. **`open.test.ts`, accepted rows** (input returns itself, and in the
"openDb opens" list): `libsql://localhost:8080?tls=1`,
`libsql://127.0.0.1:8080?tls=1`, `libsql://a~b.example`. The lead ran all
three: accepted, and `openDb` does not throw.

C. **"openDb opens every accepted server URL":** rename it to
`openDb opens the accepted server URLs`, and add every row of the accepted
server table that is missing from its list (the tests lens counted six). If a
row of the accepted table makes `openDb` throw, leave it out and name it in the
report; do not change source.

D. **`migrate.test.ts`, A4: a release whose heal fails still cannot change the
outcome.** One migration on a `file:` database. Wrap `db.client.execute` so
the statement starting `DELETE FROM cms_migration_claim` rejects with
`Object.assign(new Error("busy"), { code: "SQLITE_BUSY" })`, and stub
`db.client.reconnect` to throw `new Error("reconnect failed")`. Assert
`migrate` resolves with `applied: ["1"]`.

E. **Title:** the `file:a1:x` group's title says those characters are outside
the scheme class; they are inside it. Say so.

## Mutations to run before reporting

| #   | Mutation                                                                           |
| --- | ---------------------------------------------------------------------------------- |
| N1  | `checkServerUrl`: run the `https:` re-parse only when `parsed.port === ""`         |
| N2  | `releaseClaim`: the catch rethrows unless the message includes `destroyed`         |
| N3  | `checkServerUrl`: `tls=1` refused when the host is loopback                        |
| N4  | `checkServerUrl`: `~` added to the refused characters (`/[@\\%~]/`)                |
| N5  | `checkServerUrl`: remove the `https:` re-parse line (must still be red, as J3 was) |
| N6  | `releaseClaim`: remove `.catch(() => undefined)` (must still be red, as J1 was)    |

Record red or not for each and the test that caught it.

## Done when

- `pnpm verify` passes in `reddoor-cms/`, without and with `SQLD_BIN`.
- The db test files pass 5 times in a row with `SQLD_BIN`.
- `git diff` shows no change to `open.ts`, `migrate.ts` or `dialect.ts`.
- `docs/tasks/02-db-review-5/` is deleted in the same commit.
- One commit, not pushed, with the message and trailer lines the lead gives.

## Report (under 200 words)

Test counts before and after; the mutation table; rows left out and why;
anything not done.
