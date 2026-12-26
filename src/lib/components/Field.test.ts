import { describe, it, expect, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/svelte";
import { contrast, hexOf, inkOf, over, ownColor } from "../../test/theme-colors";
import Field from "./Field.svelte";

afterEach(() => cleanup());

describe("Field", () => {
  it("renders a label associated with the input", () => {
    const { getByLabelText } = render(Field, { name: "email", label: "Email" });
    const input = getByLabelText("Email") as HTMLInputElement;
    expect(input).toBeTruthy();
    expect(input.tagName).toBe("INPUT");
    expect(input.name).toBe("email");
  });

  it("marks required fields with aria + visible indicator", () => {
    const { getByLabelText, getByText } = render(Field, {
      name: "email",
      label: "Email",
      required: true,
    });
    const input = getByLabelText(/Email/) as HTMLInputElement;
    expect(input.required).toBe(true);
    expect(getByText("(required)")).toBeTruthy();
  });

  it("links description via aria-describedby", () => {
    const { getByLabelText, getByText } = render(Field, {
      name: "email",
      label: "Email",
      description: "We never share it.",
    });
    const input = getByLabelText("Email") as HTMLInputElement;
    const description = getByText("We never share it.");
    expect(input.getAttribute("aria-describedby")).toContain(description.id);
  });

  it("links error via aria-describedby and sets aria-invalid", () => {
    const { getByLabelText, getByRole } = render(Field, {
      name: "email",
      label: "Email",
      error: "Required",
    });
    const input = getByLabelText("Email") as HTMLInputElement;
    const alert = getByRole("alert");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toContain(alert.id);
    expect(alert.textContent).toBe("Required");
  });

  it("renders a textarea when type=textarea", () => {
    const { getByLabelText } = render(Field, {
      name: "msg",
      label: "Message",
      type: "textarea",
    });
    const textarea = getByLabelText("Message") as HTMLTextAreaElement;
    expect(textarea.tagName).toBe("TEXTAREA");
  });
});

// The control's skin, which had two defects a class list cannot show you.
describe("Field styling", () => {
  it("draws a resting border that clears the 3:1 non-text minimum on every light ground", () => {
    // WCAG 1.4.11 wants 3:1 for a control's boundary. The first border was
    // `--color-light`, 1.24:1 on white: invisible boxes, and a visitor hunting
    // for where to type. So the border's token is MEASURED here against
    // app.css rather than named, on both controls.
    for (const type of ["text", "textarea"] as const) {
      const { getByLabelText, unmount } = render(Field, { name: "a", label: "A", type });
      const border = ownColor(getByLabelText("A"), "border");
      unmount();
      expect(border?.hex, `the ${type}'s border is unmeasured: ${border?.label}`).toBeTruthy();
      for (const ground of ["background", "white", "light"]) {
        const hex = hexOf(ground);
        expect(
          contrast(over(border!, { label: ground, hex }).hex!, hex),
          `${type}: ${border!.label} on bg-${ground}`,
        ).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("draws its error text, required mark and invalid border legibly on every light ground", () => {
    const { getByRole, getByLabelText, getByText } = render(Field, {
      name: "a",
      label: "A",
      required: true,
      error: "Required",
    });
    const control = getByLabelText(/A/);
    const invalid = document.createElement("i");
    invalid.className = [...control.classList]
      .filter((c) => c.startsWith("aria-invalid:border-"))
      .map((c) => c.replace("aria-invalid:", ""))
      .join(" ");
    for (const [what, hex, floor] of [
      ["error text", inkOf(getByRole("alert")).hex, 4.5],
      ["required mark", inkOf(getByText("*")).hex, 4.5],
      ["invalid border", ownColor(invalid, "border")?.hex, 3],
    ] as const) {
      expect(hex, `the ${what} is unmeasured`).toBeTruthy();
      for (const ground of ["background", "white", "light"]) {
        expect(contrast(hex!, hexOf(ground)), `${what} on bg-${ground}`).toBeGreaterThanOrEqual(
          floor,
        );
      }
    }
  });

  it("keeps the forced-colors outline fallback on focus (Tailwind v4)", () => {
    // In Tailwind v4 `outline-none` resolves to `outline-style: none` and takes
    // the forced-colors fallback with it; `outline-hidden` keeps the 2px
    // transparent outline the forced-colors palette repaints. Under forced
    // colours the ring is dropped by the engine, so that outline is the only
    // focus affordance left.
    for (const type of ["text", "textarea"] as const) {
      const { getByLabelText, unmount } = render(Field, { name: "a", label: "A", type });
      const cls = (getByLabelText("A").getAttribute("class") ?? "").split(/\s+/);
      unmount();
      expect(
        cls.filter((c) => /(^|:)outline-none$/.test(c)),
        type,
      ).toEqual([]);
    }
  });
});

// Modal.svelte finds its initial-focus target by `[autofocus]`; with none, the
// native dialog-focusing steps land on the first focusable child, which is the
// ✕ — the exit. Opt-in, and off by default so no page ever grabs focus on load
// by accident.
describe("Field autofocus", () => {
  it("carries no autofocus attribute unless asked", () => {
    const { getByLabelText } = render(Field, { name: "email", label: "Email" });
    expect((getByLabelText("Email") as HTMLInputElement).hasAttribute("autofocus")).toBe(false);
  });

  it("marks the control as the dialog's focus target when autofocus is set", () => {
    const { getByLabelText } = render(Field, {
      name: "name",
      label: "Name",
      autofocus: true,
    });
    expect((getByLabelText("Name") as HTMLInputElement).hasAttribute("autofocus")).toBe(true);
  });

  it("applies to the textarea as well as the input", () => {
    // The two controls are a standing source of one-sided fixes in this
    // component.
    const { getByLabelText } = render(Field, {
      name: "msg",
      label: "Message",
      type: "textarea",
      autofocus: true,
    });
    expect((getByLabelText("Message") as HTMLTextAreaElement).hasAttribute("autofocus")).toBe(true);
  });
});
