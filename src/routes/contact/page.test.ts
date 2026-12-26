import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, act } from "@testing-library/svelte";
import type { TurnstileApi } from "$lib/turnstile";

type Settle = (opts: { result: { type: string }; update: () => Promise<void> }) => Promise<void>;
type Submit = (opts: { cancel: () => void }) => Settle | undefined;

// `use:enhance`'s submit callback is captured so a case can drive the page
// through its sending state without a network.
const enhanced = vi.hoisted(() => ({ submit: undefined as undefined | Submit }));
vi.mock("$app/forms", () => ({
  enhance: (_form: HTMLFormElement, submit: Submit) => {
    enhanced.submit = submit;
    return { destroy() {} };
  },
}));
// No sitekey → TurnstileWidget renders nothing, as in dev and in CI. A getter,
// so a case can set the key and the component reads it at mount.
const publicEnv = vi.hoisted(() => ({
  env: {} as { PUBLIC_TURNSTILE_SITE_KEY?: string },
}));
vi.mock("$app/env/public", () => ({
  get PUBLIC_TURNSTILE_SITE_KEY() {
    return publicEnv.env.PUBLIC_TURNSTILE_SITE_KEY;
  },
}));

const { default: ContactPage } = await import("./+page.svelte");

const FORM_TS = 1_700_000_000_000;
const ERROR = "We couldn't send that. Please try again.";
const props = (form: unknown = null) => ({ data: { formTs: FORM_TS }, form }) as never;

afterEach(() => {
  cleanup();
  publicEnv.env.PUBLIC_TURNSTILE_SITE_KEY = undefined;
  delete window.turnstile;
});

describe("the contact page's submit button", () => {
  it("is busy and aria-disabled, not disabled, while sending, and comes back when it settles", async () => {
    // aria-busy so the state change reaches a screen reader instead of only
    // the accessible name silently mutating to "Sending…". aria-disabled and
    // not disabled: disabling the focused button drops focus to <body>, and a
    // second click is cancelled in the enhance callback instead.
    const { container } = render(ContactPage, props());
    const button = container.querySelector('button[type="submit"]') as HTMLButtonElement;
    expect(button.getAttribute("aria-busy")).toBe("false");
    expect(button.hasAttribute("aria-disabled")).toBe(false);
    expect(button.disabled).toBe(false);

    button.focus();
    let settle!: Settle;
    await act(() => {
      settle = enhanced.submit!({ cancel: vi.fn() })!;
    });
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.disabled).toBe(false);
    expect(document.activeElement).toBe(button);

    // An error response keeps the form mounted; the button must not stay dead.
    const update = vi.fn(async () => {});
    await act(() => settle({ result: { type: "failure" }, update }));
    expect(update, "the action's result was never applied").toHaveBeenCalledTimes(1);
    expect(button.getAttribute("aria-busy")).toBe("false");
    expect(button.hasAttribute("aria-disabled")).toBe(false);
    expect(button.disabled).toBe(false);
  });

  it("drops a second submit while one is sending, and cancels only that one", async () => {
    const { container } = render(ContactPage, props());
    const button = container.querySelector('button[type="submit"]') as HTMLButtonElement;

    const first = vi.fn();
    let settle!: Settle;
    await act(() => {
      settle = enhanced.submit!({ cancel: first })!;
    });
    expect(first).not.toHaveBeenCalled();

    const second = vi.fn();
    let secondSettle: Settle | undefined;
    await act(() => {
      secondSettle = enhanced.submit!({ cancel: second });
    });
    expect(second).toHaveBeenCalledTimes(1);
    expect(secondSettle).toBeUndefined();
    expect(button.getAttribute("aria-busy")).toBe("true");

    // The first send is still the one that settles the page.
    await act(() => settle({ result: { type: "failure" }, update: async () => {} }));
    expect(button.getAttribute("aria-busy")).toBe("false");
  });

  it("resets the busy state when applying the response throws", async () => {
    const { container } = render(ContactPage, props());
    const button = container.querySelector('button[type="submit"]') as HTMLButtonElement;

    let settle!: Settle;
    await act(() => {
      settle = enhanced.submit!({ cancel: vi.fn() })!;
    });
    await act(() =>
      settle({
        result: { type: "failure" },
        update: async () => {
          throw new Error("network");
        },
      }).catch(() => {}),
    );
    expect(button.getAttribute("aria-busy")).toBe("false");
    expect(button.hasAttribute("aria-disabled")).toBe(false);
  });
});

