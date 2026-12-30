# Reddoor Starter — Work Journal

Running log of build work: what was done, why, and where it landed.
Chronological — newest entry at the bottom. [STARTER.md](STARTER.md) says what
the stack ships; this is the history of getting it there.

The convention is in [CLAUDE.md](../CLAUDE.md) under "The work journal". In
short: every working session appends a dated entry, prose over bullets, why
over what, and history is never edited to be right — a later entry corrects an
earlier one and says so.

---

## 2026-09-05 — Journal opened, and 280 commits of history summarised rather than reconstructed (`chore/work-journal`)

> Superseded in part by 2026-09-08 — The Webflow rebuild pipeline has a home,
> and it is not this repo.

The journal starts today, so this first entry is a **backfill**: a deliberately
coarse summary of what came before, written from the commit log rather than
from memory. Detail below this line is trustworthy; detail above it is not, and
nothing here should be cited as though someone wrote it down at the time. The
commit log remains the record for anything before 2026-09-05.

**What this repo is.** A forkable SvelteKit 2 / Svelte 5 / Tailwind v4 /
Prismic starting point for every site Reddoor builds, deployed on Netlify. 280
commits from `initial` on 2024-02-22 to here — 72 in 2024, 68 in 2025, 140 in
2026, which is the shape of a template that stopped being a side project once
sites started shipping from it.

