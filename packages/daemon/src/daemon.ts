// Assemble WS host + HTTP hatch + claim file (Plan B2) + accounts/bindings (B3) + pairing/mesh (B4).

import type { Server } from "node:http";
import { mkdir } from "node:fs/promises";
import { defaultConfig, type DaemonConfig } from "./config.js";
import { clearClaim, makeClaim, writeClaim } from "./claim.js";
import { DaemonLogger } from "./logger.js";
import { DeviceCredentialStore } from "./auth.js";
import { SubscriptionRegistry } from "./events.js";
import { startWsHost, type HostHandle } from "./host.js";
import { startHttpHatch } from "./http.js";
import { turnLiveness } from "./turn-liveness.js";
import { AccountStore } from "./accounts.js";
import { HouseholdStore } from "./household.js";
import { BindingStore } from "./bindings.js";
import { PairingStore } from "./pairing.js";
import {
  createHomeMeshPeer,
  createMeshHost,
  meshMintFields,
  type HomeMeshNodeFactory,
  type HomeMeshPeer,
  type MeshHostHandle,
} from "./mesh-host.js";
import { MemoryFacade } from "@envoyhome/memory";
import telegramPlugin from "@envoyhome/channel-telegram";
import discordPlugin from "@envoyhome/channel-discord";
import slackPlugin from "@envoyhome/channel-slack";
import feishuPlugin from "@envoyhome/channel-feishu";
import dingtalkPlugin from "@envoyhome/channel-dingtalk";
import wecomPlugin from "@envoyhome/channel-wecom";
import mqttPlugin from "@envoyhome/channel-mqtt";
import haPlugin from "@envoyhome/channel-homeassistant";
import { ChannelService } from "./channels/service.js";
import { SessionStore } from "./sessions.js";
import { ProviderStore } from "./providers-store.js";
import { HarnessStore } from "./harness-store.js";
import { TurnService } from "./turn-service.js";
import { homePaths } from "./home-paths.js";
import { PRODUCT_VERSION } from "./product-version.js";
import { ActuationService } from "./actuation-service.js";
import { PushTokenStore } from "./push-tokens.js";
import { PushDispatcher } from "./push-dispatch.js";
import { LiveDevicePresence, LoopbackAttention } from "./push-live.js";
import { WorkflowStore } from "./workflows.js";
import { WorkflowStepTemplateStore } from "./workflow-step-templates.js";
import { SkillService, createSkillServiceL7Adapter } from "./skills.js";
import { ArtifactService } from "./artifacts.js";
import { WebSearchService } from "./web-search.js";
import { BrowserControlService } from "./browser-control.js";
import { McpHub } from "./mcp-hub.js";
import { ProductEventBus, homeEventDispositions } from "./product-events.js";
import { ScheduleService } from "./schedule/service.js";
import { sweepExpiredScheduleProposalsAndClearSessions } from "./session-pending-hygiene.js";
import { StandingOrderStore } from "./standing-orders.js";
import { LocalEngineService } from "./local-engine/service.js";
import { StrataService } from "./local-engine/strata-service.js";
import { EmbedEngineService } from "./local-engine/embed-engine.js";
import { KnowledgeService } from "./knowledge-service.js";
import { ensureSmarthomeToolSpecsRegistered } from "./workflow-tools.js";
import { DemoHaService } from "./demo-ha.js";
import { DemoMqttService } from "./demo-mqtt.js";

