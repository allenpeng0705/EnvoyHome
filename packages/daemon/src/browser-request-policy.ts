// Browser request URL policy shared by the managed Oasis browser and the Oasis
// SERP/extract/export helpers. Oasis prealpha.15 calls requestPolicy before any
// bytes are sent (redirects, subresources, fetch/XHR, iframes, workers, WS).

import type {
  OasisRequestPolicyContext,
  OasisRequestPolicyDecision,
} from "@oasiswww/browser";
import { isBlockedHostname } from "./skill-remote.js";

/** SSRF for browser navigate/open — http(s) only; same host blocks as skill-remote. */
export function assertBrowserNavigateUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(String(raw).trim());
  } catch {
    throw Object.assign(new Error("envoyhome.bad_params: invalid URL"), { code: "bad_params" });
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw Object.assign(new Error("envoyhome.unsafe: browser URL must be http(s)"), {
      code: "unsafe",
    });
  }
  if (url.username || url.password) {
    throw Object.assign(new Error("envoyhome.unsafe: browser URL must not include credentials"), {
      code: "unsafe",
    });
  }
  if (isBlockedHostname(url.hostname)) {
    throw Object.assign(new Error(`envoyhome.unsafe: browser URL host refused: ${url.hostname}`), {
      code: "unsafe",
    });
  }
  return url;
}

/** Allow data/blob/about; otherwise same as navigate SSRF (redirects + subresources). */
export function assertBrowserNetworkUrl(raw: string): void {
  const s = String(raw);
  if (
    s.startsWith("data:") ||
    s.startsWith("blob:") ||
    s.startsWith("about:") ||
    s.startsWith("chrome:") ||
    s.startsWith("chrome-extension:")
  ) {
    return;
  }
  assertBrowserNavigateUrl(s);
}

/**
 * Oasis prealpha.15 requestPolicy hook. Denies unsafe hosts and (unless a
 * test explicitly allows private networks) private resolved addresses before
 * the SDK sends any bytes. Oasis's own default also denies private networks;
 * this adds EnvoyHome's hostname/credential rules and explicit deny reasons.
 */
export function createOasisRequestPolicy(
  options: { allowPrivateNetwork?: boolean } = {},
): (request: OasisRequestPolicyContext) => OasisRequestPolicyDecision {
  const allowPrivate = options.allowPrivateNetwork === true;
  return (request) => {
    try {
      if (request.resourceType === "websocket") {
        const url = new URL(request.url);
        if (url.protocol === "wss:" || url.protocol === "ws:") {
          const httpish = `${url.protocol === "wss:" ? "https" : "http"}:${request.url.slice(url.protocol.length)}`;
          assertBrowserNavigateUrl(httpish);
        } else {
          assertBrowserNetworkUrl(request.url);
        }
      } else {
        assertBrowserNetworkUrl(request.url);
      }
      if (!allowPrivate) {
        for (const address of request.resolvedAddresses ?? []) {
          if (isBlockedHostname(address)) {
            return {
              action: "deny",
              reason: `envoyhome.unsafe: resolved address refused: ${address}`,
            };
          }
        }
      }
      return "allow";
    } catch (err) {
      return {
        action: "deny",
        reason: err instanceof Error ? err.message : "envoyhome.unsafe: browser request refused",
      };
    }
  };
}
