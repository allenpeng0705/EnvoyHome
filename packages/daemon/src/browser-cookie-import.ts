// Managed-Oasis cookie import (Owner-scoped, explicit manual file import).
// We normalize common browser cookie exports into the record shape Oasis uses
// in its persistent <profileDir>/cookies.json. Values are credentials: never log
// or return them from the API.

export const BROWSER_COOKIE_IMPORT_MAX_TEXT_BYTES = 2 * 1024 * 1024;
export const BROWSER_COOKIE_IMPORT_MAX_RECORDS = 5000;

export type OasisCookieSameSite = "Strict" | "Lax" | "None" | "Default";

export type OasisCookieRecord = {
  name: string;
  value: string;
  domain: string;
  path: string;
  hostOnly: boolean;
  secure: boolean;
  httpOnly: boolean;
  sameSite: OasisCookieSameSite;
  partitioned: boolean;
  partitionKey: string | null;
  persistent: boolean;
  expiryTime: number | null;
  creationTime: number;
  lastAccessTime: number;
};

export type ParseBrowserCookiesResult = {
  cookies: OasisCookieRecord[];
  skipped: number;
  source: "json" | "netscape";
};

type RawCookie = Record<string, unknown>;

function badParams(message: string): Error {
  return Object.assign(new Error(`envoyhome.bad_params: ${message}`), { code: "bad_params" });
}

function asBool(value: unknown): boolean {
  return value === true || value === 1 || value === "1" || value === "true" || value === "TRUE";
}

function sameSiteOf(value: unknown): OasisCookieSameSite {
  const s = String(value ?? "").trim().toLowerCase().replace(/[-_ ]+/g, "");
  if (s === "strict") return "Strict";
  if (s === "lax") return "Lax";
  if (s === "none" || s === "norestriction") return "None";
  // Chromium calls the default "Unspecified"; extension exports may omit it.
  return "Default";
}

/** Accept epoch seconds (Chrome/extension JSON, Netscape) or epoch milliseconds. */
function expiryMs(value: unknown): number | null {
  if (value === undefined || value === null || value === "" || value === 0) return null;
  let n: number;
  if (typeof value === "string" && !/^\d+(?:\.\d+)?$/.test(value.trim())) {
    const parsed = Date.parse(value);
    if (!Number.isFinite(parsed)) return null;
    n = parsed;
  } else {
    n = Number(value);
  }
  if (!Number.isFinite(n) || n <= 0) return null;
  // Seconds are ~1.7e9 today; milliseconds are ~1.7e12.
  return n < 1e11 ? Math.trunc(n * 1000) : Math.trunc(n);
}

function cleanDomain(value: unknown): { domain: string; hadLeadingDot: boolean } | null {
  if (typeof value !== "string") return null;
  let domain = value.trim().toLowerCase();
  while (domain.endsWith(".")) domain = domain.slice(0, -1);
  const hadLeadingDot = domain.startsWith(".");
  domain = domain.replace(/^\.+/, "");
  if (!domain || domain.length > 253 || /[\s/\\?#@]/.test(domain)) return null;
  return { domain, hadLeadingDot };
}

function normalizeDomainFilter(domains: string[] | undefined): string[] {
  return (domains ?? [])
    .flatMap((d) => String(d).split(","))
    .map((d) => d.trim().toLowerCase().replace(/^\.+/, "").replace(/\.+$/, ""))
    .filter(Boolean);
}

function normalizeRaw(raw: RawCookie, now: number): OasisCookieRecord | null {
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!name || typeof raw.value !== "string") return null;
  const cd = cleanDomain(raw.domain);
  if (!cd) return null;
  const pathRaw = typeof raw.path === "string" && raw.path ? raw.path : "/";
  if (!pathRaw.startsWith("/")) return null;

  let expiry: number | null = null;
  if (asBool(raw.session) !== true) {
    if (raw.expiryTime !== undefined) expiry = expiryMs(raw.expiryTime);
    else if (raw.expirationDate !== undefined) expiry = expiryMs(raw.expirationDate);
    else if (raw.expires !== undefined) expiry = expiryMs(raw.expires);
  }
  if (expiry !== null && expiry <= now) return null;

  const createdRaw = Number(raw.creationTime);
  const accessRaw = Number(raw.lastAccessTime);
  let partitionKey: string | null = null;
  let partitioned = asBool(raw.partitioned);
  if (raw.partitionKey && typeof raw.partitionKey === "object") {
    // Chrome CDP returns a structured partitionKey ({topLevelSite,...}).
    const top = (raw.partitionKey as { topLevelSite?: unknown }).topLevelSite;
    if (typeof top === "string") partitionKey = top;
    partitioned = true;
  } else if (typeof raw.partitionKey === "string") {
    partitionKey = raw.partitionKey;
    partitioned = true;
  }
  return {
    name,
    value: raw.value,
    domain: cd.domain,
    path: pathRaw,
    hostOnly:
      typeof raw.hostOnly === "boolean" ? raw.hostOnly : !cd.hadLeadingDot,
    secure: asBool(raw.secure),
    httpOnly: asBool(raw.httpOnly),
    sameSite: sameSiteOf(raw.sameSite),
    partitioned,
    partitionKey,
    persistent: expiry !== null,
    expiryTime: expiry,
    creationTime: Number.isFinite(createdRaw) && createdRaw > 0 ? createdRaw : now,
    lastAccessTime: Number.isFinite(accessRaw) && accessRaw > 0 ? accessRaw : now,
  };
}

function parseNetscape(text: string, now: number): RawCookie[] {
  const out: RawCookie[] = [];
  for (let line of text.split(/\r?\n/)) {
    let httpOnly = false;
    if (line.startsWith("#HttpOnly_")) {
      httpOnly = true;
      line = line.slice("#HttpOnly_".length);
    } else if (!line.trim() || line.trimStart().startsWith("#")) {
      continue;
    }
    const cols = line.split("\t");
    if (cols.length < 7) continue;
    const [domain, includeSubdomains, path, secure, expires, name, ...valueParts] = cols;
    if (!domain || !name) continue;
    const expirySec = Number(expires);
    out.push({
      name,
      value: valueParts.join("\t"),
      domain,
      path: path || "/",
      hostOnly: !asBool(includeSubdomains) && !domain.startsWith("."),
      secure: asBool(secure),
      httpOnly,
      sameSite: "Default",
      // Netscape files use 0 for session cookies.
      expirationDate: Number.isFinite(expirySec) && expirySec > 0 ? expirySec : undefined,
    });
  }
  return out;
}

function parseJsonCookies(text: string): RawCookie[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw badParams("cookie import file must be a JSON cookie array or Netscape cookies.txt");
  }
  let rows: unknown = parsed;
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    rows = (parsed as { cookies?: unknown }).cookies;
  }
  if (!Array.isArray(rows)) {
    throw badParams("cookie JSON must be an array, or an object with a cookies array");
  }
  return rows as RawCookie[];
}

