// @envoyhome/daemon — EnvoyHome control plane (B2+).

export {
  RPC_TIMEOUT_MS,
  RPC_TIMEOUT_LONG_MS,
  RUNTIME_MAX_ATTEMPTS,
  RUNTIME_RETRY_DELAY_MS,
  RUNTIME_PER_ATTEMPT_TIMEOUT_MS,
  rpcTimeoutExceedsRetryBudget,
} from "./timeouts.js";

export {
  defaultConfig,
  defaultStateDir,
  loadDaemonConfig,
  DEFAULT_WS_PORT,
  DEFAULT_HTTP_PORT,
  DEFAULT_STATE_SCHEMA_VERSION,
  type DaemonConfig,
} from "./config.js";

export {
  claimPath,
  clearClaim,
  isProcessAlive,
  makeClaim,
  readClaim,
  writeClaim,
  type DaemonClaim,
} from "./claim.js";

export { DaemonLogger, type LogLevel, type LogLine } from "./logger.js";

export {
  DeviceCredentialStore,
  LOOPBACK_SCOPE,
  createSessionIdentity,
  hashDeviceToken,
  loopbackCaller,
  loopbackSession,
  type CallerKind,
  type DeviceRecord,
  type HomeCaller,
  type HomeSession,
} from "./auth.js";

export {
  HouseholdStore,
  HouseholdError,
  isHouseholdOwner,
  memoryTrustForTurn,
  mayActForSeat,
  assertOwnerExclusiveBind,
} from "./household.js";

export { SubscriptionRegistry } from "./events.js";

export {
  ProductEventBus,
  homeEventDispositions,
  type ProductEmit,
} from "./product-events.js";

export {
  PolicyStore,
  PrivacyModeStore,
  type AccountPolicy,
  type PrivacyModeState,
} from "./policy-store.js";

export { createDispatcher, dispatchForTest, type RouterDeps } from "./router.js";

export {
  PushTokenStore,
  type PushPlatform,
  type PushTokenRecord,
  type PushTokenType,
} from "./push-tokens.js";

export {
  PushDispatcher,
  buildApnsBody,
  buildFcmMessage,
  type PushPayload,
  type PushConfigFile,
  type PushWakePolicy,
  type PushSendFn,
} from "./push-dispatch.js";

export {
  LiveDevicePresence,
  LoopbackAttention,
  PUSH_LIVE_IDLE_MS,
  LOOPBACK_ATTENTION_MS,
  TURN_PUSH_LONG_MS,
  shouldSkipDesktopMirroredTurnPush,
  accountIdForLoopbackAttention,
  LOOPBACK_ATTENTION_RPC,
} from "./push-live.js";

export { startWsHost, type HostHandle } from "./host.js";

export { resolveHatchAccount, startHttpHatch, type HatchDeps } from "./http.js";

export { startDaemon, type RunningDaemon, type StartDaemonOptions } from "./daemon.js";

export { homePaths, type HomePaths } from "./home-paths.js";

export {
  LocalEngineService,
  buildHomeLlamaServerArgs,
  probeOpenAiModels,
  HOME_LOCAL_ENGINE_PORT,
  OLLAMA_DEFAULT_PORT,
  HOME_LOCAL_PROVIDER_ID,
  OLLAMA_PROVIDER_ID,
  assertLocalEngineBaseUrl,
  assertHuggingFaceGgufUrl,
  hfResolveUrl,
  searchHuggingFaceGgufRepos,
  listHuggingFaceGgufFiles,
  downloadHuggingFaceGgufUrl,
  resolveLocalModelPath,
  resolveLocalBinaryPath,
  assertSafeArchiveEntry,
  detectLocalPlatform,
  HOME_LOCAL_MODEL_TIER_IDS,
  detectHomeLocalHardware,
  recommendHomeLocalModel,
  buildHomeLocalRecommendation,
  getHomeLocalCatalogModel,
  type LocalEngineStatus,
  type LocalEngineMode,
  type LocalEngineEnableResult,
  type LocalEngineDisableResult,
  type LocalEngineRecommendationWire,
} from "./local-engine/index.js";