describe("the contact page's confirmation", () => {
  // On success the form unmounts, which leaves focus on a submit button that no
  // longer exists — focus falls to <body> and a keyboard or screen-reader user
  // is dropped at the top of the document with no idea it went through.
  it("takes focus when it replaces the form", async () => {
    const { container } = render(ContactPage, props({ success: true }));
    const status = container.querySelector('[role="status"]') as HTMLElement;
    expect(status).not.toBeNull();
    expect(status.getAttribute("tabindex")).toBe("-1");
    await vi.waitFor(() => expect(document.activeElement).toBe(status));
  });
});

describe("the contact page's failure", () => {
  it("shows the action's message in an alert", () => {
    const { container } = render(ContactPage, props({ error: ERROR }));
    const alert = container.querySelector('[role="alert"]') as HTMLElement;
    expect(alert.textContent?.trim()).toBe(ERROR);
  });

  it("takes focus", async () => {
    const { container } = render(ContactPage, props({ error: ERROR }));
    const alert = container.querySelector('[role="alert"]') as HTMLElement;
    await vi.waitFor(() => expect(document.activeElement).toBe(alert));
  });

  // Kit reports a dropped connection, or a 502 page from a proxy, as `error`,
  // and applying one replaces the page, with the typed message on it.
  it("shows a send that never reached the action the same way, and keeps the page", async () => {
    const { container } = render(ContactPage, props());
    const message = container.querySelector<HTMLTextAreaElement>('[name="message"]')!;
    message.value = "Hello";
    message.dispatchEvent(new Event("input"));
    const update = vi.fn(async () => {});
    const failToSend = async () => {
      let settle!: Settle;
      await act(() => {
        settle = enhanced.submit!({ cancel: vi.fn() })!;
      });
      expect(container.querySelector('[role="alert"]'), "cleared by a new send").toBeNull();
      await act(() => settle({ result: { type: "error" }, update }));
      const alert = container.querySelector('[role="alert"]') as HTMLElement;
      expect(alert.textContent?.trim()).toBeTruthy();
      await vi.waitFor(() => expect(document.activeElement).toBe(alert));
    };
    await failToSend();
    await failToSend();
    expect(update).not.toHaveBeenCalled();
    expect(message.value).toBe("Hello");
    expect(container.querySelector('button[type="submit"]')!.getAttribute("aria-busy")).toBe(
      "false",
    );
  });

  it("focuses a dropped send that follows a refused one, and shows neither during a retry", async () => {
    const { container } = render(ContactPage, props({ error: ERROR }));
    const alert = () => container.querySelector('[role="alert"]');
    await vi.waitFor(() => expect(document.activeElement).toBe(alert()));

    container.querySelector<HTMLInputElement>('[name="name"]')!.focus();
    const send = async () => {
      let settle!: Settle;
      await act(() => {
        settle = enhanced.submit!({ cancel: vi.fn() })!;
      });
      expect(alert()).toBeNull();
      return settle;
    };
    const settle = await send();
    await act(() => settle({ result: { type: "error" }, update: vi.fn(async () => {}) }));
    expect(alert()!.textContent).not.toContain(ERROR);
    await vi.waitFor(() => expect(document.activeElement).toBe(alert()));
    await send();
  });

  // With scripting off nothing moves focus: the browser follows the fragment
  // of the form's own action, so it must name whichever message came back.
  it.each([{ error: ERROR }, { success: true }])(
    "is where a send lands without JavaScript: %o",
    (form) => {
      const action = render(ContactPage, props()).container.querySelector("form")!;
      const target = action.getAttribute("action");
      expect(target).toMatch(/^#./);
      cleanup();
      const { container } = render(ContactPage, props(form));
      expect(container.querySelector(target!)?.getAttribute("role")).toMatch(/^(alert|status)$/);
    },
  );

  it("keeps the form mounted, with what was typed", async () => {
    const { container, rerender } = render(ContactPage, props());
    const form = container.querySelector("form")!;
    const name = container.querySelector<HTMLInputElement>('[name="name"]')!;
    name.value = "Ada";
    name.dispatchEvent(new Event("input"));

    await act(() => rerender(props({ error: ERROR })));
    expect(container.querySelector("form")).toBe(form);
    expect(container.querySelector('[name="name"]')).toBe(name);
    expect(name.value).toBe("Ada");
  });

  it("takes focus again on a repeat of the same error after focus moved elsewhere", async () => {
    const { container, rerender } = render(ContactPage, props({ error: ERROR }));
    const alert = container.querySelector('[role="alert"]') as HTMLElement;
    await vi.waitFor(() => expect(document.activeElement).toBe(alert));

    const name = container.querySelector<HTMLInputElement>('[name="name"]')!;
    name.focus();
    expect(document.activeElement).toBe(name);

    await act(() => rerender(props({ error: ERROR })));
    expect(container.querySelector('[role="alert"]')).toBe(alert);
    await vi.waitFor(() => expect(document.activeElement).toBe(alert));
  });
});

// What createIngestAction and the fleet's form-e2e probe read. A redesign is
// exactly when it gets changed by accident. A site that changes the field set
// changes +page.server.ts's buildPayload and the field list here with it.
describe("the contact form's contract with the ingest action", () => {
  it("posts, natively validated", () => {
    const { container } = render(ContactPage, props());
    const form = container.querySelector("form") as HTMLFormElement;
    expect(form.getAttribute("method")).toBe("POST");
    // Nothing server-side validates a field, so the browser must.
    expect(form.hasAttribute("novalidate")).toBe(false);
  });

  it("carries the fill-timing token and the honeypot, verbatim", () => {
    const { container } = render(ContactPage, props());
    const form = container.querySelector("form") as HTMLFormElement;
    const ts = form.querySelector('input[name="ts"]') as HTMLInputElement;
    expect(ts.type).toBe("hidden");
    expect(ts.value).toBe(String(FORM_TS));

    // Not visible, not focusable, not announced: a bot fills it, a person never sees it.
    const pot = form.querySelector('input[name="bot-field"]') as HTMLInputElement;
    expect(pot.type).toBe("text");
    expect(pot.getAttribute("tabindex")).toBe("-1");
    expect(pot.getAttribute("autocomplete")).toBe("off");
    expect(pot.getAttribute("aria-hidden")).toBe("true");
    expect(pot.value).toBe("");
  });

  it("names, types and requires the four fields", () => {
    const { container } = render(ContactPage, props());
    const form = container.querySelector("form") as HTMLFormElement;
    const field = (name: string) =>
      form.querySelector(`[name="${name}"]`) as HTMLInputElement | HTMLTextAreaElement;
    const shape = (name: string) => {
      const el = field(name);
      expect(el, `the form has no "${name}" field`).not.toBeNull();
      return {
        tag: el.tagName,
        type: el.getAttribute("type"),
        required: el.required,
        autocomplete: el.getAttribute("autocomplete"),
      };
    };
    expect(shape("name")).toEqual({
      tag: "INPUT",
      type: "text",
      required: true,
      autocomplete: "name",
    });
    expect(shape("email")).toEqual({
      tag: "INPUT",
      type: "email",
      required: true,
      autocomplete: "email",
    });
    expect(shape("phone")).toEqual({
      tag: "INPUT",
      type: "tel",
      required: false,
      autocomplete: "tel",
    });
    expect(shape("message")).toEqual({
      tag: "TEXTAREA",
      type: null,
      required: true,
      autocomplete: null,
    });
    expect(field("message").getAttribute("maxlength")).toBe("5000");
  });

  it("mounts Turnstile INSIDE the form, where Cloudflare injects its response", () => {
    // Cloudflare writes `cf-turnstile-response` into the form that ENCLOSES the
    // mount point; createIngestAction reads it from the posted form.
    publicEnv.env.PUBLIC_TURNSTILE_SITE_KEY = "1x00000000000000000000AA";
    window.turnstile = {
      render: vi.fn<TurnstileApi["render"]>(() => "w"),
      remove: vi.fn<TurnstileApi["remove"]>(),
      reset: vi.fn<TurnstileApi["reset"]>(),
    };
    const { container } = render(ContactPage, props());
    const mount = container.querySelector(".cf-turnstile");
    expect(mount).not.toBeNull();
    expect(mount?.closest("form")).toBe(container.querySelector("form"));
  });
});

describe("the contact form's privacy notice", () => {
  it("sits inside the form and links to the privacy page", () => {
    const { container } = render(ContactPage, props());
    const link = container.querySelector("form [data-testid='privacy-notice'] a");
    expect(link?.getAttribute("href")).toBe("/privacy");
  });
});
