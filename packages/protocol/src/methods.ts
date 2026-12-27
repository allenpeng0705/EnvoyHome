// @envoyhome/protocol — the `home.*` method catalogue.
//
// One entry per method in Design §3.2 + §3.4 + Appendix A. `test/validate.test.ts`
// re-derives the expected set by parsing the Design doc itself, so a method added
// to the doc without a schema here fails CI (V-PROTO-1) rather than being
// discovered later by an implementer who cannot build it.
//
// Scope (`loopback-owner` / `owner-scope` / `account-scoped`) is Design §4.3.1.
// It lives with the schema so a router cannot accidentally treat an owner-scope
// method as account-scoped: the transport enforces what this table declares.

import {
  any,
  arr,
  bool,
  digest,
  enumOf,
  factValue,
  int,
  iso,
  nullable,
  num,
  obj,
  str,
  type JsonSchema,
} from "./schema.js";

export type MethodScope = "loopback-owner" | "owner-scope" | "account-scoped";

export type MethodGroup =
  | "bootstrap"
  | "pairing"
  | "accounts"
  | "objects"
  | "chat"
  | "approvals"
  | "channels"
  | "workflows"
  | "schedules"
  | "skills"
  | "artifacts"
  | "memory"
  | "doctor";

export interface MethodSpec {
  readonly group: MethodGroup;
  readonly scope: MethodScope;
  /** `params` omitted entirely is legal for these (Design A conventions). */
  readonly paramsOptional: boolean;
  readonly params: JsonSchema;
  readonly result: JsonSchema;
  /** One line for `home.hello.methods[]` consumers and generated docs. */
  readonly summary: string;
}

/* --------------------------------------------------------------- shared shapes */

const emptyParams = obj({});

const browserRuntimeActiveRecord = obj(
  {
    harnessCommit: str(),
    harnessVersion: str(),
    runtimeApiVersion: int({ minimum: 1 }),
    appliedAt: str(),
    packRoot: str(),
    previousCommit: str(),
  },
  ["harnessCommit", "runtimeApiVersion", "appliedAt", "packRoot"],
);

const browserRuntimeStatusResult = obj(
  {
    bundledCommit: nullable(str()),
    active: nullable(browserRuntimeActiveRecord),
    updateAvailable: bool(),
    latestCommit: nullable(str()),
    latestHarnessVersion: nullable(str()),
    checkError: nullable(str()),
    minEnvoyHomeOk: bool(),
    appVersion: str(),
  },
  ["updateAvailable", "minEnvoyHomeOk", "appVersion"],
);

const pendingScheduleConfirm = obj(
  {
    proposalId: str({ minLength: 1 }),
    resolvedLocal: str({ minLength: 1 }),
    createdAt: iso(),
    expiresAt: iso(),
    message: str(),
    name: str(),
  },
  ["proposalId", "resolvedLocal", "createdAt"],
);

const sessionTail = obj(
  {
    sessionId: str({ minLength: 1 }),
    title: str(),
    purpose: enumOf("general", "home", "schedules"),
    /** Set for channel/hatch inbound — Chats UI hides these (not user-created). */
    channel: str(),
    archivedAt: iso(),
    /** Transcript line count — UI hides empty shells the user never messaged. */
    messageCount: int({ minimum: 0 }),
    updatedAt: iso(),
    /** Unarmed schedule offer waiting for Confirm / Cancel on this session. */
    pendingSchedule: pendingScheduleConfirm,
    /** Attended plan→execute checklist snapshot (P2-E4); omit when absent. */
    sessionPlan: obj(
      {
        planId: str({ minLength: 1 }),
        phase: enumOf("planning", "awaiting_confirm", "executing", "done"),
        entries: arr(
          obj(
            {
              id: str(),
              content: str({ minLength: 1 }),
              status: enumOf("pending", "in_progress", "completed", "cancelled"),
              risk: enumOf("read", "write", "exec", "network", "admin", "sensitive"),
            },
            ["content", "status"],
          ),
        ),
        needsWriteConfirm: bool(),
        confirmedAt: iso(),
        hopCount: int({ minimum: 0 }),
        hopBudget: int({ minimum: 1 }),
        updatedAt: iso(),
      },
      ["planId", "phase", "entries", "needsWriteConfirm", "hopCount", "hopBudget"],
    ),
  },
  ["sessionId", "updatedAt"],
);

const dismissedSchedule = obj(
  {
    proposalId: str({ minLength: 1 }),
    status: enumOf("canceled", "expired"),
    resolvedLocal: str({ minLength: 1 }),
    name: str(),
    kind: enumOf("at", "every", "cron"),
    closedAt: iso(),
    expiresAt: iso(),
    message: str(),
    timeZone: str({ minLength: 1 }),
  },
  ["proposalId", "status", "resolvedLocal", "name", "kind", "closedAt"],
);

const account = obj(
  {
    accountId: str({ minLength: 1 }),
    displayName: str({ minLength: 1 }),
    createdAt: iso(),
    locale: str(),
    timeZone: str({ minLength: 1 }),
    toolPolicy: enumOf("standard", "restricted"),
  },
  ["accountId", "displayName", "createdAt"],
);

/** Design §4.3.2 tier names — shared by approvals, grants and actuations. */
const riskTier = enumOf("read", "write", "exec", "network", "admin", "sensitive");

/** Design §4.3.3. Derived by the daemon; never asserted by a client. */
const turnOrigin = enumOf("attended", "unattended");

/** Design §5.7.3 — the closed object-class enum. Drives the safety class. */
const objectClass = enumOf(
  "lock",
  "garage",
  "gate",
  "valve",
  "alarm",
  "camera",
  "presence",
  "light",
  "switch",
  "sensor",
  "climate",
  "other",
);

/** Design §5.7.3 — presence-revealing classes, which may not be shared. */
export const PRESENCE_REVEALING_CLASSES = ["lock", "alarm", "camera", "presence"] as const;

const sourceRecord = obj(
  {
    channel: str({ minLength: 1 }),
    channelAccount: str({ minLength: 1 }),
    sourceId: str({ minLength: 1 }),
    displayName: str(),
    class: objectClass,
    accountId: nullable(str({ minLength: 1 })),
    bound: bool(),
    shared: bool(),
    neverUnattended: bool(),
    actuationAllowList: arr(str()),
    indirectionAllowList: arr(str()),
    firstSeen: iso(),
    lastSeen: iso(),
  },
  [
    "channel",
    "channelAccount",
    "sourceId",
    "displayName",
    "class",
    "accountId",
    "bound",
    "shared",
    "neverUnattended",
    "actuationAllowList",
    "indirectionAllowList",
    "firstSeen",
    "lastSeen",
  ],
);

const meshInfo = obj(
  {
    kind: enumOf("hosting", "attached", "no-node"),
    peerId: str(),
    multiaddrs: arr(str()),
    scopeKey: str(),
  },
  ["kind"],
);

const approval = obj(
  {
    id: str({ minLength: 1 }),
    accountId: str({ minLength: 1 }),
    agentId: str(),
    turnId: str(),
    tool: str({ minLength: 1 }),
    argsDigest: digest(),
    risk: riskTier,
    origin: turnOrigin,
    createdAt: iso(),
    expiresAt: iso(),
    // REQUIRED for admin/sensitive risk (Design A.5) — enforced in
    // assertApprovalSummary, not by the schema, because the requirement is
    // conditional on `risk`.
    summary: str(),
    objectId: str(),
    desiredState: str(),
    safetyClass: bool(),
    answerableBy: arr(str()),
  },
  [
    "id",
    "accountId",
    "agentId",
    "turnId",
    "tool",
    "argsDigest",
    "risk",
    "origin",
    "createdAt",
    "expiresAt",
  ],
);

/** EnvoyCoder ApprovalChoices peer — chat question card (Design V-UX-14 / §9.5g.3). */
const choiceOption = obj(
  {
    id: str({ minLength: 1 }),
    label: str({ minLength: 1 }),
    destructive: bool(),
  },
  ["id", "label"],
);

const choiceFormField = obj(
  {
    id: str({ minLength: 1 }),
    label: str({ minLength: 1 }),
    ref: str({ minLength: 1 }),
    kind: enumOf("text", "password", "otp", "textarea", "select", "checkbox", "file"),
    required: bool(),
    options: arr(
      obj(
        {
          value: str({ minLength: 1 }),
          label: str({ minLength: 1 }),
        },
        ["value", "label"],
      ),
    ),
    accept: str({ minLength: 1 }),
    multiple: bool(),
    sensitive: bool(),
  },
  ["id", "label", "ref", "kind", "sensitive"],
);

const pendingChoice = obj(
  {
    id: str({ minLength: 1 }),
    accountId: str({ minLength: 1 }),
    sessionId: str({ minLength: 1 }),
    turnId: str(),
    question: str({ minLength: 1 }),
    detail: str(),
    options: arr(choiceOption),
    selection: enumOf("one", "many", "text", "form"),
    multiline: bool(),
    purpose: enumOf(
      "ask_user",
      "schedule_candidates",
      "home_disambiguation",
      "general",
      "session_plan",
      "browser_form",
      "outbound_handoff",
    ),
    fields: arr(choiceFormField),
    snapshotId: str({ minLength: 1 }),
    targetId: str({ minLength: 1 }),
    profile: enumOf("managed", "personal", "remote"),
    submitRef: str({ minLength: 1 }),
    url: str({ minLength: 1 }),
    title: str({ minLength: 1 }),
    openUrl: str({ minLength: 1 }),
    steps: arr(str({ minLength: 1 })),
    createdAt: iso(),
    expiresAt: iso(),
  },
  [
    "id",
    "accountId",
    "sessionId",
    "question",
    "options",
    "selection",
    "purpose",
    "createdAt",
    "expiresAt",
  ],
);

const grant = obj(
  {
    id: str({ minLength: 1 }),
    accountId: str({ minLength: 1 }),
    tool: str({ minLength: 1 }),
    argsDigest: digest(),
    isFullDigest: bool(),
    objectId: str(),
    desiredState: str(),
    risk: riskTier,
    grantedBy: str(),
    createdAt: iso(),
    expiresAt: nullable(iso()),
  },
  ["id", "accountId", "tool", "argsDigest", "isFullDigest", "risk", "grantedBy", "createdAt", "expiresAt"],
);

const actuation = obj(
  {
    actuationId: str({ minLength: 1 }),
    accountId: str({ minLength: 1 }),
    turnId: str(),
    objectId: str({ minLength: 1 }),
    desiredState: str(),
    risk: riskTier,
    origin: turnOrigin,
    grantId: str(),
    dispatchedAt: iso(),
    outcome: enumOf("pending", "confirmed", "unconfirmed", "failed"),
    stateChanged: enumOf(true, false, "unknown"),
    error: str(),
  },
  ["actuationId", "accountId", "objectId", "desiredState", "risk", "origin", "dispatchedAt", "outcome", "stateChanged"],
);

const profileFact = obj(
  { value: factValue(), updatedAt: iso(), source: str({ minLength: 1 }), trust: enumOf("owner", "agent", "untrusted") },
  ["value", "updatedAt", "source", "trust"],
);

const profile = obj(
  { version: int({ minimum: 1 }), updatedAt: iso(), facts: obj({}, [], profileFact) },
  ["version", "updatedAt", "facts"],
);

const memoryNote = obj(
  {
    path: str({ minLength: 1 }),
    rawChars: int({ minimum: 0 }),
    injectChars: int({ minimum: 0 }),
    truncated: bool(),
    injectBudget: int({ minimum: 0 }),
    rawSoftCap: int({ minimum: 0 }),
    sectionsOmitted: arr(str()),
  },
  ["path", "rawChars", "injectChars", "truncated", "injectBudget", "rawSoftCap", "sectionsOmitted"],
);

/** Memory Design §4.2.1 — one cloud/local inject package. */
const injectProfile = obj(
  {
    contextTokens: int({ minimum: 1 }),
    sourceProviderId: str({ minLength: 1 }),
    l1: int({ minimum: 0 }),
    l2: int({ minimum: 0 }),
    l3: int({ minimum: 0 }),
  },
  ["l1", "l2", "l3"],
);

const injectProfiles = obj(
  {
    active: enumOf("cloud", "local"),
    cloud: injectProfile,
    local: injectProfile,
  },
  ["active", "cloud", "local"],
);

const pendingLearnKind = enumOf(
  "profile_patch",
  "identity_append",
  "memory_append",
  "memory_edit",
  "skill_create",
  "skill_patch",
  "skill_delete",
);

const pendingLearn = obj(
  {
    id: str({ minLength: 1 }),
    accountId: str({ minLength: 1 }),
    kind: pendingLearnKind,
    diff: obj({ summary: str(), patch: str() }, ["summary"]),
    sourceTurnId: str(),
    createdAt: iso(),
    // The re-review surface (Memory Design §7.2, §12). Without these a stale
    // proposal cannot be shown, let alone re-reviewed, and V-MEM-19 is untestable.
    expiresAt: iso(),
    trust: enumOf("owner", "agent", "untrusted"),
    baseDigest: digest(),
    diffKey: digest(),
    stale: bool(),
  },
  ["id", "accountId", "kind", "diff", "createdAt", "expiresAt", "trust", "baseDigest", "diffKey", "stale"],
);

const channelSummary = obj(
  {
    id: str({ minLength: 1 }),
    kind: str(),
    channelKind: enumOf("chat", "event-source"),
    enabled: bool(),
    status: str(),
    sourceCount: int({ minimum: 0 }),
    unboundSources: arr(str()),
  },
  ["id", "kind", "channelKind", "enabled", "status"],
);

const providerKind = enumOf(
  "local_llama_cpp",
  "local_openai_compat",
  "cloud_openai_compat",
  "cloud_anthropic_compat",
);

const placementFilter = enumOf("any", "local", "cloud");

const providerCost = obj(
  {
    inputPerMTok: num(),
    outputPerMTok: num(),
    currency: str(),
  },
  [],
);

const providerSummary = obj(
  {
    id: str({ minLength: 1 }),
    kind: providerKind,
    healthy: bool(),
    baseUrl: str(),
    model: str(),
    enabled: bool(),
    hasSecret: bool(),
    label: str(),
    placement: enumOf("local", "cloud"),
    cost: providerCost,
    costRank: num(),
    paramCountB: num(),
    capabilityRank: num(),
    contextTokens: int({ minimum: 0 }),
    supportsTools: bool(),
    supportsVision: bool(),
    supportsLogprobs: bool(),
    latencyClass: enumOf("fast", "standard", "slow"),
  },
  ["id", "kind", "healthy", "enabled"],
);

const modelMode = enumOf("local", "cloud", "mix");

const turnRoute = enumOf("workflow", "harness", "direct");

/* ------------------------------------------------------------------- catalogue */