export function parseBrowserCookies(
  text: string,
  opts: { domains?: string[]; now?: number } = {},
): ParseBrowserCookiesResult {
  if (Buffer.byteLength(text, "utf8") > BROWSER_COOKIE_IMPORT_MAX_TEXT_BYTES) {
    throw badParams(`cookie import file exceeds ${BROWSER_COOKIE_IMPORT_MAX_TEXT_BYTES} bytes`);
  }
  const trimmed = text.replace(/^\uFEFF/, "").trimStart();
  if (!trimmed) throw badParams("cookie import file is empty");
  const isJson = trimmed.startsWith("[") || trimmed.startsWith("{");
  const raw = isJson ? parseJsonCookies(trimmed) : parseNetscape(trimmed, opts.now ?? Date.now());
  const now = opts.now ?? Date.now();
  const filters = normalizeDomainFilter(opts.domains);
  const cookies: OasisCookieRecord[] = [];
  let skipped = 0;
  for (const row of raw) {
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      skipped += 1;
      continue;
    }
    const cookie = normalizeRaw(row as RawCookie, now);
    if (!cookie) {
      skipped += 1;
      continue;
    }
    if (filters.length && !filters.some((f) => cookie.domain === f || cookie.domain.endsWith(`.${f}`))) {
      skipped += 1;
      continue;
    }
    cookies.push(cookie);
  }
  // Last matching record wins within the import.
  const deduped = new Map<string, OasisCookieRecord>();
  for (const c of cookies) deduped.set(cookieKey(c), c);
  if (deduped.size > BROWSER_COOKIE_IMPORT_MAX_RECORDS) {
    throw badParams(
      `cookie import matched ${deduped.size} records (max ${BROWSER_COOKIE_IMPORT_MAX_RECORDS}) — add a domain filter`,
    );
  }
  return { cookies: [...deduped.values()], skipped, source: isJson ? "json" : "netscape" };
}

export function cookieKey(c: Pick<OasisCookieRecord, "name" | "domain" | "path" | "partitionKey">): string {
  return `${c.domain}|${c.path}|${c.name}|${c.partitionKey ?? ""}`;
}

/** Merge imported records over existing fields without dropping other live cookies. */
export function mergeOasisCookieRecords(
  existing: unknown[],
  incoming: OasisCookieRecord[],
): Record<string, unknown>[] {
  const byKey = new Map<string, Record<string, unknown>>();
  for (const item of existing) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const c = item as Partial<OasisCookieRecord>;
    if (typeof c.name !== "string" || typeof c.domain !== "string") continue;
    byKey.set(cookieKey({ name: c.name, domain: c.domain, path: typeof c.path === "string" ? c.path : "/", partitionKey: c.partitionKey ?? null }), item as Record<string, unknown>);
  }
  for (const c of incoming) byKey.set(cookieKey(c), c as unknown as Record<string, unknown>);
  return [...byKey.values()];
}

export function cookieDomains(records: unknown[]): string[] {
  return [...new Set(records.flatMap((r) => {
    if (!r || typeof r !== "object") return [];
    const d = (r as { domain?: unknown }).domain;
    return typeof d === "string" && d ? [d] : [];
  }))].sort();
}
