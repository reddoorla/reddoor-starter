# Design rules: the written guide

How a Reddoor site should look and behave. Read this before any layout or UI
work, and check the rules a change touches when you review it.

The rules were mined from nearly three years of design review and settled by the
operator on 2026-09-29, 2026-10-20 and 2026-10-21
([reddoor-maintenance#674](https://github.com/reddoorla/reddoor-maintenance/issues/674)).
The record, with each rule's counts, the history of its decision and the check
sketched for it, is reddoor-maintenance
[`docs/design-review-rules-2026-09.md`](https://github.com/reddoorla/reddoor-maintenance/blob/main/docs/design-review-rules-2026-09.md).
That file is the source; this guide shortens its wording and never changes
what a rule asks. If the two disagree, the maintenance file wins, and this
guide is the one to fix. A new rule, or a change to what a rule means, is the
operator's call, made in that file first.

Every rule keeps its ID from that file (R1, N19, M63, G4…), so the two stay
cross-referenced. R23 is retired (it became the flag F1, below), and the
number stays unused so the others keep their meaning.

## How each rule is checked

- **CI, report-only:** R2 and R9 have page checks in reddoor-maintenance
  [`src/audits/design-rules/`](https://github.com/reddoorla/reddoor-maintenance/tree/main/src/audits/design-rules),
  shipped as `reddoor-maint design-rules`. The `design-rules` workflow
  (`.github/workflows/design-rules.yml`) runs them on every PR against the
  production preview, over `/contact`, `/privacy` and every route in
  `package.json#reddoor.a11yRoutes`. It is **a warning that never goes red**
  (the operator, 2026-12-01): the job stays green, and a failing rule shows
  as a warning annotation on the PR and in the job summary. It cannot be
  red because `land-prs.mjs` stops on any failing check, required or not, and
  Renovate's automerge does too by default, so a red here would gate every
  agent's merge. Only an infrastructure failure (install, build, a runner, the
  job's timeout) turns the job itself red.
  Promoting a rule to the gate is a later call, on live-site evidence.
- **By hand:** the same check, against a built page:

  ```bash
  pnpm build && pnpm preview   # then, in another shell:
  pnpm test:design-rules       # /contact, /privacy and a11yRoutes on :4173
  pnpm exec reddoor-maint design-rules <url|path…> [--base <url>] [--rule R2] [--json]
  ```

  Exit 0 is a pass, 1 a failure, 2 unmeasured (a page that answered 404, or
  the browser did not launch), which is never a pass, and 64 a usage error.

- **Review:** every other rule is checked by a person or an agent reading the
  page, at phone and desktop widths, with the named manual test where one is
  given. Many have a script sketched in the maintenance file; none is built as a
  design-rule check.
- **Partly guarded here:** where this repo already has a test that covers part
  of a rule, the rule names it. Those tests guard the template's own
  components, not the page you build on top of them, so they never replace
  the review.

**Widths.** Review at more than the comp's widths: R10 gives the sweep.

**Full-bleed is opt-in.** R1, R8 and R16 treat an element as full-bleed only
when it says so with a `data-bleed` attribute (decided 2026-09-29). Nothing
else counts as full-bleed. This template does not carry the attribute yet, so
mark a full-bleed element with it yourself.

## When there is no comp

Some sites start without a full Figma comp, or with a comp that draws only
some pages, widths or states. Then:

- **Design from the system.** Take every colour, type style, spacing step
  and ease from the site's tokens and named styles (R21, N2), and reuse the
  site's components rather than building a look-alike (N19, N17; the
  inventory is `docs/COMPONENTS.md`). The rules below still apply in full;
  with no comp to match, they are most of what review checks.
- **List each invention for the designer** (G4). Anything the comp does not
  draw, whether a page, a breakpoint, a state, an empty state or a component,
  is an invention. This repo's convention is to name each one in the PR
  body, so a designer can accept or redraw it.
- **Design values stay out of the gate**, as `CLAUDE.md` says for every
  design: an invention's geometry tests stay untagged, in the scaffold tier,
  because the designer may redraw it.

## The ranked rules

Ranked in the record by how often they came up and how testable they are.

**R1. Every block aligns to the content edge, or the site's shared column
line, unless it is deliberately full-bleed. "Almost aligned" is a defect.**
Review: at each width, compare the left edges of the logo, the h1, the first
card and the footer heading with the content edge; they agree within 1px,
sit on the shared column line, or the block is full-bleed (`data-bleed`). Centred elements are exempt.

**R2. All motion honours `prefers-reduced-motion`.** Durations _and_ delays go
to zero, JS and Web Animations transitions are included, and the page lands
on the final, content-bearing frame. A change of size alone is not motion.
Script: `--rule R2`. Partly guarded here: `src/reduced-motion-reset.test.ts`.
The shared Playwright config forces `reduce` on every test, so a test of the
full-motion path must opt out or it passes vacuously.

**R3. Text meets AA (4.5:1, or 3:1 for large text and UI parts) against the
ground actually painted under it, in every state:** over photos, textures and
blends, on each band, under a transparent nav, after reveals settle, and on
hover and open.
Review: measure over the real image, after reveals, with every control hovered
and every popup open, and under the nav at several scroll positions. Partly
guarded here: `src/lib/theme-contrast.test.ts` (token pairs) and the axe gate
(`pnpm test:a11y`), neither of which can see text over an image. Logos are
exempt; an exception the operator accepted is named, never a blanket skip.

**R4. Nothing needs JavaScript to become visible, and nothing is visible and
dead before it arrives.** See "Rules for the written guide" below: moved there
on 2026-10-21.

**R5. Text never clips or collides.** A box grows to hold its real content, a
label wraps inside its pill, and a design aspect ratio is a floor, not a cage.
Review: the longest real CMS copy, every accordion and card expanded, across
the width sweep. A deliberate line clamp is fine.

**R6. Nothing covers content or controls it should not:** floating pins,
sticky bars, decorative waves, map furniture and popovers. Stacking is
explicit, and decorative layers take no taps.
Review: tap or click the centre and corners of every control at each width,
at several scroll depths and with each overlay open. An overlap the
operator has accepted is exempt.

**R7. No page is wider than the phone, and a full-bleed element never leaves
a strip or a sideways scroll.** `100vw` counts the scrollbar gutter.
Review: 320 to 767 wide, and the right edge of a desktop window with a classic
scrollbar. `body` clips, so a sideways scroll can hide; look for the overhang
itself. Partly guarded here: `tests/interaction/no-sideways-scroll.spec.ts`.

**R8. A full-bleed band really runs edge to edge.** No wrapper, max-width or
1440 cap may quietly narrow it, and it is never judged inside a content-width
wrapper.
Review: at 1920 and 2560, and check that each page has exactly one `<main>`.

**R9. A heading's level is chosen for the document outline, and its visual
size is pinned separately.** Each page has one `h1` and no skipped levels.
Eyebrows and decorative watermarks are not headings. Changing a level never
changes how the heading looks: pin the look with a type style
(`RichTextHeading` and `aria-level` are the pattern).
Script: `--rule R9` checks the outline. That the look is unchanged is review.

**R10. Layout holds at every width, not only at the comp's widths or the
gate's sample widths.** Nothing is keyed to the comp's own 1440, because a
maximized 1440 window is about 1425 of viewport.
Review: sweep 320, 360, 375, 390, 480, 700, 767, 820, 834, 900, 991, 1024,
1100, 1200, 1280, 1294, 1425 (1440 minus a classic scrollbar), 1440, 1512,
1920 and 2560, plus one landscape phone. The column count at 1425 equals the
count at 1440, and a headline's line count changes only at a declared
breakpoint.

**R11. Every tap target is at least 24×24 CSS px (the house pattern is
44×44), and the whole card is the hit area its hover promises.** A link inline
in a sentence is exempt.

**R12. Keyboard focus is always visible.** See "Rules for the written guide"
below: moved there on 2026-10-21.

**R13. Every image asks for the size it is shown at, and no source is
upscaled.** `sizes` matches the rendered box, and the source is at least the
box × the device pixel ratio. `sizes="100vw"` only on an element that is
really screen-wide. A raster logo the client supplied too small is a request
to the client, not a code fix.

**R14. A media box takes its shape from its media or a declared default,
never an assumed ratio that letterboxes or collapses.** A cover-cropped frame
is fully covered. A genuine outlier (portfolio artwork that must not be
cropped) may letterbox on purpose, when the artwork's owner chooses that over a crop.

**R15. Empty or unauthored CMS content renders nothing, and no control or
label promises something that is not there:** no blank heading, no `href="#"`,
no "Company Name", no "+" on a card with no bio.
Review: render each slice with every optional field blank, and follow every
link and download. Nav links to unbuilt pages may stay, to show work in
progress; the template's loud placeholder tokens (`docs/NEW-SITE.md`) are
meant to be seen until they are replaced.

**R16. Pinned and sticky elements rest below the fixed bar, not under it, and
start and stop at designed points.** A pinned header never hides the focused
element. A full-bleed hero that sits under a transparent bar on purpose
carries the opt-in.
Review: while an element is stuck, its top is at or below the fixed bar's
bottom, and `scroll-padding-top` is at least the bar's height.

**R17. Hover and press states fire only on real intent, never move layout or
text weight, speak one language per button type, and have a touch
equivalent.** Nothing essential is reachable only by hover. A hover that
raises or draws its own element is fine; one that shifts anything else is not.

**R18. Nothing jumps.** Space for late content is reserved at SSR, and locking
scroll for an overlay does not change the page width.
Review: load and scroll the page, submit the form with errors, and open each
overlay with a classic scrollbar (macOS hides the defect).

**R19. Adjacent painted layers meet without a seam:** no hairline, no strip of
the band behind, no white overscroll, no gap in a slide-over stack.
Review: across scroll positions and window heights, and in Safari too. One
screenshot proves nothing, and only a real device shows overscroll.

**R20. Anything that moves on its own has a visible pause that freezes all of
it, and nothing autoplays under reduced motion.** The pause is a named,
focusable control, and pausing stops every part of the motion.

**R21. Colour, type, breakpoint and ease come only from the design system's
tokens and named type styles, and every token actually emits CSS.** Photos,
embeds and maps are out of scope.
Review: custom breakpoints are `--breakpoint-*` in rem.
Partly guarded here: `src/theme-utilities.test.ts` (every class the markup
uses emits CSS). That the page uses only the tokens is review.

**R22. Running prose keeps a readable measure (about 45–85 characters a
line), even where the structure around it runs to the grid edge.** The layout may run to
the gutter while its prose stays narrower. Captions and legal text are
exceptions.

**R24. A blend layer is isolated, and nothing above it inside its stacking
context carries transform, opacity or filter**, including during an entrance
animation. In this template only the Hero band sets `isolate`; a new band
with a blend layer sets it too.

**R25. A row of cards stays level however the names wrap, because alignment
is reserved in layout, never typed as a line break.** Compare the first line
of each card's body copy, not the box heights, in every locale. Some boards are
deliberately ragged.

## The ranked rules, continued (accepted 2026-10-20)

**N19. Repeated components are built once.** Every card, pill, carousel
control set, thumbnail, filter bar or header renders identically (size,
spacing, inset, border, radius, fill, part order, behaviour) on every page,
in every state and at every breakpoint, unless the comp names a variant.

**N17. Every button of one type renders the site's one style for that type**
(shape, radius, fill, outline, label colour and case, icon and gap), and a fix
to one instance reaches all of them.

**N1. Spacing shows grouping.** A heading, lead-in or CTA sits measurably
closer to what it belongs to than to the neighbouring block, so the gap above
a section heading is larger than the gap below it.

**N20. Pages or pop-ups built from one template share their header geometry at
every breakpoint:** masthead height, title position and alignment, and the
line the content starts on.

**N10. Every interactive control looks different hovered and at rest, and
selected, active and disabled states are visibly distinct wherever they
exist.** R17 governs how the states behave; this governs that they exist.

**N21. Sibling media in one set (logo wall, team grid, gallery, section
videos) share one treatment** (duotone, tint, overlay, shadow, edge), and an
item added later gets it too.

**N4. A page's primary action sits in the first screen at a common laptop
size.** Review at 1440×900 and at a common laptop height.

**N43. Every carousel or self-advancing sequence can be stepped by hand in
both directions and shows the viewer's position;** an indicator that looks
clickable is clickable.

**N158. Anything clickable signals it at rest, not only on hover, and says
what it opens;** a hover-revealed menu or expander shows a resting cue.

**N5. The first view never reads as the whole page:** a full-viewport opener
shows the top of the next section, a scroll cue, or a reveal that plays on its
own.

**N162. A hero or background video paints a still poster at once, and the same
poster when playback is blocked; the video stays under 5 MB; slow page media
gets a designed loading state.** It absorbs N161: a video that cannot play never shows a blank
box, alt text or a player error.

**N159. An element's look matches what it does:** nothing static wears a
control's styling, and each control reads as its type (a field as a field, a
tab as a tab).

**M27. Wherever an item that has its own page appears** (a card, a feature, a
label on a map), its image, name and CTA link to that page at every width.

**N7. Content inside a painted or bordered box keeps an even inset in every
state:** left matches right, and the bottom inset is never tighter than the
top.

**N150. On first load the header shows the full logo lockup at every
breakpoint; it condenses to the mark only after scrolling.** It also covers N151, as the
record says: words inside a rendered logo stay legible.

**N54. A CMS-fed listing renders exactly the entries authored for its route,
in order,** on a fresh load and after client-side navigation.

**N6. A downward scroll cue is a real control:** activating it brings the next
section into view.

**N92. Every overlay (modal, pop-up, lightbox, opened menu) shows a visible,
named close control that dismisses it.**

**N53. CMS rich text takes its spacing from the prose style:** one paragraph
gap everywhere, and images in the body get margins.

**N133. Every page renders and behaves the same in WebKit (desktop and iOS
Safari) as in Chromium.**

**N136. Where several CTAs share a view, exactly one is styled primary.**

**N2. Vertical spacing comes from a small per-site scale:** sections of one
kind share their padding, and every gap is a step of the scale.

**N99. An in-page jump link lands on the section it names, and a row of jump
links runs in the sections' order.** The section's top lands below the fixed
bar.

**N30. Entrances are timed to be seen:** a reveal lands before its element
reaches reading position, and a count-up starts only once fully in view.

**N80. A field's placeholder is visibly muted compared with typed text, and
still legible.**

**N157. The header's primary actions (book, pay, apply, donate) are buttons
grouped at the trailing end of the nav, distinct from page links.**

**N8. Every field in one form, textarea and select included, uses the same
inner padding.**

**N29. Entrance motion is systematic:** elements of one kind share one
entrance treatment, and none of a kind is left static.

## Rules for the written guide

Judgment-only, or about the process rather than the page. No script gates
these; at most one may flag candidates (M63's duplicate scan).

**G1. Match the comp by measurement, not by eye. Every fix cites its source
number.** The instruments are `scripts/figma-compare/` (stand it up at Stage
A) and reddoor-maintenance's match harness.

**G2. Translate Figma's model before comparing numbers.** Figma trims text
boxes to cap height, per text style rather than per family, and strokes sit
inside the box.

**G3. Every departure from the comp is deliberate and written down with its
reason.**

**G4. Where the comp draws nothing, design from the system and list each
invention for the designer.** See "When there is no comp" above.

**G5. When a designer's number breaks a site floor, ship the nearest passing
value and tell them.** Say the number; never round it quietly.

**G6. A design pin applies to the element it is anchored on**, not to every
element like it.

**G7. Never redraw an asset in CSS when the file exists. Ship the file.**

**G8. A call to action is worded the same everywhere, and one offer shows per
view.**

**G9. A change promised to be invisible is proven pixel-identical.**

**G10. Icon strokes match the weight of the type beside them.**

**G11. Alignment and size are judged on painted ink, not CSS boxes.**

**M63. A page never says the same thing twice in one view:** no image, block
or phrase repeated in the next block or a second section (site chrome and CTAs
exempt). A duplicate scan may flag candidates, never fail a build, because a
repeat can be intended.

**M53. Secondary UI and decoration stay quieter than the content they serve:**
utility icons, badges, pills behind numbers, buttons over imagery.

**N11. Review checks every hover or click state the comp draws against that
drawn state**, not only the page at rest. (N10 is that the states exist.)

**R4. Nothing needs JavaScript to become visible, and nothing is visible and
dead before it arrives.** Reveal states ship in the markup, with a no-JS
release and a fail-safe. A stat renders its real value, never "0", without
script. A control that cannot work without JavaScript is hidden or inert until
it can.
Manual test: load the page with JavaScript off, and again with script on but
the app bundle blocked. Partly guarded here: `src/reveal-hidden-state.test.ts`
and `tests/interaction/reveal-no-js.spec.ts` (its no-script case is `@smoke`), for the template's
own reveal.

**R12. Keyboard focus is always visible.** The ring contrasts at least 3:1
with the ground it is drawn on, on every ground the element sits on. It is not
clipped by an ancestor's overflow. It is never under a pinned bar.
Manual test: tab through every page at desktop and phone widths, over photos
and dark bands too. Partly guarded here: `src/focus-floor.test.ts` (a legible
default ring exists).

## Seen once (kept 2026-09-29)

Each was seen once, and the operator kept it as a general rule.

- **O1.** Only one floating control holds a screen corner at a time, inset
  24px.
- **O2.** Page transitions flash white or brand colour, never black.
- **O3.** A manual carousel turn animates like an automatic one.
- **O4.** User navigation on a carousel restarts the autoplay delay.
- **O5.** Hidden images (popups, floor plans) are warmed after load so they do
  not pop in.

## Flags (worth raising in review, not rules)

**F1 (was R23). Each image is art-directed per breakpoint:** a phone gets a
portrait crop anchored on the subject, not the CMS auto-crop or the desktop
master. A band that keeps its landscape shape at every width needs no
portrait source.

## Left out

The record's single-site rules (S1 to S6 and N94) belong to the sites they
came from, and are not in this guide. Its contested and cut candidates are
not rules.

## In a pull request

- **Building:** read this guide before layout or UI work, and the component
  inventory in `docs/COMPONENTS.md` before writing behaviour.
- **The PR body**, by this repo's convention (not a rule from the record),
  says which rules the change touches and whether each is met, and lists every
  design invention (G4) and every departure from the comp (G3).
- **Review** checks the rules the PR touches, by the review step each names.