export const METHODS: Readonly<Record<string, MethodSpec>> = {
  /* A.1 bootstrap ---------------------------------------------------------- */
  "home.hello": {
    group: "bootstrap",
    scope: "account-scoped",
    paramsOptional: true,
    summary: "Negotiate product, version, methods[], mesh status",
    params: obj({
      client: obj(
        {
          name: str({ minLength: 1 }),
          version: str({ minLength: 1 }),
          platform: str(),
          id: str(),
        },
        ["name", "version"],
      ),
    }),
    result: obj(
      {
        product: str({ minLength: 1 }),
        version: str({ minLength: 1 }),
        protocolApiVersion: int({ minimum: 1 }),
        instanceId: str({ minLength: 1 }),
        home: obj({ label: str(), stateDir: str() }, ["label", "stateDir"]),
        startedAt: iso(),
        methods: arr(str()),
        mesh: meshInfo,
        notes: arr(str()),
        // Additive: bound accounts for the authenticated caller (phone thin client).
        accountIds: arr(str()),
        deviceId: str(),
      },
      [
        "product",
        "version",
        "protocolApiVersion",
        "instanceId",
        "home",
        "startedAt",
        "methods",
        "mesh",
        "notes",
      ],
    ),
  },
  "home.health": {
    group: "bootstrap",
    scope: "account-scoped",
    paramsOptional: true,
    summary:
      "Liveness: uptime, connections, active turns + turn-path liveness (additive) for supervisor restart",
    params: emptyParams,
    result: obj(
      {
        ok: bool(),
        uptimeSec: int({ minimum: 0 }),
        connections: int({ minimum: 0 }),
        activeTurns: int({ minimum: 0 }),
        wsPort: int({ minimum: 0 }),
        httpPort: int({ minimum: 0 }),
        publicBaseUrl: str(),
        /** Additive — process-alive is not enough; turn streak can go stale. */
        liveness: obj(
          {
            consecutiveTurnErrors: int({ minimum: 0 }),
            consecutiveInternalErrors: int({ minimum: 0 }),
            recentTurnOk: int({ minimum: 0 }),
            recentTurnError: int({ minimum: 0 }),
            recentTurnCancelled: int({ minimum: 0 }),
            lastTurnAt: str(),
            lastTurnErrorAt: str(),
            lastTurnErrorSummary: str(),
            stale: bool(),
            suggestRestart: bool(),
          },
          [
            "consecutiveTurnErrors",
            "consecutiveInternalErrors",
            "recentTurnOk",
            "recentTurnError",
            "recentTurnCancelled",
            "stale",
            "suggestRestart",
          ],
        ),
        managedBy: str(),
        pid: int({ minimum: 1 }),
        instanceId: str(),
      },
      ["ok", "uptimeSec", "connections", "activeTurns"],
    ),
  },
  "home.subscribe": {
    group: "bootstrap",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Subscribe to product events (after authentication)",
    params: obj({ events: arr(str({ minLength: 1 }), { minItems: 1 }) }, ["events"]),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.meshStatus": {
    group: "bootstrap",
    scope: "account-scoped",
    paramsOptional: true,
    summary: "Mesh kind, peers, multiaddrs",
    params: emptyParams,
    result: obj({ mesh: meshInfo }, ["mesh"]),
  },
  "home.shutdown": {
    group: "bootstrap",
    scope: "loopback-owner",
    paramsOptional: true,
    summary: "Graceful stop; cancels turns and denies pending approvals",
    params: obj({ reason: str(), graceSec: int({ minimum: 0 }) }),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.getDaemonLog": {
    group: "bootstrap",
    scope: "loopback-owner",
    paramsOptional: true,
    summary: "Tail the daemon log (object state excluded at default verbosity)",
    params: obj({ tailLines: int({ minimum: 1, maximum: 10000 }), level: enumOf("info", "warn", "error") }),
    result: obj(
      {
        lines: arr(
          obj({ at: iso(), level: str({ minLength: 1 }), message: str() }, ["at", "level", "message"]),
        ),
      },
      ["lines"],
    ),
  },
  "home.getServiceStatus": {
    group: "bootstrap",
    scope: "loopback-owner",
    paramsOptional: true,
    summary: "OS service install/run state",
    params: emptyParams,
    result: obj(
      {
        installed: bool(),
        running: bool(),
        manager: enumOf("launchd", "systemd", "none"),
        execPath: str(),
        lastError: str(),
      },
      ["installed", "running", "manager"],
    ),
  },
  "home.installService": {
    group: "bootstrap",
    scope: "loopback-owner",
    paramsOptional: true,
    summary: "Register the daemon as an OS service",
    params: obj({ manager: str() }),
    result: obj({ ok: bool(), unitPath: str() }, ["ok", "unitPath"]),
  },
  "home.uninstallService": {
    group: "bootstrap",
    scope: "loopback-owner",
    paramsOptional: false,
    summary: "Remove the OS service registration",
    params: obj({ confirm: bool() }, ["confirm"]),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.restartService": {
    group: "bootstrap",
    scope: "loopback-owner",
    paramsOptional: true,
    summary: "Restart via the OS manager; denies pending approvals first",
    params: obj({ graceSec: int({ minimum: 0 }) }),
    result: obj({ ok: bool(), restartedAt: iso() }, ["ok", "restartedAt"]),
  },

  /* A.2 pairing ------------------------------------------------------------ */
  "home.mintPairing": {
    group: "pairing",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Mint a pairing URI + device (Owner-scope, rate-limited; Design §4.1.1)",
    params: obj(
      {
        deviceLabel: str({ minLength: 1 }),
        // Omit for QR — daemon fills LAN then 127.0.0.1 (EnvoyDev Adapt).
        host: str({ minLength: 1 }),
        lanHost: str({ minLength: 1 }),
        accountIds: arr(str({ minLength: 1 })),
        token: str({ minLength: 8, maxLength: 10 }),
        fresh: bool(),
      },
      ["deviceLabel"],
    ),
    result: obj(
      {
        uri: str({ pattern: "^envoy://pair\\?" }),
        device: obj(
          {
            deviceId: str({ minLength: 1 }),
            label: str(),
            createdAt: iso(),
            accountIds: arr(str()),
          },
          ["deviceId", "label", "createdAt", "accountIds"],
        ),
      },
      ["uri", "device"],
    ),
  },
  "home.listPairedDevices": {
    group: "pairing",
    scope: "owner-scope",
    paramsOptional: true,
    summary: "List paired devices",
    params: emptyParams,
    result: obj(
      {
        devices: arr(
          obj(
            {
              deviceId: str({ minLength: 1 }),
              label: str(),
              createdAt: iso(),
              lastSeenAt: iso(),
              revoked: bool(),
              accountIds: arr(str()),
              ownerTrusted: bool(),
            },
            ["deviceId", "label", "createdAt", "revoked", "accountIds"],
          ),
        ),
      },
      ["devices"],
    ),
  },
  "home.revokePairedDevice": {
    group: "pairing",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Revoke a device credential (drops live sessions; Owner-scope)",
    params: obj({ deviceId: str({ minLength: 1 }) }, ["deviceId"]),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.forgetPairedDevice": {
    group: "pairing",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Forget a device record without keeping an audit row (Owner-scope)",
    params: obj({ deviceId: str({ minLength: 1 }) }, ["deviceId"]),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.setDeviceAccounts": {
    group: "pairing",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Rebind a paired device to accounts without re-pairing (Owner-scope)",
    params: obj({ deviceId: str({ minLength: 1 }), accountIds: arr(str({ minLength: 1 })) }, [
      "deviceId",
      "accountIds",
    ]),
    result: obj(
      {
        ok: bool(),
        device: obj(
          { deviceId: str(), accountIds: arr(str()), ownerTrusted: bool() },
          ["deviceId", "accountIds"],
        ),
      },
      ["ok", "device"],
    ),
  },
  "home.registerPushToken": {
    group: "pairing",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Register APNs (iOS) or FCM (Android) alert token for this paired device",
    params: obj(
      {
        platform: enumOf("ios", "android"),
        token: str({ minLength: 1 }),
        tokenType: enumOf("alert"),
        accountId: str({ minLength: 1 }),
      },
      ["platform", "token"],
    ),
    result: obj(
      {
        ok: bool(),
        deviceId: str({ minLength: 1 }),
        platform: enumOf("ios", "android"),
      },
      ["ok", "deviceId", "platform"],
    ),
  },
  "home.unregisterPushToken": {
    group: "pairing",
    scope: "account-scoped",
    paramsOptional: true,
    summary: "Remove the push token for this paired device",
    params: emptyParams,
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.sendTestPush": {
    group: "pairing",
    scope: "owner-scope",
    paramsOptional: true,
    summary: "Send a test APNs/FCM alert to registered device(s) (Owner-scope)",
    params: obj({
      deviceId: str({ minLength: 1 }),
      title: str(),
      body: str(),
    }),
    result: obj({ ok: bool(), sent: int({ minimum: 0 }) }, ["ok", "sent"]),
  },

  /* A.3 accounts & bindings ------------------------------------------------ */
  "home.createAccount": {
    group: "accounts",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Create an account",
    params: obj(
      {
        accountId: str({ minLength: 1, pattern: "^[a-z0-9][a-z0-9_-]*$" }),
        displayName: str({ minLength: 1 }),
        locale: str(),
        timeZone: str({ minLength: 1 }),
      },
      ["displayName"],
    ),
    result: obj({ account }, ["account"]),
  },
  "home.listAccounts": {
    group: "accounts",
    scope: "account-scoped",
    paramsOptional: true,
    summary: "List accounts",
    params: emptyParams,
    result: obj({ accounts: arr(account) }, ["accounts"]),
  },
  "home.updateAccount": {
    group: "accounts",
    scope: "account-scoped",
    paramsOptional: false,
    summary:
      "Update display name / locale / timeZone (seat-or-Owner); toolPolicy Owner-only (§4.1.1)",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        displayName: str(),
        locale: str(),
        timeZone: str({ minLength: 1 }),
        toolPolicy: enumOf("standard", "restricted"),
      },
      ["accountId"],
    ),
    result: obj({ account }, ["account"]),
  },
  "home.deleteAccount": {
    group: "accounts",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Delete an account (fails closed on active sessions unless forced)",
    params: obj(
      { accountId: str({ minLength: 1 }), confirm: bool(), force: bool() },
      ["accountId", "confirm"],
    ),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.getHouseholdOwner": {
    group: "accounts",
    scope: "account-scoped",
    paramsOptional: true,
    summary: "Read the household Owner account id (Design §4.1.1)",
    params: emptyParams,
    result: obj(
      { ownerAccountId: str({ minLength: 1 }), displayName: str() },
      ["ownerAccountId"],
    ),
  },
  "home.transferHouseholdOwner": {
    group: "accounts",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Transfer household Owner to another account (Design §4.1.1)",
    params: obj(
      { toAccountId: str({ minLength: 1 }), confirm: bool() },
      ["toAccountId", "confirm"],
    ),
    result: obj({ ownerAccountId: str({ minLength: 1 }) }, ["ownerAccountId"]),
  },
  "home.getWorkspace": {
    group: "accounts",
    scope: "account-scoped",
    paramsOptional: false,
    summary:
      "Read host workspace folder mounts for a profile (Design §4.2.1 multi-folder)",
    params: obj({ accountId: str({ minLength: 1 }) }, ["accountId"]),
    result: obj(
      {
        configured: bool(),
        mounts: arr(
          obj(
            {
              id: str({ minLength: 1 }),
              displayPath: str(),
              mode: enumOf("ro", "rw"),
              filesystemRoot: bool(),
              active: bool(),
            },
            ["id", "displayPath", "mode", "filesystemRoot", "active"],
          ),
        ),
        /** Legacy singular — primary/first mount when configured. */
        mode: enumOf("ro", "rw"),
        displayPath: str(),
        filesystemRoot: bool(),
        active: bool(),
      },
      ["configured", "mounts"],
    ),
  },
  "home.setWorkspace": {
    group: "accounts",
    scope: "owner-scope",
    paramsOptional: false,
    summary:
      "Replace workspace with one host folder (Owner-scope; Design §4.2.1). Prefer upsertWorkspaceMount to add.",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        hostPath: str({ minLength: 1 }),
        mode: enumOf("ro", "rw"),
        id: str({ minLength: 1 }),
      },
      ["accountId", "hostPath", "mode"],
    ),
    result: obj(
      {
        configured: bool(),
        mounts: arr(
          obj(
            {
              id: str({ minLength: 1 }),
              displayPath: str(),
              mode: enumOf("ro", "rw"),
              filesystemRoot: bool(),
              active: bool(),
            },
            ["id", "displayPath", "mode", "filesystemRoot", "active"],
          ),
        ),
        mode: enumOf("ro", "rw"),
        displayPath: str(),
        filesystemRoot: bool(),
        active: bool(),
      },
      ["configured", "mounts", "mode", "displayPath"],
    ),
  },
  "home.upsertWorkspaceMount": {
    group: "accounts",
    scope: "owner-scope",
    paramsOptional: false,
    summary:
      "Add or update one named host folder mount (Owner-scope; Design §4.2.1 multi-folder)",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        hostPath: str({ minLength: 1 }),
        mode: enumOf("ro", "rw"),
        id: str({ minLength: 1 }),
      },
      ["accountId", "hostPath", "mode"],
    ),
    result: obj(
      {
        configured: bool(),
        mounts: arr(
          obj(
            {
              id: str({ minLength: 1 }),
              displayPath: str(),
              mode: enumOf("ro", "rw"),
              filesystemRoot: bool(),
              active: bool(),
            },
            ["id", "displayPath", "mode", "filesystemRoot", "active"],
          ),
        ),
        mode: enumOf("ro", "rw"),
        displayPath: str(),
        filesystemRoot: bool(),
        active: bool(),
      },
      ["configured", "mounts"],
    ),
  },
  "home.removeWorkspaceMount": {
    group: "accounts",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Remove one workspace folder mount by id (Owner-scope; Design §4.2.1)",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        id: str({ minLength: 1 }),
      },
      ["accountId", "id"],
    ),
    result: obj(
      {
        configured: bool(),
        mounts: arr(
          obj(
            {
              id: str({ minLength: 1 }),
              displayPath: str(),
              mode: enumOf("ro", "rw"),
              filesystemRoot: bool(),
              active: bool(),
            },
            ["id", "displayPath", "mode", "filesystemRoot", "active"],
          ),
        ),
        mode: enumOf("ro", "rw"),
        displayPath: str(),
        filesystemRoot: bool(),
        active: bool(),
      },
      ["configured", "mounts"],
    ),
  },
  "home.clearWorkspace": {
    group: "accounts",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Clear all host workspace folder mounts (Owner-scope; Design §4.2.1)",
    params: obj({ accountId: str({ minLength: 1 }) }, ["accountId"]),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.getHomeFsInfo": {
    group: "accounts",
    scope: "owner-scope",
    paramsOptional: true,
    summary:
      "Home-machine FS roots + homeDir for workspace folder picker (Owner-scope; peer EnvoyMesh getHomeFsInfo)",
    params: emptyParams,
    result: obj(
      {
        platform: enumOf("darwin", "linux", "win32", "other"),
        pathSep: str({ minLength: 1 }),
        homeDir: str({ minLength: 1 }),
        roots: arr(str()),
      },
      ["platform", "pathSep", "homeDir", "roots"],
    ),
  },
  "home.listHomeFsEntries": {
    group: "accounts",
    scope: "owner-scope",
    paramsOptional: true,
    summary:
      "List one absolute directory on the home machine (Owner-scope; workspace picker)",
    params: obj({ path: str(), dirsOnly: bool() }, []),
    result: obj(
      {
        path: str({ minLength: 1 }),
        parent: str(),
        entries: arr(
          obj(
            {
              name: str({ minLength: 1 }),
              kind: enumOf("dir", "file"),
              path: str({ minLength: 1 }),
            },
            ["name", "kind", "path"],
          ),
        ),
      },
      ["path", "entries"],
    ),
  },
  "home.setBinding": {
    group: "accounts",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Bind a sender or a paired device to an account",
    params: {
      oneOf: [
        obj(
          {
            channel: str({ minLength: 1 }),
            channelAccount: str({ minLength: 1 }),
            senderId: str({ minLength: 1 }),
            accountId: str({ minLength: 1 }),
            agentId: str(),
            machine: bool(),
            trustedChannel: bool(),
          },
          ["channel", "channelAccount", "senderId", "accountId"],
        ),
        obj(
          {
            deviceId: str({ minLength: 1 }),
            accountId: str({ minLength: 1 }),
            agentId: str(),
            ownerTrusted: bool(),
          },
          ["deviceId", "accountId"],
        ),
      ],
    },
    result: obj({ bindingId: str({ minLength: 1 }), binding: any("updated binding record") }, [
      "bindingId",
      "binding",
    ]),
  },
  "home.listBindings": {
    group: "accounts",
    scope: "account-scoped",
    paramsOptional: true,
    summary: "List bindings (seat-or-Owner; Design §4.1.1)",
    params: obj({ accountId: str(), deviceId: str() }),
    result: obj({ bindings: arr(any("binding record")) }, ["bindings"]),
  },
  "home.removeBinding": {
    group: "accounts",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Remove a binding",
    params: obj({ bindingId: str({ minLength: 1 }) }, ["bindingId"]),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.listSources": {
    group: "objects",
    scope: "account-scoped",
    paramsOptional: true,
    summary: "List smart-home objects (household registry; unbound included for Settings)",
    params: obj({ accountId: str(), channel: str(), bound: bool() }),
    result: obj({ sources: arr(sourceRecord), unboundCapped: bool() }, ["sources"]),
  },
  "home.setSourceBinding": {
    group: "objects",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Bind an object / change its class, sharing and safety flags",
    params: obj(
      {
        channel: str({ minLength: 1 }),
        channelAccount: str({ minLength: 1 }),
        sourceId: str({ minLength: 1 }),
        accountId: nullable(str({ minLength: 1 })),
        class: objectClass,
        shared: bool(),
        neverUnattended: bool(),
        actuationAllowList: arr(str()),
        indirectionAllowList: arr(str()),
        displayName: str(),
      },
      ["channel", "channelAccount", "sourceId", "accountId"],
    ),
    result: obj({ source: sourceRecord }, ["source"]),
  },
  "home.removeSourceBinding": {
    group: "objects",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Unbind an object and drop grants scoped to it",
    params: obj(
      { channel: str({ minLength: 1 }), channelAccount: str({ minLength: 1 }), sourceId: str({ minLength: 1 }) },
      ["channel", "channelAccount", "sourceId"],
    ),
    result: obj({ ok: bool() }, ["ok"]),
  },

  /* A.4 chat / turns ------------------------------------------------------- */
  "home.openSession": {
    group: "chat",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Open a chat session (purpose general, home, or schedules)",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        agentId: str(),
        title: str(),
        channel: str(),
        purpose: enumOf("general", "home", "schedules"),
      },
      ["accountId"],
    ),
    result: obj(
      {
        sessionId: str({ minLength: 1 }),
        accountId: str({ minLength: 1 }),
        agentId: str(),
        createdAt: iso(),
        purpose: enumOf("general", "home", "schedules"),
        /** Present when client passed title on open (locks first-message auto-title). */
        title: str(),
        titleSource: enumOf("auto", "user"),
      },
      ["sessionId", "accountId", "agentId", "createdAt"],
    ),
  },
  "home.sendMessage": {
    group: "chat",
    scope: "account-scoped",
    paramsOptional: false,
    summary:
      "Send a turn (streams via turn events); optional media[] from home.uploadChatMedia; optional clientContext (Design §7.4)",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        sessionId: str({ minLength: 1 }),
        text: str(),
        media: arr(
          obj(
            {
              kind: enumOf("image", "audio", "video", "file"),
              uri: str({ minLength: 1 }),
              fileName: str(),
              mimeType: str(),
              bytes: int({ minimum: 0 }),
              extractUri: str({ minLength: 1 }),
              extractor: str(),
              extractChars: int({ minimum: 0 }),
            },
            ["kind", "uri"],
          ),
        ),
        clientTurnId: str(),
        /** Thin-client now/TZ/locale/location — ephemeral turn only (2026-10-19m). */
        clientContext: obj({
          clientNow: iso(),
          timeZone: str({ minLength: 1 }),
          locale: str({ minLength: 1 }),
          location: obj(
            {
              lat: num(),
              lon: num(),
              accuracyM: num({ minimum: 0 }),
              at: iso(),
            },
            ["lat", "lon"],
          ),
        }),
      },
      ["accountId", "sessionId", "text"],
    ),
    result: obj(
      {
        turnId: str({ minLength: 1 }),
        sessionId: str({ minLength: 1 }),
        status: enumOf("started"),
        route: turnRoute,
      },
      ["turnId", "sessionId", "status", "route"],
    ),
  },
  "home.uploadChatMedia": {
    group: "chat",
    scope: "account-scoped",
    paramsOptional: false,
    summary:
      "Upload a chat attachment into the account sandbox (uploads/); Office/PDF get GFM extractUri (§9.5a)",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        fileName: str({ minLength: 1 }),
        contentBase64: str({ minLength: 1 }),
        mimeType: str(),
      },
      ["accountId", "fileName", "contentBase64"],
    ),
    result: obj(
      {
        kind: enumOf("image", "audio", "video", "file"),
        uri: str({ minLength: 1 }),
        fileName: str({ minLength: 1 }),
        mimeType: str(),
        bytes: int({ minimum: 0 }),
        /** Sandbox-relative GFM sidecar from anydoc (§9.5a). */
        extractUri: str({ minLength: 1 }),
        extractor: str({ minLength: 1 }),
        extractChars: int({ minimum: 0 }),
      },
      ["kind", "uri", "fileName", "bytes"],
    ),
  },
  "home.cancelTurn": {
    group: "chat",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Cancel an in-flight turn",
    params: obj({ turnId: str({ minLength: 1 }) }, ["turnId"]),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.getTranscript": {
    group: "chat",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Read a session transcript (tainted spans excluded by default)",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        sessionId: str({ minLength: 1 }),
        limit: int({ minimum: 1, maximum: 500 }),
        before: str(),
      },
      ["accountId", "sessionId"],
    ),
    result: obj(
      { messages: arr(any("session message")), nextCursor: str() },
      ["messages"],
    ),
  },
  "home.listSessions": {
    group: "chat",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "List sessions for an account (archived hidden unless includeArchived)",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        includeArchived: bool(),
      },
      ["accountId"],
    ),
    result: obj({ sessions: arr(sessionTail) }, ["sessions"]),
  },
  "home.clearTranscript": {
    group: "chat",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Empty the current session transcript (keeps the session id)",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        sessionId: str({ minLength: 1 }),
      },
      ["accountId", "sessionId"],
    ),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.deleteTranscriptMessages": {
    group: "chat",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Delete one or more messages from a session transcript by messageId",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        sessionId: str({ minLength: 1 }),
        messageIds: arr(str({ minLength: 1 }), { minItems: 1 }),
      },
      ["accountId", "sessionId", "messageIds"],
    ),
    result: obj({ ok: bool(), removed: int({ minimum: 0 }) }, ["ok", "removed"]),
  },
  "home.archiveSession": {
    group: "chat",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Archive a chat session (hide from Recents; keep transcript on disk)",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        sessionId: str({ minLength: 1 }),
      },
      ["accountId", "sessionId"],
    ),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.unarchiveSession": {
    group: "chat",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Restore an archived chat session to the Chats list",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        sessionId: str({ minLength: 1 }),
      },
      ["accountId", "sessionId"],
    ),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.removeSession": {
    group: "chat",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Permanently delete a chat session and its transcript",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        sessionId: str({ minLength: 1 }),
      },
      ["accountId", "sessionId"],
    ),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.renameSession": {
    group: "chat",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Set a chat session display title (locks out first-message auto-title)",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        sessionId: str({ minLength: 1 }),
        title: str({ minLength: 1, maxLength: 120 }),
      },
      ["accountId", "sessionId", "title"],
    ),
    result: obj({ ok: bool(), title: str() }, ["ok", "title"]),
  },

  /* A.5 approvals & grants ------------------------------------------------- */
  "home.listApprovals": {
    group: "approvals",
    scope: "account-scoped",
    paramsOptional: true,
    summary: "List approvals (pending carries summary + argsDigest)",
    params: obj({ accountId: str(), status: enumOf("pending", "allowed", "denied", "expired") }),
    result: obj({ approvals: arr(approval) }, ["approvals"]),
  },
  "home.answerApproval": {
    group: "approvals",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Answer an approval; must echo the argsDigest shown",
    params: obj(
      {
        id: str({ minLength: 1 }),
        decision: enumOf("allow", "deny"),
        scope: enumOf("once", "session", "always"),
        argsDigest: digest(),
      },
      ["id", "decision", "argsDigest"],
    ),
    result: obj({ ok: bool(), grantId: str() }, ["ok"]),
  },
  "home.listChoices": {
    group: "chat",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "List pending chat choice cards (Design V-UX-14)",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        sessionId: str({ minLength: 1 }),
      },
      ["accountId"],
    ),
    result: obj({ choices: arr(pendingChoice) }, ["choices"]),
  },
  "home.answerChoice": {
    group: "chat",
    scope: "account-scoped",
    paramsOptional: false,
    summary:
      "Answer or cancel a chat choice card (one / many / text / form); TTL expires as cancel",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        id: str({ minLength: 1 }),
        optionId: str({ minLength: 1 }),
        optionIds: arr(str({ minLength: 1 })),
        text: str({ minLength: 1 }),
        /** §9.5g.3 — field id → string|boolean; secrets one-shot on this RPC only. */
        fieldValues: obj({}, [], true),
        cancel: bool(),
      },
      ["accountId", "id"],
    ),
    result: obj(
      {
        ok: bool(),
        labels: arr(str()),
        optionIds: arr(str()),
        text: str(),
        followUp: bool(),
        canceled: bool(),
        proposed: bool(),
        formApplied: bool(),
      },
      ["ok"],
    ),
  },
  "home.listGrants": {
    group: "approvals",
    scope: "account-scoped",
    paramsOptional: true,
    summary: "List durable auto-approve grants (seat-or-Owner; Design §4.1.1)",
    params: obj({ accountId: str() }),
    result: obj({ grants: arr(grant) }, ["grants"]),
  },
  "home.revokeGrant": {
    group: "approvals",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Revoke a grant (seat-or-Owner; Design §4.1.1)",
    params: obj({ id: str({ minLength: 1 }) }, ["id"]),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.putUnattendedGrants": {
    group: "approvals",
    scope: "account-scoped",
    paramsOptional: false,
    summary:
      "Attended create-time grants for Scenes/standing (seat-bound; full digest; safety refused; Design §4.4)",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        grants: arr(
          obj(
            {
              tool: str({ minLength: 1 }),
              objectId: str({ minLength: 1 }),
              domain: str({ minLength: 1 }),
              service: str({ minLength: 1 }),
            },
            ["tool", "objectId", "domain", "service"],
          ),
        ),
      },
      ["accountId", "grants"],
    ),
    result: obj({ ok: bool(), grants: arr(grant) }, ["ok", "grants"]),
  },
  "home.listActuations": {
    group: "approvals",
    scope: "owner-scope",
    paramsOptional: true,
    summary: "Read the actuation journal (§5.7.7)",
    params: obj({
      accountId: str(),
      objectId: str(),
      since: iso(),
      limit: int({ minimum: 1, maximum: 500 }),
    }),
    result: obj({ actuations: arr(actuation) }, ["actuations"]),
  },

  /* A.6 channels, harness, models ------------------------------------------ */
  "home.listChannels": {
    group: "channels",
    scope: "account-scoped",
    paramsOptional: true,
    summary: "List channel plugins",
    params: emptyParams,
    result: obj({ channels: arr(channelSummary) }, ["channels"]),
  },
  "home.enableChannel": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Enable a channel plugin",
    params: obj({ id: str({ minLength: 1 }) }, ["id"]),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.disableChannel": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Disable a channel plugin",
    params: obj({ id: str({ minLength: 1 }) }, ["id"]),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.getChannelStatus": {
    group: "channels",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Channel health; unboundSources scoped to the caller",
    params: obj({ id: str({ minLength: 1 }), all: bool() }),
    result: obj(
      {
        id: str({ minLength: 1 }),
        enabled: bool(),
        healthy: bool(),
        detail: str(),
        sourceCount: int({ minimum: 0 }),
        unboundSources: arr(str()),
        /** Home Assistant: configured (baseUrl+token) and enabled — Home chat gate. */
        ready: bool(),
        /** Non-secret config snapshot for UI drafts (secrets never included). */
        config: obj({}, [], true),
      },
      ["id", "enabled", "healthy"],
    ),
  },
  "home.setChannelConfig": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Write a channel's non-secret config and/or write-only secrets",
    params: obj(
      {
        id: str({ minLength: 1 }),
        config: obj({}, [], true),
        secrets: obj({}, [], str()),
      },
      ["id"],
    ),
    result: obj(
      { channel: obj({ id: str(), enabled: bool(), healthy: bool() }, ["id", "enabled", "healthy"]) },
      ["channel"],
    ),
  },
  "home.probeWebSearch": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: true,
    summary:
      "Live SERP diagnostic on the daemon host (timing, failureKind, likelyWallClockTimeout) — Design §9.5f; ≤1 / 30s",
    params: obj(
      {
        query: str(),
        locale: str(),
      },
      [],
    ),
    result: obj(
      {
        at: str(),
        platform: str(),
        query: str(),
        effectiveSerpBrowserEngine: enumOf("oasis"),
        serpEngines: arr(enumOf("bing", "google", "baidu")),
        budgetMs: num(),
        elapsedMs: num(),
        hitCount: num(),
        engine: str(),
        code: str(),
        error: str(),
        failureKind: str(),
        verdict: str(),
        likelyWallClockTimeout: bool(),
      },
      ["at", "platform", "query", "budgetMs", "elapsedMs", "hitCount", "verdict", "likelyWallClockTimeout"],
    ),
  },
  "home.getWebSearchConfig": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: true,
    summary:
      "Household web_search config (enabled, provider, fallback, researchEnabled, digDepth, extractBackend, oasisRuntime, oasisInstallHint, …) — Design §9.5f–§9.5f.3; never returns the API key",
    params: emptyParams,
    result: obj(
      {
        enabled: bool(),
        provider: enumOf("duckduckgo", "brave", "tavily", "browser"),
        hasApiKey: bool(),
        ready: bool(),
        fallback: enumOf("none", "browser"),
        browserEngines: arr(enumOf("bing", "google", "baidu")),
        unattendedBrowser: bool(),
        researchEnabled: bool(),
        digDepth: num(),
        extractBackend: enumOf("auto", "fetch", "oasis"),
        serpBrowserEngine: enumOf("auto", "oasis"),
        effectiveExtractBackend: enumOf("fetch", "oasis"),
        effectiveSerpBrowserEngine: enumOf("oasis"),
        unavailableReason: str(),
        updatedAt: str(),
      },
      [
        "enabled",
        "provider",
        "hasApiKey",
        "ready",
        "fallback",
        "browserEngines",
        "unattendedBrowser",
        "researchEnabled",
        "digDepth",
        "extractBackend",
        "serpBrowserEngine",
        "effectiveExtractBackend",
        // effectiveSerpBrowserEngine optional — omitted when auto and neither engine ready
      ],
    ),
  },
  "home.setWebSearchConfig": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: false,
    summary:
      "Set household web_search enable/provider/fallback/research/extractBackend/serpBrowserEngine and optional API key (Owner-scope; Design §9.5f–§9.5f.3)",
    params: obj(
      {
        enabled: bool(),
        provider: enumOf("duckduckgo", "brave", "tavily", "browser"),
        /** Write-only; omit to leave unchanged; empty string clears. */
        apiKey: str(),
        fallback: enumOf("none", "browser"),
        browserEngines: arr(enumOf("bing", "google", "baidu")),
        unattendedBrowser: bool(),
        researchEnabled: bool(),
        digDepth: num(),
        extractBackend: enumOf("auto", "fetch", "oasis"),
        serpBrowserEngine: enumOf("auto", "oasis"),
      },
      [],
    ),
    result: obj(
      {
        enabled: bool(),
        provider: enumOf("duckduckgo", "brave", "tavily", "browser"),
        hasApiKey: bool(),
        ready: bool(),
        fallback: enumOf("none", "browser"),
        browserEngines: arr(enumOf("bing", "google", "baidu")),
        unattendedBrowser: bool(),
        researchEnabled: bool(),
        digDepth: num(),
        extractBackend: enumOf("auto", "fetch", "oasis"),
        serpBrowserEngine: enumOf("auto", "oasis"),
        effectiveExtractBackend: enumOf("fetch", "oasis"),
        effectiveSerpBrowserEngine: enumOf("oasis"),
        unavailableReason: str(),
        updatedAt: str(),
      },
      [
        "enabled",
        "provider",
        "hasApiKey",
        "ready",
        "fallback",
        "browserEngines",
        "unattendedBrowser",
        "researchEnabled",
        "digDepth",
        "extractBackend",
        "serpBrowserEngine",
        "effectiveExtractBackend",
        // effectiveSerpBrowserEngine optional — omitted when auto and neither engine ready
      ],
    ),
  },
  "home.getBrowserControlConfig": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: true,
    summary:
      "Household browser control config (managed/personal/remote + managedEngine) — Design §9.5g/§9.5g.1",
    params: obj({ accountId: str() }),
    result: obj(
      {
        enabled: bool(),
        unattendedEnabled: bool(),
        ready: bool(),
        managedEngine: enumOf("auto", "oasis"),
        effectiveManagedEngine: enumOf("oasis"),
        oasisRuntime: enumOf("ready", "missing"),
        oasisInstallHint: str(),
        defaultProfile: enumOf("managed", "personal", "remote"),
        personalEnabled: bool(),
        personalCdpEndpoint: str(),
        personalReady: bool(),
        remoteEnabled: bool(),
        remoteCdpUrl: str(),
        hasRemoteToken: bool(),
        remoteReady: bool(),
        elevatedAcknowledged: bool(),
        unavailableReason: str(),
        updatedAt: str(),
        managedCookieCount: int({ minimum: 0 }),
        managedCookieDomains: arr(str()),
        cookieImport: obj(
          {
            imported: int({ minimum: 0 }),
            skipped: int({ minimum: 0 }),
            total: int({ minimum: 0 }),
            domains: arr(str()),
            source: enumOf("json", "netscape"),
          },
          ["imported", "skipped", "total", "domains", "source"],
        ),
        cookieCleared: bool(),
        webSessions: arr(
          obj(
            {
              id: str(),
              label: str(),
              domains: arr(str()),
              probeUrl: str(),
              custom: bool(),
              createdAt: str(),
              cookieCount: int({ minimum: 0 }),
              matchedDomains: arr(str()),
              connected: bool(),
            },
            ["id", "label", "domains", "custom", "cookieCount", "matchedDomains", "connected"],
          ),
        ),
      },
      [
        "enabled",
        "unattendedEnabled",
        "ready",
        "managedEngine",
        // effectiveManagedEngine optional — omitted when auto and neither engine ready
        "defaultProfile",
        "personalEnabled",
        "personalCdpEndpoint",
        "personalReady",
        "remoteEnabled",
        "remoteCdpUrl",
        "hasRemoteToken",
        "remoteReady",
        "elevatedAcknowledged",
      ],
    ),
  },
  "home.setBrowserControlConfig": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: false,
    summary:
      "Set browser control + elevated profiles + managedEngine (Owner-scope; Design §9.5g/§9.5g.1)",
    params: obj(
      {
        enabled: bool(),
        unattendedEnabled: bool(),
        defaultProfile: enumOf("managed", "personal", "remote"),
        managedEngine: enumOf("auto", "oasis"),
        personalEnabled: bool(),
        personalCdpEndpoint: str(),
        remoteEnabled: bool(),
        remoteCdpUrl: str(),
        /** Write-only; omit to leave; empty clears. */
        remoteToken: str(),
        acknowledgeElevated: bool(),
        /** Cookie import: account target + JSON/Netscape text (values never returned). */
        accountId: str({ minLength: 1 }),
        cookiesJson: str(),
        cookieDomains: arr(str()),
        /** Read cookies from the configured personal/remote Chrome CDP endpoint. */
        chromeCookies: bool(),
        /** Remove all managed-Oasis cookies for accountId. */
        clearManagedCookies: bool(),
        /** Add a residential/account-specific site preset (label + cookie domains). */
        webSessionAdd: obj(
          { label: str({ minLength: 1 }), domains: arr(str()), probeUrl: str() },
          ["label", "domains"],
        ),
        /** Remove one custom web-session site by id. */
        webSessionRemoveId: str(),
        /** Edit a custom web-session site in place (id required; omitted fields preserve values). */
        webSessionEdit: obj(
          { id: str({ minLength: 1 }), label: str(), domains: arr(str()), probeUrl: str() },
          ["id"],
        ),
        /** Navigate the managed profile to the site's probeUrl and classify login state. */
        webSessionTestId: str(),
      },
      [],
    ),
    result: obj(
      {
        enabled: bool(),
        unattendedEnabled: bool(),
        ready: bool(),
        managedEngine: enumOf("auto", "oasis"),
        effectiveManagedEngine: enumOf("oasis"),
        oasisRuntime: enumOf("ready", "missing"),
        oasisInstallHint: str(),
        defaultProfile: enumOf("managed", "personal", "remote"),
        personalEnabled: bool(),
        personalCdpEndpoint: str(),
        personalReady: bool(),
        remoteEnabled: bool(),
        remoteCdpUrl: str(),
        hasRemoteToken: bool(),
        remoteReady: bool(),
        elevatedAcknowledged: bool(),
        unavailableReason: str(),
        updatedAt: str(),
        managedCookieCount: int({ minimum: 0 }),
        managedCookieDomains: arr(str()),
        cookieImport: obj(
          {
            imported: int({ minimum: 0 }),
            skipped: int({ minimum: 0 }),
            total: int({ minimum: 0 }),
            domains: arr(str()),
            source: enumOf("json", "netscape"),
          },
          ["imported", "skipped", "total", "domains", "source"],
        ),
        cookieCleared: bool(),
        webSessions: arr(
          obj(
            {
              id: str(),
              label: str(),
              domains: arr(str()),
              probeUrl: str(),
              custom: bool(),
              createdAt: str(),
              cookieCount: int({ minimum: 0 }),
              matchedDomains: arr(str()),
              connected: bool(),
            },
            ["id", "label", "domains", "custom", "cookieCount", "matchedDomains", "connected"],
          ),
        ),        webSessionTest: obj(
          {
            ok: bool(),
            status: enumOf("likely_signed_in", "login_wall", "blocked", "unavailable", "error"),
            finalUrl: str(),
            title: str(),
            blocked: str(),
            message: str(),
          },
          ["ok", "status"],
        ),
      },
      [
        "enabled",
        "unattendedEnabled",
        "ready",
        "managedEngine",
        // effectiveManagedEngine optional — omitted when auto and neither engine ready
        "defaultProfile",
        "personalEnabled",
        "personalCdpEndpoint",
        "personalReady",
        "remoteEnabled",
        "remoteCdpUrl",
        "hasRemoteToken",
        "remoteReady",
        "elevatedAcknowledged",
      ],
    ),
  },
  "home.getBrowserRuntimeStatus": {
    group: "doctor",
    scope: "owner-scope",
    paramsOptional: true,
    summary: "Bundled vs active browser runtime + update check — Browser-Runtime-OTA.md",
    params: emptyParams,
    result: browserRuntimeStatusResult,
  },
  "home.checkBrowserRuntimeUpdate": {
    group: "doctor",
    scope: "owner-scope",
    paramsOptional: true,
    summary: "Refresh GitHub release manifest for browser runtime OTA",
    params: emptyParams,
    result: browserRuntimeStatusResult,
  },
  "home.applyBrowserRuntimeUpdate": {
    group: "doctor",
    scope: "owner-scope",
    paramsOptional: true,
    summary: "Download + verify + apply harness+Oasis runtime pack; restart daemon",
    params: obj({ commit: str() }),
    result: obj(
      {
        ok: bool(),
        harnessCommit: str(),
        restartRequired: bool(),
      },
      ["ok", "harnessCommit", "restartRequired"],
    ),
  },
  "home.revertBrowserRuntime": {
    group: "doctor",
    scope: "owner-scope",
    paramsOptional: true,
    summary: "Clear OTA overlay; use bundled runtime only",
    params: emptyParams,
    result: obj(
      {
        ok: bool(),
        harnessCommit: nullable(str()),
        restartRequired: bool(),
      },
      ["ok", "restartRequired"],
    ),
  },
  "home.listMcpServers": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: true,
    summary: "List Owner MCP servers (Design §9.5h) — no secrets",
    params: emptyParams,
    result: obj(
      {
        servers: arr(
          obj(
            {
              id: str({ minLength: 1 }),
              label: str(),
              enabled: bool(),
              transport: enumOf("stdio", "http", "sse"),
              command: str(),
              args: arr(str()),
              url: str(),
              hasEnvSecret: bool(),
              hasAuthToken: bool(),
              ready: bool(),
              lastTestOkAt: str(),
              lastTestError: str(),
              toolCount: int({ minimum: 0 }),
              updatedAt: str(),
            },
            [
              "id",
              "label",
              "enabled",
              "transport",
              "hasEnvSecret",
              "hasAuthToken",
              "ready",
              "toolCount",
              "updatedAt",
            ],
          ),
        ),
      },
      ["servers"],
    ),
  },
  "home.upsertMcpServer": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Create/update an MCP server (Owner; secrets write-only) — Design §9.5h",
    params: obj(
      {
        id: str({ minLength: 1 }),
        label: str({ minLength: 1 }),
        transport: enumOf("stdio", "http", "sse"),
        command: str(),
        args: arr(str()),
        url: str(),
        env: any(),
        authToken: str(),
        enabled: bool(),
      },
      ["label", "transport"],
    ),
    result: obj(
      {
        id: str({ minLength: 1 }),
        label: str(),
        enabled: bool(),
        transport: enumOf("stdio", "http", "sse"),
        command: str(),
        args: arr(str()),
        url: str(),
        hasEnvSecret: bool(),
        hasAuthToken: bool(),
        ready: bool(),
        lastTestOkAt: str(),
        lastTestError: str(),
        toolCount: int({ minimum: 0 }),
        updatedAt: str(),
      },
      [
        "id",
        "label",
        "enabled",
        "transport",
        "hasEnvSecret",
        "hasAuthToken",
        "ready",
        "toolCount",
        "updatedAt",
      ],
    ),
  },
  "home.removeMcpServer": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Remove MCP server, tear down stdio, delete secrets — Design §9.5h",
    params: obj({ id: str({ minLength: 1 }) }, ["id"]),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.setMcpServerEnabled": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Enable/disable MCP server (enable requires prior Test ok) — Design §9.5h",
    params: obj(
      { id: str({ minLength: 1 }), enabled: bool() },
      ["id", "enabled"],
    ),
    result: obj(
      {
        id: str({ minLength: 1 }),
        label: str(),
        enabled: bool(),
        transport: enumOf("stdio", "http", "sse"),
        ready: bool(),
        toolCount: int({ minimum: 0 }),
        updatedAt: str(),
      },
      ["id", "label", "enabled", "transport", "ready", "toolCount", "updatedAt"],
    ),
  },
  "home.testMcpServer": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Test MCP: initialize + tools/list only (no mutating call) — Design §9.5h",
    params: obj({ id: str({ minLength: 1 }) }, ["id"]),
    result: obj(
      {
        ok: bool(),
        tools: arr(
          obj(
            {
              name: str({ minLength: 1 }),
              description: str(),
              mcpName: str(),
            },
            ["name", "mcpName"],
          ),
        ),
        latencyMs: int({ minimum: 0 }),
        error: str(),
      },
      ["ok", "tools", "latencyMs"],
    ),
  },
  "home.listMcpTools": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: true,
    summary: "Cached MCP catalogue tools for ready servers — Design §9.5h",
    params: obj({ serverId: str({ minLength: 1 }) }, []),
    result: obj(
      {
        tools: arr(
          obj(
            {
              name: str({ minLength: 1 }),
              description: str(),
              mcpName: str(),
            },
            ["name", "mcpName"],
          ),
        ),
      },
      ["tools"],
    ),
  },
  "home.startDemoHa": {
    group: "channels",
    scope: "account-scoped",
    paramsOptional: false,
    summary:
      "Start local fake-ha demo (or attach if already running), point homeassistant at it, enable, bind demo devices",
    params: obj({ accountId: str({ minLength: 1 }) }, ["accountId"]),
    result: obj(
      {
        running: bool(),
        baseUrl: str(),
        panelUrl: str(),
        token: str(),
        port: int({ minimum: 1 }),
        external: bool(),
        bound: arr(str()),
      },
      ["running", "baseUrl", "panelUrl", "bound"],
    ),
  },
  "home.getDemoHaStatus": {
    group: "channels",
    scope: "account-scoped",
    paramsOptional: true,
    summary: "Status of the in-daemon fake Home Assistant demo",
    params: emptyParams,
    result: obj(
      {
        running: bool(),
        baseUrl: str(),
        panelUrl: str(),
        token: str(),
        port: int({ minimum: 1 }),
        external: bool(),
      },
      ["running"],
    ),
  },
  "home.stopDemoHa": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: true,
    summary:
      "Stop in-daemon fake-ha; when homeassistant still points at the demo URL, remove demo objects, clear demo flag, disable channel",
    params: emptyParams,
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.startDemoMqtt": {
    group: "channels",
    scope: "account-scoped",
    paramsOptional: false,
    summary:
      "Start local fake-mqtt demo (or attach if already running), point mqtt at it, enable, bind demo topics — can run alongside demo HA",
    params: obj({ accountId: str({ minLength: 1 }) }, ["accountId"]),
    result: obj(
      {
        running: bool(),
        brokerUrl: str(),
        panelUrl: str(),
        username: str(),
        password: str(),
        mqttPort: int({ minimum: 1 }),
        panelPort: int({ minimum: 1 }),
        external: bool(),
        bound: arr(str()),
      },
      ["running", "brokerUrl", "panelUrl", "username", "password", "bound"],
    ),
  },
  "home.getDemoMqttStatus": {
    group: "channels",
    scope: "account-scoped",
    paramsOptional: true,
    summary: "Status of the in-daemon fake MQTT demo",
    params: emptyParams,
    result: obj(
      {
        running: bool(),
        brokerUrl: str(),
        panelUrl: str(),
        username: str(),
        password: str(),
        mqttPort: int({ minimum: 1 }),
        panelPort: int({ minimum: 1 }),
        external: bool(),
      },
      ["running"],
    ),
  },
  "home.stopDemoMqtt": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: true,
    summary:
      "Stop in-daemon fake-mqtt; when mqtt still points at the demo broker URL, remove demo objects, clear demo flag, disable channel",
    params: emptyParams,
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.listHarnesses": {
    group: "channels",
    scope: "account-scoped",
    paramsOptional: true,
    summary: "List harness plugins and the default",
    params: emptyParams,
    result: obj(
      {
        harnesses: arr(obj({ id: str(), name: str(), version: str() }, ["id", "name", "version"])),
        defaultId: str({ minLength: 1 }),
      },
      ["harnesses", "defaultId"],
    ),
  },
  "home.setHarness": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Select a harness per account/agent",
    params: obj(
      {
        accountId: str(),
        agentId: str(),
        harnessId: str({ minLength: 1 }),
        confirm: bool(),
      },
      ["harnessId"],
    ),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.listProviders": {
    group: "channels",
    scope: "account-scoped",
    paramsOptional: true,
    summary: "List model providers, default, placement filter, and auto-switch",
    params: obj({ accountId: str({ minLength: 1 }) }),
    result: obj(
      {
        providers: arr(providerSummary),
        mode: modelMode,
        defaultProviderId: str(),
        placementFilter: placementFilter,
        /** auto = follow enabled providers; any/cloud/local = user-locked (Smart Routing / Cloud / Local). */
        placementPreference: enumOf("auto", "any", "local", "cloud"),
        autoModelSwitch: obj({ enabled: bool() }, ["enabled"]),
        /** Daemon-wide: every profile uses the shared local model. */
        localOnly: bool(),
        /** Daemon-wide: Local only soft-fallback to cloud (default true; Design §8.2). */
        localCloudFallback: bool(),
      },
      ["providers", "mode", "placementFilter", "autoModelSwitch"],
    ),
  },
  "home.setProvider": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Add/update a provider (secrets refused here)",
    params: obj(
      {
        id: str({ minLength: 1 }),
        kind: providerKind,
        baseUrl: str(),
        model: str(),
        enabled: bool(),
        label: str(),
        placement: enumOf("local", "cloud"),
        cost: providerCost,
        /** null clears a previously stored Advanced field (Settings autosave Unset). */
        costRank: nullable(num()),
        paramCountB: nullable(num()),
        capabilityRank: num(),
        contextTokens: nullable(int({ minimum: 0 })),
        supportsTools: bool(),
        supportsVision: bool(),
        supportsLogprobs: bool(),
        latencyClass: nullable(enumOf("fast", "standard", "slow")),
      },
      ["id", "kind"],
    ),
    result: obj(
      {
        provider: obj(
          { id: str(), kind: str(), healthy: bool() },
          ["id", "kind", "healthy"],
        ),
      },
      ["provider"],
    ),
  },
  "home.removeProvider": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Remove a provider",
    params: obj({ id: str({ minLength: 1 }) }, ["id"]),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.setProviderSecret": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Write a provider secret (write-only, never echoed)",
    params: obj(
      {
        id: str({ minLength: 1 }),
        field: str({ minLength: 1 }),
        value: str({ minLength: 1 }),
      },
      ["id", "value"],
    ),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.testProvider": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Run a tiny completion against a configured provider (secrets never echoed)",
    params: obj({ id: str({ minLength: 1 }) }, ["id"]),
    result: obj(
      { ok: bool(), latencyMs: int({ minimum: 0 }), error: str(), model: str() },
      ["ok"],
    ),
  },
  "home.setModelMode": {
    group: "channels",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Compat: set placement filter via local/cloud/mix (auto-switch stays off)",
    params: obj({ mode: modelMode, accountId: str() }, ["mode"]),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.setDefaultProvider": {
    group: "channels",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Set the account default model provider",
    params: obj(
      { accountId: str(), providerId: str({ minLength: 1 }) },
      ["providerId"],
    ),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.setPlacementFilter": {
    group: "channels",
    scope: "account-scoped",
    paramsOptional: false,
    summary:
      "Restrict the provider pool to any / local / cloud. filter:local always enters daemon-wide Local only; shared:true + cloud|any leaves Local only for every profile then locks this account.",
    params: obj(
      { accountId: str(), filter: placementFilter, shared: bool() },
      ["filter"],
    ),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.setAutoModelSwitch": {
    group: "channels",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Enable or disable smart multi-model switching (default off)",
    params: obj(
      { accountId: str(), enabled: bool() },
      ["enabled"],
    ),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.setLocalCloudFallback": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: false,
    summary:
      "Daemon-wide: under Local only, soft-fallback to cloud when local is unavailable or fails (default on; Design §8.2 / V-LLM-12)",
    params: obj({ enabled: bool() }, ["enabled"]),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.getLocalEngineStatus": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: true,
    summary: "EnvoyHome Local / Ollama engine status (Design §8.5; Home-owned, never Mesh :18790)",
    params: obj({}),
    result: obj(
      {
        enabled: bool(),
        mode: enumOf("off", "spawn", "ollama"),
        baseUrl: str(),
        providerId: str(),
        healthy: bool(),
        borrowed: bool(),
        operationInProgress: bool(),
        accelFallbackNote: str(),
        lastError: obj({ kind: str(), message: str() }, ["kind", "message"]),
        modelIds: arr(str()),
        runtimeInstalled: bool(),
        modelsOnDisk: arr(str()),
        /** Basename of the selected GGUF when still under local-engine/models/. */
        activeModelFile: str(),
        downloads: arr(
          obj(
            {
              fileName: str(),
              url: str(),
              status: enumOf("downloading", "paused", "completed", "failed"),
              bytesReceived: int({ minimum: 0 }),
              bytesTotal: int({ minimum: 0 }),
              modelId: str(),
              path: str(),
              error: str(),
            },
            ["fileName", "status", "bytesReceived"],
          ),
        ),
        pid: int({ minimum: 0 }),
        hint: str(),
        error: str(),
        hardwareSummary: str(),
        recommendation: obj(
          {
            hardwareSummary: str(),
            reason: str(),
            primary: obj(
              {
                id: str(),
                label: str(),
                description: str(),
                fileName: str(),
                url: str(),
                approxBytes: int({ minimum: 0 }),
                installed: bool(),
              },
              ["id", "label", "fileName", "url", "approxBytes", "installed"],
            ),
            also: arr(
              obj(
                {
                  id: str(),
                  label: str(),
                  description: str(),
                  fileName: str(),
                  url: str(),
                  approxBytes: int({ minimum: 0 }),
                  installed: bool(),
                },
                ["id", "label", "fileName", "url", "approxBytes", "installed"],
              ),
            ),
          },
          ["hardwareSummary", "reason", "primary", "also"],
        ),
      },
      [
        "enabled",
        "mode",
        "baseUrl",
        "providerId",
        "healthy",
        "modelIds",
        "runtimeInstalled",
        "modelsOnDisk",
      ],
    ),
  },
  "home.downloadLocalModel": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: false,
    summary:
      "Start/resume curated GGUF download (async; progress via home:local-model-download; Design §8.5)",
    params: obj({ modelId: str() }, ["modelId"]),
    result: obj(
      {
        ok: bool(),
        fileName: str(),
        status: enumOf("downloading", "paused", "completed", "failed"),
        bytesReceived: int({ minimum: 0 }),
        bytesTotal: int({ minimum: 0 }),
        path: str(),
        bytes: int({ minimum: 0 }),
      },
      ["ok", "fileName", "status", "bytesReceived"],
    ),
  },
  "home.searchHuggingFaceModels": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: false,
    summary:
      "Search Hugging Face Hub for GGUF-tagged model repos (Design §8.5; public Hub API only)",
    params: obj({ query: str(), limit: int({ minimum: 1, maximum: 50 }) }, ["query"]),
    result: obj(
      {
        models: arr(
          obj(
            {
              id: str(),
              downloads: int({ minimum: 0 }),
              likes: int({ minimum: 0 }),
              gated: bool(),
              pipelineTag: str(),
            },
            ["id"],
          ),
        ),
      },
      ["models"],
    ),
  },
  "home.listHuggingFaceGgufFiles": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "List .gguf files in a Hugging Face model repo (Design §8.5)",
    params: obj({ repoId: str() }, ["repoId"]),
    result: obj(
      {
        files: arr(
          obj(
            {
              path: str(),
              size: int({ minimum: 0 }),
              url: str(),
            },
            ["path", "url"],
          ),
        ),
      },
      ["files"],
    ),
  },
  "home.downloadLocalModelUrl": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: false,
    summary:
      "Start/resume Hugging Face .gguf URL download (async; progress via home:local-model-download; Design §8.5)",
    params: obj({ url: str() }, ["url"]),
    result: obj(
      {
        ok: bool(),
        fileName: str(),
        status: enumOf("downloading", "paused", "completed", "failed"),
        bytesReceived: int({ minimum: 0 }),
        bytesTotal: int({ minimum: 0 }),
        path: str(),
        bytes: int({ minimum: 0 }),
      },
      ["ok", "fileName", "status", "bytesReceived"],
    ),
  },
  "home.cancelLocalModelDownload": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Stop an in-flight GGUF download; keeps .partial for resume (Design §8.5)",
    params: obj({ fileName: str() }, ["fileName"]),
    result: obj(
      {
        fileName: str(),
        url: str(),
        status: enumOf("downloading", "paused", "completed", "failed"),
        bytesReceived: int({ minimum: 0 }),
        bytesTotal: int({ minimum: 0 }),
        modelId: str(),
        path: str(),
        error: str(),
      },
      ["fileName", "status", "bytesReceived"],
    ),
  },
  "home.resumeLocalModelDownload": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Continue a paused GGUF download from .partial (Design §8.5)",
    params: obj({ fileName: str() }, ["fileName"]),
    result: obj(
      {
        ok: bool(),
        fileName: str(),
        status: enumOf("downloading", "paused", "completed", "failed"),
        bytesReceived: int({ minimum: 0 }),
        bytesTotal: int({ minimum: 0 }),
      },
      ["ok", "fileName", "status", "bytesReceived"],
    ),
  },
  "home.enableLocalEngine": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: true,
    summary:
      "Enable EnvoyHome Local: spawn Home-owned llama-server (:18792). prefer=attach is refused (independent of Mesh).",
    params: obj({
      accountId: str(),
      prefer: enumOf("auto", "spawn", "attach"),
      modelPath: str(),
      binaryPath: str(),
      modelAlias: str(),
      downloadRuntime: bool(),
    }),
    result: obj(
      {
        enabled: bool(),
        mode: enumOf("off", "spawn", "ollama"),
        healthy: bool(),
        baseUrl: str(),
      },
      ["enabled", "mode", "healthy", "baseUrl"],
    ),
  },
  "home.enableOllama": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: true,
    summary: "Use a running Ollama server as the local provider (default :11434)",
    params: obj({
      accountId: str(),
      baseUrl: str(),
      model: str(),
    }),
    result: obj(
      {
        enabled: bool(),
        mode: enumOf("off", "spawn", "ollama"),
        healthy: bool(),
        baseUrl: str(),
      },
      ["enabled", "mode", "healthy", "baseUrl"],
    ),
  },
  "home.disableLocalEngine": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: true,
    summary: "Stop EnvoyHome-spawned llama-server and clear local-engine enable flag",
    params: obj({}),
    result: obj(
      {
        enabled: bool(),
        mode: enumOf("off", "spawn", "ollama"),
        healthy: bool(),
      },
      ["enabled", "mode", "healthy"],
    ),
  },
  "home.getStrataStatus": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: true,
    summary: "EnvoyHome Local Strata status (Design §8.5.2; :18794; never Mesh)",
    params: obj({}),
    result: obj(
      {
        phase: str(),
        enabled: bool(),
        cliInstalled: bool(),
        cliVersion: str(),
        packReady: bool(),
        running: bool(),
        sleeping: bool(),
        borrowed: bool(),
        providerSelected: bool(),
        baseUrl: str(),
        port: int({ minimum: 1 }),
        activeFamilyId: str(),
        activeModelId: str(),
        downloadRegion: enumOf("auto", "cn", "global"),
        downloadRegionEffective: enumOf("cn", "global"),
        operationInProgress: bool(),
        download: obj(
          {
            phase: str(),
            label: str(),
            fraction: num({ minimum: 0, maximum: 1 }),
            familyId: str(),
          },
          ["phase"],
        ),
        hardwareSummary: str(),
        lastError: obj({ kind: str(), message: str() }, ["kind", "message"]),
        catalog: arr(
          obj(
            {
              id: str(),
              family: str(),
              model: str(),
              label: str(),
              description: str(),
              approxBytes: int({ minimum: 0 }),
              minEffectiveMemoryBytes: int({ minimum: 0 }),
              fit: enumOf("fits", "tight", "does-not-fit"),
              tags: arr(str()),
              installed: bool(),
              packState: enumOf("ready", "partial"),
            },
            ["id", "family", "label", "approxBytes", "fit"],
          ),
        ),
      },
      [
        "phase",
        "enabled",
        "cliInstalled",
        "packReady",
        "running",
        "borrowed",
        "providerSelected",
        "baseUrl",
        "port",
        "downloadRegion",
        "downloadRegionEffective",
        "sleeping",
        "operationInProgress",
      ],
    ),
  },
  "home.getStrataCatalog": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: true,
    summary: "Strata family catalog with hardware fit (Design §8.5.2)",
    params: obj({}),
    result: obj(
      {
        hardwareSummary: str(),
        entries: arr(
          obj(
            {
              id: str(),
              family: str(),
              model: str(),
              label: str(),
              description: str(),
              approxBytes: int({ minimum: 0 }),
              minEffectiveMemoryBytes: int({ minimum: 0 }),
              fit: enumOf("fits", "tight", "does-not-fit"),
              tags: arr(str()),
              installed: bool(),
              packState: enumOf("ready", "partial"),
            },
            ["id", "family", "label", "approxBytes", "fit"],
          ),
        ),
      },
      ["hardwareSummary", "entries"],
    ),
  },
  "home.installStrata": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: true,
    summary: "Download pinned strata-control into local-engine/strata/ (Design §8.5.2)",
    params: obj({}),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.uninstallStrata": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: true,
    summary: "Stop Strata, remove provider, delete CLI (optional packs)",
    params: obj({ deleteModels: bool() }),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.repairStrataAccess": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: true,
    summary:
      "Ensure Home-owned Strata XDG/runtime dirs are writable; best-effort strata repair-access (§8.5.2)",
    params: obj({}),
    result: obj({ ok: bool(), message: str() }, ["ok", "message"]),
  },
  "home.setStrataDownloadRegion": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Set Strata download region preference (auto|cn|global)",
    params: obj({ region: enumOf("auto", "cn", "global") }, ["region"]),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.downloadStrataModel": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Download + serve a Strata family pack on :18794 (explicit only)",
    params: obj({ familyId: str({ minLength: 1 }) }, ["familyId"]),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.setStrataActiveModel": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Select active Strata pack (switch when already downloaded)",
    params: obj({ familyId: str({ minLength: 1 }) }, ["familyId"]),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.removeStrataModel": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Remove one Strata pack (Home deletes run configs + strata-data; keeps CLI)",
    params: obj({ familyId: str({ minLength: 1 }) }, ["familyId"]),
    result: obj(
      {
        ok: bool(),
        removedPaths: int({ minimum: 0 }),
        removedConfigs: int({ minimum: 0 }),
      },
      ["ok", "removedPaths", "removedConfigs"],
    ),
  },
  "home.cancelStrataJob": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: true,
    summary: "Cancel in-flight Strata install or model download",
    params: obj({}),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.startStrata": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: true,
    summary: "Start Strata serve on :18794 when pack is ready (no download)",
    params: obj({}),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.stopStrata": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: true,
    summary: "Stop Home-started Strata via CLI (refuse borrowed)",
    params: obj({}),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.useStrataNow": {
    group: "channels",
    scope: "owner-scope",
    paramsOptional: true,
    summary: "Enable envoyhome-strata as the sole local provider (manual select)",
    params: obj({}),
    result: obj({ ok: bool(), providerId: str() }, ["ok", "providerId"]),
  },
  "home.getUsage": {
    group: "channels",
    scope: "account-scoped",
    paramsOptional: true,
    summary: "Token usage for an account/window",
    params: obj({ accountId: str(), since: iso() }),
    result: obj(
      {
        localTokens: int({ minimum: 0 }),
        cloudTokens: int({ minimum: 0 }),
        turns: int({ minimum: 0 }),
      },
      ["localTokens", "cloudTokens", "turns"],
    ),
  },
  /** Design §19.4 / V-P2-PRIV-* — Owner Privacy Mode (per seat). */
  "home.getPrivacyMode": {
    group: "accounts",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Read Privacy Mode for an account (Design §19.4)",
    params: obj({ accountId: str({ minLength: 1 }) }, ["accountId"]),
    result: obj(
      {
        enabled: bool(),
        blockSmartHomeEgress: bool(),
      },
      ["enabled", "blockSmartHomeEgress"],
    ),
  },
  "home.setPrivacyMode": {
    group: "accounts",
    scope: "owner-scope",
    paramsOptional: false,
    summary:
      "Enable/configure Privacy Mode for an account — cloud + optional smart-home egress fail-closed (Design §19.4)",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        enabled: bool(),
        blockSmartHomeEgress: bool(),
      },
      ["accountId"],
    ),
    result: obj(
      {
        ok: bool(),
        enabled: bool(),
        blockSmartHomeEgress: bool(),
      },
      ["ok", "enabled", "blockSmartHomeEgress"],
    ),
  },

  /* A.7 workflows, skills, artifacts, doctor ------------------------------- */
  "home.listWorkflows": {
    group: "workflows",
    scope: "account-scoped",
    paramsOptional: true,
    summary: "List static workflows (global + account overlay)",
    params: obj({ accountId: str() }, []),
    result: obj(
      {
        workflows: arr(
          obj(
            {
              id: str(),
              source: enumOf("global", "account"),
              accountId: str(),
              enabled: bool(),
            },
            ["id", "source", "enabled"],
          ),
        ),
      },
      ["workflows"],
    ),
  },
  "home.getWorkflow": {
    group: "workflows",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Read a workflow's YAML",
    params: obj({ id: str({ minLength: 1 }), accountId: str() }, ["id"]),
    result: obj({ id: str(), yaml: str() }, ["id", "yaml"]),
  },
  "home.reloadWorkflows": {
    group: "workflows",
    scope: "owner-scope",
    paramsOptional: true,
    summary: "Reload workflow definitions",
    params: emptyParams,
    result: obj({ ok: bool(), count: int({ minimum: 0 }) }, ["ok", "count"]),
  },
  "home.validateWorkflow": {
    group: "workflows",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Validate workflow YAML without writing",
    params: obj({ yaml: str({ minLength: 1 }) }, ["yaml"]),
    result: obj({ ok: bool(), id: str(), error: str() }, ["ok"]),
  },
  "home.putWorkflow": {
    group: "workflows",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Create or replace a workflow (global or account overlay)",
    params: obj({ yaml: str({ minLength: 1 }), accountId: str() }, ["yaml"]),
    result: obj({ ok: bool(), id: str({ minLength: 1 }) }, ["ok", "id"]),
  },
  "home.putWorkflowFromTurn": {
    group: "workflows",
    scope: "account-scoped",
    paramsOptional: false,
    summary:
      "Materialize archived attended tool trace into account workflow YAML (§7.2.3; does not require Memory auto-save)",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        turnId: str({ minLength: 1 }),
        sessionId: str({ minLength: 1 }),
        suggestKeyword: bool(),
      },
      ["accountId", "turnId"],
    ),
    result: obj(
      {
        ok: bool(),
        id: str({ minLength: 1 }),
        replaced: bool(),
        code: str(),
        message: str(),
      },
      ["ok"],
    ),
  },
  "home.removeWorkflow": {
    group: "workflows",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Remove a workflow file",
    params: obj({ id: str({ minLength: 1 }), accountId: str() }, ["id"]),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.setWorkflowEnabled": {
    group: "workflows",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Enable or disable a workflow without deleting it",
    params: obj(
      { id: str({ minLength: 1 }), enabled: bool(), accountId: str() },
      ["id", "enabled"],
    ),
    result: obj(
      { ok: bool(), id: str({ minLength: 1 }), enabled: bool() },
      ["ok", "id", "enabled"],
    ),
  },
  "home.runWorkflow": {
    group: "workflows",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Attended test-run of a workflow (tool nodes still §4.3/§4.4)",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        id: str({ minLength: 1 }),
        text: str(),
      },
      ["accountId", "id"],
    ),
    result: obj(
      {
        ok: bool(),
        runId: str({ minLength: 1 }),
        results: arr(
          obj(
            {
              nodeId: str(),
              type: str(),
              ok: bool(),
              detail: str(),
              output: str(),
            },
            ["nodeId", "type", "ok"],
          ),
        ),
      },
      ["ok", "results"],
    ),
  },
  "home.listWorkflowTools": {
    group: "workflows",
    scope: "account-scoped",
    paramsOptional: true,
    summary: "Catalogue of tools usable in workflow tool nodes",
    params: obj({ accountId: str() }, []),
    result: obj(
      {
        tools: arr(
          obj(
            {
              name: str({ minLength: 1 }),
              risk: riskTier,
              source: enumOf("builtin", "skill", "smarthome", "mcp"),
              summary: str(),
              sampleArgs: any(),
              /** Known discrete values per arg → Settings Schedules uses a dropdown. */
              argChoices: any("map of arg name → string[]"),
              /** Dependent choice tables (e.g. service options by domain). */
              argChoiceGroups: any("map of arg name → { parentValue → string[] }"),
              argChoiceDependsOn: any("map of child arg → parent arg name"),
              available: bool(),
              unavailableReason: str(),
            },
            ["name", "risk", "source", "summary", "available"],
          ),
        ),
      },
      ["tools"],
    ),
  },
  "home.draftWorkflow": {
    group: "workflows",
    scope: "owner-scope",
    paramsOptional: false,
    summary:
      "NL → draft or revise workflow YAML (attended; never writes; user must put)",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        text: str({ minLength: 1 }),
        hintTools: arr(str({ minLength: 1 })),
        currentYaml: str({ minLength: 1 }),
      },
      ["accountId", "text"],
    ),
    result: obj({ yaml: str({ minLength: 1 }), notes: str() }, ["yaml"]),
  },
  "home.draftWorkflowPrompt": {
    group: "workflows",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Draft or improve an llm_fill / llm_summarize node prompt",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        nodeType: enumOf("llm_fill", "llm_summarize"),
        goal: str(),
        currentPrompt: str(),
      },
      ["accountId", "nodeType"],
    ),
    result: obj({ prompt: str({ minLength: 1 }) }, ["prompt"]),
  },
  "home.listWorkflowStepTemplates": {
    group: "workflows",
    scope: "account-scoped",
    paramsOptional: true,
    summary: "List reusable LLM step templates (Add step ▾ custom prompts)",
    params: obj({ accountId: str({ minLength: 1 }) }, []),
    result: obj(
      {
        templates: arr(
          obj(
            {
              id: str({ minLength: 1 }),
              label: str({ minLength: 1 }),
              nodeType: enumOf("llm_fill", "llm_summarize"),
              prompt: str({ minLength: 1 }),
              out: str(),
              source: enumOf("global", "account"),
              accountId: str(),
            },
            ["id", "label", "nodeType", "prompt", "source"],
          ),
        ),
      },
      ["templates"],
    ),
  },
  "home.putWorkflowStepTemplate": {
    group: "workflows",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Create or replace a reusable LLM step template",
    params: obj(
      {
        label: str({ minLength: 1 }),
        nodeType: enumOf("llm_fill", "llm_summarize"),
        prompt: str({ minLength: 1 }),
        id: str({ minLength: 1 }),
        out: str(),
        accountId: str({ minLength: 1 }),
      },
      ["label", "nodeType", "prompt"],
    ),
    result: obj(
      {
        ok: bool(),
        id: str({ minLength: 1 }),
        label: str({ minLength: 1 }),
        nodeType: enumOf("llm_fill", "llm_summarize"),
        source: enumOf("global", "account"),
      },
      ["ok", "id", "label", "nodeType", "source"],
    ),
  },
  "home.removeWorkflowStepTemplate": {
    group: "workflows",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Remove a reusable LLM step template",
    params: obj(
      { id: str({ minLength: 1 }), accountId: str({ minLength: 1 }) },
      ["id"],
    ),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.listSchedules": {
    group: "schedules",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "List schedule jobs for an account (Design §7.4)",
    params: obj({ accountId: str({ minLength: 1 }) }, ["accountId"]),
    result: obj(
      {
        jobs: arr(
          obj(
            {
              id: str({ minLength: 1 }),
              name: str(),
              enabled: bool(),
              kind: enumOf("at", "every", "cron"),
              nextRunAt: iso(),
              lastStatus: enumOf("ok", "error", "skipped"),
              source: enumOf("user", "workflow"),
              payloadKind: enumOf("notify", "workflow", "tool", "system", "agentTurn"),
              message: str(),
              workflowId: str({ minLength: 1 }),
              toolName: str({ minLength: 1 }),
              prompt: str(),
              /** Additive — for Schedules UI Repeating/Once labels (Design §7.4). */
              timeZone: str({ minLength: 1 }),
              cronExpr: str({ minLength: 1 }),
              everyMs: num({ minimum: 1 }),
              whenInstant: iso(),
            },
            ["id", "name", "enabled", "kind", "source", "payloadKind"],
          ),
        ),
        /** Additive — canceled/expired proposals for History "Not set". */
        dismissed: arr(dismissedSchedule),
      },
      ["jobs"],
    ),
  },
  /** Design §19.10 — Owner opt-in heartbeat system job. */
  "home.getHeartbeatConfig": {
    group: "schedules",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Read heartbeat interval/prompt/enabled for an account (Design §19.10)",
    params: obj({ accountId: str({ minLength: 1 }) }, ["accountId"]),
    result: obj(
      {
        enabled: bool(),
        everyMs: int({ minimum: 1 }),
        prompt: str({ minLength: 1 }),
        minEveryMs: int({ minimum: 1 }),
      },
      ["enabled", "everyMs", "prompt", "minEveryMs"],
    ),
  },
  "home.setHeartbeatConfig": {
    group: "schedules",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Enable/configure or disable the heartbeat system job (Design §19.10)",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        enabled: bool(),
        everyMs: int({ minimum: 1 }),
        prompt: str({ minLength: 1 }),
      },
      ["accountId"],
    ),
    result: obj(
      {
        ok: bool(),
        enabled: bool(),
        everyMs: int({ minimum: 1 }),
        prompt: str({ minLength: 1 }),
        minEveryMs: int({ minimum: 1 }),
      },
      ["ok", "enabled", "everyMs", "prompt", "minEveryMs"],
    ),
  },
  "home.listStandingOrders": {
    group: "schedules",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "List standing orders for an account (Design §19.10)",
    params: obj({ accountId: str({ minLength: 1 }) }, ["accountId"]),
    result: obj(
      {
        orders: arr(
          obj(
            {
              id: str({ minLength: 1 }),
              name: str(),
              enabled: bool(),
              // Discriminated when/action (cron|channel_event|smarthome_event / notify|workflow|agentTurn).
              when: obj({}, [], true),
              action: obj({}, [], true),
              createdAt: iso(),
              updatedAt: iso(),
            },
            ["id", "name", "enabled", "when", "action", "createdAt", "updatedAt"],
          ),
        ),
      },
      ["orders"],
    ),
  },
  "home.putStandingOrder": {
    group: "schedules",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Create or update a standing order; cron syncs into ScheduleService (Design §19.10)",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        id: str({ minLength: 1 }),
        name: str({ minLength: 1 }),
        enabled: bool(),
        when: obj({}, [], true),
        action: obj({}, [], true),
      },
      ["accountId", "name", "when", "action"],
    ),
    result: obj(
      {
        order: obj(
          {
            id: str({ minLength: 1 }),
            name: str(),
            enabled: bool(),
            when: obj({}, [], true),
            action: obj({}, [], true),
            createdAt: iso(),
            updatedAt: iso(),
          },
          ["id", "name", "enabled", "when", "action", "createdAt", "updatedAt"],
        ),
      },
      ["order"],
    ),
  },
  "home.removeStandingOrder": {
    group: "schedules",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Remove a standing order and its synced cron job (Design §19.10)",
    params: obj(
      { accountId: str({ minLength: 1 }), id: str({ minLength: 1 }) },
      ["accountId", "id"],
    ),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.setStandingOrderEnabled": {
    group: "schedules",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Enable or disable a standing order (Design §19.10)",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        id: str({ minLength: 1 }),
        enabled: bool(),
      },
      ["accountId", "id", "enabled"],
    ),
    result: obj(
      {
        order: obj(
          {
            id: str({ minLength: 1 }),
            name: str(),
            enabled: bool(),
            when: obj({}, [], true),
            action: obj({}, [], true),
            createdAt: iso(),
            updatedAt: iso(),
          },
          ["id", "name", "enabled", "when", "action", "createdAt", "updatedAt"],
        ),
      },
      ["order"],
    ),
  },
  /** Design §19.12 D2 — Owner opt-in for image_generate (fail-closed default). */
  "home.getMediaGenerateConfig": {
    group: "artifacts",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Read Owner image_generate enable + daily cap (Design §19.12 D2)",
    params: obj({ accountId: str({ minLength: 1 }) }, ["accountId"]),
    result: obj(
      {
        enabled: bool(),
        maxPerDay: int({ minimum: 1 }),
        dayCount: int({ minimum: 0 }),
        hasProvider: bool(),
      },
      ["enabled", "maxPerDay", "hasProvider"],
    ),
  },
  "home.setMediaGenerateConfig": {
    group: "artifacts",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Enable/configure image_generate for an account (Owner; Design §19.12 D2)",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        enabled: bool(),
        maxPerDay: int({ minimum: 1 }),
      },
      ["accountId"],
    ),
    result: obj(
      { ok: bool(), enabled: bool(), maxPerDay: int({ minimum: 1 }) },
      ["ok", "enabled", "maxPerDay"],
    ),
  },
  "home.cancelScheduleProposal": {
    group: "schedules",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Cancel an unarmed schedule proposal (archives as canceled; Design §7.4)",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        proposalId: str({ minLength: 1 }),
      },
      ["accountId", "proposalId"],
    ),
    result: obj(
      {
        dismissed: dismissedSchedule,
      },
      ["dismissed"],
    ),
  },
  "home.proposeSchedule": {
    group: "schedules",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Resolve NL to a schedule proposal (does not arm; Design §7.4)",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        text: str({ minLength: 1 }),
        timeZone: str({ minLength: 1 }),
        /** Optional thin-client now/TZ/locale (same shape as home.sendMessage). */
        clientContext: obj({
          clientNow: iso(),
          timeZone: str({ minLength: 1 }),
          locale: str({ minLength: 1 }),
          location: obj(
            {
              lat: num(),
              lon: num(),
              accuracyM: num({ minimum: 0 }),
              at: iso(),
            },
            ["lat", "lon"],
          ),
        }),
      },
      ["accountId", "text"],
    ),
    result: obj(
      {
        proposalId: str({ minLength: 1 }),
        resolvedLocal: str({ minLength: 1 }),
        relativeHint: str({ minLength: 1 }),
        nextRunAt: iso(),
        kind: enumOf("at", "every", "cron"),
        whenInstant: iso(),
        cronExpr: str(),
        everyMs: int({ minimum: 1 }),
        message: str(),
        timeZone: str({ minLength: 1 }),
      },
      ["proposalId", "resolvedLocal", "kind", "timeZone"],
    ),
  },
  "home.confirmSchedule": {
    group: "schedules",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Confirm a proposal and arm the schedule timer (optional payload/name override)",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        proposalId: str({ minLength: 1 }),
        name: str({ minLength: 1 }),
        payload: obj(
          {
            kind: enumOf("notify", "workflow", "tool", "agentTurn"),
            message: str(),
            workflowId: str({ minLength: 1 }),
            toolName: str({ minLength: 1 }),
            toolArgs: any("tool args object"),
            prompt: str({ minLength: 1 }),
            toolPolicyPreset: enumOf("standard", "restricted"),
            maxToolRounds: int({ minimum: 1, maximum: 5 }),
          },
          ["kind"],
        ),
      },
      ["accountId", "proposalId"],
    ),
    result: obj(
      {
        job: obj(
          {
            id: str({ minLength: 1 }),
            enabled: bool(),
            nextRunAt: iso(),
          },
          ["id", "enabled"],
        ),
      },
      ["job"],
    ),
  },
  "home.putSchedule": {
    group: "schedules",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Create a structured schedule job (notify/workflow/tool/agentTurn; Design §7.4)",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        name: str({ minLength: 1 }),
        spec: obj(
          {
            kind: enumOf("at", "every", "cron"),
            whenInstant: iso(),
            everyMs: int({ minimum: 1 }),
            cronExpr: str({ minLength: 1 }),
            timeZone: str({ minLength: 1 }),
          },
          ["kind", "timeZone"],
        ),
        payload: obj(
          {
            kind: enumOf("notify", "workflow", "tool", "agentTurn"),
            message: str(),
            workflowId: str({ minLength: 1 }),
            toolName: str({ minLength: 1 }),
            toolArgs: any("tool args object"),
            prompt: str({ minLength: 1 }),
            toolPolicyPreset: enumOf("standard", "restricted"),
            maxToolRounds: int({ minimum: 1, maximum: 5 }),
          },
          ["kind"],
        ),
      },
      ["accountId", "name", "spec", "payload"],
    ),
    result: obj(
      {
        job: obj(
          {
            id: str({ minLength: 1 }),
            enabled: bool(),
            nextRunAt: iso(),
          },
          ["id", "enabled"],
        ),
      },
      ["job"],
    ),
  },
  "home.updateSchedule": {
    group: "schedules",
    scope: "account-scoped",
    paramsOptional: false,
    summary:
      "Patch a schedule job (enabled/name/spec/payload; Design §7.4 V-CRON-7)",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        jobId: str({ minLength: 1 }),
        enabled: bool(),
        name: str({ minLength: 1 }),
        spec: obj(
          {
            kind: enumOf("at", "every", "cron"),
            whenInstant: iso(),
            everyMs: int({ minimum: 1 }),
            cronExpr: str({ minLength: 1 }),
            timeZone: str({ minLength: 1 }),
          },
          ["kind", "timeZone"],
        ),
        payload: obj(
          {
            kind: enumOf("notify", "workflow", "tool", "agentTurn"),
            message: str(),
            workflowId: str({ minLength: 1 }),
            toolName: str({ minLength: 1 }),
            toolArgs: any("tool args object"),
            prompt: str({ minLength: 1 }),
            toolPolicyPreset: enumOf("standard", "restricted"),
            maxToolRounds: int({ minimum: 1, maximum: 5 }),
          },
          ["kind"],
        ),
      },
      ["accountId", "jobId"],
    ),
    result: obj(
      {
        job: obj(
          {
            id: str({ minLength: 1 }),
            enabled: bool(),
            nextRunAt: iso(),
          },
          ["id", "enabled"],
        ),
      },
      ["job"],
    ),
  },
  "home.listScheduleReceipts": {
    group: "schedules",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "List recent schedule run receipts (Design §7.4 V-CRON-8)",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        jobId: str({ minLength: 1 }),
        limit: int({ minimum: 1, maximum: 200 }),
      },
      ["accountId"],
    ),
    result: obj(
      {
        receipts: arr(
          obj(
            {
              jobId: str({ minLength: 1 }),
              accountId: str({ minLength: 1 }),
              scheduledFor: iso(),
              startedAt: iso(),
              finishedAt: iso(),
              execStatus: enumOf("ok", "error", "skipped"),
              deliveryStatus: enumOf("delivered", "not-delivered", "none", "unknown"),
              error: str(),
            },
            [
              "jobId",
              "accountId",
              "scheduledFor",
              "startedAt",
              "finishedAt",
              "execStatus",
              "deliveryStatus",
            ],
          ),
        ),
      },
      ["receipts"],
    ),
  },
  "home.removeSchedule": {
    group: "schedules",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Delete a schedule job",
    params: obj(
      { accountId: str({ minLength: 1 }), jobId: str({ minLength: 1 }) },
      ["accountId", "jobId"],
    ),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.runSchedule": {
    group: "schedules",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Force-run a schedule job now",
    params: obj(
      { accountId: str({ minLength: 1 }), jobId: str({ minLength: 1 }) },
      ["accountId", "jobId"],
    ),
    result: obj(
      {
        receipt: obj(
          {
            execStatus: enumOf("ok", "error", "skipped"),
            deliveryStatus: enumOf("delivered", "not-delivered", "none", "unknown"),
            error: str(),
          },
          ["execStatus", "deliveryStatus"],
        ),
      },
      ["receipt"],
    ),
  },
  "home.listSkills": {
    group: "skills",
    scope: "account-scoped",
    paramsOptional: true,
    summary: "List skills",
    params: emptyParams,
    result: obj(
      {
        skills: arr(
          obj({ id: str(), name: str(), enabled: bool(), verified: bool() }, [
            "id",
            "name",
            "enabled",
            "verified",
          ]),
        ),
      },
      ["skills"],
    ),
  },
  "home.listBundledSkills": {
    group: "skills",
    scope: "owner-scope",
    paramsOptional: true,
    summary:
      "List read-only skill packs shipped beside the daemon (household samples + harness sync); install with source bundled then Verify",
    params: emptyParams,
    result: obj(
      {
        skills: arr(
          obj(
            {
              bundle: enumOf("sample", "harness"),
              id: str(),
              name: str(),
              description: str(),
              installRef: str(),
            },
            ["bundle", "id", "name", "installRef"],
          ),
        ),
      },
      ["skills"],
    ),
  },
  "home.searchClawHubSkills": {
    group: "skills",
    scope: "owner-scope",
    paramsOptional: false,
    summary:
      "Search the public ClawHub registry for SKILL.md skills (Design §9.2; install still needs Verify)",
    params: obj({ query: str({ minLength: 1 }), limit: int({ minimum: 1, maximum: 50 }) }, [
      "query",
    ]),
    result: obj(
      {
        skills: arr(
          obj(
            {
              slug: str(),
              ownerHandle: str(),
              name: str(),
              description: str(),
              ref: str(),
              url: str(),
            },
            ["slug", "name", "ref"],
          ),
        ),
      },
      ["skills"],
    ),
  },
  "home.installSkill": {
    group: "skills",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Install a skill (never auto-trusted)",
    params: obj(
      { source: enumOf("path", "clawhub", "url", "bundled"), ref: str({ minLength: 1 }) },
      ["source", "ref"],
    ),
    result: obj({ id: str(), needsReview: bool() }, ["id", "needsReview"]),
  },
  "home.verifySkill": {
    group: "skills",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Verify a skill's declared capabilities",
    params: obj({ id: str({ minLength: 1 }) }, ["id"]),
    result: obj({ ok: bool(), findings: arr(str()) }, ["ok", "findings"]),
  },
  "home.removeSkill": {
    group: "skills",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Remove a skill",
    params: obj({ id: str({ minLength: 1 }) }, ["id"]),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.getDocumentExportStatus": {
    group: "artifacts",
    scope: "owner-scope",
    paramsOptional: true,
    summary:
      "LibreOffice runtime for print-quality export_document (ready|missing|downloading|failed) — Design §9.5b / P2-K8",
    params: emptyParams,
    result: obj(
      {
        libreOfficeRuntime: enumOf("ready", "missing", "downloading", "failed"),
        libreOfficeInstallHint: str(),
        whyText: str(),
        versionLine: str(),
        installSource: enumOf("system", "managed", "env"),
        download: obj(
          {
            bytesReceived: int({ minimum: 0 }),
            bytesTotal: int({ minimum: 0 }),
            phase: enumOf("download", "extract", "idle"),
          },
          ["bytesReceived", "phase"],
        ),
        lastError: str(),
        autoInstall: obj(
          {
            attempted: bool(),
            declined: bool(),
            enabled: bool(),
          },
          ["attempted", "declined", "enabled"],
        ),
        approxBytes: int({ minimum: 0 }),
        needsManualInstall: bool(),
      },
      ["libreOfficeRuntime", "libreOfficeInstallHint", "whyText", "autoInstall"],
    ),
  },
  "home.installLibreOffice": {
    group: "artifacts",
    scope: "owner-scope",
    paramsOptional: true,
    summary: "Start or retry managed LibreOffice download+install — Design §9.5b / P2-K8",
    params: emptyParams,
    result: obj(
      {
        libreOfficeRuntime: enumOf("ready", "missing", "downloading", "failed"),
        libreOfficeInstallHint: str(),
        whyText: str(),
        versionLine: str(),
        installSource: enumOf("system", "managed", "env"),
        download: obj(
          {
            bytesReceived: int({ minimum: 0 }),
            bytesTotal: int({ minimum: 0 }),
            phase: enumOf("download", "extract", "idle"),
          },
          ["bytesReceived", "phase"],
        ),
        lastError: str(),
        autoInstall: obj(
          {
            attempted: bool(),
            declined: bool(),
            enabled: bool(),
          },
          ["attempted", "declined", "enabled"],
        ),
        approxBytes: int({ minimum: 0 }),
        needsManualInstall: bool(),
      },
      ["libreOfficeRuntime", "libreOfficeInstallHint", "whyText", "autoInstall"],
    ),
  },
  "home.cancelLibreOfficeInstall": {
    group: "artifacts",
    scope: "owner-scope",
    paramsOptional: true,
    summary: "Cancel in-flight managed LibreOffice download — Design §9.5b / P2-K8",
    params: emptyParams,
    result: obj(
      {
        libreOfficeRuntime: enumOf("ready", "missing", "downloading", "failed"),
        libreOfficeInstallHint: str(),
        whyText: str(),
        versionLine: str(),
        installSource: enumOf("system", "managed", "env"),
        download: obj(
          {
            bytesReceived: int({ minimum: 0 }),
            bytesTotal: int({ minimum: 0 }),
            phase: enumOf("download", "extract", "idle"),
          },
          ["bytesReceived", "phase"],
        ),
        lastError: str(),
        autoInstall: obj(
          {
            attempted: bool(),
            declined: bool(),
            enabled: bool(),
          },
          ["attempted", "declined", "enabled"],
        ),
        approxBytes: int({ minimum: 0 }),
        needsManualInstall: bool(),
      },
      ["libreOfficeRuntime", "libreOfficeInstallHint", "whyText", "autoInstall"],
    ),
  },
  "home.setLibreOfficeInstallPreference": {
    group: "artifacts",
    scope: "owner-scope",
    paramsOptional: false,
    summary:
      "Persist LibreOffice auto-install preference (declined stops silent) — Design §9.5b / P2-K8",
    params: obj({ auto: bool(), declined: bool() }, []),
    result: obj(
      {
        libreOfficeRuntime: enumOf("ready", "missing", "downloading", "failed"),
        libreOfficeInstallHint: str(),
        whyText: str(),
        versionLine: str(),
        installSource: enumOf("system", "managed", "env"),
        download: obj(
          {
            bytesReceived: int({ minimum: 0 }),
            bytesTotal: int({ minimum: 0 }),
            phase: enumOf("download", "extract", "idle"),
          },
          ["bytesReceived", "phase"],
        ),
        lastError: str(),
        autoInstall: obj(
          {
            attempted: bool(),
            declined: bool(),
            enabled: bool(),
          },
          ["attempted", "declined", "enabled"],
        ),
        approxBytes: int({ minimum: 0 }),
        needsManualInstall: bool(),
      },
      ["libreOfficeRuntime", "libreOfficeInstallHint", "whyText", "autoInstall"],
    ),
  },
  "home.getLocalSqlStatus": {
    group: "artifacts",
    scope: "owner-scope",
    paramsOptional: true,
    summary:
      "DuckDB / local SQL runtime status (ready|missing|downloading|failed) — Design §9.5k / P2-S; never silent auto-install",
    params: emptyParams,
    result: obj(
      {
        localSqlRuntime: enumOf("ready", "missing", "downloading", "failed"),
        localSqlInstallHint: str(),
        whyText: str(),
        versionLine: str(),
        installSource: enumOf("managed", "env", "none"),
        catalogVersion: str(),
        download: obj(
          {
            bytesReceived: int({ minimum: 0 }),
            bytesTotal: int({ minimum: 0 }),
            phase: enumOf("download", "extract", "idle"),
          },
          ["bytesReceived", "phase"],
        ),
        lastError: str(),
        approxBytes: int({ minimum: 0 }),
        managedPath: str(),
        autoInstallEnabled: bool(),
      },
      [
        "localSqlRuntime",
        "localSqlInstallHint",
        "whyText",
        "installSource",
        "catalogVersion",
        "autoInstallEnabled",
      ],
    ),
  },
  "home.installLocalSql": {
    group: "artifacts",
    scope: "owner-scope",
    paramsOptional: true,
    summary:
      "Start or retry managed DuckDB CLI download+install (Owner-explicit; never silent) — Design §9.5k / P2-S",
    params: emptyParams,
    result: obj(
      {
        localSqlRuntime: enumOf("ready", "missing", "downloading", "failed"),
        localSqlInstallHint: str(),
        whyText: str(),
        versionLine: str(),
        installSource: enumOf("managed", "env", "none"),
        catalogVersion: str(),
        download: obj(
          {
            bytesReceived: int({ minimum: 0 }),
            bytesTotal: int({ minimum: 0 }),
            phase: enumOf("download", "extract", "idle"),
          },
          ["bytesReceived", "phase"],
        ),
        lastError: str(),
        approxBytes: int({ minimum: 0 }),
        managedPath: str(),
        autoInstallEnabled: bool(),
      },
      [
        "localSqlRuntime",
        "localSqlInstallHint",
        "whyText",
        "installSource",
        "catalogVersion",
        "autoInstallEnabled",
      ],
    ),
  },
  "home.cancelLocalSqlInstall": {
    group: "artifacts",
    scope: "owner-scope",
    paramsOptional: true,
    summary: "Cancel in-flight managed DuckDB download — Design §9.5k / P2-S",
    params: emptyParams,
    result: obj(
      {
        localSqlRuntime: enumOf("ready", "missing", "downloading", "failed"),
        localSqlInstallHint: str(),
        whyText: str(),
        versionLine: str(),
        installSource: enumOf("managed", "env", "none"),
        catalogVersion: str(),
        download: obj(
          {
            bytesReceived: int({ minimum: 0 }),
            bytesTotal: int({ minimum: 0 }),
            phase: enumOf("download", "extract", "idle"),
          },
          ["bytesReceived", "phase"],
        ),
        lastError: str(),
        approxBytes: int({ minimum: 0 }),
        managedPath: str(),
        autoInstallEnabled: bool(),
      },
      [
        "localSqlRuntime",
        "localSqlInstallHint",
        "whyText",
        "installSource",
        "catalogVersion",
        "autoInstallEnabled",
      ],
    ),
  },
  "home.listArtifacts": {
    group: "artifacts",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "List artifacts for an account/session",
    params: obj({ accountId: str({ minLength: 1 }), sessionId: str() }, ["accountId"]),
    result: obj(
      { artifacts: arr(obj({ id: str(), path: str(), createdAt: iso() }, ["id", "path", "createdAt"])) },
      ["artifacts"],
    ),
  },
  "home.listSandboxEntries": {
    group: "artifacts",
    scope: "account-scoped",
    paramsOptional: false,
    summary:
      "File Explore: one-level browse of sandbox tops + R3-effective workspace/ (refuse share/)",
    params: obj({ accountId: str({ minLength: 1 }), path: str() }, ["accountId"]),
    result: obj(
      {
        path: str(),
        parent: str(),
        roots: arr(str()),
        entries: arr(
          obj(
            {
              name: str({ minLength: 1 }),
              kind: enumOf("dir", "file"),
              path: str({ minLength: 1 }),
              size: int({ minimum: 0 }),
              modifiedAt: iso(),
            },
            ["name", "kind", "path"],
          ),
        ),
      },
      ["path", "roots", "entries"],
    ),
  },
  "home.getArtifactContent": {
    group: "artifacts",
    scope: "account-scoped",
    paramsOptional: false,
    summary:
      "Fetch artifact bytes over home.* (sandbox or workspace/…; mesh open — no publicBaseUrl required)",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        path: str({ minLength: 1 }),
      },
      ["accountId", "path"],
    ),
    result: obj(
      {
        path: str({ minLength: 1 }),
        mimeType: str({ minLength: 1 }),
        encoding: enumOf("utf8", "base64"),
        text: str(),
        base64: str(),
        bytes: int({ minimum: 0 }),
      },
      ["path", "mimeType", "encoding", "bytes"],
    ),
  },
  "home.getArtifactUrl": {
    group: "artifacts",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Mint a signed artifact URL (TTL clamped to 86400; optional LAN/public open)",
    params: obj(
      { accountId: str({ minLength: 1 }), path: str({ minLength: 1 }), ttlSec: int({ minimum: 0 }) },
      ["accountId", "path"],
    ),
    result: obj({ url: str({ minLength: 1 }), expiresAt: iso() }, ["url", "expiresAt"]),
  },
  "home.doctor": {
    group: "doctor",
    scope: "account-scoped",
    paramsOptional: true,
    summary: "Health check with classified issues",
    params: emptyParams,
    result: obj(
      {
        ok: bool(),
        issues: arr(
          obj(
            {
              id: str(),
              severity: enumOf("info", "warn", "error"),
              message: str(),
              fixable: bool(),
            },
            ["id", "severity", "message", "fixable"],
          ),
        ),
      },
      ["ok", "issues"],
    ),
  },
  "home.doctorFix": {
    group: "doctor",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Apply doctor fixes (shows before/after in the UI)",
    params: obj({ issueIds: arr(str({ minLength: 1 })) }, ["issueIds"]),
    result: obj({ fixed: arr(str()), failed: arr(str()) }, ["fixed", "failed"]),
  },

  /* A.9 memory, profile, learn --------------------------------------------- */
  "home.getProfile": {
    group: "memory",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Read the profile (optionally filtered to keys)",
    params: obj({ accountId: str({ minLength: 1 }), keys: arr(str()) }, ["accountId"]),
    result: obj({ profile }, ["profile"]),
  },
  "home.updateProfile": {
    group: "memory",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Supersede-by-key profile write (set is a key→value map, never a list)",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        // A flat map keyed by fact name. `additionalProperties: factValue()` is
        // what makes "supersede by key" structural: an array of append ops, or a
        // {key,value} pair, does not validate.
        set: obj({}, [], factValue()),
        removeKeys: arr(str({ minLength: 1 })),
      },
      ["accountId"],
    ),
    result: obj({ profile }, ["profile"]),
  },
  "home.getIdentity": {
    group: "memory",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Read the editable assistant IDENTITY.md persona",
    params: obj({ accountId: str({ minLength: 1 }) }, ["accountId"]),
    result: obj({ markdown: str() }, ["markdown"]),
  },
  "home.setIdentity": {
    group: "memory",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Replace the editable assistant IDENTITY.md persona",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        markdown: str({ maxLength: 20_000 }),
      },
      ["accountId", "markdown"],
    ),
    result: obj({ markdown: str() }, ["markdown"]),
  },
  "home.listMemory": {
    group: "memory",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Memory sizes vs budgets (echoes the caps contract)",
    params: obj({ accountId: str({ minLength: 1 }), includeContent: bool() }, ["accountId"]),
    result: obj(
      {
        accountId: str({ minLength: 1 }),
        profileSummary: obj(
          {
            factCount: int({ minimum: 0 }),
            injectChars: int({ minimum: 0 }),
            rawChars: int({ minimum: 0 }),
            truncated: bool(),
            injectBudget: int({ minimum: 0 }),
            rawSoftCap: int({ minimum: 0 }),
          },
          ["factCount", "injectChars", "rawChars", "truncated", "injectBudget", "rawSoftCap"],
        ),
        notes: arr(memoryNote),
        injectBudgetMode: enumOf("auto", "baseline", "custom"),
        injectProfiles,
        caps: obj(
          {
            l1: obj({ injectBudget: int({ minimum: 0 }), rawSoftCap: int({ minimum: 0 }) }, []),
            l2: obj({ injectBudget: int({ minimum: 0 }), rawSoftCap: int({ minimum: 0 }) }, []),
            l3: obj({ injectBudget: int({ minimum: 0 }), rawSoftCap: int({ minimum: 0 }) }, []),
          },
          [],
        ),
        reviewEnabled: bool(),
        flushEnabled: bool(),
        sessionRetentionDays: int({ minimum: 0 }),
        /** Design §7.2.2 — attended Agent auto putWorkflow (default false). */
        workflowAutoSaveFromAgent: bool(),
        pendingLearnCount: int({ minimum: 0 }),
        pendingLearnCap: int({ minimum: 0 }),
        backendId: str({ minLength: 1 }),
      },
      [
        "accountId",
        "profileSummary",
        "notes",
        "reviewEnabled",
        "flushEnabled",
        "sessionRetentionDays",
        "pendingLearnCount",
        "pendingLearnCap",
        "backendId",
      ],
    ),
  },
  "home.setMemorySettings": {
    group: "memory",
    scope: "account-scoped",
    paramsOptional: false,
    summary:
      "Toggle flush/review, session retention, inject budget, workflow auto-save, and caps (Settings Memory)",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        flushEnabled: bool(),
        reviewEnabled: bool(),
        sessionRetentionDays: int({ minimum: 0 }),
        workflowAutoSaveFromAgent: bool(),
        injectBudgetMode: enumOf("auto", "baseline", "custom"),
        caps: obj(
          {
            l1: obj({ injectBudget: int({ minimum: 0 }), rawSoftCap: int({ minimum: 0 }) }, []),
            l2: obj({ injectBudget: int({ minimum: 0 }), rawSoftCap: int({ minimum: 0 }) }, []),
            l3: obj({ injectBudget: int({ minimum: 0 }), rawSoftCap: int({ minimum: 0 }) }, []),
          },
          [],
        ),
      },
      ["accountId"],
    ),
    result: obj(
      {
        ok: bool(),
        flushEnabled: bool(),
        reviewEnabled: bool(),
        sessionRetentionDays: int({ minimum: 0 }),
        workflowAutoSaveFromAgent: bool(),
        injectBudgetMode: enumOf("auto", "baseline", "custom"),
        caps: obj(
          {
            l1: obj({ injectBudget: int({ minimum: 0 }), rawSoftCap: int({ minimum: 0 }) }, []),
            l2: obj({ injectBudget: int({ minimum: 0 }), rawSoftCap: int({ minimum: 0 }) }, []),
            l3: obj({ injectBudget: int({ minimum: 0 }), rawSoftCap: int({ minimum: 0 }) }, []),
          },
          [],
        ),
      },
      [
        "ok",
        "flushEnabled",
        "reviewEnabled",
        "sessionRetentionDays",
        "injectBudgetMode",
        "workflowAutoSaveFromAgent",
      ],
    ),
  },
  "home.recall": {
    group: "memory",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Keyword/FTS recall over L2+L3 (per-hit engine)",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        query: str({ minLength: 1 }),
        limit: int({ minimum: 1, maximum: 100 }),
        paths: arr(str({ minLength: 1 })),
      },
      ["accountId", "query"],
    ),
    result: obj(
      {
        hits: arr(
          obj(
            {
              path: str({ minLength: 1 }),
              startLine: int({ minimum: 1 }),
              endLine: int({ minimum: 1 }),
              snippet: str(),
              score: num(),
              engine: enumOf("fts", "scan"),
            },
            ["path", "startLine", "endLine", "snippet", "score", "engine"],
          ),
        ),
      },
      ["hits"],
    ),
  },
  "home.searchKnowledge": {
    group: "memory",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Search Doc KB (knowledge/) section index",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        query: str({ minLength: 1 }),
        limit: int({ minimum: 1, maximum: 50 }),
      },
      ["accountId", "query"],
    ),
    result: obj(
      {
        hits: arr(
          obj(
            {
              path: str({ minLength: 1 }),
              heading: str(),
              startLine: int({ minimum: 1 }),
              endLine: int({ minimum: 1 }),
              snippet: str(),
              score: num(),
              engine: enumOf("fts", "scan", "vec", "hybrid"),
              sectionId: str(),
            },
            ["path", "heading", "startLine", "endLine", "snippet", "score", "engine"],
          ),
        ),
      },
      ["hits"],
    ),
  },
  "home.reindexKnowledge": {
    group: "memory",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Rebuild knowledge/ derived index",
    params: obj({ accountId: str({ minLength: 1 }) }, ["accountId"]),
    result: obj(
      { sectionCount: int({ minimum: 0 }), paths: int({ minimum: 0 }) },
      ["sectionCount", "paths"],
    ),
  },
  "home.promoteKnowledgeFile": {
    group: "memory",
    scope: "account-scoped",
    paramsOptional: false,
    summary:
      "Copy jail Markdown into knowledge/ and reindex Doc KB (Design §9.5j)",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        sourcePath: str({ minLength: 1 }),
        overwrite: bool(),
        destName: str({ minLength: 1 }),
      },
      ["accountId", "sourcePath"],
    ),
    result: obj(
      {
        ok: bool(),
        sourcePath: str({ minLength: 1 }),
        knowledgePath: str({ minLength: 1 }),
        bytes: int({ minimum: 0 }),
        reindexed: obj(
          {
            sectionCount: int({ minimum: 0 }),
            paths: int({ minimum: 0 }),
          },
          ["sectionCount", "paths"],
        ),
      },
      ["ok", "sourcePath", "knowledgePath", "bytes"],
    ),
  },
  "home.getKnowledgeStatus": {
    group: "memory",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Doc KB index + embed readiness",
    params: obj({ accountId: str({ minLength: 1 }) }, ["accountId"]),
    result: obj(
      {
        sectionCount: int({ minimum: 0 }),
        lastReindexAt: str(),
        embedStale: bool(),
        embedModelId: str(),
        knowYouRows: int({ minimum: 0 }),
        knowYouEmbedStale: bool(),
        embedReady: bool(),
        embedMode: str(),
      },
      ["sectionCount", "embedStale"],
    ),
  },
  "home.searchKnowYou": {
    group: "memory",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Search KnowYou episodic index",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        query: str({ minLength: 1 }),
        limit: int({ minimum: 1, maximum: 50 }),
      },
      ["accountId", "query"],
    ),
    result: obj(
      {
        hits: arr(
          obj(
            {
              id: str({ minLength: 1 }),
              key: str(),
              text: str(),
              score: num(),
              engine: enumOf("fts", "scan", "vec", "hybrid", "multiarm"),
              isSummary: bool(),
              lexical: num(),
              activation: num(),
              graph: num(),
            },
            ["id", "key", "text", "score", "engine"],
          ),
        ),
      },
      ["hits"],
    ),
  },
  "home.updateKnowYou": {
    group: "memory",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Forget or supersede a KnowYou episodic row (operator correction)",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        action: enumOf("forget", "supersede"),
        id: str({ minLength: 1 }),
        key: str({ minLength: 1 }),
        text: str({ minLength: 1 }),
      },
      ["accountId", "action"],
    ),
    result: obj(
      { ok: bool(), id: str(), removed: int({ minimum: 0 }) },
      ["ok", "removed"],
    ),
  },
  "home.getKnowledgePolicy": {
    group: "memory",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Knowledge / KnowYou inject policy",
    params: obj({ accountId: str({ minLength: 1 }) }, ["accountId"]),
    result: obj(
      {
        knowledgeInject: enumOf("off", "tool", "auto"),
        episodicInject: enumOf("off", "tool", "auto"),
        knowledgeInjectBudget: int({ minimum: 0 }),
        episodicInjectBudget: int({ minimum: 0 }),
      },
      ["knowledgeInject", "episodicInject", "knowledgeInjectBudget", "episodicInjectBudget"],
    ),
  },
  "home.setKnowledgePolicy": {
    group: "memory",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Set Knowledge / KnowYou inject policy",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        knowledgeInject: enumOf("off", "tool", "auto"),
        episodicInject: enumOf("off", "tool", "auto"),
        knowledgeInjectBudget: int({ minimum: 0 }),
        episodicInjectBudget: int({ minimum: 0 }),
      },
      ["accountId"],
    ),
    result: obj(
      {
        knowledgeInject: enumOf("off", "tool", "auto"),
        episodicInject: enumOf("off", "tool", "auto"),
        knowledgeInjectBudget: int({ minimum: 0 }),
        episodicInjectBudget: int({ minimum: 0 }),
      },
      ["knowledgeInject", "episodicInject", "knowledgeInjectBudget", "episodicInjectBudget"],
    ),
  },
  "home.getEmbedEngineStatus": {
    group: "memory",
    scope: "owner-scope",
    paramsOptional: true,
    summary: "Home embed engine status (:18793)",
    params: obj({}, []),
    result: obj(
      {
        enabled: bool(),
        mode: enumOf("off", "spawn", "ollama", "auto"),
        ready: bool(),
        modelId: str(),
        port: int(),
        baseUrl: str(),
      },
      ["enabled", "mode", "ready", "modelId", "port"],
    ),
  },
  "home.enableEmbedEngine": {
    group: "memory",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Enable Home embed (spawn/ollama/auto; never Mesh attach)",
    params: obj(
      {
        prefer: enumOf("auto", "spawn", "ollama"),
        modelId: str({ minLength: 1 }),
        ollamaModel: str({ minLength: 1 }),
        ollamaBaseUrl: str({ minLength: 1 }),
      },
      [],
    ),
    result: obj(
      {
        enabled: bool(),
        mode: enumOf("off", "spawn", "ollama", "auto"),
        ready: bool(),
        modelId: str(),
        port: int(),
      },
      ["enabled", "mode", "ready", "modelId", "port"],
    ),
  },
  "home.disableEmbedEngine": {
    group: "memory",
    scope: "owner-scope",
    paramsOptional: true,
    summary: "Disable Home embed engine",
    params: obj({}, []),
    result: obj({ enabled: bool(), mode: enumOf("off", "spawn", "ollama", "auto") }, ["enabled", "mode"]),
  },
  "home.downloadEmbedModel": {
    group: "memory",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Download curated Home embed GGUF into local-engine/embed-models/",
    params: obj({ modelId: str({ minLength: 1 }) }, []),
    result: obj(
      {
        ok: bool(),
        modelId: str(),
        fileName: str(),
        status: str(),
      },
      ["ok", "modelId", "fileName", "status"],
    ),
  },
  "home.cancelEmbedModelDownload": {
    group: "memory",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Pause an in-flight Home embed GGUF download",
    params: obj({ fileName: str({ minLength: 1 }) }, ["fileName"]),
    result: obj({}, []),
  },
  "home.resumeEmbedModelDownload": {
    group: "memory",
    scope: "owner-scope",
    paramsOptional: false,
    summary: "Resume a paused Home embed GGUF download",
    params: obj({ fileName: str({ minLength: 1 }) }, ["fileName"]),
    result: obj({}, []),
  },
  "home.forget": {
    group: "memory",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Delete a profile key or a note/query match",
    params: obj(
      {
        accountId: str({ minLength: 1 }),
        target: enumOf("profile_key", "note"),
        key: str(),
        path: str(),
        query: str(),
      },
      ["accountId", "target"],
    ),
    result: obj({ ok: bool(), removed: arr(str()) }, ["ok", "removed"]),
  },
  "home.compactMemory": {
    group: "memory",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Run consolidation now",
    params: obj({ accountId: str({ minLength: 1 }) }, ["accountId"]),
    result: obj(
      {
        ok: bool(),
        pendingLearnIds: arr(str()),
        compactSummaryPath: str(),
      },
      ["ok", "pendingLearnIds", "compactSummaryPath"],
    ),
  },
  "home.listPendingLearns": {
    group: "memory",
    scope: "account-scoped",
    paramsOptional: true,
    summary: "List PendingLearn proposals",
    params: obj({ accountId: str(), status: enumOf("pending", "accepted", "rejected", "stale") }),
    result: obj({ learns: arr(pendingLearn) }, ["learns"]),
  },
  "home.acceptLearn": {
    group: "memory",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Accept a PendingLearn (re-validates its base)",
    params: obj({ id: str({ minLength: 1 }) }, ["id"]),
    result: obj({ ok: bool() }, ["ok"]),
  },
  "home.rejectLearn": {
    group: "memory",
    scope: "account-scoped",
    paramsOptional: false,
    summary: "Reject a PendingLearn",
    params: obj({ id: str({ minLength: 1 }) }, ["id"]),
    result: obj({ ok: bool() }, ["ok"]),
  },
};

