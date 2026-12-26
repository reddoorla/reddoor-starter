// Generates docs/COMPONENTS.md — the inventory of behaviour this repo already
// has, so an agent recognises it instead of having to remember to go looking.
//
// WHY THIS AND NOT A CHECK. A test or a CI audit that catches a reinvented
// component fires after the component has been written: the hour is already
// spent and the only thing saved is the merge. Three times in two days a slice
// in this repo re-derived something $lib already shipped — Slider.svelte,
// actions/trapFocus.ts, and prefersReducedMotion — and in every case the agent
// had read CLAUDE.md and still never opened the directory. The missing thing was
// never a rule. It was the DATA: nowhere in this repo does the string
// "Slider.svelte" appear next to the word "carousel".
//
// WHY PROP NAMES CARRY IT. Deliberately no `@provides` tags to author: a tag
// nobody updates is worse than no tag, and the tax falls on exactly the person
// who is already not reading the directory. A module's prop names are its
// capability surface and they cost nothing to extract — `autoplay`, `showDots`,
// `showArrows`, `loop`, `mode` on Slider says "carousel" more plainly than a
// sentence would, and they cannot drift from the code because they ARE the code.
//
//   node scripts/capability-index.mjs           # write docs/COMPONENTS.md
//   node scripts/capability-index.mjs --check    # exit 1 if it is stale
//
// Staleness is caught by scripts/capability-index.test.ts, which runs inside
// `pnpm verify` already — the --check form is for hooks and CI that want an exit
// code without a test runner. Either way that check IS retroactive, and
// correctly so: what it guards is the INDEX going stale, never the reuse
// decision. The index itself is the pre-cost half, and it only works if it is
// read before the work starts.
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname, basename, extname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Where shared behaviour lives: all of `src/lib` except the slices themselves.
 *
 * This began as an explicit list — components, actions, utils, stores — and the
 * test below caught it immediately: `transitions.ts` sits at the TOP level of
 * src/lib and was invisible, and `prefersReducedMotion` (one of the three
 * modules actually re-derived) is exported from it. An allowlist of directories
 * is a guess about where people put things; the exclusion is the honest shape,
 * because a new shared directory then appears without anyone remembering to add
 * it here.
 */
export const SOURCES = ["src/lib"];

/** Slices are the CALLERS. Listing them would bury the things they can reuse. */
export const EXCLUDE = ["src/lib/slices"];

const isTest = (f) => /\.(test|spec)\.[jt]s$/.test(f);
const isSource = (f) => /\.(svelte|ts|js)$/.test(f) && !isTest(f) && !f.endsWith(".d.ts");

/** Every source module under SOURCES, repo-relative, sorted. */
export function listModules(root = ROOT, sources = SOURCES, exclude = EXCLUDE) {
  const out = new Set();
  const walk = (dir) => {
    if (!existsSync(join(root, dir)) || exclude.includes(dir)) return;
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(rel);
      else if (isSource(entry.name)) out.add(rel);
    }
  };
  sources.forEach(walk);
  return [...out].sort();
}

const OPEN = "([{";
const CLOSE = ")]}";

/** Index just past the string literal that opens at `i`. */
function endOfString(s, i) {
  let j = i + 1;
  while (j < s.length && s[j] !== s[i]) j += s[j] === "\\" ? 2 : 1;
  return j + 1;
}

/**
 * `code` without its comments. Newlines survive a block comment, so line
 * endings still mean what they meant. Strings are kept whole: `"https://x"` is
 * not a comment.
 */