export {
  ProviderStore,
  type ProviderRecord,
  type AccountRouting,
  type PlacementPreference,
} from "./providers-store.js";

export {
  PathJailError,
  safeJoin,
  resolveSandboxPath,
  isFilesystemRoot,
  type WorkspaceMode,
} from "./fs-jail.js";

export {
  draftWorkflowFromText,
  draftWorkflowNodePrompt,
  extractPromptCandidate,
  extractYamlCandidate,
  type DraftChatMessage,
  type DraftComplete,
} from "./workflow-draft.js";

export {
  WorkflowStepTemplateStore,
  type WorkflowStepTemplate,
  type LlmStepNodeType,
} from "./workflow-step-templates.js";

export {
  AccountStore,
  AccountError,
  assertIanaTimeZone,
  type AccountRecord,
  type AccountProfileFile,
  type ToolPolicyPreset,
} from "./accounts.js";

export {
  BindingStore,
  BindingError,
  freshSenderId,
  type BindingRecord,
  type SenderBinding,
  type DeviceBinding,
} from "./bindings.js";

export {
  PATH_TRAVERSAL_CORPUS,
  APPENDIX_C3_REQUIRED_IDS,
  type PathCorpusCase,
  type CorpusExpect,
} from "./security-corpus.js";

export {
  PairingStore,
  PairingError,
  checkPairingCode,
  compressedPairingToken,
  hostnameOfReach,
  assertDeviceAccountBound,
  ZERO_BINDING_ALLOW_LIST,
  MINT_MIN_INTERVAL_MS,
  MINT_WINDOW_MS,
  MINT_WINDOW_MAX,
  type PairingIdentity,
  type PublicPairedDevice,
  type MintPairingInput,
  type MintPairingResult,
  type CheckPairingCodeResult,
} from "./pairing.js";

export {
  canonicalJson,
  signArtifactToken,
  verifyArtifactToken,
  clampArtifactTtl,
  ARTIFACT_DEFAULT_TTL_SEC,
  ARTIFACT_MAX_TTL_SEC,
  type ArtifactTokenPayload,
  type VerifyArtifactTokenResult,
} from "./artifact-signer.js";

export {
  createMeshHost,
  createHomeMeshPeer,
  homeMeshOptions,
  meshMintFields,
  resolveMeshStatus,
  DEFAULT_MESH_HOST_CONFIG,
  HOME_MESH_RELAY_HINTS,
  type MeshKind,
  type MeshStatus,
  type MeshHostConfig,
  type MeshHostHandle,
  type HomeMeshPeer,
  type HomeMeshPeerNode,
  type HomeMeshNodeFactory,
  type HomeMeshPeerOptions,
} from "./mesh-host.js";

export {
  loadOrCreateMeshIdentity,
  meshIdentityPath,
  type HomeMeshPrivateKey,
} from "./mesh-identity.js";

export {
  hasCircuitRelayDebug,
  probeCircuitRelayDebug,
  doctorMeshRelayDebugIssue,
  doctorMeshHostingIssue,
  collectMeshDoctorIssues,
  DOCTOR_MESH_RELAY_DEBUG_ID,
  DOCTOR_MESH_HOSTING_FAILED_ID,
  type DoctorIssue,
  type DoctorSeverity,
} from "./doctor-mesh.js";

export {
  collectDoctorIssues,
  applyDoctorFixes,
  planHomeClawMigrate,
  DOCTOR_MIGRATE_HOMECLAW_PLAN_ID,
} from "./doctor/index.js";