/** Every method name, sorted — what `home.hello.methods[]` advertises. */
export function methodNames(): string[] {
  return Object.keys(METHODS).sort();
}

export function isKnownMethod(method: string): boolean {
  return Object.prototype.hasOwnProperty.call(METHODS, method);
}

/** The valid PendingLearn `kind` enum — asserted against Design A.9 by test. */
export const PENDING_LEARN_KINDS = [
  "profile_patch",
  "identity_append",
  "memory_append",
  "memory_edit",
  "skill_create",
  "skill_patch",
  "skill_delete",
] as const;

/** The valid `class` enum for a smart-home object (Design §5.7.2 vocabulary). */
export const OBJECT_CLASSES = [
  "lock",
  "garage",
  "gate",
  "valve",
  "alarm",
  "camera",
  "presence",
  "light",
  "switch",
  "sensor",
  "climate",
  "other",
] as const;

export type ObjectClass = (typeof OBJECT_CLASSES)[number];

/** Design §5.7.3: read sharing is refused for presence-revealing classes. */
export function isShareableClass(cls: ObjectClass): boolean {
  return !(PRESENCE_REVEALING_CLASSES as readonly string[]).includes(cls);
}

/**
 * Design §5.7.3 rule 3: a plugin descriptor is untrusted input, so `class` may
 * only move up the safety ordering. A downgrade request is refused with this.
 */