**The eras, roughly.** 2024 and 2025 are the slow build of the stack itself.
2026 is where the volume is, and it clusters: **July alone carries 61 commits**,
mostly the Blux migration track — a frozen-render pipeline for pixel-faithful
migration of an existing catalog site, proven on `the-pointe-burbank` and then
upstreamed (#78, #81–#84, #88, #89). That layer was snapshotted out to
[reddoor-starter-blux](https://github.com/reddoorla/reddoor-starter-blux) on
2026-08-31 as forward-merge-only, so this repo keeps the general case and the
Blux specifics live next door. August and September are consolidation: the
shared configs adopted so sync drift went to zero (#110), Prismic srcset widths
capped with a real `sizes` on every image (#109), and `Testimonial` and
`CtaBanner` added to the slice library, taking it to nine.

**One trap worth pulling forward, because it recurred downstream.** #74
(2026-07-18) reworded a comment in `src/app.html` so that `%sveltekit.body%`
was not trapped inside it — SvelteKit substitutes the **first** occurrence of a
placeholder and only the first, so merely _mentioning_ one in prose consumes
it. The fix was correct and it held. The lesson did not generalise: on
2026-09-04 the Vida Legacy Foundation site shipped the identical defect against
`%sveltekit.head%` **twice in one hour**, the second time while writing the
explanation of the first. A fix that lands in one repo as a one-line reword,
with no test and no note that the whole placeholder _family_ is affected, is a
fix that gets to happen again. That is a large part of why this journal exists.

**State as of this entry.** `main` at `2377e9c`, CI green. Nine shared slices,
each with `model.json`, `mocks.json` and a vitest suite. The `pnpm verify`
gate runs prettier → eslint → svelte-check → build → axe → unit + smoke, which
is exactly CI's order. `docs/NEW-SITE.md` lists what is still a template
default in a fresh clone.

**What changed today.** `CLAUDE.md` gained "The work journal", and this file
exists. Because this file ships with the template, every site generated from
the starter now starts with the convention rather than acquiring it later —
which was the actual gap: Vida Legacy Foundation accumulated four days of
hard-won detail in `CLAUDE.md` prose and PR bodies, where it is real but
unordered, because there was nowhere chronological to put it.

## 2026-09-05 — Ten retrospective rules made into defaults, and the half of the journal rule that was missing (#115, `15abd0d`)

Two changes, a few hours apart, and the second exists because a research pass
went looking for what the first got wrong.

**The ten rules landed (#115).** `scripts/figma-compare/` is now in the template
rather than in one site's repo, `package.json` ships
`reddoor.a11yRoutes: ["/"]` so a clone's axe gate measures a real page from the
first commit instead of only `/dev/a11y-fixtures`, and `CLAUDE.md` gained "Six
rules that came from shipping a site". The provenance of all ten is Vida Legacy
Foundation's `docs/workJournal.md`, written the same week.

**And the journal rule turned out to be half a mechanism.** It says an entry
that stops being true is never rewritten — a later entry corrects it and names
which one. That is right, and on its own it fails at the only moment it
matters. The correction goes to the bottom of the file. A reader searching for
"sticky band" or "Turnstile" lands in the middle, on the superseded paragraph,
and leaves with the answer that was already known to be wrong. Nothing in the
old entry points forward, because the rule forbade touching it.

So: one line under a superseded heading, `> Superseded in part by <date> —
<title>.` It asserts nothing and retracts nothing, so the record of what was
believed at the time survives whole; it only redirects. The distinction that
makes it safe is that a pointer is *navigation*, not *content* — the prohibition
is on editing the claim, and a pointer makes no claim.

The evidence it was needed showed up by accident. Sweeping the convention across
the fleet found `a-budget`'s `CLAUDE.md` already doing it by hand, uncommitted:
`**SUPERSEDED WHILE IN DEBT PAYOFF — see "Envelopes: pure retroactive" below.**`
Somebody hit the problem and invented the fix locally, which is usually the sign
that a convention is missing rather than that a person is wrong.

**One thing not to copy from the site that produced these rules.** Its
`CLAUDE.md` is 963 lines and ~13K tokens, loaded into every session whatever the
task. The only measured study of this file class (Gloaguen et al., ETH Zurich,
arXiv:2602.11988, Feb 2026 — 138 tasks, four agents) puts developer-written
context files at **+4% task success for +19% inference cost**, and concludes
that unnecessary requirements in them make tasks _harder_. The archive is worth
having; keeping all of it in the always-on file is not. Traps and history belong
in the journal, and `CLAUDE.md` should hold the minimum a session must not
violate. This starter’s own is 194 lines and should stay closer to that than to 963.

## 2026-09-08 — The Webflow rebuild pipeline has a home, and it is not this repo (`docs/webflow-pipeline-records`)

Docs only. Nothing Webflow-specific enters this template, and that is the
decision worth recording.

The 2026-08-31 track-split spec said the Webflow importer targets the native
`page` type. **That was a third true.** The importer also emits `person`,
`news_article` and `collection_item` documents, and Beachfront renders them
through a `CollectionList` slice and a collections loader wired into the page
route — all of which exist in the Blux track and in Beachfront, none of them
here. Believing the old sentence would have made "point the importer at a native
clone" sound like a small job.

So the pipeline lives next door: importer and seed runner in reddoor-maintenance,
round scripts and the `/dev/match` twin installed by a new `match-harness`
recipe, the phase protocol in the `matching-a-page` skill, the round rules
written into each site's own `CLAUDE.md`. This repo gets one orientation row. The
rule behind that placement is what the Blux split taught: **the template ships no
hook whose default does work, and no field an editor cannot fill.** A "three-line
seam" in `page-load` was considered and rejected — same species as the two
document types probed per page load that native-ize deleted in #106 (242 files
changed, 178 deleted, slices 28 → 9, custom types 7 → 1, build 840K → 412K).

Lists on a rebuilt site are content relationships by default (a repeatable group
restricted to a type; order is the group's order; no route change), and automatic
indexes are dedicated routes with their own server load, like `/contact`. Both
are site-side patterns, not template mechanisms.

**The largest thing NOT done, so it is not rediscovered as new.** Fourteen
generic product-quality fixes Beachfront made between 2026-08-07 and 2026-09-02 —
noindex prefixes, reveal state in the markup, a focus-ring floor, live
reduced-motion, modal scroll-lock, nav tap response — are absent here and are
already propagating into sites bootstrapped from this template; Vida Legacy
Foundation inherited five of them on 2026-09-01 and independently re-fixed a
sixth. It is the largest per-site saving measured anywhere in this work (~18% of
a Beachfront-sized build, against ~10% for every conversion layer combined), and
it is now #121 on this repo with commits, files, native counterpart and a test
for each, one PR per item.

**Honest accounting, because this entry was drafted before the work it
describes.** The paragraphs above were written into the plan on 2026-09-08 and
are unchanged; what follows is what actually happened, and some of it contradicts
what was believed while planning. Two of the plan's own predictions were wrong on
contact. An empty Prismic repository does not 404 — it 500s, because the Content
API rejects the _predicate_ when nothing of that type is published. And the error
it gives, `unexpected field 'my.page.uid'`, was then documented as meaning "the
type was never pushed", which is also wrong: the same error appears with the type
registered, byte-identical to the error for a type that has never existed. Both
corrections are in reddoor-maintenance, the second one twice, because the first
fix asserted a discriminating check in both directions when it only holds in one.

That pattern is the entry's real content. Across one session, eight separate
claims failed the same way — a derived, cached, or configuration view of state
read as though it were the state. A CDN served a `no-store` response as a cache
hit. An author-filtered PR search returned a confident empty set because
self-hosted Renovate authors as a person, not an app. A `>>` redirect denied by a
sandbox still printed "appended", because the `echo` after it reports on itself.
Three of the eight were committed by someone actively holding the fleet rule
about positive evidence in mind, and one _while writing the correction to a
previous instance of it_. They are enumerated as reddoor-maintenance#711.

The eighth is the one worth carrying into this repo, because it is a different
shape and no rule here covers it. A verification step existed, was correct, was
run, and passed — and its coverage was exactly complementary to its bug: it
checked a CLI entry guard by invoking the script through a real path, and the
guard only fails when invoked through a symlink. An absent check is visibly
absent. A check blind in precisely the configuration that breaks reads as green
diligence. `CLAUDE.md`'s existing rules tell you to demand positive evidence and
to enumerate the class; neither tells you to ask **under what invocation the
evidence was produced, and whether that is the invocation that fails.**

## 2026-09-17 — Ready for site #2, except the a11y gate has been measuring a 404 page (audit only, no code change; #147)

A fifteen-agent workflow asked one question before the second client site is built
from this template: can `/new-site` clone `origin/main` today and produce a green
site? Four readiness audits — the starter itself, the `/new-site` and
`/figma-slices` skills, the Vida Legacy Foundation backport, and the
fleet-maintenance side — each had an adversarial verifier whose job was to
confirm, partially confirm or refute, and to list the claims that rested on the
absence of an error rather than on an artifact. Nothing in this repo was changed
today. This entry records what the audit found about the template and the
pipeline; the client-specific inventory is being written into another repo.

**The answer is yes, with numbers.** A fresh clone of `origin/main` at `0859ab8`,
with `/new-site`'s bootstrap edits applied (package name, the `netlify-site` CI
input, `SITE_NAME`, the README placeholders), installs from the frozen lockfile
and passes `pnpm verify`: prettier clean, eslint over 165 files with 0 errors and
0 warnings, svelte-check `COMPLETED 4519 FILES 0 ERRORS 0 WARNINGS`, a build, the
a11y audit, 60 test files / 469 unit tests, and 12 smoke specs. CI on that same
SHA (run 35182451450) logged the same counts, so the local run is not a different
configuration that happens to agree. eslint and prettier really do reach the
`.svelte` files — 46 of them, 0 different — which is the hole `.prettierrc`
closed and is worth re-measuring rather than assuming.

**The most valuable correction is that the a11y green is vacuous at bootstrap.**
The template ships `reddoor.a11yRoutes: ["/"]`, and `/new-site` step 3c sets it
before Prismic exists. While the `your-prismic-repo-name` sentinel is in place,
`/` returns 404 on purpose — `tests/smoke/routes.ts` knows that and asserts it.
The a11y audit does not: `@reddoorla/maintenance` 0.93.1, which the lockfile
pins, calls `page.goto(path)` and hands the page straight to axe with no status
check, so axe scans the SvelteKit error page and reports zero violations for a
home page that does not exist. A verifier reproduced the whole shape in its own
clone rather than trusting the auditor's logs: on 0.93.1 with `a11yRoutes ["/"]`,
`pnpm test:a11y` exits 0 and prints "0 violations across 2 routes"; pinned to
0.96.0 with the same config it exits 1 with `{id: "route-missing", impact:
"serious", route: "/", help: "/ returned 404"}`; the control, 0.96.0 with
`a11yRoutes []`, exits 0 again. The status branch first appears in v0.96.0 and is
absent from 0.93.1 through 0.95.1.

That matters more than a stale pin. This repo's own first rule says a pass must
require an artifact only a working system produces, and that a field which can
only observe configuration must not be named after the thing it cannot observe.
Here the rule fails _inside the instrument that enforces the other rules_: the
gate whose whole job is to produce positive evidence about rendered pages has
been producing an absence-of-violations result on an error page, and every
previous audit that cited "a11y: 0 violations" as evidence of health — including
this one's own positive-evidence list, as its verifier pointed out — inherited
that vacuity. The verifier also corrected the blast radius. Nothing is red today,
because `main` and fresh clones pin 0.93.1 and the shared Renovate config only
acts before 6pm on Mondays with a one-day `minimumReleaseAge`, so the earliest
window is 2026-09-21. When it fires, the red lands on the grouped
`renovate/all-minor-patch` PR, which carries `@lucide/svelte`, `@playwright/test`,
eslint, prettier, svelte, vite, typescript-eslint and the `reddoorla/.github` pin
along with the maintenance bump. One 404 therefore stalls every non-major update
in the group, not just the bump that exposes it.

**A fix that looked obvious would have broken the template.** The natural
follow-on to bumping to 0.96.0 is to take the new `reddoor.gateServer:
"preview"` option, which answers this repo's "verify on a production build" rule
and VLF's open issue about it. Two verifiers independently showed that setting it
at bootstrap is wrong. Under `preview`, the v0.96.0 Playwright `webServer` runs
the build and probes `http://localhost:<port>/` for readiness, and Playwright
1.62.1 treats a server as ready only for `statusCode >= 200 && statusCode < 404`
— so on the placeholder, where `/` is a deliberate 404, the server never becomes
ready and both gates fail at the five-minute timeout. Separately, the starter's
own browser specs target `/dev/a11y-fixtures` and `/dev/animate-in`, which `#134`
made 404 in a production build, so they would fail under preview even with a home
page. The order is: bootstrap on the dev server and report explicitly that the
gate is not yet measuring the site, publish the home document, then opt into
preview and split the `/dev`-targeting specs into their own project. One more
correction from the same thread: `gateServer` moves the hydration smoke, not the
axe scan, which stays on `vite dev` by design.

**VLF's process lessons came back; its code lessons largely did not.** The six
standing rules, the journal convention with its forward-pointer clause, the
figma-compare harness with the cap-height trim recorded per style, real
`a11yRoutes` at bootstrap, the locale-string inventory and the review-round rules
all landed here or in the skills. The generic defects VLF found while fixing its
own did not, and four of them were re-measured today rather than taken on
report. A Prismic preview of any non-home page lands on `/`: since `#90` the
client is routes-free, so the Content API leaves `doc.url` null, `/api/preview`
passes the bare client to `redirectToPreviewURL`, and `asLink` with no
linkResolver returns null, falling back to `defaultURL`. Run against the
installed `@prismicio/client` 7.22.0 with a stubbed fetch returning
`{uid: "about", url: null}`, this template answers `Location: /preview/` where
VLF's wrapper answers `Location: /preview/about`. The `--screen-*` tokens in
`app.css` are Tailwind v3 naming that v4 ignores: compiling `@theme { --screen-sm:
560px; --screen-xl: 1340px }` with the installed `@tailwindcss/node` 4.3.3 emits
`@media (width >= 40rem)` and `@media (width >= 80rem)`, so `sm` is really 640px
and `xl` really 1280px and the declared 560/1340 are dead — the second site to
rediscover this, after the Beachfront note. The fleet's Typekit swap,
`media="print" onload="this.media='all'"`, is an inline handler that the nonce
CSP refuses; measured in Chromium, media stays `print` and `faces=0`. The
verifier refuted half of that finding as received: all 210 font URLs in kit
`noj4tji.css` are `use.typekit.net/af/...`, so faces register and load with only
`use.typekit.net` in `style-src` and `font-src`; `p.typekit.net` is needed only
to silence the console error from the `p.css` tracking `@import`, which matters
because a console-error smoke assertion would fail on it. And `Nav.svelte` has no
no-JS path below `lg`: the link list is `hidden ... lg:flex` and the menu exists
only inside `{#if isMenuOpen}`, so a phone visitor without JS cannot navigate at
all — while the fleet Playwright config still forces `reducedMotion: "reduce"` on
every test, which is what made a class of no-JS assertions vacuous before.

**Four fleet-side facts would bite site #2 on day one.** The local maintenance
`dist/` was built at 2026-09-15 11:05, four hours before `#812` landed at 15:10,
so `ensure-site --name` still behaves create-only there; the skill never passes
`--name` anyway, which is why two fleet rows still carry their bare slug as the
client-facing Name sixteen days later. Checking `--version` does not detect this,
because the CLI reads its version from `package.json` at runtime and this stale
build cheerfully prints `0.96.0`. `sync-configs` still decides by exact byte
match for eslint, playwright, lighthouse and prettier: today's starter plans zero
writes, but VLF's `origin/main` plans two, and one of them replaces a 3020-byte
`playwright.config.ts` carrying a four-project no-JS/phone rendering matrix with
the 74-byte re-export — the suite still passes afterwards and simply covers less.
Across 24 local checkouts the planner would overwrite 38 such files. The starter
sits on maintenance 0.93.1 against a released 0.96.0, and on `reddoorla/.github`
v1.4.1 against v1.4.2 (22 of 23 org repos are on the old pin); v1.4.2 is the
commit that stops apt reading Google's Chrome repo, the failure that took out
every fleet CI run three times in forty minutes on 2026-09-09.

**Two of the traps the verifiers found are not about code at all.**
`ensure-site` throws unless the display name slugifies back to the slug, and
`siteSlug` lowercases and collapses non-alphanumerics, so the skill's own example
slug cannot take the client's real name — the slug decides the client-facing
name, in auto-reply copy and report subjects, and it also becomes the GitHub repo,
the Netlify site, the forms-ingest path and the suggested Prismic repo name.
Deciding it late means renaming five systems; the operator has now settled on
`roalson-interests`. The second: `FIGMA_PAT` is the only working Figma REST
credential on this machine — a read-only `/v1/me` with it returns 200 — and it is
what `scripts/figma-compare/pull-figma.mjs` in _this_ repo consumes at Stage A.
It appears on the maintenance meta-week list of "the four keys nothing reads",
tagged as measured, because that census grepped only the maintenance repo and
never saw the consumer that lives here. Carrying out that five-minute rider would
have deleted Stage A's credential days before it is needed.

**Honest accounting about the audit itself.** The verifiers' most useful output
was not the confirmations but the list of claims resting on absence of evidence:
grep finding no analytics IDs or font-kit strings is not proof the routes are
clean; `gh repo create --help` listing `--public` is not a repo created;
`node --check` passing on the figma-compare scripts is not the harness run
against a comp; "`/dev` routes 404 in production" was verified by observing that
the guard file exists in both repos, with no production build loaded; the
scroll-reveal no-JS spec was read, not mutated to watch it go red. Several
severities were corrected downward on contact — the missing capability-index
mention in the skills is belt-and-braces now that `docs/COMPONENTS.md` is tracked
and `CLAUDE.md` points every session at it, and the chrome-link prerender failure
names its own referrer in the error, so it costs one failed build rather than an
afternoon. Two side effects are worth recording because someone will otherwise
pay for them without knowing why: the starter-health agent's unsandboxed run of
`playwright install chromium` made Playwright 1.62.1 evict the cached
`chromium-1243` and `chromium_headless_shell-1243` builds from
`~/Library/Caches/ms-playwright`, so every other checkout pinned to 1243 will
re-download them on its next install; and one agent briefly wrote a probe script
into the `reddoor-maintenance` checkout before deleting it seconds later.

**Nothing was fixed today.** No file in this repo changed; this entry is the only
artifact. The skill patches — the `--name` argument, the rebuild step, the gate
order, the Typekit and Turnstile traps — are being made in the `claude-skills`
repo, and the template-side work (bump maintenance to 0.96.0 behind a
sentinel-aware a11y audit, the CI pin to v1.4.2, and the VLF backports named
above) is a separate batch that has not landed.

## 2026-09-17 — The maintenance bump and the CI pin, held together by a gate that was scanning a 404 (#148, `chore/bump-maintenance-0.96-ci-v142`)

Two pins were stale — `@reddoorla/maintenance` at `^0.93.1` against a published
0.96.0, and the reusable CI workflow at `v1.4.1`. They went in one PR because
bumping the first one alone turns this template's own CI red, and the reason it
does is worth more than either bump.

**The pairing.** 0.96.0 carries the route-status guard from
reddoor-maintenance#807 (closing #680): a route listed in
`package.json` → `reddoor.a11yRoutes` that does not answer 200 is recorded as
`route-missing`, impact `serious`, and axe is **not** run over the error page.
This template ships `a11yRoutes: ["/"]` and sits on the `your-prismic-repo-name`
sentinel permanently, so `/` 404s by design — `src/routes/[[preview=preview]]/+page.server.ts`
calls `error(404)` while `isPlaceholderRepo`, and `tests/smoke/routes.ts`
asserts exactly that 404. The two are not in conflict; they were never
introduced to each other.

**Measured, both directions, on this tree with 0.96.0 installed.** The rule is
that a guard you have not watched go red is not a guard you have tested, so the
`["/"]` case was restored on purpose and run:

```
a11yRoutes ["/"]  → exit 1
  a11y: 1 violations across 3 routes (2 fixtures + 1 from package.json) — route-missing on / (/ returned 404)

a11yRoutes []     → exit 0
  a11y: 0 violations across 2 routes (+1 hydration smoke)
```

**The belief that was wrong before contact.** The instinct was that this bump
merely _broke_ the template's a11y gate. It did the opposite: it exposed that
the gate had never been measuring anything here. For as long as `["/"]` has been
in this file against the sentinel, `pnpm test:a11y` was loading the 404 page,
running axe over it, finding nothing to flag on a bare error page, and reporting
a pass. The line `0 violations` was true and meant nothing — the exact shape
CLAUDE.md's "a pass needs positive evidence" rule names. 0.96.0 did not create a
red; it converted a false green into an honest one.

**Honest accounting: that diagnosis is not this session's.** It was made and
measured in the 2026-09-17 readiness audit (#147), whose verifier pinned 0.93.1
with `a11yRoutes ["/"]` in a clone and watched `pnpm test:a11y` exit 0 printing
"0 violations across 2 routes" for a home page that does not exist, then pinned
0.96.0 with the same config and watched it exit 1. This session measured only
the two runs above — 0.96.0 with `["/"]` and with `[]` — and did not re-run
0.93.1. Anyone re-deriving the blast radius should read #147's entry, not this
one; it also records the part that made the timing matter, which is that the red
would otherwise have landed on the grouped `renovate/all-minor-patch` PR on
2026-09-21, stalling eight unrelated updates behind one 404.

**The fix here is a workaround, and the better one is filed.** The template set
`a11yRoutes` to `[]` and `docs/NEW-SITE.md` grew a section saying why, and
saying that a real site adds `"/"` back at `/new-site` step 6 once the Prismic
repository exists and a `home` document is published — at which point the 0.96
guard becomes a genuine positive-evidence check instead of a scan of a 404.
Empty is not "gate off": the audit still scans `/dev/a11y-fixtures` and
`/dev/animate-in` and still hydration-smokes `/`, which is why the green above
reads `2 routes (+1 hydration smoke)`.

But `[]` is the only answer available to a template that can never have a real
route. It is the wrong answer for a real site, because an empty list is
precisely the configuration that once let a critical `image-alt` violation ship
to five production pages with CI green. The better fix is to make the audit
sentinel-aware the way `tests/smoke/routes.ts` already is — read
`slicemachine.config.json`, and on `your-prismic-repo-name` either expect the
404 or skip the route _with a labeled note in the summary_. That is
reddoorla/reddoor-maintenance#863. It matters well beyond this repo: `/new-site`
step 3c points the gates at real routes at bootstrap, step 6 replaces the
sentinel, and **every new site lives between those two steps** — so its first
maintenance-bump PR goes red for something that is not a defect in the site, and
whoever picks it up either debugs a non-bug or learns to route around the gate.

**The CI pin, and why it is not cosmetic.** `v1.4.2` adds one step before
`playwright install --with-deps`: `sudo rm -f /etc/apt/sources.list.d/google-chrome.list`.
On 2026-09-09 Google's Chrome apt repo served a `Packages.gz` whose hash did not
match its own signed `Release`, apt refused the entire update with "Hash Sum
mismatch", and every fleet CI run died there before a single test ran — three
times in forty minutes. Nothing in this stack installs `google-chrome`;
Playwright brings its own Chromium. Dropping the source takes a third party we
do not depend on out of the critical path. Pinned to the full SHA
`c714d9e472885bbf66f386e9f056a16aab7986d2`, tag comment kept, per the fleet
convention — a tag is a movable ref and a short SHA is not a pin.

**Found and not fixed.** The `/new-site` skill's step 3c still carries a "known
reporting trap" note claiming the a11y pass summary always reads
`0 violations across 2 routes` no matter how many routes ran (reddoor-maintenance#697),
and tells the operator to poll for the audit's temp spec file to learn the
truth. The run above disproves it — 0.96.0 prints
`3 routes (2 fixtures + 1 from package.json)`. The note lives in the
`claude-skills` repo, so it could not be fixed in this PR; it is recorded in
reddoorla/reddoor-maintenance#863 so it is not lost.

**Merge order.** This branch was cut from `origin/main` while #147
(journal-only) was still open against the same file. The conflict in
`docs/workJournal.md` duly happened; it was resolved by rebasing onto #147 and
keeping both entries in the order they merged, since they are appends to the
same tail and neither contradicts the other.

## 2026-09-17 — Two template defects the second site paid for: a frozen copyright year and a text token that cannot be trusted with a brand colour (`fix/footer-year-and-text-contrast`)

Both of these were found by bootstrapping roalson-interests earlier today, and
both are template problems rather than that site's, so they are fixed here.

**The copyright year could only be right once.** `SiteConfig.footer.text` is a
plain string and `<Footer>` rendered it verbatim, falling back to
`© ${new Date().getFullYear()} Company Name`. So a site had two options: leave
the placeholder, which says "Company Name" on every page, or set `text` to its
own line — which freezes whatever year it typed. Correct in the January it is
written, wrong every January after, in a repo nobody is looking at. Roalson took
the second option at bootstrap and its footer now reads a hardcoded 2026.

`footer.owner` is the fix: the site names the entity, `<Footer>` supplies the
year. `text` stays, documented down to what it is actually for — a rights line
that is not of the form `© <year> <owner>`, which is why composition-hospitality
has one. Its test asserts the CURRENT year computed at assertion time rather
than a literal, because a literal expectation would pass for a year and then
start failing on a date nobody associates with the change.

**`--color-secondary` asserts something the template never checked.** The name
says the token is text-capable. A brand's "secondary colour" very often is not,
and the template spends this one as text in eight places a new site never
touches — footer copyright, `Field.svelte`'s description, the eyebrows on
LeadText, TextColumns and Testimonial, the testimonial role line, the contact
intro, a dev fixture. So assigning a light tint to it does not fail somewhere; it
fails on every page that renders a footer.

Roalson's dust `#B2AC9F` measured **1.97:1** on the page ground. The a11y gate
caught it, and that is later than it sounds: the gate needs a built site and a
browser, it names one node rather than the class, and on a fresh clone it is
pointed at fixtures — on a site that had not yet published a home document it
would not have run on a real page at all.

`src/lib/theme-contrast.test.ts` now parses the `@theme` block and measures
every text/ground pair the template actually composes, failing below 4.5:1 in
milliseconds with no browser. Both halves were proven by mutation rather than
asserted:

- setting `--color-secondary` to Roalson's dust fails two cases with
  `--color-secondary on --color-background is 2.26:1, below AA (4.5:1)` — and
  the message names the fix, which is to split the token rather than to change
  the pair being measured;
- changing one `text-secondary` to `text-accent` fails the completeness case
  with `unmeasured: accent`, so a new text token cannot quietly arrive without
  someone saying which ground it lands on.

**One measurement worth recording, which is NOT asserted.** In the shipped
placeholder palette `secondary` `#6b7280` on `light` `#e5e7eb` is **3.90:1** —
already below AA. `bg-light` is used 17 times and `text-secondary` 12 times, but
no component currently nests one in the other: in `/dev/animate-in`, the only
file with both, they are siblings. So the pair is not asserted, because
asserting it would fail the template's own defaults for a composition that does
not exist. It is one nesting away from being real, and that is written into the
test beside the list rather than left to be rediscovered.

**Honest accounting.** The class was not obvious from the failure. The first fix
here repointed the dev fixture at a new `-aa` token, which left the gate red,
because the fixture was never the failing element — the footer was.
`grep -rn "text-secondary"` returns eight files and was available the whole
time. CLAUDE.md already says to enumerate the class before fixing an instance;
this session still had to pay for it once before doing so.

## 2026-09-29 — The none-hued Tailwind palette gets explicit hues, so axe can measure the Hero (#152, PR to follow)

Tailwind 4.3 writes 13 palette entries with a `none` hue: every `neutral-*`,
`zinc-50` and `mauve-50`. The Hero slice's `bg-neutral-900`, for example, is
`oklch(20.5% 0 none)`. Browsers render `none` as 0. axe-core 4.13.0, the
latest release, cannot parse it. The Hero's white "Explore" CTA sits on that
band, so axe finds the CTA's white first. It then parses every element under
the CTA to build the stacking context, reaches the band, and throws. The
color-contrast rule is skipped for the whole `/dev/a11y-fixtures` page. The
gate fails only on violations, so the page read as clean. Contrast had not
been measured there at all.

@reddoorla/maintenance#916 turns that crash into a `rule-errored` failure. It
also turns text sitting directly on such a colour into a
`contrast-unmeasured` failure. Measured in a copy of this repo at `f96b4ac`
with a packed build of that PR:

- On main: `rule-errored on a11y fixtures`. The crash node was the CTA
  (`.inline-block`), and 0 color-contrast nodes were measured on the page.
- With this change: `0 violations across 2 routes`. 64 color-contrast nodes
  were measured on the fixtures page.
- On main with the locked 0.97.0: `0 violations`. That was the blind green.

The fix overrides the 13 tokens in `@theme` with Tailwind 4.3.3's own values,
with the hue written as 0. The screenshots of `oklch(L 0 none)` and
`oklch(L 0 0)` are byte-identical at all 11 lightness values, so nothing on
screen moves. Once Tailwind or axe is fixed upstream, the override can go,
but only after the gate has been seen passing without it.

The override sits inside the `@theme` block that `theme-contrast.test.ts`
scans, and it stays there. That put the 13 tokens in front of a guard that
read only hex. A later `text-neutral-600` would have failed as unclassified,
and classifying it would then have failed as "cannot measure oklch". This
was found by review, by adding a throwaway `text-neutral-600` line. The guard
now reads an achromatic `oklch(L 0 H)` as the sRGB encoding of L³ in linear
light, which gives Tailwind's own greys: #fafafa, #525252, #171717, #0a0a0a.
It still refuses a `none` hue. With the fix, the same probe passes both
steps (15 tests), and the probe was removed. This is the first part of #152.
Field's `red-600` failing AA off white, the issue's second part, is not
touched here.

## 2026-10-04 — A cloud session can run `pnpm test:a11y`: the starter gets a cloud setup hook (reddoor-maintenance decision 70)

A Claude cloud container could not run this template's axe gate.
`pnpm test:a11y` printed `a11y: no results written (exit 1)`, and in the
published 0.97.0 of `@reddoorla/maintenance` the only text behind it was
an npm warning. The cause, measured from reddoor-maintenance on
mantis-landscaping (reddoor-maintenance #1132, #1136): the lockfile
resolves `@playwright/test` 1.63.0, which launches
`chromium_headless_shell-1243`, and the image's `/opt/pw-browsers` held
only revisions 1194 and 1234. The sandbox was not the problem; Playwright
handles root itself. With 1243 aliased to 1234 the audit passed, so the
missing revision was the only thing in the way. The operator approved this
hook as decision 70.

`.claude/hooks/cloud-session-setup.sh` runs on startup and resume, and only
when `CLAUDE_CODE_REMOTE=true`, so CI and the laptop never run it. It is
reddoor-maintenance's hook minus that repo's GA key, `gh` and unshallow
steps. It puts `.nvmrc`'s Node on `PATH` (the image ships 22), runs
`pnpm install --frozen-lockfile`, installs the chromium and headless-shell
revisions the pinned Playwright names when they are missing, exports
Playwright's Chromium as `CHROME_PATH` when no Chrome is on `PATH` (lhci
finds none otherwise), and adds the egress proxy's CA to Chromium's NSS
store. It says nothing when all of that worked.

Measured in a container on this branch. The first run took 33 s,
downloaded both 1243 builds, and wrote `PATH` (Node 24.21.0) and
`CHROME_PATH` to the env file. A second run took 3 s and downloaded
nothing. Then, with only what the hook set up, `pnpm test:a11y` passed:
`0 violations across 2 routes (+1 hydration smoke)`, in 35 s. Before the
hook, the same command on the same image failed.

Sites already generated from this template do not get the hook. Each would
need its own PR, and that backfill is a separate decision for the operator.
The Blux track (`reddoor-starter-blux`) can take it with a cherry-pick.

The hook needed `.claude/settings.json` tracked again. #32 untracked it and
ignored all of `.claude/`, because the file then held the operator's
personal permission allowlist, which must not ship to client sites. The
ignore is now narrowed: `.claude/*` stays ignored except `settings.json` and
`hooks/`. The tracked `settings.json` registers the hook and nothing else;
personal permissions belong in `.claude/settings.local.json`, which is still
ignored. One consequence for a laptop checkout that still has #32's
untracked `.claude/settings.json`: the pull will refuse to overwrite it, so
that file has to move to `settings.local.json` first.

## 2026-10-04 — The simulator leaves the public pages' bundle; an encoded path gets the simulator's framing (#168)

Two findings from the adversarial review of caltex-landing#69, both inherited from #166.

**The simulator rode every Prismic page.** #166 imported `SliceSimulator` from the `@prismicio/svelte` barrel. Measured from `.svelte-kit/output/client/.vite/manifest.json`, the home and `[uid]` nodes' static imports went from 37,093 to 40,331 B gzipped between `f538398` and `631f9a5`, and both now reached the chunk holding `@prismicio/simulator/kit` (13,655 B gz). Before #166 that code lived only in the simulator route's node. caltex saw the same thing as +3.3 KB of modulepreload on `index.html`.

The cause is how Rolldown assigns modules to chunks: it follows the static import graph, and the barrel statically re-exports `SliceSimulator`, so once the simulator route uses it, it lands in the barrel's chunk, which every page that renders a `SliceZone` loads. Four fixes were tried, each measured the same way. A dynamic `import("@prismicio/svelte")` in the route made it worse (41,428): it is the same barrel module. A deep path to `dist/SliceSimulator.svelte` produced a byte-identical chunk, because the barrel's edge decides, not the importer's path (and the package's `exports` do not allow a deep import anyway). A local copy of the component importing `@prismicio/simulator/kit` moved the component out but left the kit in the shared chunk (39,881). A `codeSplitting` group swallowed `SliceZone` and its dependencies into a 75 KB chunk, and Rolldown refuses the group's `includeDependenciesRecursively: false` under SvelteKit's `preserveEntrySignatures: "strict"`.

What worked: `scripts/prismic-barrel.ts` declares the barrel module alone side-effect-free. It is nothing but `export { default as X } from "./X.svelte"` lines, so the declaration is true, and Rolldown then binds `SliceZone` straight to its own module and the barrel stops being an edge. Home and `[uid]` drop to 36,145 B gz, 948 below the pre-#166 baseline, and the simulator code is reachable only from the simulator node. The re-exported components keep their own side effects. If an upgrade ever puts anything but re-exports in the barrel, the plugin fails the build rather than declare it.

Why the baseline was clean in the first place: the old adapter imported its own copy of the simulator, a different module from the barrel's, so the barrel's edge never reached it. Nothing about the old setup was deliberate.

`scripts/prismic-barrel.test.ts` reads the built manifest when CI has built first (the shared workflow builds before `pnpm test`), asserts the simulator node does reach the simulator code (the positive control) and every other client entry does not.

**An encoded path missed the framing exception.** `isCmsFramedRoute` matched `event.url.pathname`, which is the raw path, while SvelteKit routes on the decoded one. From `vite preview` on `main`, `/slice%2Dsimulator` rendered the simulator with `X-Frame-Options: SAMEORIGIN` and `frame-ancestors 'self'`. That fails closed here, but a site whose hook touches only the simulator fails open to no framing header. The hook now asks `event.route.id === "/slice-simulator"`. Measured from `vite preview` after the change: `/slice-simulator` 200, no XFO, widened frame-ancestors; `/slice%2Dsimulator` and `/slice%2dsimulator` the same; `/slice-simulator/` a 308 to the canonical path, as before; `/Slice-Simulator` 404 and SAMEORIGIN; `/privacy` SAMEORIGIN with `frame-ancestors 'self'`.

Seven mutations, all red: the plugin removed (the build test), the hook back on the pathname, the check always true, a null route treated as framed, the re-export guard disabled, the plugin applied to every id (the suite fails to load), and the simulator markers changed to miss (the positive control).

An adversarial review found no blocker and five minor findings, all folded in. First, the framed route is a route id, so moving the page into a route group (`/(cms)/slice-simulator`) would have unframed it silently; a test now requires each id in `CMS_FRAMED_ROUTES` to name a directory with a `+page`. Second, the encoded-path unit test could not prove SvelteKit's decoding, since the hook no longer reads the URL; `tests/smoke/slice-simulator.spec.ts` now asks the server for `/slice%2Dsimulator` and `/slice%2dsimulator`. On `main` it fails both encoded paths, and on this branch it passes. Its control first failed on both, because it checked the whole CSP for `*.prismic.io`, which `connect-src` and `img-src` legitimately name; it now looks only at `frame-ancestors`. Third, under `CI` the build test fails instead of skipping when there is no build to read. Fourth, the re-export guard no longer accepts `export {} from` or `export * from`, since each can pull a module in for its side effects alone, and declaring the barrel side-effect-free would then drop it. Fifth, the production client was proven in a browser. The whole Playwright suite ran against `vite preview` of this branch and of `main`. Both fail the same seven `/dev` fixture specs, which 404 in a production build, and pass everything else. The shared config's own preview mode cannot start on the placeholder starter, because its readiness probe waits for `/`, and `/` is a 404 here.

## 2026-10-05 — A pre-commit hook runs prettier on what is staged, as on roalson-interests (`claude/trusting-hawking-aauv3f`)

Ported from roalson-interests#259. That site's #251 went red in 20 seconds on `prettier --check` before any test ran, and formatting is the one CI failure a machine can fix without judgement. `pnpm install` now runs `prepare`, and `simple-git-hooks` writes `.git/hooks/pre-commit`. The hook runs `lint-staged`, which runs `prettier --write --ignore-unknown` on the staged files. Every site generated from this template gets it on its first install. The cloud-session setup hook already runs `pnpm install --frozen-lockfile`, so cloud sessions get it too.

The same four cases were re-measured here, because this repo pins pnpm 12.5.1 where roalson pins 11.11.0:

| case                              | result                                                  |
| --------------------------------- | ------------------------------------------------------- |
| staged, badly formatted line      | committed as `export const uglyThing = { a: 1, b: 2 };` |
| unstaged edit in the same file    | left unstaged and untouched                             |
| staged syntax error               | hook rc 1, HEAD unmoved                                 |
| worktree with no `node_modules`   | commits, with the `pre-commit:` line                    |
| install with no `.git`, `CI=true` | `No .git root folder found, skipping`, rc 0             |

The hook calls `node_modules/.bin/lint-staged` rather than `pnpm exec lint-staged` for the reason the roalson entry gives. Hooks live in the shared `.git/hooks` and fire in every worktree. There, pnpm's dependency-status check aborted a commit in a worktree with a symlinked `node_modules`, and a worktree with no install would have been blocked outright.

`simple-git-hooks: false` sits under `allowBuilds`, because the root `prepare` does the install and pnpm refuses an unlisted build script (`ERR_PNPM_IGNORED_BUILDS`).

Not done: `reddoor-starter-blux` does not carry this yet. Per its README it adopts native changes by cherry-pick, never by merge.

## 2026-10-05 — Tests build; they don't freeze: the template ships a `@smoke` gate, a nightly tier and a scaffold tier (`claude/trusting-hawking-aauv3f`)

> Follows 2026-10-05 — A pre-commit hook runs prettier on what is staged.

A fleet survey that day found one shape on every site but roalson-interests. `test:smoke` ran every Playwright spec inside the required `ci / ci`, and CLAUDE.md had no rule saying where a design pin belongs, so every pin went in the gate. Six sites were rated high freeze risk. The template is where that starts, because every site copies it. The template now ships the tiers roalson-interests#256 introduced, together with CLAUDE.md's "Tests build; they don't freeze".

**The gate.** It is vitest without design pins, plus 12 of the 17 Playwright tests tagged `@smoke`:

- slice-simulator (4)
- a11y fixtures (2)
- pages (3)
- landscape (2)
- reveal-no-js with scripting off (1)

`test:nightly` runs the reveal's first-frame trace and the modal scroll lock, which moved into its own `modal-scroll-lock.spec.ts`. `test:scaffold` holds the modal-centring geometry. `nightly.yml` runs nightly and on dispatch, and blocks nothing.

**The inherited pins, rewritten as properties.** These are the files every site copied:

- **focus-floor:** the ring's contrast against the light grounds must be at least 3:1, replacing the `outline: 2px solid` regex.
- **reduced-motion-reset:** each forced duration and delay must be under 1 ms, replacing the `0.01ms` regex.
- **reveal-hidden-state:** runs `animateIn` and compares its inline writes with the gated CSS, instead of regexing `animateIn.ts`.
- **theme-contrast:** checks converter correctness on literal inputs, replacing pinned token RGBs and a count of 13.
- **Field:** the border is a theme token at 3:1 or better.
- **Modal:** the close button has a hit box of at least 24px, replacing the exact class list.
- **animateIn and ContentWidth:** the literal 2400ms and `translateY(50%)` are gone, and a no-op is checked against the element's own prior state.

Measured on scratch worktrees, with each mutation reverted:

| change                                                 | `main`     | this branch                           |
| ------------------------------------------------------ | ---------- | ------------------------------------- |
| Field border `border-secondary` → `border-dark`        | 1 unit red | green                                 |
| close button `min-h-11 min-w-11` → `min-h-12 min-w-12` | 1 unit red | green                                 |
| focus ring 2px → 3px                                   | 1 unit red | green                                 |
| reveal duration 2400 → 1200                            | 2 unit red | green                                 |
| reveal travel 50% → 40% in JS only                     | —          | 1 unit red (the coupling, on purpose) |
| Field label loses its `for`                            | —          | 10 unit + 1 smoke red                 |
| close button loses `aria-label`                        | —          | 3 unit red                            |
| focus ring colour → `--color-light`                    | —          | 1 unit red                            |

`pnpm verify` passes: 564 unit tests, 12 Playwright, and 0 a11y violations across 2 routes, in 279 s. The 17-test suite took 57 s before this change, so the time saved on the template is small. What changes is what a red means on every site that starts from it.

**Found and filed, not fixed here:**

- #170: the focus floor draws a near-black ring on dark grounds, 1.01:1 on Hero and 1.21:1 on CtaBanner dark. The new contrast test measures the light grounds only, so it does not turn red on this. It is a real accessibility defect with an issue, not a test that hides it.
- #176: filed from the beachfront-dentistry pass.
- #178: landscape's `@smoke` tests each wait a fixed 8 s.
- #179: `capability-index.mjs` rewrites `docs/COMPONENTS.md` on any argument but `--check`, including `--help`.

## 2026-10-05 — The root layout writes `html[data-hydrated]`, and the smoke routes wait on it (`fix/hydrated-marker`)

Every smoke route's hydration marker was `footer`. The footer is server-rendered, so it is visible with scripting off, with the bundle missing and before hydration: the field could only ever observe that the page rendered (reddoor-maintenance#947). On roalson-interests, where the same fix landed as #57, preview alone returned 208 in 12 of 14 cold runs and preview plus a wait on `html[data-hydrated]` returned 208 in 10 of 10. The template now carries roalson's mechanism: the root layout's `onMount` sets `document.documentElement.dataset.hydrated`, and `tests/smoke/routes.ts` points every route at `HYDRATED = "html[data-hydrated]"`. Roalson's selector is `html[data-hydrated] footer`; the template uses the bare root because the second half of P1-24, in reddoor-maintenance's smoke recipe (in progress when this landed), is to scaffold the same string where a site's layout writes the marker. Every marker wait now takes a 20 s timeout: the old marker was in the server HTML and never waited on the client compile, and the new one does. Roalson needed 20 s for a cold dev server's first transform (5–7 s), and the starter's gate runs `vite dev`. Roalson's 12-of-14 against 10-of-10 numbers were measured on preview, not dev. The longer wait is a readiness wait, not a timing assertion, so it is not the widened window the "flaky timing test leaves the gate" rule forbids: a green run returns the moment the marker matches.

The marker is proven from both sides before any route trusts it. `tests/smoke/hydrated.spec.ts` (`@smoke`) shows it set on `/privacy` with script and absent with `javaScriptEnabled: false`, the server-rendered footer present in both. `src/routes/layout-hydrated.test.ts` and `layout-hydrated-module.test.ts` show the browser does not write it early: not at module evaluation, and not during the layout's init, before its tree has mounted. The marker means "the root layout mounted", not "hydrated cleanly": in the app, kit catches a page that throws and mounts `+error.svelte` in the same layout, and Svelte re-renders after a mismatch, so the marker is set in both. Console errors on the smoke routes are what catch those. Early matters to reddoor-maintenance#1148, where form-e2e's injection before hydration caused the very `refilled` wipe it then reported; a marker written during the layout's init would let that probe inject into a tree Svelte is still claiming.

Mutations, each run against these tests: `data-hydrated` on `<html>` in `app.html` turned the no-JS smoke red; an unguarded write in `<script module>` crashed SSR (`document is not defined`, the webServer never came up); a guarded module-level write turned the module-evaluation test red; a guarded write in the instance script, outside `onMount`, turned the throwing-child test red; removing the write turned the smoke routes and the mounted test red. `html[data-hydrated]` passes Playwright's `toBeVisible()`, measured, not assumed: 14 of 14 `@smoke` passed in the container.

Not done here: `reddoor-starter-blux` takes this by cherry-pick in a follow-up, and the fleet's existing sites get it as per-repo PRs, not from the template.

## 2026-10-12 — SvelteKit 3 and adapter-netlify 7: the config moves to the `sveltekit(...)` plugin, and env vars are declared (`claude/p1-45-kit3`)

> Superseded in part by 2026-10-12 — Kit 3's `paths.origin` is not set: the contact form answered 403 on hosts the build did not list.

Renovate opened kit 3 and adapter-netlify 7 in six client repos overnight and all twelve PRs went red on `config_file_unsupported`: kit 3 refuses to start beside a `svelte.config.js` (reddoor-maintenance P1-45). That error is only the first one. Past it, on this template, kit 3 also needed: `tsconfig.json` extending `$app/tsconfig` (kit 3 writes its generated config into `node_modules`, and stops supplying `include`); param matchers in one `src/params.ts` through `defineParams` (the `src/params/` directory is no longer read, and `[[preview=preview]]` failed the build with `param_matcher_missing`); `Handle` from `@sveltejs/kit/hooks`, `BeforeNavigate`/`AfterNavigate` from `$app/navigation`, `$app/environment` renamed `$app/env`; and `page.url`, now a readonly URL-like, so `Seo`'s prop takes `Pick<URL, "origin" | "pathname">`. Svelte 5.57.1, Vite 8 and vite-plugin-svelte 7 were already what the lockfile had, so no other major came with it.

**The defect that would have shipped green.** Kit 3 exposes only the environment variables a `src/env.ts` declares, through `$app/env/private` and `$app/env/public`. `$env/dynamic/*` still resolves, but its `env` is now a view of that same list, so with no `src/env.ts` every read is `undefined`. The build says "Import `PUBLIC_TURNSTILE_SITE_KEY` will always be undefined" ten times as a warning and exits 0. Measured on a production build served by `vite preview` with `FORMS_INGEST_URL`, `FORMS_INGEST_TOKEN` and `PUBLIC_TURNSTILE_SITE_KEY` all set: without `src/env.ts`, `/health` answered `ingestUrl:false, ingestToken:false, turnstile:false`; with it, all three were `true`. On a site that is a contact form with no ingest URL and no Turnstile, and a green build. `src/env.ts` declares the three, each optional, and `scripts/kit-config.test.ts` fails when a file in `src/` reads a variable through `$app/env/*` that is not declared, or reads through `$env/*` at all.

**Where the config lives.** Kit 3's options are top-level arguments to `sveltekit(...)` (a `kit:` key is an error, `config_kit_namespace`). The object is in `sveltekit.config.js`, which `vite.config.ts` imports and passes, not inline in `vite.config.ts`, because `eslint.config.js`, the privacy-services plugin and the CSP and hatch tests all import it with a bare `node`, and the hatch tests prove a module-load throw by spawning exactly that import. `scripts/kit-config.test.ts` reads the options off kit's own `vite-plugin-sveltekit-setup` plugin after loading `vite.config.ts`, so it checks what kit received, not what a file says.

**`prerender.origin` became `paths.origin`, and that is not a rename.** Kit 3 removed `prerender.origin` in favour of `paths.origin`, which still feeds canonical and og:url at prerender, but also becomes the origin the CSRF check compares a form POST against (kit 2 compared against the request's own host). A Netlify build answers at the production URL, the `*.netlify.app` mirror, the per-deploy URL and the branch/preview URL, and the contact form worked on all of them. Setting `paths.origin` alone would make it answer 403 everywhere but `URL`. So `csrf.trustedOrigins` carries `DEPLOY_PRIME_URL`, `DEPLOY_URL` and `https://$SITE_NAME.netlify.app`, deduplicated against the production origin, and a value that is not an http(s) URL is dropped rather than failing the build.

**`$lib`.** Kit 3 no longer provides `$lib` (it points to `#lib` subpath imports) and deprecates `alias`. Both `$lib` entries are added to `alias` so the 113 existing `$lib/` imports keep working; the build prints a deprecation warning for `alias` on every run. Moving to `#lib` is a codemod for later, named in reddoor-maintenance's migration plan.

Also: `error(404, { message })` is now `error(404, "…")` and `json()` is `Response.json()`, both deprecated in kit 3. Adapter 7 writes static output by its own `publish` option (default `build`, which `netlify.toml` already names), not by reading `netlify.toml`.

Mutations, each run against `scripts/kit-config.test.ts` and `scripts/csp-policy.test.ts`: a `svelte.config.js` beside the new file stops vitest at startup (kit's own refusal), red; dropping `csp` from the config, 6 red; `sveltekit()` given no argument, 3 red; `FORMS_INGEST_URL` undeclared, 1 red; the `$lib` alias removed, 1 red; `csrf.trustedOrigins` removed, 2 red. In the container: `pnpm lint`, `pnpm check` (0 errors), `pnpm build`, 73 unit files, 14 of 14 `@smoke`, and 0 a11y violations across 2 routes. The a11y audit failed on `main` in the same container before Playwright's browser was installed, so its pass here is measured against a working instrument.

## 2026-10-12 — Kit 3's `paths.origin` is not set: the contact form answered 403 on hosts the build did not list (`claude/p1-45-kit3`)

Corrects the entry above on one point. It set `paths.origin` from Netlify's `URL` and listed the deploy, preview and `*.netlify.app` origins in `csrf.trustedOrigins`, on the belief that those were every host a build is served on. They are not. An adversarial review drove the built server (`Server.respond`, a same-origin POST to `/contact`) after a build with `URL=https://example.com`: the production host and the mirror reached the action, and `https://www.example.org` with its own matching Origin answered **403**. That is a Netlify domain alias served without a redirect, and the same thing happens at go-live: a custom domain attached in the Netlify UI after the last build keeps the old `paths.origin` until someone redeploys, so every contact POST on the real domain is refused. Kit 3 offers no prerender-only origin: `paths.origin` is both what prerendering puts in `page.url` and the only origin the CSRF check accepts (`runtime/server/respond.js`, `get_self_origin`).

So the starter no longer sets it. Kit keeps its `http://sveltekit-prerender` placeholder and kit 2's per-host CSRF check. `sveltekit.config.js` exports `productionOrigin`, `vite.config.ts` hands it to the app as `__REDDOOR_SITE_ORIGIN__` through `define`, and `$lib/seo`'s new `siteOrigin` puts it in place of the placeholder, which reaches only canonical and og:url (robots.txt and sitemap.xml are per request). Measured on a build with `URL`, `DEPLOY_URL`, `DEPLOY_PRIME_URL` and `SITE_NAME` set: `https://example.com`, `https://ex.netlify.app` and `https://www.example.org` all reached the action (502, from the probe's dead ingest URL); `Origin: https://evil.test` against `https://example.com` still answered 403, so the check is on; `/privacy` on `www.example.org` carried `https://www.example.org/privacy` as its canonical, as under kit 2; and the origin is in the server's `seo.js` chunk. Nothing in this template is prerendered on the placeholder repo, so the prerendered canonical itself was not observed here; `seo.test.ts` holds the substitution.

The same review round closed four gaps in `scripts/kit-config.test.ts`, each shown red by a mutation and green on the restored tree: an undeclared variable read by destructuring (`const { X } = env`), by brackets (`env["X"]`) or through a named import; a `$env/*` read through a dynamic `import()`; any `$app/stores` import, which kit 3 turns into a runtime throw (`app_stores_removed`; gallerysonder has five); and the Netlify origin reaching kit, now asserted the other way round (kit gets no `paths.origin` and an empty trusted list under Netlify's variables). Mutations on the new origin tests: `paths.origin` put back, red; the `define` removed, red; the substitution removed from `siteOrigin`, red.

The CI failure the previous worker handed off was the test, not the build: kit 3 writes its generated client under `.svelte-kit/generated/build/`, and `scripts/prismic-barrel.test.ts` still looked in `.svelte-kit/generated/client-optimized/`. Lighthouse on `/privacy`, the deploy preview against production, twice each: performance, accessibility and SEO identical; best-practices 93 against 100, from Netlify's deploy-preview drawer framing app.netlify.com against the CSP, and the kit 2 deploy preview of #184 scores the same 93 for the same reason.

## 2026-10-14 — Ending a Prismic preview no longer throws or jumps to the top on kit 3 (reddoor-maintenance P1-47)

`@prismicio/svelte`'s `PrismicPreview` ends a preview with `goto(url, { invalidateAll: true, noScroll: true })`. Kit 3 removed `noScroll` and `keepFocus` in favour of `reset: false`. In dev, kit 3.0.1's `goto` throws `goto_options_removed` when either key is present, even if it is `false`. In a production build the check is compiled out, so the key is ignored and the navigation resets scroll. Both were reproduced on this repo before the fix: Chromium on `/privacy` with the `io.prismic.preview` cookie, scrolled to 600 px, then a `prismicPreviewEnd` event. Dev gave an uncaught `goto_options_removed`. `vite preview` of the build went from 600 to 0. After the fix both stay at 600, and `history.length` goes from 2 to 3, so the navigation still happens. The latest release, 2.2.3 (10-14), still passes `noScroll` and still peers kit `^2`.

The fix is a local copy, `src/lib/components/PrismicPreview.svelte`, that passes `{ refreshAll: true, reset: false }`. That is the same change upstream makes in prismicio/prismic-svelte#64 ("feat!: require SvelteKit 3", 10-14 02:38Z, not yet released). The update handler calls `refreshAll()` as that PR does, so swapping back to upstream changes no behaviour. No upstream issue was filed because the PR already covers it. We chose the copy over a pnpm `patchedDependencies` entry because 2.2.2 and 2.2.3 ship the same file with different formatting. A patch is keyed to one exact version, so the first Renovate bump on any site would fail its install. The copy does not depend on the installed version. Once upstream ships a kit 3 release, switch the import back and delete the copy.

`src/routes/layout-preview-end.test.ts` renders the root layout with a preview session and fires `prismicPreviewEnd`. It asserts that `goto` gets `reset: false` and gets no `noScroll` or `keepFocus`. It went red against the upstream component (`{ invalidateAll: true, noScroll: true }`). It also goes red when `noScroll: true` is put back in the copy, and when `reset: false` is dropped.

## 2026-10-27 — Two duration and timer-count pins become behaviour, and the /dev guard check is marked a GUARD (#225)

The fleet test audit (reddoorla/reddoor-workspace `audits/2026-10-26-fleet-test-audit/report.md`, batch C) found three tests here that break this file's own rule. Two were pins. `animateIn`'s "honors a custom delayMax" asserted `transitionDelay` was exactly `400ms` for an element halfway across a 1000px viewport at `delayMax: 800`; it now asserts that `delayMax: 0` reveals the element with no delay and that `delayMax: 100` keeps the delay at or under 100. ScreenWidthMedia's soft-cap test counted timers (two armed, then none); it now advances to one millisecond short of the hard cap and asserts the iframe has revealed, which only the soft cap can have done. To say "short of the hard cap" without restating 6000, the component exports the number from a module script as `VIDEO_REVEAL_HARD_CAP_MS`.

What went was safe, per the audit's sorting of the reviewer's mutants: of the three that the old assertions caught and the new ones do not, two are design values (a `delayMax` above 400 silently clamped to 400, and the stagger reading the right edge instead of the left; both change timing only, every element still reveals) and one is invisible (the soft cap no longer clearing the hard cap, so `reveal()` fires a second, idempotent time at 6s). There were no contract losses, so there was nothing to keep. Rerun on this branch, the six mutants came out as the audit predicted: those three survive, and the soft cap armed as an interval, `delayMax` ignored outright, and the soft cap disabled are all red.

The third, `guard.test.ts` "keeps the refusal inside a literal `if (!dev)` branch", reads source as text on purpose and stays exactly as it was. reddoor-maintenance's launch pre-flight `carriesGuard` (`src/recipes/launch.ts:355`) recognises the /dev guard only in that literal shape, so a refactor this test would block is one that blocks launch. It now carries a one-line `GUARD` comment saying so, so the next audit does not flag it again.

Two surprises. The capability index (`scripts/capability-index.mjs`) takes the first comment after a component's first `<script>` as the component's own summary, and prettier always puts the module script first, so a JSDoc on the new export became ScreenWidthMedia's description in `docs/COMPONENTS.md` ("The longest the poster waits for the video…"). The comment is a trailing one on the export line instead, and the index is unchanged. And in a worktree whose `node_modules` is a symlink, svelte-check reported 24 missing `./$types` errors: kit 3 writes its generated tsconfig into `node_modules/$app`, whose relative `rootDirs` then resolve to the linked checkout. A `node_modules` of per-entry links with its own `$app` gave 0 errors.

## 2026-10-27 — `@prismicio/svelte` 3, with the slice simulator's slot turned into a snippet (reddoor-maintenance P1-80)

v3 (published 10-27, peer `@sveltejs/kit ^3`) rewrites `SliceSimulator` as a Svelte 5 component that takes `children: Snippet<[{ slices }]>`, so the `<SliceSimulator let:slices>` form this template shipped fails `svelte-check` once the bump lands: `'$$_rotalumiSecilS0.$$slot_def' is of type 'unknown'` at `src/routes/slice-simulator/+page.svelte:7:26`. Measured here on this branch, with the bump and the old file: 1 error. With `{#snippet children({ slices })}`: 0. The snippet form does not typecheck on 2.x (`Binding element 'slices' implicitly has an 'any' type`, measured on beachfront-dentistry), so the bump and the change ship together. Every site cloned from this template got the same red Renovate PR; beachfront-dentistry#112, vineyard-custom-homes#102 and williamson-homes#52 went green with this exact commit, and the operator chose to take v3 there and in both starters (workspace `decisions/2026-10-27-1336-p1-80-prismic-svelte-3-major.md`).

Nothing renders `/slice-simulator` inside Prismic's builder, so the evidence that the page works on v3 is the type check and the build, not a test.

Not done here: `src/lib/components/PrismicPreview.svelte` is the local kit 3 copy from the 2026-10-14 entry, kept until "upstream ships a kit 3 release". 3.0.0 is that release, but its `kit/PrismicPreview.svelte` is not the same file (it adds route-prefix handling), so swapping the import back is its own change with its own check against `layout-preview-end.test.ts`, filed as an issue rather than folded in.

## 2026-10-27 — roalson-interests' starter fixes come home: four PRs, eight items (#229, #230, #233, #234; reddoor-maintenance#947)

roalson-interests' 2026-09-29 triage fixed defects in files it inherited from this template, and nothing went back upstream, so every new site still started with them. This session sent them back. Two of the eight items were already here: the hydration marker (#184) and the preview route's `linkResolver` (#164). The other six landed in four PRs. Item by item, the answers are in reddoor-maintenance#947's closing comment. This entry covers what cost something.

**The capability index was wrong about this repo, not only about roalson's.** It counted one test file per module, so `animateIn.ts` read 21 with 34 behind it and `transitions.ts` read 10 with 17. It could not see `<script module>` exports, so `DefaultButton`'s row offered `href` and hid the three class strings a caller rendering its own element needs. CodeQL flagged the new `<script>` regex twice before it passed: once for case, once for `</script\t\n bar>`. The regex feeds a docs index and sanitizes nothing, but a tag it cannot see is a surface the index drops, so it got the fix.

**The Lucide barrel cost this repo too.** Measured with one full `vitest run` each: transform went from 54.80s to 7.35s, and wall time from 67.2s to 39.2s. Nav had the same import, which roalson's Nav has no icons to show. The guard found it.

**axe's preload was latent here, and proving that took a control.** On `/dev/a11y-fixtures` the default builder made no request at all, because the starter ships system fonts. That green is the absence of an error, which this file says never grants a pass. With a Google Fonts sheet added to the page, the same builder logged the `connect-src` refusal and posted `/api/csp-report`. So the control spec adds that sheet itself, answered by `page.route`. Roalson's guard checked that axe was built in one place, but not that the place turned preload off: restoring the default left its three checks green. It now checks the builder's options, and that nothing else imports the package under another name.

**Item 7 was not what the brief said.** The brief said to take VimeoBanner and ScreenWidthMedia off `w-screen`. Roalson never did. It clipped the two sections on its fixture page and kept the components as they were. Here the fixture page scrolled 376px at 1440 and 47px at 390 under `scrollTo`, and 0 with either section clipped or hidden. `body`'s `overflow-x: clip` computes to `hidden` beside `overflow-y: auto`, which stops a wheel and not a script. Taking the components to `w-full` would have shrunk them on any fleet site that places one in a column. The operator chose the call-site clip (reddoor-workspace `decisions/2026-10-27-1421-p1-82-947-full-width-components.md`).

**The dead-class test took five review rounds, and every finding was in the instrument.** The product half of #230 (`--ease-fast-slow`, `bg-surface` dropped, the reveal wording) drew no finding after round 1. The test that proves it drew 14 majors across five rounds, each a false pass or a false fail:

- `2xl:` read as dead, because Tailwind escapes a leading digit as `\32 `.
- Comments, JS strings and other components' scoped `<style>` blocks exempted dead classes.
- A fallback-equality check pinned the easing curve, a design value, into the gate.
- `@plugin` crashed it.
- Block-level `:global` was found by string match.
- Regex-read markup missed `class=x` and read comparison operands.
- `:global()` inside `:is()` was treated as scoped.
- A class prop handed to a child counted as defined by the parent's pruned `<style>`.

What ended the cycle was reading markup and CSS from `svelte/compiler`'s `parse()` rather than a better regex. On this repo the AST reader sees the same 274 classes the regex did, plus `w-3` from Slider's template literal. Round 5 still found five defects, on input neither this repo nor roalson writes. At the five-round stop the operator chose to land 92f91c1, with all of them fixed and 34 probes passing, and no sixth review (reddoor-workspace `decisions/2026-10-27-1532-p1-82-947-pr230-review-stop.md`).

**Beliefs corrected on contact.**

- "Roalson measured that un-marked content fades out at hydration" was half true. It measured an element 1.14 viewports below the fold. Above the fold, the observer reverses the hide once it reports, so the dip lasts as long as the main thread is busy. The prose says that now.
- `ease-fast-slow` was a valid class the moment the token was renamed. So the brief's mutation 2 ("re-add `ease-fast-slow`") could not go red. A dead v3 name (`ease-in-expo`) and the token back at its v3 name stood in for it.

**Honest accounting.**

- This container has Node 22; CI runs 24.22.1, so CI was the only Node 24 evidence.
- I emptied the test's `HOOKS` list believing `mt-copy` was roalson-only, because a `grep … | head -4` cut off the starter's own MediaText hit. The next run went red, and the entry came back.
- A `pnpm exec` in a worktree that borrowed this checkout's `node_modules` silently re-linked `@prismicio/svelte`, and the `$app/tsconfig` kit 3 writes into `node_modules` points at whichever tree generated it. Worktrees here need their own install for `svelte-check`.

Filed, not fixed: #231 (`exportsOf` export forms), #232 (guards anchored on starter files, which matters for the fleet rollout), #235 (`--screen-*` breakpoints are dead in v4, and fixing them moves `sm:` and `xl:` on every site). `reddoor-starter-blux` shares Modal, Accordion, Nav, `app.css`, `animateIn.ts` and both full-width components, and was out of scope.

Usage: $27.00, 816/321710 tokens, 72807811/957185 cache, rate limit allowed_warning

## 2026-12-01 — The written design guide, `docs/design.md`, with every rule by its ID (#249)

**Why.** reddoor-maintenance#674 settled Reddoor's design rules over three sittings (2026-09-29, 10-20, 10-21) and said the judgment-only and process rules "go in the starter's written guide". Nobody wrote it, so on 12-01 the answer to "are our design rules in play for new sites?" was no: none of this template's docs mentioned a rule ID. The guide is that missing file. Every rule from the record's three sections keeps its ID, 73 in all counting the kept seen-once rules O1 to O5 and the flag F1, and each says how it is checked. Only R2 and R9 have scripts, in reddoor-maintenance, run by hand; everything else is review. `CLAUDE.md` and `NEW-SITE.md` point at it. The wording is shortened, never changed, and nothing from the private corpus came across: no reviewer, no evidence.

**The G and O IDs were not in the record's prose.** Its "Rules for the written guide" and "Seen once" lists are unnumbered. Its count table names G1 to G11 and O1 to O5 without saying which is which. The corpus's own rule reference confirmed they run in list order, and that is what the guide uses.

**R2 and R9 were proven on this repo before anyone was asked about CI.** Against a production build, `/contact` and `/privacy` (the only routes a placeholder build renders, since `/` 404s without a Prismic repo) passed both rules in 4 runs of 4, about 14 s a run. `/dev/a11y-fixtures` and `/dev/animate-in` on the dev server passed in 3 of 3, about 31 s a run: 0 flips in 28 outcomes. With no server running, both came back UNMEASURED rather than passing. An `h4` after the `h1` failed R9. An infinite `transform` animation failed R2.

**A belief corrected on contact.** The first R2 mutation was an infinite `opacity` animation. R2 passed it, and I read that as a false pass in the instrument. It was my mutation: R2's code records the operator's 10-20 ruling that a fade is not motion. A mutation has to break the rule as the operator defined it, not as the rule's one-line title reads.

**Review.** One Opus fidelity round against the record found one major. The guide said "this template's bands already set `isolate`" for R24, copying the record's "both starters' bands". Here only the Hero band does. It also found ten minors and nits: check-sketch mechanics stated as rule text (R16, R21), checker opt-ins restated as page requirements (R6, R14, R25), N4's "common" laptop height narrowed to "shorter", two near-verbatim record quotes, and the PR-body conventions presented as if G4 asked for them. All were folded in. A second, fresh Opus round was clean: five minors and nits, all in this file and folded in. R1's review step had dropped the shared column line, N150 carried N151's words without saying so, and R4's no-JS case runs in `@smoke`, not only nightly.

**The operator's answer on CI: a warning.** R2 and R9 will run as a report-only job, never blocking a merge. That needs reddoor-maintenance to export them as a CLI command and cut a release first, so it lands in later PRs. The record is the workspace's `decisions/2026-12-01-1835-starter-design-rules-ci.md`.

Found in passing, already filed: the R9 run's selector path shows `/contact` nesting a `<main>` in the layout's (R8), which is #158. Fleet sites do not get the guide: `sync-configs` syncs config files, never `docs/`.

Usage: $8.70, 739/71824 tokens, 22114448/447544 cache, rate limit allowed (session total at the merge seam)

## 2026-12-01 — design-rules: R2 and R9 run in CI as a warning that never goes red (#250)

**Why.** The operator's answer on the written guide (#249) was "a warning": R2 (reduced motion) and R9 (heading levels) run on every PR, but never block a merge. Promoting either rule to the gate is a later call, on live-site evidence. The checks had to reach the starter from the npm package first. That took reddoor-maintenance#2319 (`reddoor-maint design-rules`), which needed six review rounds and a stop the operator answered, then the 0.122.0 release, which he merged. This PR bumps `@reddoorla/maintenance` from `^0.97.0` to `^0.122.0` and adds `.github/workflows/design-rules.yml`. That workflow builds, serves `vite preview` on :4173 and runs `pnpm test:design-rules` over `/contact`, `/privacy` and `reddoor.a11yRoutes`.

**A belief corrected in review: "not required" did not mean "never blocks".** The job was first built to go red on a failing rule, on the brief's reasoning that only `ci / ci` is required (the `main` ruleset; classic branch protection could not be read, 403). Review round 1 found that reddoor-maintenance's `land-prs.mjs` stops on any failing check (`waitForChecks`, `if (named("fail").length > 0)`), required or not. Renovate's automerge (`platformAutomerge: false` in the fleet preset) reads every check too, unless `ignoreTests` is set; that preset could not be read. So a red job would have gated every agent landing, and one flaky R2 sample would have stalled Renovate. The operator chose "never red, warn" (the workspace's `decisions/2026-12-01-2200-design-rules-job-red-blocks-landing.md`). The check step now runs with `continue-on-error`, and a failure shows in a green job as a `::warning::` annotation per FAIL or UNMEASURED line and in the job summary. The step's outcome is failure, but its reported conclusion reads success under `continue-on-error`. Only infrastructure can still turn the job red: an install, build, checkout or setup failure (`ci / ci` fails on those too), a runner failure, or the job's timeout; the check step has a 10-minute timeout of its own, so a hang there is a warning. GitHub also adds a failure-level "Process completed with exit code N" annotation for the continued step, beside the warning, while the check stays green.

**Proven live: the red version, then the warning version.** Red version, as shipped (`b0fff89`): PASS 4 of 4, job and `ci / ci` green. Red version, with an infinite `transform` Web Animation after the `<h1>` on `/contact` (`6cf4284`): job red with `FAIL R2 /contact` and two findings, "Web Animation still running under reduce (no end)" at 1440 and 390 px and "moved by script, frame by frame, under reduce" at 390 px; R9 and `/privacy` still PASS; `ci / ci` green. Reverted (`e674912`): green. Warning version, clean (`22eac74`): job and `ci / ci` green, every step succeeded, no annotation. Warning version, mutated (`4caf255`): the job **green**, its check step's outcome failure, and a warning annotation "FAIL R2 http://localhost:4173/contact: … 1 finding(s)"; `ci / ci` green. Reverted: see the PR body's table, which links every run. Locally, the published 0.122.0 on a production preview: 4 of 4 PASS, exit 0, 12.9 s.

**A second belief corrected on contact.** I expected the mutation to leave `ci / ci` untouched, since nothing in the gate measures motion. The first mutation head (`a8496a0`) turned `ci / ci` red anyway. `src/routes/contact/page.test.ts` renders the page in happy-dom, which has no `Element.animate`, and the unguarded `onMount` threw `TypeError: get(...)?.animate is not a function` in three contact tests. The gate was not catching a reduced-motion violation; my mutation was crashing the component under test. Guarding the call with `animate?.()` kept the violation in Chromium and the unit tests green.

**Honest accounting.** `pnpm add -D` moved `@reddoorla/maintenance` from `dependencies` to `devDependencies`. Caught in the diff and redone without `-D`, so the bump is one line. Round 1 also folded in: the summary now captures stderr, so a usage error (exit 64) shows, and it says when the preview never came up; `docs/design.md` now lists exit 64. Renovate's held #223 (`^0.120.0`) is superseded by this bump.

**Review, three rounds, Opus.** Round 1 (two reviewers) was dirty: the "never blocks" finding above, and an unfilled proof table in the PR body, which a concurrent edit had just filled. Round 2 (one reviewer, on the fix) was dirty: the journal pointed at warning-version runs the body did not list yet. Its minors were folded in: a timeout for the check step, and hedged wording on what turns the job red and on Renovate. Round 3 (one reviewer, on the round-2 fix) was clean. Its three wording minors were folded in: a continued step's conclusion reads success, so "a failed step" was wrong, the timeout meant is the job's, and the exit code in the annotation is N, not 1.

Usage: $8.15, 7516/47861 tokens, 24232386/361003 cache, rate limit allowed (session_013FT5PEB99BvUF36zE3FyjE, at 1:51pm PT; it also ran #2319's sixth round and landing)

## 2026-12-15 — A pre-commit leak guard: gitleaks on the staged changes (reddoor-workspace P1-148)

The 12-10 exterior review found keys in six org repos' history, and the starters' own history holds a client's Google Maps key in a page capture. CI scanning (reddoorla/.github#49) catches a key only after it is committed and pushed, and on a public repo a pushed key is already public. So the pre-commit hook now runs `gitleaks git --pre-commit --staged` before lint-staged, and a possible secret blocks the commit with its value redacted.

gitleaks is a Go binary with no npm package, so the hook downloads a pinned release (8.30.1) into `~/.cache/reddoor-gitleaks` on first use, checked by sha256 for each of the four platforms. A failed download or an unknown platform lets the commit through, with a line saying the scan did not run. That matches the existing "node_modules is not installed" behaviour: blocking every commit while offline would teach `--no-verify`, which would defeat the hook. A sha256 mismatch does block the commit. `.gitleaks.toml` is a copy of the fleet allowlist in the shared CI. Each entry names the rules it relaxes, so an AWS key in an allowlisted page capture is still blocked (a test pins this).

Proved on a real commit in this checkout: a generated AWS-shaped key in `src/lib/planted.ts` was refused (exit 1, the value absent from the output). The five tests went red under two mutations: with the allowlist stripped, the known-public capture case failed; with the scan replaced by a no-op, the three blocking cases failed.

Review round 1 (same day) was dirty: one major and four minors, all fixed. The major was `--verbose`. It prints the matched line with only the secret masked, so a reviewer reported a neighbouring password shown in clear. I could not reproduce that leak with 8.30.1 on that input, but nothing needed `--verbose`, so the hook now prints only rule, file, line and fingerprint, from a gitleaks template report. A test asserts that every output line is the hook's own, and it fails when `--verbose` is put back. The minors:

- Only gitleaks' leak exit (`--exit-code 3`) blocks a commit. Any other failure drops the cached binary and says the files were not scanned, so a truncated download no longer blocks every commit.
- The binary is copied into the cache under a private name and renamed in place.
- A missing sha256 tool now reads as "not scanned", not as a checksum mismatch.
- The package.json hook skips the scan on a branch that predates the script, instead of failing to find it.

Review round 2 was dirty, and its major came from my round-1 fix. Dropping a broken cached binary ran on every non-leak exit, so a bad `.gitleaks.toml` (exit 1) deleted a good 22 MB binary, and every later commit downloaded it again. The binary is now dropped only when `gitleaks version` no longer runs; a test with a broken config pins that, and it fails when the check is removed. Also fixed: `mkdir` of the cache had sat outside the not-scanned chain; one test's "leaks found" assertion could never fail; the report printed a trailing blank line; and the docs had it backwards that a fingerprint "moves with the line": it stops matching. A file name containing a newline can still forge the hook's message text, but not its outcome, and only for the person committing.

## 2026-12-15 — A repository with no published page answers 404, not 500 (#261)

The operator asked on 12-15 for a way to keep a new site's CI from failing before it has any pages. Prismic's Content API only learns a custom type's fields once a document of that type is published, and before the model is pushed it knows nothing at all. So until a `page` is published, `getByUID("page", uid)` throws `ParsingError` "unexpected field 'my.page.uid'", even though the model has a uid. `loadPage` rethrew it, so on such a site every unknown path answered 500, and so did the CI tests that expect a 404. The Pointe hit this first (P1-145, reddoorla/the-pointe-burbank `bff6f1f`). This is that fix, ported unchanged, with the Pointe's round-4 doc line (`412aa5f`): one exact field becomes a 404, and every other parse error still fails loudly.

It was red before the fix (1 of 7 failed), and disabling the new branch on the final code turned the 404 test red again. Review round 1 (Opus) was clean. It confirmed in `@prismicio/client` 7.23.1 that `getByUID` always filters on `my.page.uid` (locale and preview ride as separate URL parameters), and that the client raises `ParsingError` for every HTTP 400. It also showed that a real site with no pages still fails its prerender loudly. The 404 on `/` is tolerated only on the placeholder repo, so no false "Page not found" gets baked into a build. The other Prismic readers can't hit this: `reply-copy.ts` reads through maintenance's `attempt()`, which swallows every error, and `getAllByType("page")` filters on `document.type`, which resolves to an empty list.

Belief corrected on contact: the brief expected Blux to get the same fix by cherry-pick. Blux has no `page-load.ts`. Its loaders end in a bare `catch { error(404) }`, so it already answers 404 here, while also hiding an outage behind that 404, which is the opposite trade-off. That was left alone as out of scope.

The fleet census, run against each site's Content API with the same query `getByUID` sends, was proven first on the Pointe, where it reproduced the exact error. It found one live site with the unfixed loader and no published page: media-studios. That repo had a P1-145 session working an open PR (#5), so the fix was handed to that session instead of opening a second PR beside it. Four more repos have no `page` documents but no 500 either. alamo-anatomy and hedloc catch the miss themselves. the-burbank-portfolio and the-pinnacle already carry the fix.

## 2026-12-16 — A uid with a backslash or control character answers 404, not 500 (#262)

`@prismicio/client` 7.23.1 escapes `"` but not `\` when it builds a filter (`dist/filter.js` `formatValue`). So `/foo%5C`, which SvelteKit decodes to the uid `foo\`, leaves the query's string literal open, Prismic answers `ParsingError: ']' expected but '[' found`, and `loadPage` rethrew that as a 500. #261 made one exact parse error a 404; this is a different one, and it was there before #261 too. The fix is the guard from reddoorla/reddoor-starter-blux#75 (`4d8e5c3`): a uid holding a backslash or any `\p{Cc}` control character is a 404 before the query. Review round 1 on that Blux PR found the hole; this ports it.

The test runs seven uids (`foo\`, `\"`, newline, tab, CR, U+0000, U+007F) through a client that would have resolved a page, and asserts each is a 404 and the client was never called. With the guard removed it went red (1 of 8 failed).

Measured live on roalson-interests, whose loader rethrows parse errors, so a 404 there is a clean miss: tab, CR and backslash give 500; U+2028 and U+2029 give 404. So the `Cc` class is the whole set, and line separators need no guard. The guard also turns C1 controls into a 404 without a query, which they were already, as misses.

Review round 1 (Opus) was minors only: tab and CR added to the test (above), and this entry. It also noted that `/api/preview` passes `documentId` into the same unescaped filter. On roalson that route already answers 500 for a bogus token with any `documentId`, so a backslash adds no new failure, and it is not a visitor path. Left as is.

The fleet census, and whether to sweep, are in the workspace journal for P1-145.

## 2026-12-19 — The privacy page's Turnstile clause keeps its space: "your message and is used", not "messageand"

With forms and Turnstile both on, the IP sentence rendered "goes to Reddoor with your messageand is used to confirm the form came from a real browser". The source put a line break between `{#if s.turnstile}` and "and", and Svelte 5 trims whitespace at the edges of a block, so the break vanished. Found by the Sonder privacy worker, and confirmed live on 12-17 on datadynamiq.com, 1836dig.com and mantislandscaping.com.

The fix moves "message" inside both branches: `{#if s.turnstile}message and is used …{:else}message{/if}`, so the space sits inside a text node instead of at a block edge. Rendered text is unchanged apart from the space; the lawyer's wording is untouched. Three other ways to spell the space were tried and dropped: `{" "}` works but `svelte/no-useless-mustaches` rejects it; `&#32;` and a `<span>` whose text starts with a space are both trimmed exactly like the line break, so their test stayed red.

The new test asserts the full phrase both ways: "with your message and is used … real browser. It is not saved" with Turnstile on, and "with your message. It is not saved" with it off, so a fix that left a space before the full stop would also fail. It was red on the old page (1 of 15).

To look for any other join of this kind, a throwaway audit (not committed) rendered the page for all 512 combinations of the nine services, with the draft flag both ways (1024 renders), and flagged every rendered word that does not appear in the page's own source text, and any space before `.,;:)`. On the old page it flagged exactly `messageand`; on the fixed page, nothing.

## 2026-12-26 — The layout uses the site's name and logo: footer fallback and Organization data

FIT Health Club went live with "© 2026 Company Name" on `/privacy` and its 404 page (reddoorla/fit-health-club#35), because nobody set `footer.owner` and nothing went red. `SITE_NAME` was set, so the layout now falls back to it; `footer.owner` still wins where someone else holds the copyright. `<Footer>` on its own keeps its placeholder.

`organizationJsonLd` and the `jsonLd` prop on `<Seo>` had shipped here with a comment asking each site to wire them, and none of the six sites checked on 12-26 sent any structured data. `siteJsonLd` now sends the name and URL as an `Organization` on the home page only, because Google asks for one page. The logo is its own setting, `ORGANIZATION_LOGO`, not `nav.logo`: Google's minimum is 112x112, and FIT's nav logo is 600x99. It ships empty, so a clone never sends Reddoor's.

The review found the first version of the layout test would go red on ordinary site edits (footer columns, another copyright holder, a more specific organization type), so the test now gives the layout a footer config of its own. An empty `footer.owner` falls back too.

Sites already generated do not get this; each would need its own PR.

Usage: recorded in the home base entry for this session (`journal/`, 2026-12-26), because one session did two repos.

## 2026-12-26 — Issue cleanup: previews, contrast guards, the contact form's failures, video pause (#280 to #285, #287)

Part of the fleet issue cleanup (reddoorla/reddoor-workspace `briefs/2026-12-26-issue-cleanup/pkg-starters.md`). It closed 27 issues here. #228 stays open: `@prismicio/svelte` 3.3.0 still has the two preview defects that #282 fixed in the local copy.

**What a visitor meets.** The keyboard ring was `--color-primary` on every ground: 1.01:1 on the Hero, 1.21:1 on the dark CtaBanner. It now measures 17.93:1 and 14.68:1, from pixels. A failed contact send moves focus to the error, which sits above the button. A dropped connection used to replace the form, and the typed message, with an error page. Both background videos have a pause button.

**Beliefs corrected.**

- The reveal timers in `ScreenWidthMedia` looked safe because they had a cap. The cap showed the video whether or not it played, so a blocked player put an empty box over the poster. The video now waits for a heartbeat from its own iframe.
- An error alert at the top of a form is not in view on a phone after a send, and with scripting off nothing moves the visitor to it. The form's action carries a fragment for that case.
- `form?.error || sendError` in an effect stops reading the second value once the first is set, so a dropped send after a refused one did not move focus. All three reviewers found it. The tests had repeated one kind of failure, never two kinds in a row.

**The reader of colours took the most rounds.** Four contrast guards each had a partial parser, and `src/test/theme-colors.ts` replaced them. Each review found an input it answered with the colour of the page behind: an arbitrary value, a `(--variable)`, then a gradient. The gradient fix of round 2 was itself wrong in two ways, so round 3's answer was a rewrite that follows what CSS paints: the element's own colour, then each stop over it, with a missing stop transparent. Round 4 still found a `via-transparent` that the rewrite dropped, and round 5 was clean. A reader that guesses is worse than one that refuses, because a wrong answer passes.

**Tried and undone.** A short backdrop's pause button was moved up to stay on the video. It is fixed and the page scrolls over the backdrop, so it covered text. It is back in the window's corner.

**Not checked.** No live Vimeo player was run with the button: the browser runs used a stub player. The preview fixes were not tried against a live Prismic repository.

Small findings left over are in the rolling list, #288.

Usage: recorded in the home base entry for this session (`journal/`, 2026-12-26, starter issues), because one session did three repos.

## 2026-12-26 — figma-compare's README says where `FIGMA_PAT` lives (reddoorla/reddoor-maintenance#874)

The tool reads `FIGMA_PAT` and said only to keep it in the environment, so a session without it had nowhere to look. The README now names the operator's credential store, says the token is not in it yet, names the cloud variable, and gives the one request that tells a dead token from a wrong one.

That request is there because of what it found today: the token cloud sessions carry answers 401 "Token has expired", where a made-up one answers "Invalid token". The issue asks for the token to be copied into the credential store, and copying this one would store a dead token. The operator has to make a new one first, so the issue stays open.

Usage: recorded in the home base entry for this session (`journal/`, 2026-12-26), because one session did several repos.

## 2026-12-26 — The styling standard, its check, and Reddoor's motion defaults (reddoorla/reddoor-maintenance#1808, reddoorla/roalson-interests#145)

The operator chose "Tailwind first, with named exceptions", for the starters and new work only. `docs/styling.md` is the standard and `src/styling-rules.test.ts` the check. The starter was close already: three `<style>` blocks and one fixed inline style in 50 `.svelte` files. One block is left, Testimonial's quote marks, because it declares `content` twice and a utility cannot.

**The modal's entrance had never run.** Its class played `fade-in`, and the keyframes sat in the component's `<style>`, where Svelte renames them to `svelte-4m39uf-fade-in`. Nothing failed: a missing animation looks like a design with none. Moving the keyframes to `app.css` makes the 200 ms fade play for the first time. It is the strongest reason for the standard, so the rule about keyframes is spelled out.

**Measured.** The darken gradient, rewritten as classes, differs from the old one by at most 2 of 255 on any channel at 1280, 900 and 390. The video frame's width is the same at all three.

**The motion defaults are Roalson's**, from roalson-interests#443, including its 8 second dwell, which the operator set for that site. Nothing in the starter uses them yet. The stagger's times are worked out from the tokens, so a changed dissolve moves the last line with it, as long as it stays longer than the delays (at 300ms four lines no longer fit).

**The review found the revived entrance broke a browser test.** The reduced-motion reset shortens an animation to 0.01 ms, so its first frame still paints, 10px low, and the modal centring spec measured that frame. The class is `motion-safe:` now, and reduced motion gets no animation at all.

**The first check was a fence.** It also failed when a named exception's CSS was gone, so a designer who dropped the quote marks would have met a red test. That half is cut.

Usage: recorded in the home base entry for this session (`journal/`, 2026-12-26), because one session did several repos.

## 2026-12-26: A hung Prismic, and a page whose script never arrives (reddoorla/hedloc#88, #66, #71)

**The contact form can no longer lose a message to a hung Prismic, once the package catches up.** The limit itself is in `@reddoorla/maintenance` (`resolveReplyCopy` gives each read 2 seconds); this starter gets it with its next version bump. What had to change here is the adapter in `src/lib/server/reply-copy.ts`: it dropped the second argument of each read, and that argument carries the signal that ends a hung request. Prismic's client shares one in-flight request per URL and signal across the process, so without it one hang would hold up every later page load in a warm function.

**A page whose script never arrives shows itself after 5 seconds** (reddoorla/hedloc#66). The `<noscript>` style covers scripting being off, not a blocked or failed bundle, which left reveal blocks at opacity 0 and images blurred for good. If the script turns up after that, nothing hides again for the visit.

**The 5-second clock runs on `<html>`, not on the hidden things.** Hedloc's version animates each block and image. Review showed what that costs a template: an image lost its own opacity and its own entrance animation to the fallback, and on a page with no marked block the layout could not tell the fallback had run, so a late script hid content being read. With the clock on `<html>` the layout can always read it, and an image has only its blur lifted.

**The first version on `<html>` did nothing for images in Safari.** WebKit ignores a keyframe's `to` for a custom property that has no start value, so the image stayed at `blur(40px)` for good while every test, all in Chromium, passed. The keyframes now start from 40px, and a unit test holds that number to the one `.progressive-img` falls back to. With the start value removed, 4 of the browser tests fail in WebKit.

**A leftover timer is stopped** (reddoorla/hedloc#71): under reduced motion, a server-rendered reveal block removed from the page kept its release timer.

**The blur half is watched on `/dev/a11y-fixtures`**, the only page here that renders `Img`.

Usage: recorded in the home base entry for this session (`journal/`, 2026-12-26), because one session did three repos.

## 2026-12-29: Function pages get the site's headers, and a headshot keeps its face

Two fixes from roalson-interests#438, for every new site.

**A page the function renders was missing headers the file pages had.** Netlify applies `netlify.toml`'s `[[headers]]` to static files only, so `/contact`, a 404 and the sitemap went out with the platform's shorter HSTS, no `Cross-Origin-Opener-Policy` and a shorter `Permissions-Policy`. The hook now sets the same values from `$lib/security/headers`, and a test compares that file with `netlify.toml` both ways. The framed `/slice-simulator` still goes without `X-Frame-Options`, which would stop Prismic's builder framing it, and without COOP, which does nothing in a frame. An error page still claims a canonical address, which roalson-interests#438 also fixed and this does not.

**A share card cut from a headshot can keep the face.** The crop to 1200 × 630 takes the centre, which on a portrait runs through the eyes. A page's data can now carry `meta_image_crop`, and `PORTRAIT_CROP` is the value for a person. Nothing in the starter sets it yet, because it has no person page.

Existing sites each need their own PR. Roalson has both.

Usage: recorded in the home base entry for this session (`journal/`, 2026-12-29), because one session did two repos.

## 2026-12-30 — The privacy page says Google Analytics counts sent forms

From `@reddoorla/maintenance` 0.127.0 a site with a form and our analytics sends Google Analytics one `generate_lead` event for each stored form. The shared policy now says so: "It also counts when a contact form is sent, but not what you write in it." It shows only on a site with a form. The operator approved the sentence for every site that sends the event (reddoorla/reddoor-workspace `decisions/2026-12-29-2145-julia-privacy-lead-event.md`). The starter itself is still on 0.122, so the sentence arrives before the event does. A site whose form is not a contact form needs its own wording.