export {
  ScheduleService,
  resolveScheduleFromText,
  parseCron,
  nextCronExprAfter,
  HEARTBEAT_OK,
  MIN_HEARTBEAT_INTERVAL_MS,
  DEFAULT_HEARTBEAT_INTERVAL_MS,
  isHeartbeatSilentOk,
  clampHeartbeatIntervalMs,
  type ScheduleJob,
  type ScheduleProposal,
} from "./schedule/index.js";

export {
  StandingOrderStore,
  standingJobId,
  standingOrderToScheduleParts,
  validateStandingOrder,
  type StandingOrder,
  type StandingWhen,
  type StandingAction,
} from "./standing-orders.js";

export {
  runMessageTool,
  runSessionsListTool,
  runSessionsHistoryTool,
  runSessionsStatusTool,
  runSessionsSendTool,
  runViewImageTool,
  runImageGenerateTool,
  runSpawnHelperTool,
  runTaskTool,
  sliceExtractByPageRange,
  sliceExtractBySheetName,
  sliceExtractBySlideIndex,
  __resetPhase2ToolsForTests,
  SESSIONS_LIST_CAP,
  SESSIONS_HISTORY_CAP,
  SESSIONS_SEND_TEXT_CAP,
  SPAWN_HELPER_MAX_CONCURRENT,
  TASK_MAX_SUBAGENTS,
  TASK_MAX_PARALLEL,
  TASK_ACCOUNT_CONCURRENCY,
  MESSAGE_ACTIONS_SUPPORTED,
} from "./phase2-tools.js";

export {
  HomeModelAdapter,
  homeModelTextComplete,
  createHomeMeshSubmitter,
  buildHomeChildToolRegistry,
  buildParentToolRegistry,
  homeTaskArgsToHarness,
  homeSubagentInput,
  textFromSubagentResult,
  stripHarnessAutoTools,
  HOME_CHILD_COST_USD,
  HOME_CHILD_DEADLINE_MS,
  HOME_PARENT_MAX_ITERATIONS,
  HOME_PARENT_CONTINUATION_PHASES,
  HOME_SCHEDULE_MAX_TOOL_ROUNDS,
  clampScheduleMaxToolRounds,
  clampParentMaxIterations,
  clampParentContinuationPhases,
  parseParentContinuationPhasesEnv,
} from "./home-harness-bridge.js";

export {
  HomeAgentSession,
  isHarnessAgentSystemPromptLeak,
} from "./home-agent-session.js";

export {
  runAgentTurn,
  parentAgentEnabled,
  parentToolNamesForSurface,
  parentToolCatalogForSurface,
  TURN_INCOMPLETE_CONTINUE_CUE,
  TURN_INCOMPLETE_ERROR,
} from "./home-agent-turn.js";

export { isTurnContinueIntent } from "./home-intent.js";

export {
  shouldEmitIncompleteCue,
  shouldAttemptAutoContinue,
  nextAutoContinueUsedOnCap,
  parentContinuationPhasesForOrigin,
} from "./long-task-continue.js";

export {
  McpHub,
  MCP_MAX_SERVERS,
  MCP_MAX_TOOLS_PER_SERVER,
  sanitizeMcpServerId,
  mcpCatalogueToolName,
  parseMcpCatalogueToolName,
  assertSafeMcpUrl,
  assertSafeMcpUrlResolved,
  riskFromAnnotations,
  type McpServerRecord,
  type McpToolInfo,
  type McpSession,
  type McpSessionFactory,
} from "./mcp-hub.js";

export {
  DEFAULT_PLAN_HOP_BUDGET,
  HOME_PLAN_FIRST_PREFIX,
  looksLikeComplexHomeTask,
  shouldEnterPlanPath,
  withPlanFirstFraming,
  stripPlanFirstFraming,
  planNeedsWriteConfirm,
  writeAdminPendingKeys,
  writeAdminSettledKeys,
  planEntriesChanged,
  normalizePlanEntries,
  buildSessionPlan,
  confirmSessionPlan,
  reviseSessionPlan,
  shouldAutoAdvancePlan,
  nextPlanHop,
  nextPendingPlanEntry,
  planExecutePreamble,
  planRevisePreamble,
  sessionPlanEventPayload,
  type SessionPlan,
  type SessionPlanEntry,
  type SessionPlanPhase,
} from "./plan-execute.js";

