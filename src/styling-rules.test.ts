import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parse } from "svelte/compiler";

// The check behind docs/styling.md: Tailwind first, with named exceptions.
// It holds where a style is written, never what it says, so changing a colour,
// a size or a duration cannot turn it red.
//
// It reads `style=` and `style:` on elements, as text, a string or a template
// literal. It does not read a string any other expression makes (a script constant,
// a ternary, a spread), a component's `style` prop, or a <style> put in with {@html}.

/** Each place outside the markup that may hold CSS, and why it has to.
 *  Adding a line here is how an exception gets its name. */
const EXCEPTIONS: Record<string, string> = {
  "src/app.css": "the theme, shared utilities, keyframes and the base rules",
  "src/lib/slices/Testimonial/index.svelte":
    "two `content` declarations, the second a fallback pair that one utility cannot spell",
};

type Node = { type?: string; name?: string; [key: string]: unknown };

/** Stands for a value that is only known when the page runs. */
const RUNTIME = "\u0000";

/** An attribute's value as text, with RUNTIME for each part it cannot read. */
function textOf(value: unknown): string {
  if (value === true) return "";
  return ((Array.isArray(value) ? value : [value]) as Node[])
    .map((part) => {
      if (part.type === "Text") return part.data as string;
      const e = part.expression as Node;
      if (e.type === "Literal")
        return /string|number/.test(typeof e.value) ? String(e.value) : RUNTIME;
      if (e.type === "TemplateLiteral")
        return (e.quasis as { value: { cooked: string } }[])
          .map((q) => q.value.cooked)
          .join(RUNTIME);
      return RUNTIME;
    })
    .join("");
}

/** What one component writes outside Tailwind: whether it has a <style>, and
 *  each inline declaration whose value is fixed and so could be a class. */
function read(source: string): { hasStyle: boolean; fixed: string[] } {
  const ast = parse(source, { modern: true });
  let hasStyle = ast.css !== null;
  const fixed: string[] = [];
  const add = (declaration: string) => {
    if (declaration.trim() && !declaration.includes(RUNTIME)) fixed.push(declaration.trim());
  };
  const walk = (n: unknown): void => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!n || typeof n !== "object") return;
    const node = n as Node;
    if (node.type === "RegularElement" && node.name === "style") hasStyle = true;
    if (node.type === "RegularElement" || node.type === "SvelteElement")
      for (const a of node.attributes as Node[]) {
        // Split on `;`, but not inside url(…) or quotes.
        if (a.type === "Attribute" && a.name === "style")
          (textOf(a.value).match(/(?:\([^)]*\)|"[^"]*"|'[^']*'|[^;])+/g) ?? []).forEach(add);
        if (a.type === "StyleDirective" && a.value !== true) add(`${a.name}: ${textOf(a.value)}`);
      }
    for (const [key, v] of Object.entries(node)) if (key !== "metadata") walk(v);
  };
  walk(ast.fragment);
  return { hasStyle, fixed };
}

const files = (readdirSync("src", { recursive: true }) as string[]).map((f) =>
  join("src", f).replaceAll("\\", "/"),
);
const components = files
  .filter((f) => f.endsWith(".svelte"))
  .map((file) => ({ file, ...read(readFileSync(file, "utf8")) }));

describe("styling follows docs/styling.md", () => {
  it("keeps CSS out of <style> blocks and new stylesheets, except where one is named", () => {
    const holders = [
      ...files.filter((f) => f.endsWith(".css")),
      ...components.filter((c) => c.hasStyle).map((c) => c.file),
    ];
    expect(holders.filter((file) => !(file in EXCEPTIONS))).toEqual([]);
  });

  it("writes a fixed value as a class, not as an inline style", () => {
    expect(components.flatMap((c) => c.fixed.map((d) => `${c.file}: ${d}`))).toEqual([]);
  });
});

describe("the reader", () => {
  it.each([
    [`<p style="color: red">a</p>`, ["color: red"]],
    [`<p style="width: {w}px; color: red;">a</p>`, ["color: red"]],
    [`<p style={"color: red"}>a</p>`, ["color: red"]],
    [`<p style={\`width: \${w}px; color: red\`}>a</p>`, ["color: red"]],
    [`<p style:color="red">a</p>`, ["color: red"]],
    [`<p style:z-index={2}>a</p>`, ["z-index: 2"]],
    [`<svelte:element this={t} style="color: red" />`, ["color: red"]],
    [`<Map style="mapbox://styles/a" />`, []],
    [`<p style={null} style:color={undefined} style:top={null}>a</p>`, []],
    [`{#if a}<p style="background: url(data:a;b)">a</p>{/if}`, ["background: url(data:a;b)"]],
    [`<p style="width: {w}px" style:color={c} style:top>a</p>`, []],
  ])("%s", (source, fixed) => {
    expect(read(source).fixed).toEqual(fixed);
  });

  it("sees a <style> at the top of a component and inside its markup", () => {
    expect(read(`<p>a</p><style>p { color: red }</style>`).hasStyle).toBe(true);
    expect(read(`<svelte:head><style>p { color: red }</style></svelte:head>`).hasStyle).toBe(true);
    expect(read(`<p class="text-red-500">a</p>`).hasStyle).toBe(false);
  });
});
