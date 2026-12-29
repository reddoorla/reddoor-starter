import type { Handle } from "@sveltejs/kit/hooks";
import { isCmsFramedRoute, widenFrameAncestors } from "$lib/security/cms-framing";
import { SECURITY_HEADERS, UNFRAMED_HEADERS } from "$lib/security/headers";

export const handle: Handle = async ({ event, resolve }) => {
  const response = await resolve(event);
  const cmsFramed = isCmsFramedRoute(event.route.id);

  for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.headers.set(name, value);
  if (cmsFramed) {
    response.headers.delete("X-Frame-Options");
    const policy = response.headers.get("Content-Security-Policy");
    if (policy) response.headers.set("Content-Security-Policy", widenFrameAncestors(policy));
  } else {
    for (const [name, value] of Object.entries(UNFRAMED_HEADERS)) response.headers.set(name, value);
  }

  return response;
};