export interface RunningDaemon {
  config: DaemonConfig;
  logger: DaemonLogger;
  devices: DeviceCredentialStore;
  accounts: AccountStore;
  household: HouseholdStore;
  bindings: BindingStore;
  pairing: PairingStore;
  memory: MemoryFacade;
  channels: ChannelService;
  turns: TurnService;
  providers: ProviderStore;
  harnesses: HarnessStore;
  workflows: WorkflowStore;
  workflowStepTemplates: WorkflowStepTemplateStore;
  schedules: ScheduleService;
  standingOrders: StandingOrderStore;
  skills: SkillService;
  artifacts: ArtifactService;
  webSearch: import("./web-search.js").WebSearchService;
  browserControl: BrowserControlService;
  mcpHub: McpHub;
  actuations: ActuationService;
  pushTokens: PushTokenStore;
  push: PushDispatcher;
  liveDevices: LiveDevicePresence;
  loopbackAttention: LoopbackAttention;
  localEngine: LocalEngineService;
  strata: StrataService;
  embedEngine: import("./local-engine/embed-engine.js").EmbedEngineService;
  knowledge: KnowledgeService;
  libreOfficeInstall: import("./libreoffice-install.js").LibreOfficeInstallService;
  obscuraInstall: import("./obscura-install.js").ObscuraInstallService;
  localSqlInstall: import("./localsql-install.js").LocalSqlInstallService;
  mesh: MeshHostHandle;
  /** Live hosting peer when meshHostingEnabled (null when stub-only). */
  meshPeer: HomeMeshPeer | null;
  subscriptions: SubscriptionRegistry;
  events: ProductEventBus;
  ws: HostHandle;
  http: Server;
  startedAt: Date;
  /** Mutate which accounts the hatch API key may act for (tests / B3 wiring). */
  setHatchBoundAccounts: (accounts: string[]) => void;
  stop: () => Promise<void>;
}

export interface StartDaemonOptions {
  config?: Partial<DaemonConfig>;
  packageVersion?: string;
  /** Accounts the hatch API key may act for (V-SEC-12). */
  hatchBoundAccounts?: string[];
  managedBy?: "app" | "service";
  /**
   * Inject a fake libp2p node factory (unit tests). Production omits this and
   * uses real `@envoymesh/network` EnvoyMesh.
   */
  createMeshNode?: HomeMeshNodeFactory;
}

