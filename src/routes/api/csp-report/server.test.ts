import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "./+server";

const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
afterEach(() => warn.mockClear());

const post = (body: string) =>
  POST({
    request: new Request("https://example.com/api/csp-report", { method: "POST", body }),
  } as never);

describe("/api/csp-report", () => {
  it.each([
    ["a JSON report", '{"csp-report":{"blocked-uri":"inline"}}', '"blocked-uri":"inline"'],
    ["an empty body", "", '""'],
    ["a body that is not JSON", "blocked: inline", '"blocked: inline"'],
  ])("answers 204 to %s and logs it", async (_, body, logged) => {
    const response = await post(body);
    expect(response.status).toBe(204);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][1]).toContain(logged);
  });
});