function stripComments(code) {
  let out = "";
  for (let i = 0; i < code.length;) {
    const c = code[i];
    if (c === '"' || c === "'" || c === "`") {
      const end = endOfString(code, i);
      out += code.slice(i, end);
      i = end;
    } else if (c === "/" && code[i + 1] === "/") {
      const nl = code.indexOf("\n", i);
      i = nl < 0 ? code.length : nl;
    } else if (c === "/" && code[i + 1] === "*") {
      const end = code.indexOf("*/", i + 2);
      const stop = end < 0 ? code.length : end + 2;
      out += code.slice(i, stop).replace(/[^\n]/g, " ");
      i = stop;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** Index of the bracket that closes the one opening at `open`, or the end. */
function closeOf(s, open) {
  let depth = 0;
  for (let i = open; i < s.length;) {
    const c = s[i];
    if (c === '"' || c === "'" || c === "`") {
      i = endOfString(s, i);
      continue;
    }
    if (OPEN.includes(c)) depth++;
    else if (CLOSE.includes(c) && --depth === 0) return i;
    i++;
  }
  return s.length;
}

/**
 * Splits at the commas that sit outside every bracket and string. `typed` is for
 * a declarator list: before its first `=` the head may hold a generic, and the
 * comma in `Record<K, V>` is not a separator.
 */
function splitTop(s, typed = false) {
  const parts = [];
  let depth = 0;
  let angle = 0;
  let head = typed;
  let start = 0;
  for (let i = 0; i < s.length;) {
    const c = s[i];
    if (c === '"' || c === "'" || c === "`") {
      i = endOfString(s, i);
      continue;
    }
    if (OPEN.includes(c)) depth++;
    else if (CLOSE.includes(c)) depth--;
    else if (head && c === "<" && /\w/.test(s[i - 1] ?? "")) angle++;
    else if (head && c === ">" && angle > 0 && s[i - 1] !== "=") angle--;
    else if (
      head &&
      c === "=" &&
      depth === 0 &&
      angle === 0 &&
      !/[=!<>]/.test(s[i - 1] ?? "") &&
      !/[=>]/.test(s[i + 1] ?? "")
    )
      head = false;
    else if (c === "," && depth === 0 && angle === 0) {
      parts.push(s.slice(start, i));
      start = i + 1;
    }
    i++;
  }
  parts.push(s.slice(start));
  return parts.map((p) => p.trim()).filter(Boolean);
}

/**
 * The text of one `const`/`let`/`var` statement, from `i` to its end: a `;`, or
 * a newline that does not continue the expression (after a comma, `=`, an
 * operator or an arrow, or before a leading `.`).
 */
function declaration(code, i) {
  let depth = 0;
  let last = "";
  let j = i;
  while (j < code.length) {
    const c = code[j];
    if (c === '"' || c === "'" || c === "`") {
      j = endOfString(code, j);
      last = c;
      continue;
    }
    if (OPEN.includes(c)) depth++;
    else if (CLOSE.includes(c)) {
      if (depth === 0) break;
      depth--;
    } else if (depth === 0 && c === ";") break;
    else if (
      depth === 0 &&
      c === "\n" &&
      !/[-+*/%&|^?:,=<>!(]$/.test(last) &&
      !/\s*[.?:+\-*/&|,]/y.test(code.slice(j + 1, j + 80))
    )
      break;
    if (!/\s/.test(c)) last = c;
    j++;
  }
  return code.slice(i, j);
}

/** Names bound by one declarator or pattern entry: `a`, `a = 1`, `{ a, b: c }`, `[x]`. */
function boundNames(piece, names) {
  const head = piece.replace(/^\.\.\./, "").trim();
  if (head[0] === "{" || head[0] === "[") {
    const inner = head.slice(1, closeOf(head, 0));
    for (const entry of splitTop(inner)) {
      // `key: local` binds `local`, and that is what the module exports.
      const renamed = /^(?:[a-zA-Z_$][\w$]*|'[^']*'|"[^"]*")\s*:\s*([\s\S]*)$/.exec(entry);
      boundNames(head[0] === "{" && renamed ? renamed[1] : entry, names);
    }
    return;
  }
  const id = /^[a-zA-Z_$][\w$]*/.exec(head);
  if (id) names.add(id[0]);
}

/**
 * `export`ed names in a script. `indented` for one inside a <script> tag.
 *
 * Comments are removed first, so a commented-out export is not an export.
 * Every form a caller can reach is read: declarator lists, destructuring,
 * `as` renames and `type` modifiers in an export list, and the type-level
 * declarations. `export default` names nothing, and `as default` is skipped.
 */
function exportsOf(source, names, indented = false) {
  const code = stripComments(source);
  const starts = new RegExp(`${indented ? "^\\s*" : "^"}export\\b`, "gm");
  for (const m of code.matchAll(starts)) {
    const at = m.index + m[0].length;
    const rest = code.slice(at).replace(/^\s*(?:type\s+)?(?=\{)/, "");
    if (rest.startsWith("{")) {
      for (const entry of splitTop(rest.slice(1, closeOf(rest, 0)))) {
        const name = entry
          .replace(/^type\s+/, "")
          .split(/\s+as\s+/)
          .pop();
        if (name !== "default") names.add(name);
      }
      continue;
    }
    const kw =
      /^\s*(?:(?:declare|abstract|async)\s+)*(function|class|enum|interface|type|const|let|var)\b\*?\s*/.exec(
        rest,
      );
    if (!kw) continue;
    if (/^(const|let|var)$/.test(kw[1])) {
      const from = at + kw[0].length;
      for (const piece of splitTop(declaration(code, from), true)) boundNames(piece, names);
    } else {
      const id = /^[a-zA-Z_$][\w$]*/.exec(rest.slice(kw[0].length));
      if (id) names.add(id[0]);
    }
  }
}

/**
 * The prop/export surface — what a caller can actually reach.
 *
 * Svelte 5 components declare props two ways and this repo uses both: a named
 * `interface Props`/`interface XProps` block, or a bare `$props()` destructure.
 * Reading only one of them would silently under-report half the library, which
 * is the failure this whole file exists to prevent. A component's
 * `<script module>` exports are surface too — DefaultButton's classes, for a
 * caller that must render a different element — and were invisible until
 * roalson-interests#59.
 */
export function surfaceOf(source, file) {
  const names = new Set();
  const scripts = [...source.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/gi)];
  if (extname(file) === ".svelte") {
    for (const m of scripts)
      if (/(?:^|\s)module(?=[\s=]|$)/.test(m[1])) exportsOf(m[2], names, true);
    for (const m of source.matchAll(/interface\s+\w*Props\b[^{]*\{([\s\S]*?)\n\s*\}/g))
      for (const p of m[1].matchAll(/^\s*(?:\/\*[\s\S]*?\*\/\s*)?([a-zA-Z_$][\w$]*)\??\s*:/gm))
        names.add(p[1]);
    for (const m of scripts) for (const n of propsDestructure(m[2])) names.add(n);
  } else {
    exportsOf(source, names);
  }
  names.delete("class");
  return [...names];
}

/**
 * The names in each `let { … } [: T] = $props()` of a script. Comments go
 * first, so a `}` or a name inside one cannot end or extend the destructure.
 */
function propsDestructure(script) {
  const code = stripComments(script);
  const names = [];
  for (const m of code.matchAll(/\blet\s*\{/g)) {
    const open = m.index + m[0].length - 1;
    const close = closeOf(code, open);
    if (!/^\s*(?::[\s\S]*?)?=\s*\$props\(/.test(code.slice(close + 1))) continue;
    for (const entry of splitTop(code.slice(open + 1, close))) {
      if (entry.startsWith("...")) continue;
      const id = /^[a-zA-Z_$][\w$]*/.exec(entry);
      if (id) names.push(id[0]);
    }
  }
  return names;
}

/**
 * The module's own first paragraph, where it left one. Never invented.
 *
 * A paragraph, not a sentence (roalson-interests#59): a component named its
 * exports in the comment's second sentence and the row never carried them,
 * while a drafted issue described them as indexed. Where the author broke the comment is the
 * author's own statement of what the summary is.
 *
 * Falls back to the first PROP docblock, which is not a nicety: Slider.svelte
 * has no leading comment at all and documents itself entirely on its props —
 * "Accessible name for the carousel region" — so without this fallback its row
 * never contains the word "carousel", which is the word a request actually uses.
 * Measured: the hook that matches requests against this index could not find
 * Slider.svelte from "build the hero carousel" until this existed.
 */
export function summaryOf(source) {
  const body = source.replace(/^<script[^>]*>\n/, "");
  const block = /^\s*\/\*\*?([\s\S]*?)\*\//.exec(body);
  const run = /^((?:\s*\/\/.*\n)+)/.exec(body);
  const prop = /interface\s+\w*Props\b[^{]*\{[\s\S]*?\/\*\*([\s\S]*?)\*\//.exec(body);
  const raw = block ? block[1] : run ? run[1].replace(/^[ \t]*\/\/ ?/gm, "") : prop ? prop[1] : "";
  const paragraph =
    raw
      .replace(/^\s*\*ipsum?/gm, "")
      .replace(/^[ \t]*\* ?/gm, "")
      .split(/\n\s*\n/)
      .find((p) => p.trim()) ?? "";
  return paragraph.replace(/\s+/g, " ").trim().replace(/\.$/, "");
}

const stemOf = (file) => basename(file, extname(file));

/**
 * Every co-located suite for a module: `<stem>.test.ts`, and any
 * `<stem>.<concern>.test.ts` split out of it (animateIn.marker,
 * Seo.prerender). Only the first exact name used to count, so roalson's Nav
 * read 33 with 43 behind it (roalson-interests#46). A suite belongs to the LONGEST sibling
 * module stem it extends: `carousel.svelte.test.ts` is `carousel.svelte.ts`'s,
 * never a `carousel.ts`'s.
 */
export function testFilesFor(rel, root = ROOT) {
  const dir = dirname(rel);
  const stem = stemOf(rel);
  const siblings = readdirSync(join(root, dir));
  const stems = siblings.filter(isSource).map(stemOf);
  const owner = (base) =>
    stems
      .filter((s) => base === s || base.startsWith(`${s}.`))
      .sort((a, b) => b.length - a.length)[0];
  return siblings
    .filter((f) => {
      const base = /^(.*)\.(test|spec)\.[jt]s$/.exec(f)?.[1];
      return base !== undefined && owner(base) === stem;
    })
    .sort()
    .map((f) => `${dir}/${f}`);
}

/** How many `it(`/`test(` a module's co-located suites run — the battle-testedness. */
export function testCountFor(rel, root = ROOT) {
  return testFilesFor(rel, root).reduce(
    (n, f) => n + (readFileSync(join(root, f), "utf8").match(/^\s*(it|test)\(/gm) ?? []).length,
    0,
  );
}

export function buildIndex(root = ROOT, sources = SOURCES, exclude = EXCLUDE) {
  return listModules(root, sources, exclude).map((rel) => {
    const source = readFileSync(join(root, rel), "utf8");
    return {
      rel,
      name: basename(rel),
      surface: surfaceOf(source, rel),
      summary: summaryOf(source),
      tests: testCountFor(rel, root),
    };
  });
}

/**
 * The matching harness rewrites the caveat, because on a pixel-matched rebuild
 * "just use the shared component" is often wrong and a reader needs to know
 * that here rather than discover it after a failed gate run. Detected from the
 * tree rather than hard-coded: this file ships to every site from the starter,
 * and most of them have no harness at all.
 */
const matchingCaveat = (root) =>
  existsSync(join(root, "matching/harness.json"))
    ? `Reuse is not always possible here: this site has a matching harness, and its
geometry gate diffs slice DOM against transcribed reference markup — a component
that owns its own markup often cannot be dropped in. That is an argument against
reusing the **component** and never against reading it: the logic is usually
liftable when the markup is not. Declining one gets a line in
\`matching/LEDGER.md\` naming the module and why.`
    : `Reuse is not always the answer — a component whose markup fights the design is
a reason to lift its LOGIC, not to reach for it whole. But that is a decision to
make after reading the module, not instead of reading it.`;

const header = (root) => `<!-- GENERATED by scripts/capability-index.mjs — do not edit by hand.
     Regenerate with: node scripts/capability-index.mjs
     Kept honest by: scripts/capability-index.test.ts -->

# What this repo already does

Read this **before writing interactive behaviour into a slice** — a carousel, a
dialog, a disclosure, a focus trap, a reduced-motion check. Not as a rule, as a
list: the failure it exists to stop is never disagreement, it is not knowing.

${matchingCaveat(root)}

The **surface** column is the module's real prop/export names, extracted from the
source. It is the fastest way to recognise what a thing does.
`;

export function renderIndex(entries, root = ROOT) {
  const rows = entries.map((e) => {
    const surface = e.surface.length ? e.surface.map((s) => `\`${s}\``).join(", ") : "—";
    const tests = e.tests ? `${e.tests}` : "—";
    const summary = e.summary ? e.summary.replace(/\|/g, "\\|") : "";
    return `| [\`${e.name}\`](../${e.rel}) | ${surface} | ${tests} | ${summary} |`;
  });
  return `${header(root)}
| module | surface | tests | its own first paragraph |
| --- | --- | --- | --- |
${rows.join("\n")}

${entries.length} modules, ${entries.reduce((n, e) => n + e.tests, 0)} tests behind them.
`;
}

export const OUT = "docs/COMPONENTS.md";

const USAGE = "usage: node scripts/capability-index.mjs [--check | --help]";

function main(argv) {
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
    console.log(USAGE);
    return 0;
  }
  if (argv.length > 1 || (argv.length === 1 && argv[0] !== "--check")) {
    console.error(USAGE);
    return 2;
  }
  const check = argv.length === 1;
  const want = renderIndex(buildIndex());
  const path = join(ROOT, OUT);
  const have = existsSync(path) ? readFileSync(path, "utf8") : "";
  if (!check) {
    writeFileSync(path, want);
    console.log(`${OUT}: ${buildIndex().length} modules`);
    return 0;
  }
  if (have === want) {
    console.log(`${OUT} is current.`);
    return 0;
  }
  console.error(
    `${OUT} is stale — a module under ${SOURCES.join(", ")} changed its surface\n` +
      `and the index an agent reads still describes the old one.\n\n` +
      `  node scripts/capability-index.mjs\n`,
  );
  return 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  process.exit(main(process.argv.slice(2)));
