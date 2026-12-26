# Task 04b, fix 4: round 4's source findings

Round 4 reviewed fix 3 alone. Its source lens found one stored address and a nit. Built by the lead
session.

| Id  | Reviewer's label | Finding                                                                                                                                                                                                                                                                                                                     | Caused by fix 3?                                                          | Change                                                                                          |
| --- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| D1  | major            | An object that calls itself a Document link had its six keys copied without a look inside. `edit: { link_type: "Document", id: "x", text: { url: "https://evil.example/x.jpg" } }` in an image block of a known field was stored, with 0 issues. A Prismic file there was stored with its Prismic address and got no asset. | No: the same at round 3. It made fix 3's "every file, at any depth" false | `rewrite` walks each of the six values like any other value, with the same "inside a file" flag |
| D2  | nit              | Both `issues.push(...run.foreign)` throw with about 100,000 listed issues when the caller is already about 4,000 frames deep.                                                                                                                                                                                               | Yes                                                                       | A loop, as `report` uses                                                                        |

A real Document link (`id`, `key`, `text`, `variant`, `target` as words) is stored exactly as
before. The reviewer tried the same change in its own copy: every import test passed, and a
picture's `linkTo` to a Document was still taken.

## Mutants

`04b-importer-fix-4-scripts/`, against the four import test files on `file:`, after the unmutated
run passed (336 tests). All 5 are red: the six values copied unwalked (V01), walked as outside a
file (V02), walked at the link's own path (V03), and the two loops removed (V04, V05).

## Not covered

As in fix 3's record. D2's depth is not a test: it needs a caller 4,000 frames deep.