export async function startDaemon(options: StartDaemonOptions = {}): Promise<RunningDaemon> {
  const config = defaultConfig(options.config ?? {});
  const logger = new DaemonLogger();
  const devices = new DeviceCredentialStore();
  const accounts = new AccountStore(config.stateDir);
  const household = new HouseholdStore(config.stateDir);
  const bindings = new BindingStore(config.stateDir, devices);
  const pairing = new PairingStore(config.stateDir, devices, bindings);
  const channels = new ChannelService({
    stateDir: config.stateDir,
    bindings,
    logger,
    bundledPlugins: [
      telegramPlugin,
      discordPlugin,
      slackPlugin,
      feishuPlugin,
      dingtalkPlugin,
      wecomPlugin,
      mqttPlugin,
      haPlugin,
    ],
  });
  await channels.loadPersisted();
  const paths = homePaths(config.stateDir);
  const sessions = new SessionStore(paths);
  const providers = new ProviderStore(paths);
  await providers.load();
  const localEngine = new LocalEngineService(paths, providers, logger);
  await localEngine.load();
  const strata = new StrataService(paths, providers, logger);
  await strata.load();
  // V-STRATA-5: Use Strata now stops Home llama/Ollama; enableLocal/Ollama clears Strata.
  strata.setClearOtherLocals(async () => {
    await localEngine.disable();
  });
  const embedEngine = new EmbedEngineService(paths, logger);
  await embedEngine.load();
  const knowledge = new KnowledgeService(paths, embedEngine);
  const harnesses = new HarnessStore(paths);
  await harnesses.load();
  const workflows = new WorkflowStore(paths);
  await workflows.reload();
  const workflowStepTemplates = new WorkflowStepTemplateStore(paths);
  const skills = new SkillService(paths);
  // Design `2026-10-22b`/`c` — acceptLearn → household packs; migrate orphan flat files.
  await skills.migrateFlatAccountSkillFiles(config.stateDir).catch((err) => {
    logger.warn(
      `skill flat-file migrate skipped: ${err instanceof Error ? err.message : String(err)}`,
    );
  });
  const memory = new MemoryFacade({
    stateDir: config.stateDir,
    skillL7: createSkillServiceL7Adapter(skills),
  });
  const artifacts = new ArtifactService(paths, () => config.publicBaseUrl);
  artifacts.setWorkspaceLookup(async (accountId) => {
    const mounts = await accounts.getWorkspaceMountRefs(
      accountId,
      household.getOwnerAccountId(),
    );
    if (mounts.length === 0) return null;
    const primary = mounts[0]!;
    return {
      mounts,
      hostPath: primary.hostPath,
      mode: primary.mode,
    };
  });
  const actuations = new ActuationService(paths);
  const webSearch = new WebSearchService(paths);
  await webSearch.load();
  const browserControl = new BrowserControlService(paths);
  await browserControl.load();
  // §9.5g.3 / P2-J — form file apply may resolve workspace/… under R3 mounts.
  browserControl.workspaceMountsFor = async (accountId) =>
    accounts.getWorkspaceMountRefs(accountId, household.getOwnerAccountId());
  const mcpHub = new McpHub(paths);
  await mcpHub.load();
  const pushTokens = new PushTokenStore(paths);
  ensureSmarthomeToolSpecsRegistered();
  const demoHa = new DemoHaService();
  const demoMqtt = new DemoMqttService();
  const turns = new TurnService(
    paths,
    sessions,
    providers,
    harnesses,
    accounts,
    memory,
    workflows,
    skills,
    channels,
    actuations,
  );
  turns.setOwnerAccountIdLookup(() => household.getOwnerAccountId());
  turns.setWebSearch(webSearch);
  turns.setBrowserControl(browserControl);
  turns.setMcpHub(mcpHub);
  turns.setKnowledge(knowledge);
  turns.setLocalEngine(localEngine);
  turns.setStrata(strata);
  const events = new ProductEventBus();
  localEngine.setEmit((event, data) => events.emit(event, data));
  strata.setEmit((event, data) => events.emit(event, data));
  embedEngine.setEmit((event, data) => events.emit(event, data));
  // V-EMB-6: embed space change → mark stale; when ready, backfill re-embed.
  embedEngine.setOnModelChange(() => {
    void (async () => {
      try {
        const ids = (await accounts.list()).map((a) => a.accountId);
        await knowledge.markAllEmbedStale(ids);
        if (await embedEngine.isReady()) {
          await knowledge.backfillEmbeddings(ids);
        }
      } catch (err) {
        logger.warn(
          `embed model-change stale/backfill failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    })();
  });
  const schedules = new ScheduleService({
    paths,
    defaultTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    accountTimeZone: async (accountId) => {
      const rec = await accounts.get(accountId);
      return rec?.timeZone;
    },
    accountLocale: async (accountId) => {
      const rec = await accounts.get(accountId);
      return rec?.locale;
    },
    emit: (event, data) => events.emit(event, data),
    onProposalConfirmed: async ({ proposal, job }) => {
      await turns.recordScheduleArmFromProposal(proposal, job);
    },
  });
  turns.setSchedules(schedules);
  const liveDevices = new LiveDevicePresence();
  const loopbackAttention = new LoopbackAttention();
  const push = new PushDispatcher(
    pushTokens,
    config.stateDir,
    logger,
    liveDevices,
    undefined,
    loopbackAttention,
  );
  await push.init();
  // Notify → EnvoyMesh super channel: live WS (`home:schedule-fired`) + APNs/FCM always.
  schedules.setFireHandler(async (job) => {
    if (job.payload.kind === "notify") {
      const body = String(job.payload.message ?? job.name ?? "Reminder");
      const { sent } = await push.notifyAccount(
        job.accountId,
        {
          title: "EnvoyHome",
          body,
          data: {
            type: "schedule",
            jobId: job.id,
            accountId: job.accountId,
          },
        },
        "always",
      );
      const live = events.hasListeners("home:schedule-fired");
      return {
        execStatus: "ok",
        deliveryStatus: sent > 0 || live ? "delivered" : "not-delivered",
      };
    }
    if (job.payload.kind === "workflow" && job.payload.workflowId) {
      await turns.runScheduledWorkflow(job.accountId, job.payload.workflowId);
      return { execStatus: "ok", deliveryStatus: "none" };
    }
    if (job.payload.kind === "agentTurn" && job.payload.prompt) {
      await turns.runScheduledAgentTurn(job.accountId, {
        prompt: job.payload.prompt,
        ...(job.payload.toolPolicyPreset
          ? { toolPolicyPreset: job.payload.toolPolicyPreset }
          : {}),
        ...(job.payload.maxToolRounds !== undefined
          ? { maxToolRounds: job.payload.maxToolRounds }
          : {}),
      });
      return { execStatus: "ok", deliveryStatus: "none" };
    }
    if (job.payload.kind === "agentTurn") {
      return {
        execStatus: "error",
        deliveryStatus: "none",
        error: "agentTurn payload missing prompt",
      };
    }
    if (job.payload.kind === "system") {
      const sys = job.payload.systemJob ?? "consolidate";
      if (sys === "consolidate") {
        await memory.compactMemory(job.accountId, { trust: "agent" });
        // KnowYou summarize + TTL (Knowledge-RAG §4) — piggyback on consolidate.
        try {
          // Privacy Mode → skip summarize (Knowledge-RAG §4.4). Else local truncate (no silent cloud).
          const privacy = await turns.privacyMode.get(job.accountId);
          if (privacy.enabled) {
            logger.info(`knowyou summarize skipped (privacy) account=${job.accountId}`);
          } else {
            await knowledge.episodic.summarizeBatch(
              job.accountId,
              async (texts) =>
                texts.map((t) => t.slice(0, 120)).join("; ").slice(0, 800),
            );
            await knowledge.episodic.purgeExpiredOriginals(job.accountId);
          }
        } catch {
          /* non-fatal */
        }
      } else if (sys === "review") {
        await turns.runScheduledMemoryReview(job.accountId);
      } else if (sys === "flush") {
        await turns.runScheduledMemoryFlush(job.accountId);
      } else if (sys === "heartbeat") {
        // Design §19.10 / V-P2-AMB-1 — silent HEARTBEAT_OK → no push spam.
        const prompt =
          typeof job.payload.prompt === "string" && job.payload.prompt.trim()
            ? job.payload.prompt.trim()
            : "If nothing needs attention, reply exactly HEARTBEAT_OK.";
        const hb = await turns.runHeartbeatTurn(job.accountId, { prompt });
        if (hb.silent) {
          return { execStatus: "ok", deliveryStatus: "none" };
        }
        const body = (hb.reply.trim() || "Heartbeat needs attention").slice(0, 500);
        const { sent } = await push.notifyAccount(
          job.accountId,
          {
            title: "EnvoyHome",
            body,
            data: {
              type: "heartbeat",
              jobId: job.id,
              accountId: job.accountId,
            },
          },
          "suppressIfLive",
        );
        const live = events.hasListeners("home:schedule-fired");
        return {
          execStatus: "ok",
          deliveryStatus: sent > 0 || live ? "delivered" : "not-delivered",
        };
      }
      return { execStatus: "ok", deliveryStatus: "none" };
    }
    if (job.payload.kind === "tool" && job.payload.toolName) {
      await turns.runScheduledTool(
        job.accountId,
        job.payload.toolName,
        job.payload.toolArgs ?? {},
      );
      return { execStatus: "ok", deliveryStatus: "none" };
    }
    if (job.payload.kind === "tool") {
      return {
        execStatus: "error",
        deliveryStatus: "none",
        error: "tool payload missing toolName",
      };
    }
    return {
      execStatus: "error",
      deliveryStatus: "none",
      error: `unsupported payload kind ${job.payload.kind}`,
    };
  });
  events.addSideEffect((event, data) => {
    void push.onProductEvent(event, data);
  });
  turns.setEmit(events.emit);
  channels.attachTurns(turns, turns.privacyMode);
  // Sync workflow schedules for known accounts (+ review job when enabled)
  const standingOrders = new StandingOrderStore(paths);
  // Design §19.10 — channel_event / smarthome_event standing orders.
  channels.setStandingOrderFire(async ({ accountId, trigger }) => {
    const { fireStandingOrderMatches } = await import("./standing-orders.js");
    const orders = await standingOrders.list(accountId);
    await fireStandingOrderMatches({
      orders,
      trigger,
      onNotify: async (_order, message) => {
        await push.notifyAccount(
          accountId,
          {
            title: "EnvoyHome",
            body: message.slice(0, 500),
            data: { type: "standing-order", accountId, kind: trigger.kind },
          },
          "always",
        );
        events.emit("home:schedule-fired", {
          jobId: `standing-event:${trigger.kind}`,
          accountId,
          status: "ok",
          deliveryStatus: "delivered",
        });
      },
      onWorkflow: async (_order, workflowId) => {
        await turns.runScheduledWorkflow(accountId, workflowId);
      },
      onAgentTurn: async (order, prompt) => {
        await turns.runScheduledAgentTurn(accountId, {
          prompt,
          ...(order.action.kind === "agentTurn" && order.action.toolPolicyPreset
            ? { toolPolicyPreset: order.action.toolPolicyPreset }
            : {}),
          ...(order.action.kind === "agentTurn" && order.action.maxToolRounds !== undefined
            ? { maxToolRounds: order.action.maxToolRounds }
            : {}),
        });
      },
    });
  });
  for (const a of await accounts.list()) {
    await sweepExpiredScheduleProposalsAndClearSessions(sessions, schedules, a.accountId).catch(
      (err) => {
        logger.warn(
          `schedule proposal expiry sweep failed for ${a.accountId}: ${err instanceof Error ? err.message : String(err)}`,
        );
      },
    );
    const pol = await turns.policy.get(a.accountId);
    await schedules.watchAccount(a.accountId, {
      reviewEnabled: pol.reviewEnabled,
      heartbeatEnabled: pol.heartbeatEnabled,
      heartbeatEveryMs: pol.heartbeatEveryMs,
      heartbeatPrompt: pol.heartbeatPrompt,
    });
    const defs = workflows.mergedForAccount(a.accountId);
    await schedules.syncWorkflowSchedules(
      a.accountId,
      workflows.scheduleSyncRows(defs),
    );
    await schedules.syncStandingCronJobs(a.accountId, await standingOrders.list(a.accountId));
  }
  const subscriptions = new SubscriptionRegistry();
  const startedAt = new Date();
  const packageVersion = options.packageVersion ?? PRODUCT_VERSION;
  const hatchBinding = { accounts: options.hatchBoundAccounts ?? [] };

  await mkdir(config.stateDir, { recursive: true });
  await accounts.ensureLayout();
  await household.load();
  // Load durable paired-devices hashes into the credential store (B4).
  await pairing.list();
  const knownAccountRows = await accounts.list();
  const knownAccounts = knownAccountRows.map((a) => a.accountId);
  await household.fixMissingOwner(knownAccountRows);
  // R3: drop stale whole-machine workspaces on non-Owner seats (e.g. after crash mid-transfer).
  await accounts.clearNonOwnerFilesystemRoots(household.getOwnerAccountId());
  await actuations.reconcileAll(knownAccounts);

  let stopping = false;
  const stoppers: Array<() => void | Promise<void>> = [];
  let meshPeer: HomeMeshPeer | null = null;
  const meshStub = createMeshHost({
    config: {
      hostingEnabled: config.meshHostingEnabled,
      attachEnabled: config.meshAttachEnabled,
    },
  });

  const stop = async (): Promise<void> => {
    if (stopping) return;
    stopping = true;
    logger.info("shutting down");
    for (const s of stoppers.reverse()) {
      try {
        await s();
      } catch (err) {
        logger.warn(`stop hook failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    await clearClaim(config.stateDir);
    logger.info("stopped");
  };

  // Host starts first so pairing.revoke can disconnect live WS sessions.
  // Pairing handlers need the bound port; we patch config.wsPort after serve.
  let wsRef: HostHandle | undefined;
  pairing.onRevokeLive = (deviceId) => {
    wsRef?.disconnectClientsForDevice(deviceId);
    meshPeer?.closeStreamsForDevice(deviceId);
    // Design `2026-10-22f` — revoked/forgotten devices must not keep waking.
    void pushTokens.unregister(deviceId).catch((err) => {
      logger.warn(
        `push token clear on revoke failed deviceId=${deviceId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    });
  };

  const meshStatus = () => (meshPeer ? meshPeer.status() : meshStub.status());
  const meshDualModeNotes = () => meshStub.dualModeNotes();

  // Mint awaits this so a QR issued while the peer is still starting still
  // carries libp2p + community relay fields (EnvoyCoder awaitMeshReady).
  // Declared before WS serve: handlers close over the promise; settle after mesh start.
  let settleMeshReady: () => void = () => undefined;
  const meshReady = new Promise<void>((resolve) => {
    settleMeshReady = resolve;
  });
  if (!config.meshHostingEnabled) settleMeshReady();

  const ws = await startWsHost({
    port: config.wsPort,
    devices,
    nodeService: events.asNodeService(),
    eventDispositions: homeEventDispositions(),
    onDeviceSeen: (deviceId) => pairing.noteSeen(deviceId),
    // Design `2026-10-24` — kill-app / soft disconnect must clear suppressIfLive.
    onAuthenticatedClose: (deviceId) => liveDevices.clear(deviceId),
    routerDeps: {
      config,
      startedAt,
      logger,
      subscriptions,
      packageVersion,
      accounts,
      household,
      bindings,
      pairing,
      memory,
      channels,
      turns,
      providers,
      harnesses,
      workflows,
      workflowStepTemplates,
      schedules,
      standingOrders,
      skills,
      artifacts,
      webSearch,
      browserControl,
      mcpHub,
      actuations,
      pushTokens,
      push,
      liveDevices,
      loopbackAttention,
      localEngine,
      strata,
      embedEngine,
      knowledge,
      demoHa,
      demoMqtt,
      activeTurns: () => turns.activeTurnCount(),
      meshStatus,
      meshDualModeNotes,
      awaitMeshReady: () => meshReady,
      onShutdown: (_reason, graceSec) => {
        setTimeout(() => {
          void stop();
        }, Math.max(0, graceSec) * 1000);
      },
    },
  });
  wsRef = {
    ...ws,
    disconnectClientsForDevice: (deviceId: string) => {
      liveDevices.clear(deviceId);
      return ws.disconnectClientsForDevice(deviceId);
    },
  };

  if (config.meshHostingEnabled) {
    meshPeer = createHomeMeshPeer({
      paths,
      sessionIdentity: ws.sessionIdentity,
      dispatch: ws.dispatch,
      onAuthenticatedClose: (deviceId) => liveDevices.clear(deviceId),
      subscribe: (send) => {
        const offs = (["home:turn-delta", "home:approval", "home:schedule-fired"] as const).map(
          (ev) => events.on(ev, (data) => send(ev, data)),
        );
        return () => {
          for (const off of offs) off();
        };
      },
      ...(options.createMeshNode ? { createNode: options.createMeshNode } : {}),
    });
    const meshStart = await meshPeer.start();
    if (meshStart.kind === "hosting") {
      logger.info(
        `mesh hosting as ${meshStart.peerId} — ${(meshStart.multiaddrs ?? []).length} addr(s), ${(meshStart.relayHints ?? []).length} relay hint(s)`,
      );
    } else {
      logger.warn(
        `mesh peer start: ${meshStart.kind}${meshStart.code ? ` (${meshStart.code})` : ""} — ${meshStart.reason ?? "unknown"}`,
      );
    }
    pairing.meshForMint = () => meshMintFields(meshPeer);
    settleMeshReady();
    stoppers.push(() => meshPeer?.stop() ?? Promise.resolve());
  }

  await strata.restoreOnBoot();
  await localEngine.restoreOnBoot();
  stoppers.push(() => turns.drainForTests().catch(() => undefined));
  stoppers.push(() => localEngine.stop());
  stoppers.push(() => strata.haltIfWeStarted());
  stoppers.push(() => demoHa.stop(channels).catch(() => undefined));
  stoppers.push(() => demoMqtt.stop(channels).catch(() => undefined));
  // Reflect the OS-assigned port (port: 0 in tests) into config so mintPairing
  // appends the resolved WS port (Design A.2).
  config.wsPort = ws.host.port;
  stoppers.push(() => {
    meshStub.stop();
    ws.stop();
  });
  stoppers.push(() => schedules.stop());
  stoppers.push(() => browserControl.shutdown());
  stoppers.push(() => mcpHub.shutdown());

  const mesh: MeshHostHandle = {
    status: meshStatus,
    createTransport: meshStub.createTransport,
    dualModeNotes: meshDualModeNotes,
    stop: () => {
      meshStub.stop();
      void meshPeer?.stop();
    },
  };

  const http = await startHttpHatch({
    port: config.httpPort,
    apiKey: config.hatchApiKey,
    devices,
    logger,
    hatchBoundAccounts: () => hatchBinding.accounts,
    handleInbound: async (input) => channels.handleHatchText(input),
    artifacts,
    artifactSecret: () => artifacts.ensureSecret(),
    production: process.env.NODE_ENV === "production",
    healthExtra: () => {
      const activeTurns = turns.activeTurnCount();
      const uptimeSec = Math.floor((Date.now() - startedAt.getTime()) / 1000);
      const liveness = turnLiveness.snapshot(activeTurns, uptimeSec);
      const managedBy =
        process.env.ENVOYHOME_MANAGED_BY === "service" ? "service" : "app";
      return {
        activeTurns,
        uptimeSec,
        liveness,
        managedBy,
        pid: process.pid,
        instanceId: config.instanceId,
        wsPort: config.wsPort,
        httpPort: config.httpPort,
      };
    },
  });
  stoppers.push(
    () =>
      new Promise<void>((resolve, reject) => {
        http.close((err) => (err ? reject(err) : resolve()));
      }),
  );

  const httpAddr = http.address();
  const httpPort = typeof httpAddr === "object" && httpAddr ? httpAddr.port : config.httpPort;

  const claim = makeClaim({
    instanceId: config.instanceId,
    port: ws.host.port,
    stateDir: config.stateDir,
    version: packageVersion,
    ...(options.managedBy !== undefined ? { managedBy: options.managedBy } : {}),
  });
  await writeClaim(claim);
  logger.info(
    `daemon claim written (pid=${claim.pid} instanceId=${claim.instanceId} ws=${claim.port})`,
  );
  logger.info(`WS listening on ${ws.host.port} path=/ws`);

  // P2-K8 — managed LibreOffice silent first-boot (non-blocking).
  const { LibreOfficeInstallService } = await import("./libreoffice-install.js");
  const libreOfficeInstall = new LibreOfficeInstallService(paths);
  await libreOfficeInstall.load();
  void libreOfficeInstall.maybeAutoInstall().catch((err) => {
    logger.warn(
      `libreoffice auto-install skipped: ${err instanceof Error ? err.message : String(err)}`,
    );
  });

  // Stage D — managed Obscura silent first-boot when not bundled/PATH (non-blocking).
  const { ObscuraInstallService } = await import("./obscura-install.js");
  const { resolveObscuraBinary, scheduleObscuraWarmup } = await import(
    "./web-extract-obscura.js"
  );
  const { preferIpv4FirstForOutbound } = await import("./obscura-download.js");
  preferIpv4FirstForOutbound();
  const obscuraInstall = new ObscuraInstallService(paths);
  await obscuraInstall.load();
  webSearch.wireObscuraInstallStatus(() => obscuraInstall.getStatus());
  const obscuraAlready = await resolveObscuraBinary().catch(() => null);
  obscuraInstall.setResolvedBinary(obscuraAlready);
  scheduleObscuraWarmup(obscuraAlready);
  void obscuraInstall
    .maybeAutoInstall({ alreadyReady: Boolean(obscuraAlready) })
    .catch((err) => {
      logger.warn(
        `obscura auto-install skipped: ${err instanceof Error ? err.message : String(err)}`,
      );
    });

  // P2-S1 — managed DuckDB: Owner-explicit only (never silent first-boot).
  const { LocalSqlInstallService } = await import("./localsql-install.js");
  const localSqlInstall = new LocalSqlInstallService(paths);
  await localSqlInstall.load();

  // First-boot provisioning is fire-and-forget; aborted on shutdown so `stop()`
  // releases the download sockets. Without this an open fetch keeps the process
  // (and every test that boots a daemon) alive after the suite has finished.
  stoppers.push(() =>
    libreOfficeInstall.cancelInstall().then(() => undefined).catch(() => undefined),
  );
  stoppers.push(() =>
    obscuraInstall.cancelInstall().then(() => undefined).catch(() => undefined),
  );
  stoppers.push(() =>
    localSqlInstall.cancelInstall().then(() => undefined).catch(() => undefined),
  );

  return {
    config: { ...config, wsPort: ws.host.port, httpPort },
    logger,
    devices,
    accounts,
    household,
    bindings,
    pairing,
    memory,
    channels,
    turns,
    providers,
    harnesses,
    workflows,
    workflowStepTemplates,
    schedules,
    standingOrders,
    skills,
    artifacts,
    webSearch,
    browserControl,
    mcpHub,
    actuations,
    pushTokens,
    push,
    liveDevices,
    loopbackAttention,
    localEngine,
    strata,
    embedEngine,
    knowledge,
    libreOfficeInstall,
    obscuraInstall,
    localSqlInstall,
    mesh,
    meshPeer,
    subscriptions,
    events,
    ws,
    http,
    startedAt,
    setHatchBoundAccounts(next: string[]) {
      hatchBinding.accounts = next;
    },
    stop,
  };
}