export {
  MediaGenerateStore,
  type MediaGenerateState,
  type MediaGenerateJob,
  type MediaGenerateJobStatus,
} from "./media-generate-store.js";

export { SessionStore, type SessionMeta } from "./sessions.js";

export { ChannelService } from "./channels/service.js";

export {
  CHAT_MEDIA_MAX_BYTES,
  CHAT_MEDIA_MAX_FILES,
  CHAT_MEDIA_UPLOAD_DIR,
  CHAT_MEDIA_EXTRACT_INLINE_CHARS,
  ChatMediaError,
  kindFromMime,
  storeChatMedia,
  normalizeMediaList,
  enrichMediaExtracts,
  appendMediaToUserText,
  type ChatMediaKind,
  type ChatMediaItem,
} from "./chat-media.js";
export {
  DOCUMENT_TEXT_EXTRACTOR_ID,
  extractDocumentText,
  extractSidecarUri,
  isExtractableExtension,
  isAnydocExtension,
  isNativeTextExtension,
  normalizeExtension,
  normalizeGfmMarkdown,
} from "./document-extract.js";
export { promoteKnowledgeFile } from "./promote-knowledge.js";
export { canPromoteKnowledgePath } from "./promote-paths.js";
export {
  EXPORT_FORMATS,
  exportDocument,
  exportDocumentJs,
  isExportEnginePreference,
  isExportFormat,
  parseMarkdownBlocks,
  resolveExportEnginePreference,
  type ExportDocumentResult,
  type ExportEnginePreference,
  type ExportEngineUsed,
} from "./document-export.js";
export {
  getDocumentExportStatus,
  libreOfficeInstallHint,
  probeLibreOffice,
  clearLibreOfficeProbeCache,
  __resetLibreOfficeForTests,
} from "./document-export-lo.js";
export {
  LibreOfficeInstallService,
  getLibreOfficeInstallService,
  __setLibreOfficeInstallHooksForTests,
  __resetLibreOfficeInstallForTests,
  type DocumentExportStatus,
} from "./libreoffice-install.js";
export {
  LIBREOFFICE_WHY_TEXT,
  LIBREOFFICE_CATALOG_VERSION,
  libreOfficeCatalogEntryForHost,
} from "./libreoffice-catalog.js";
export {
  ObscuraInstallService,
  getObscuraInstallService,
  __setObscuraInstallHooksForTests,
  __resetObscuraInstallForTests,
} from "./obscura-install.js";
export {
  OBSCURA_WHY_TEXT,
  OBSCURA_CATALOG_VERSION,
  OBSCURA_CATALOG,
  obscuraCatalogEntryForHost,
} from "./obscura-catalog.js";
export {
  LocalSqlInstallService,
  getLocalSqlInstallService,
  resolveEnvLocalSqlBinary,
  isLocalSqlRuntimeReady,
  __setLocalSqlInstallHooksForTests,
  __resetLocalSqlInstallForTests,
  type LocalSqlInstallStatus,
} from "./localsql-install.js";
export {
  LOCALSQL_WHY_TEXT,
  LOCALSQL_CATALOG_VERSION,
  LOCALSQL_CATALOG,
  localSqlCatalogEntryForHost,
} from "./localsql-catalog.js";
export {
  assertSafeLocalSql,
  LOCALSQL_MAX_RESULT_ROWS,
  LOCALSQL_TIMEOUT_MS,
} from "./localsql-policy.js";
export {
  runSqlLoad,
  runSqlQuery,
  LOCALSQL_REGISTRY_REL,
  __setLocalSqlExecForTests,
} from "./localsql-run.js";