export function isClassDowngrade(from: ObjectClass, to: ObjectClass): boolean {
  return CLASS_RANK[to] < CLASS_RANK[from];
}

/**
 * Safety tier per class, used by `isClassDowngrade` (Design §5.7.3 rule 3).
 *
 * Ranked in TIERS rather than a total order, because moves *within* a tier are
 * not safety downgrades: `light` → `switch` re-describes a lamp, while
 * `garage` → `light` turns a door into a lamp. A linear ordering would call the
 * first one a downgrade and force a pointless approval.
 *
 *   0 — ordinary actuation / read-only
 *   1 — sensitive: presence-revealing
 *   2 — physical safety: the §5.7.2 safety classes
 */
export const CLASS_RANK: Readonly<Record<ObjectClass, 0 | 1 | 2>> = {
  other: 0,
  sensor: 0,
  switch: 0,
  light: 0,
  climate: 0,
  camera: 1,
  presence: 1,
  valve: 2,
  gate: 2,
  garage: 2,
  lock: 2,
  alarm: 2,
};

/** Design Appendix A.7: `ttlSec` is clamped, not rejected. */
export const ARTIFACT_TTL_DEFAULT_SEC = 3600;
export const ARTIFACT_TTL_MAX_SEC = 86400;

export function clampArtifactTtlSec(ttlSec: unknown): number {
  if (typeof ttlSec !== "number" || !Number.isFinite(ttlSec)) return ARTIFACT_TTL_DEFAULT_SEC;
  const whole = Math.floor(ttlSec);
  if (whole <= 0) return ARTIFACT_TTL_DEFAULT_SEC;
  return Math.min(whole, ARTIFACT_TTL_MAX_SEC);
}

/**
 * Design A.5: `summary` is REQUIRED for any approval whose risk is `admin` or
 * `sensitive` — a human must never be asked to approve a bare tool name. This is
 * a conditional requirement the schema cannot express, so it lives here and is
 * called by the daemon before an approval is persisted or emitted.
 */
export interface ApprovalSummarySubject {
  risk: string;
  summary?: string | undefined;
  argsDigest: string;
}

export function assertApprovalSummary(subject: ApprovalSummarySubject): void {
  const needsSummary = subject.risk === "admin" || subject.risk === "sensitive";
  if (needsSummary && (subject.summary === undefined || subject.summary.trim().length === 0)) {
    throw new Error(
      `assertApprovalSummary: risk "${subject.risk}" requires a rendered \`summary\` naming ` +
        `the target and desired state (Design A.5, V-HA-20); argsDigest alone cannot ` +
        `distinguish two objects`,
    );
  }
}
