# Styling: Tailwind first, with named exceptions

The operator's standard (2026-12-26, reddoorla/reddoor-maintenance#1808): a
component's look is written as Tailwind classes on the element it belongs to, so
a person or an agent can read and change it where it is used. A style lives
somewhere else only for one of the reasons below.

It applies to this starter and to new work. A site that is already live moves to
it only where a file is being edited anyway; nobody converts one for its own sake.

## Where a style goes

| What                                                                      | Where                                            | Example                               |
| ------------------------------------------------------------------------- | ------------------------------------------------ | ------------------------------------- |
| Anything one element needs                                                | a class on it                                    | `class="mt-6 w-[max(100%,1000px)]"`   |
| A value the design repeats: a colour, a font, an easing, a length of time | a token in `@theme`, in `src/app.css`            | `--color-primary`, `--ease-fast-slow` |
| A one-off value                                                           | an arbitrary value in the class, not a new token | `from-[#00263e]/75`                   |
| A value only known when the page runs                                     | an inline style, for that value alone            | `style="max-width: {logo.maxWidth}"`  |

Tailwind v4 builds classes from its own token names. `--ease-*` and
`--breakpoint-*` work; the v3 names `--transition-*` and `--screen-*` compile to
nothing, with no error. `src/theme-utilities.test.ts` fails on a class that does.

## The exceptions

- **Keyframes** go in `src/app.css`: in `@theme` beside an `--animate-*` token
  when a component plays them with an `animate-*` class. Never put them in a
  component's `<style>`. Svelte renames keyframes there, so a class that names
  them finds nothing and the animation silently never runs.
- **A rule that several elements work out together, or that needs `calc()` over
  tokens,** is an `@utility` in `src/app.css`: `bump`, `stagger-in`.
- **Elements nobody writes a class on:** base rules, the focus ring, the
  reduced-motion reset and rich text from the CMS, in `src/app.css`.
- **CSS that no class can spell** may stay in a component's `<style>`. It needs a
  line in `EXCEPTIONS` in `src/styling-rules.test.ts` that says why.

## The check

`src/styling-rules.test.ts` runs with the unit tests. It fails on:

- a `<style>` block or a new `.css` file that `EXCEPTIONS` does not name, and a
  name whose CSS is gone;
- an inline style with a fixed value, which belongs in a class.

It never reads what a style says, so a design change cannot turn it red. It does
not see a style string built in a script.

## Motion

Lengths that CSS runs by are `--motion-*` tokens, used as
`duration-(--motion-dissolve)`. Numbers that JavaScript reads are in
`src/lib/motion.ts`. For lines of text that hand over one after another, put the
count on the parent and the position on each line:

```svelte
<ul class="[--n:4]">
  {#each lines as line, i (line)}
    <li style:--i={i} class={shown ? "stagger-in" : "stagger-out opacity-0"}>{line}</li>
  {/each}
</ul>
```

The last line always lands on the end of the dissolve, up to six lines with the
default tokens.
