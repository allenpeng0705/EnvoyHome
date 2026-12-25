// Web Sessions — site-centric login/session presets for the managed Oasis profile.
// These are only domain presets; cookie values stay in cookies.json and are never
// exposed by this module.

export type WebSessionSite = {
  id: string;
  label: string;
  domains: string[];
  probeUrl?: string;
  custom: boolean;
  createdAt?: string;
};

export type WebSessionInfo = WebSessionSite & {
  cookieCount: number;
  matchedDomains: string[];
  /** Matching cookies exist. This does not prove the site accepts the session. */
  connected: boolean;
};

export const WEB_SESSION_PRESETS: readonly WebSessionSite[] = [
  {
    id: "google-docs",
    label: "Google Docs",
    domains: ["google.com", "googleusercontent.com"],
    probeUrl: "https://docs.google.com/",
    custom: false,
  },
  {
    id: "github",
    label: "GitHub",
    domains: ["github.com"],
    probeUrl: "https://github.com/",
    custom: false,
  },
  {
    id: "microsoft-365",
    label: "Microsoft 365",
    domains: ["microsoft.com", "microsoftonline.com", "office.com", "office365.com", "sharepoint.com", "live.com"],
    probeUrl: "https://www.office.com/",
    custom: false,
  },
  {
    id: "notion",
    label: "Notion",
    domains: ["notion.so", "notion.com"],
    probeUrl: "https://www.notion.so/",
    custom: false,
  },
];

export function normalizeWebSessionDomains(raw: unknown): string[] {
  const input = Array.isArray(raw)
    ? raw.flatMap((v) => String(v).split(/[,\s]+/))
    : String(raw ?? "").split(/[,\s]+/);
  const out: string[] = [];
  for (const piece of input) {
    let d = piece.trim().toLowerCase();
    if (!d) continue;
    if (/^https?:\/\//.test(d)) {
      try { d = new URL(d).hostname; } catch { continue; }
    }
    d = d.replace(/^\*\./, "").replace(/^\.+/, "").replace(/\.+$/, "");
    if (d && d.length <= 253 && !/[\s/\\?#@]/.test(d) && !out.includes(d)) out.push(d);
  }
  return out;
}

export function webSessionDomainMatches(domain: string, siteDomains: string[]): boolean {
  const d = domain.toLowerCase().replace(/^\.+/, "");
  return siteDomains.some((x) => d === x || d.endsWith(`.${x}`));
}

export function buildWebSessionInfos(
  accountSites: readonly WebSessionSite[],
  cookieRecords: readonly unknown[],
): WebSessionInfo[] {
  const records = cookieRecords
    .filter((r): r is { domain?: unknown } => !!r && typeof r === "object")
    .map((r) => (typeof r.domain === "string" ? r.domain.toLowerCase().replace(/^\.+/, "") : ""));
  return accountSites.map((site) => {
    const matched = records.filter((d) => d && webSessionDomainMatches(d, site.domains));
    return {
      ...site,
      cookieCount: matched.length,
      matchedDomains: [...new Set(matched)].sort(),
      connected: matched.length > 0,
    };
  });
}
