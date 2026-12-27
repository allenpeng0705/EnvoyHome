// ignore: unused_import
import 'package:intl/intl.dart' as intl;
import 'app_localizations.dart';

// ignore_for_file: type=lint

/// The translations for English (`en`).
class AppLocalizationsEn extends AppLocalizations {
  AppLocalizationsEn([String locale = 'en']) : super(locale);

  @override
  String get appName => 'EnvoyHome';

  @override
  String get appLanguage => 'Language';

  @override
  String get appThemePicker => 'Appearance';

  @override
  String get appThemeSystem => 'System';

  @override
  String get appThemeLight => 'Light';

  @override
  String get appThemeDark => 'Dark';

  @override
  String get pairLede =>
      'Scan the pairing QR from desktop Settings → Pair devices — or paste the pairing link.';

  @override
  String get pairTabLink => 'Link';

  @override
  String get pairTabHost => 'Host:port';

  @override
  String get pairTabSsh => 'SSH';

  @override
  String get pairPasteInstead => 'Or paste a pairing link';

  @override
  String get pairAdvanced => 'Advanced';

  @override
  String get pairAdvancedSubtitle => 'Host:port and SSH hop (power users)';

  @override
  String get pairConnectHost => 'Connect with host';

  @override
  String get pairConnectSsh => 'Connect over SSH';

  @override
  String get pairProgressTitle => 'Connecting to home';

  @override
  String get pairProgressSubtitle => 'Reaching your EnvoyHome desktop…';

  @override
  String pairElapsed(String time) {
    return 'Elapsed $time';
  }

  @override
  String get pairStageInitial => 'Starting';

  @override
  String get pairStageInitialHint =>
      'Preparing a secure connection to your home computer.';

  @override
  String get pairStageConnecting => 'Connecting';

  @override
  String get pairStageConnectingHint =>
      'Trying the local network first, then mesh paths.';

  @override
  String get pairStageHandshaking => 'Handshaking';

  @override
  String get pairStageHandshakingHint =>
      'Verifying the pairing token with the home daemon.';

  @override
  String get pairStageVerifying => 'Almost there';

  @override
  String get pairStageSlowHint =>
      'Still working — first connections can take a minute.';

  @override
  String get pairStageVerySlowHint =>
      'Check that the phone and desktop share a network, or try Advanced host:port.';

  @override
  String get pairStillWorking =>
      'Still working — keep this screen open. A first pair can take a minute or two.';

  @override
  String get pairTroubleHint =>
      'Tips: desktop EnvoyHome is running · same Wi‑Fi / Tailscale · scan a fresh QR from Settings → Pair devices.';

  @override
  String get pairDontClose => 'Don’t close the app while connecting.';

  @override
  String get pairCancel => 'Cancel';

  @override
  String get pairKeepWaiting => 'Keep waiting';

  @override
  String get pairCancelConfirmTitle => 'Cancel connecting?';

  @override
  String get pairCancelConfirmBody =>
      'You can reconnect anytime from the connection banner.';

  @override
  String get pairErrorWrongApp =>
      'That QR is for a different Envoy app. Scan an EnvoyHome pairing code.';

  @override
  String get pairErrorTimeout =>
      'Connection timed out. Check the desktop is online and try again.';

  @override
  String get pairErrorUnreachable =>
      'Home desktop is unreachable on this network.';

  @override
  String get pairErrorExpired =>
      'Pairing code is invalid or expired — mint a fresh QR on the desktop.';

  @override
  String get pairErrorGeneric => 'Could not connect. Try scanning again.';

  @override
  String get pairFooter => 'com.envoymesh.envoyhome · push after pair';

  @override
  String get shellPairNewDevice => 'Pair new device';

  @override
  String get bannerOfflineSaved => 'Not connected to home';

  @override
  String get bannerOfflineUnpaired => 'Pair this phone with your home desktop';

  @override
  String get navReminders => 'Reminders';

  @override
  String get navMore => 'More';

  @override
  String get moreHubHint =>
      'Daily controls first. Advanced household setup stays under Advanced.';

  @override
  String get moreSectionDaily => 'Daily';

  @override
  String get moreSectionAdvanced => 'Advanced';

  @override
  String get moreFilesSubtitle => 'Sandbox files, exports, and knowledge';

  @override
  String get moreHomeChatSubtitle =>
      'Talk to smart-home devices (Home Assistant)';

  @override
  String get moreAdvancedOwnerOnly =>
      'LLM, Connections, Skills, and Workflows need the household Owner device.';

  @override
  String get remindersAskCta => 'Ask to schedule';

  @override
  String get remindersAskTitle => 'Schedule with chat';

  @override
  String get remindersNeedConnect =>
      'Connect to your home to manage jobs, scenes, and schedule history.';

  @override
  String needsYouTitle(int count) {
    return 'Needs you · $count';
  }

  @override
  String get needsYouOpenChat => 'Review';

  @override
  String get pairCloseScanner => 'Close scanner';

  @override
  String get pairScanQr => 'Scan pairing QR';

  @override
  String get pairCameraDenied =>
      'Camera permission is required to scan the pairing QR.';

  @override
  String get pairCameraDeniedForever =>
      'Camera access is blocked. Enable it in system Settings, then try again.';

  @override
  String get pairOpenSettings => 'Open Settings';

  @override
  String get pairScannerHint => 'Point at the desktop pairing QR';

  @override
  String get pairScannerError =>
      'Camera could not start. You can paste the pairing link instead.';

  @override
  String get pairRetryCamera => 'Try again';

  @override
  String get pairUriLabel => 'Pairing URI';

  @override
  String get pairUriHint => 'envoy://pair?…&app=EnvoyHome';

  @override
  String get pairConnect => 'Connect';

  @override
  String get pairDirectHint =>
      'Reach the desktop on this network (LAN / Tailscale). Token is required.';

  @override
  String get pairHostPort => 'Host:port';

  @override
  String get pairHostPortHint => '192.168.1.10:4780';

  @override
  String get pairToken => 'Pairing token';

  @override
  String get pairTokenHelper => 'From desktop Settings → Pair devices';

  @override
  String get pairSshHint =>
      'Tunnel through an SSH hop. The daemon sees loopback — token is optional.';

  @override
  String get pairSshHost => 'SSH host';

  @override
  String get pairSshUser => 'User';

  @override
  String get pairSshUserHint => 'root';

  @override
  String get pairSshPort => 'Port';

  @override
  String get pairSshPassword => 'SSH password';

  @override
  String get pairDaemon => 'Daemon on far side';

  @override
  String get pairDaemonHint => '127.0.0.1:4780';

  @override
  String get pairTokenOptional => 'Token (optional)';

  @override
  String get shellOnline => 'online';

  @override
  String get shellDegraded => 'degraded';

  @override
  String get shellOffline => 'offline';

  @override
  String get shellConnect => 'Connect';

  @override
  String get shellReconnect => 'Reconnect';

  @override
  String get shellDisconnect => 'Disconnect';

  @override
  String get shellForgetPairing => 'Forget pairing';

  @override
  String get connectGuideTitle => 'Connect to your home';

  @override
  String get connectGuideHint =>
      'On the desktop, open Settings → Pair devices and scan the QR — or paste the pairing link / host details.';

  @override
  String get connectGuideReconnectHint =>
      'This phone is already paired. Reconnect to the home desktop, or pair again if you moved homes.';

  @override
  String get shellProfilePending =>
      'Profile will be chosen from this device’s pairing.';

  @override
  String shellProfileOne(String id) {
    return 'Profile · $id';
  }

  @override
  String get shellProfile => 'Profile';

  @override
  String shellMeshHint(String mesh) {
    return 'mesh $mesh · pull tabs to refresh';
  }

  @override
  String get shellCreateProfile => 'Create';

  @override
  String get shellProfileDisplayName => 'Display name';

  @override
  String get shellProfileIdOptional => 'Account id (optional)';

  @override
  String get shellCancel => 'Cancel';

  @override
  String get shellCreate => 'Create';

  @override
  String get shellProfileCreated => 'Profile created';

  @override
  String shellProfileCreateFailed(String error) {
    return 'Create failed: $error';
  }

  @override
  String get navChat => 'Chats';

  @override
  String get navHomeChat => 'Home';

  @override
  String get navSchedulesChat => 'Schedules';

  @override
  String get navSettings => 'Settings';

  @override
  String get navLlm => 'LLM';

  @override
  String get navConnections => 'Connections';

  @override
  String get navSkills => 'Skills';

  @override
  String get navSystem => 'System';

  @override
  String get navProfiles => 'Profiles';

  @override
  String get navApprovals => 'Approvals';

  @override
  String get navModels => 'Models';

  @override
  String get navArtifacts => 'Artifacts';

  @override
  String get settingsHubHint =>
      'Configure the home daemon from your phone. Household Owner devices can manage profiles, workspace, and pairing.';

  @override
  String get settingsProfilesSubtitle =>
      'Owner, workspace folders, tool policy';

  @override
  String get settingsLlmSubtitle => 'Models, Local, Routing, Memory';

  @override
  String get settingsConnectionsSubtitle =>
      'Pairing, Home Assistant, MQTT, Channels, Web search';

  @override
  String get settingsSkillsSubtitle => 'Install and manage skill packs';

  @override
  String get settingsWorkflowsSubtitle =>
      'DAG workflows — draft, validate, run';

  @override
  String get settingsSystemSubtitle => 'Profiles, Shared files, Health, Grants';

  @override
  String get settingsNeedConnect =>
      'Connect to your home to configure Profiles, LLM, Connections, Skills, and System.';

  @override
  String get profilesIntro =>
      'Each person has a profile. The household Owner configures workspace folders and can transfer ownership.';

  @override
  String get profilesMemberHint =>
      'This device is not the household Owner — workspace is read-only here.';

  @override
  String get profilesRefresh => 'Refresh';

  @override
  String get profilesAddTitle => 'Add profile';

  @override
  String get profilesOwnerBadge => 'Owner';

  @override
  String get profilesActiveBadge => 'Active';

  @override
  String get profilesWorkspaceTitle => 'Workspace folders';

  @override
  String get profilesWorkspaceHint =>
      'Add host folders on the home machine (up to 16). The agent reaches them via workspace/<id>/… paths.';

  @override
  String get profilesWorkspacePath => 'Host path';

  @override
  String get profilesWorkspaceBrowse => 'Browse folders';

  @override
  String get profilesWorkspaceBrowseHint => 'Tap to browse the home machine';

  @override
  String get profilesWorkspaceUnset => 'Not set (sandbox only)';

  @override
  String get profilesWorkspaceSet => 'Configured';

  @override
  String get profilesWorkspaceWholeMachine => 'Whole machine';

  @override
  String get profilesWorkspaceRo => 'Read only';

  @override
  String get profilesWorkspaceRw => 'Read & write';

  @override
  String get profilesWorkspaceUseRoot => 'Add computer root';

  @override
  String get profilesWorkspaceClear => 'Clear all';

  @override
  String get profilesWorkspaceRemove => 'Remove';

  @override
  String get profilesWorkspaceApply => 'Add';

  @override
  String get profilesWorkspaceEdit => 'Add folder';

  @override
  String get profilesWorkspaceRootTitle => 'Allow whole-computer access?';

  @override
  String get profilesWorkspaceRootBody =>
      'This lets the agent read (and write, if selected) files under the computer root via workspace/… — including from this phone.';

  @override
  String get profilesWorkspaceRootOk => 'Allow';

  @override
  String get profilesWorkspaceMemberNote =>
      'Only the household Owner can change workspace folders.';

  @override
  String get profilesWorkspaceCrossTitle =>
      'Add workspace folder for another profile?';

  @override
  String profilesWorkspaceCrossBody(String name) {
    return 'This adds a host folder for $name. Continue only if you intend to configure their workspace.';
  }

  @override
  String get profilesWorkspaceDenied => 'Not visible on this device';

  @override
  String get profilesWorkspaceInactive =>
      'Configured but inactive (filesystem-root only applies to Owner)';

  @override
  String get profilesRename => 'Rename';

  @override
  String get profilesRenameTitle => 'Rename profile';

  @override
  String get profilesRenameSave => 'Save';

  @override
  String get profilesTimeZoneUnset =>
      'Time zone: not set (schedules use host default)';

  @override
  String profilesTimeZoneValue(String tz) {
    return 'Time zone: $tz';
  }

  @override
  String get profilesTimeZoneEdit => 'Time zone';

  @override
  String get profilesTimeZoneTitle => 'Account time zone';

  @override
  String get profilesTimeZoneHint => 'IANA name, e.g. Asia/Shanghai';

  @override
  String get profilesTimeZoneSave => 'Save';

  @override
  String profilesTimeZoneDone(String tz) {
    return 'Time zone set to $tz';
  }

  @override
  String get profilesShareLocationTitle => 'Share location with Home';

  @override
  String get profilesShareLocationSubtitle =>
      'Attach approximate GPS to chat turns for schedule/context. Permission is requested once here; never on every send. Ephemeral only — not saved to memory.';

  @override
  String get profilesShareLocationDenied =>
      'Location permission was not granted. Sharing stays off.';

  @override
  String get profilesShareLocationOn => 'Location sharing on for this device';

  @override
  String get profilesDelete => 'Delete';

  @override
  String get profilesDeleteTitle => 'Delete profile?';

  @override
  String profilesDeleteBody(String name) {
    return 'Delete $name? Their sandbox and workspace config are removed. This cannot be undone.';
  }

  @override
  String get profilesDeleteConfirm => 'Delete';

  @override
  String profilesDeleteDone(String name) {
    return 'Deleted $name';
  }

  @override
  String get profilesDeleteOwnerBlocked =>
      'Cannot delete the household Owner. Transfer ownership first.';

  @override
  String get profilesTransferTitle => 'Transfer household Owner?';

  @override
  String profilesTransferBody(String name) {
    return 'Make $name the household Owner. They will control pairing, bindings, and household Settings.';
  }

  @override
  String get profilesTransferConfirm => 'Transfer';

  @override
  String profilesTransferDone(String name) {
    return 'Owner is now $name';
  }

  @override
  String profilesTransferFailed(String error) {
    return 'Transfer failed: $error';
  }

  @override
  String profilesTransferTo(String name) {
    return 'Transfer to $name';
  }

  @override
  String get profilesToolPolicy => 'Tool policy';

  @override
  String get profilesToolPolicyStandard => 'Standard';

  @override
  String get profilesToolPolicyRestricted => 'Restricted';

  @override
  String get connMintPairing => 'Mint pairing code';

  @override
  String get connMintOk => 'Pairing code minted';

  @override
  String get connMintUriHint => 'Scan or paste this URI on the new device.';

  @override
  String get connPairingOwnerOnly =>
      'Mint / revoke pairing requires the household Owner device.';

  @override
  String get connRevokeDevice => 'Revoke';

  @override
  String get connForgetDevice => 'Forget';

  @override
  String connRevokeConfirm(String id) {
    return 'Revoke device $id? It will need to pair again.';
  }

  @override
  String connForgetConfirm(String id) {
    return 'Forget device $id? The pairing record is removed permanently.';
  }

  @override
  String get connOwnerWriteOnly =>
      'Only the household Owner device can change this setting.';

  @override
  String get connAccountsHint => 'Household profiles';

  @override
  String get homeChatSessionTitle => 'Phone home chat';

  @override
  String get homeChatEmptyTitle => 'Talk to your home';

  @override
  String get homeChatEmptyHint =>
      'Smart-home tools stay available here. Approvals still gate actuations.';

  @override
  String get homeChatHint => 'Ask about lights, locks, climate…';

  @override
  String get schedulesChatSessionTitle => 'Schedules';

  @override
  String get schedulesChatEmptyTitle => 'Reminders';

  @override
  String get schedulesChatEmptyHint =>
      'This chat stays on reminders. Confirm a time before it arms.';

  @override
  String get schedulesChatHint => 'Remind me…';

  @override
  String get chatAttach => 'Attach';

  @override
  String chatAttachTooMany(int n) {
    return 'At most $n files';
  }

  @override
  String chatAttachTooLarge(String name, String mb) {
    return '$name exceeds $mb MB';
  }

  @override
  String chatAttachAdded(int n) {
    return 'Attached $n file(s)';
  }

  @override
  String get chatAttachedOnly => '(attachment)';

  @override
  String get chatVoiceStart => 'Dictate';

  @override
  String get chatVoiceStop => 'Stop dictation';

  @override
  String get chatVoiceUnsupported =>
      'Speech recognition is not available on this device.';

  @override
  String get llmTabModels => 'Models';

  @override
  String get llmTabLocal => 'Local';

  @override
  String get llmTabRouting => 'Routing';

  @override
  String get llmTabMemory => 'Memory';

  @override
  String get llmHfSearchHint => 'Search Hugging Face…';

  @override
  String get llmSearch => 'Search';

  @override
  String get llmCancelDownload => 'Cancel';

  @override
  String get llmResumeDownload => 'Resume';

  @override
  String llmGgufFiles(String repo) {
    return 'GGUF in $repo';
  }

  @override
  String get llmRoutingHint =>
      'Where chat may run. Same setting on desktop — changes apply to every device.';

  @override
  String get llmFilterAny => 'Smart Routing';

  @override
  String get llmFilterAnyHint =>
      'Cloud and local are both eligible. Auto-switch picks when enabled.';

  @override
  String get llmFilterCloud => 'Cloud only';

  @override
  String get llmFilterCloudHint =>
      'Only cloud providers. Local engines stay available for later.';

  @override
  String get llmFilterLocal => 'Local only';

  @override
  String get llmFilterLocalHint =>
      'Every profile uses the home local model. Applies household-wide.';

  @override
  String get llmAutoSwitch => 'Auto model switch';

  @override
  String get llmAutoSwitchHint =>
      'When Smart Routing is on, pick a model per task (quality then cost).';

  @override
  String get llmSoftFallback => 'If local is down, use cloud';

  @override
  String get llmSoftFallbackHint =>
      'Under Local only: one soft-fallback to the cloud default when local is unavailable or fails. Privacy Mode never falls back.';

  @override
  String get llmSoftFallbackOwnerOnly =>
      'Only the household Owner can change soft-fallback.';

  @override
  String get llmLocalDownloadHint =>
      'Download GGUF files onto the home machine for llama.cpp. Strata packs are set up on desktop, then appear under Models.';

  @override
  String get privacyModeTitle => 'Privacy Mode';

  @override
  String get privacyModeHint =>
      'Forces local inference and blocks cloud tools. Owner-scope.';

  @override
  String get privacyModeEnabled => 'Enable Privacy Mode';

  @override
  String get privacyModeBlockEgress =>
      'Also block smart-home actuation & event-source notify';

  @override
  String get privacyModeOwnerOnly =>
      'Privacy Mode is Owner-only on this device.';

  @override
  String get llmCompactNow => 'Compact memory now';

  @override
  String get llmFlushEnabled => 'Flush standing notes';

  @override
  String get llmReviewEnabled => 'Review before learn write';

  @override
  String get llmInjectMode => 'Inject budget mode';

  @override
  String get llmInjectAuto => 'Auto';

  @override
  String get llmInjectBaseline => 'Baseline';

  @override
  String get llmInjectCustom => 'Custom';

  @override
  String get llmPendingLearns => 'Pending learns';

  @override
  String get llmNoPendingLearns => 'No pending learns.';

  @override
  String get connTabPairing => 'Pairing';

  @override
  String get connTabHa => 'Home Assistant';

  @override
  String get connTabMqtt => 'MQTT';

  @override
  String get connTabChannels => 'Channels';

  @override
  String get connTabWebSearch => 'Web search';

  @override
  String get connTabMcp => 'MCP';

  @override
  String get connTabBrowser => 'Browser';

  @override
  String get mcpLede =>
      'Add any MCP server you choose. Test connection before enable. Stdio commands run as the daemon host user. Approvals still gate tool calls.';

  @override
  String get mcpTest => 'Test';

  @override
  String get mcpAddServer => 'Add server';

  @override
  String get mcpSave => 'Save';

  @override
  String get mcpReady => 'Ready';

  @override
  String get mcpNotTested => 'Not tested';

  @override
  String mcpServerSubtitle(String transport, String status, int count) {
    return '$transport · $status · $count tools';
  }

  @override
  String mcpTestOk(int count) {
    return 'OK — $count tool(s). Enable when ready.';
  }

  @override
  String mcpTestFailed(String error) {
    return 'Failed: $error';
  }

  @override
  String get mcpUnknownError => 'unknown';

  @override
  String get connDeviceRevoked => 'revoked';

  @override
  String connDeviceSubtitle(String id, String accounts, String revokedSuffix) {
    return '$id · $accounts$revokedSuffix';
  }

  @override
  String get mcpLabel => 'Label';

  @override
  String get mcpCommand => 'Command';

  @override
  String get mcpArgs => 'Args (space-separated, optional)';

  @override
  String get mcpUrl => 'URL';

  @override
  String get mcpAuthToken => 'Auth token (optional)';

  @override
  String get mcpEnv => 'Env (KEY=value per line, optional)';

  @override
  String get browserControlLede =>
      'Control a managed browser on the home computer (managed engine: Oasis), or attach personal Chrome / remote CDP. Off by default.';

  @override
  String get browserControlDaemonHostNote =>
      'Browser sessions run on the home computer. Settings here sync with desktop Connections → Browser.';

  @override
  String get browserControlEnabled => 'Enable browser tool';

  @override
  String get browserControlUnattended => 'Allow managed profile for schedules';

  @override
  String get browserControlReady => 'Ready';

  @override
  String get browserControlNotReady => 'Not ready';

  @override
  String get browserControlSave => 'Save';

  @override
  String get browserControlSaved => 'Browser settings saved.';

  @override
  String get browserControlSaveFailed => 'Could not save browser settings.';

  @override
  String get browserControlDefaultProfile => 'Default profile';

  @override
  String get browserControlProfileManaged => 'Managed (isolated)';

  @override
  String get browserControlProfilePersonal => 'Personal Chrome';

  @override
  String get browserControlProfileRemote => 'Remote CDP';

  @override
  String get browserControlElevatedWarn =>
      'Personal/remote can act as you on logged-in sites. Owner only; never schedules.';

  @override
  String get browserControlAcknowledge => 'I understand elevated browser risk';

  @override
  String get browserControlPersonalEnabled => 'Enable personal Chrome';

  @override
  String get browserControlPersonalCdp => 'Personal CDP (loopback)';

  @override
  String get browserControlPersonalReady => 'Personal CDP up';

  @override
  String get browserControlPersonalNotReady => 'Personal CDP down';

  @override
  String get browserControlRemoteEnabled => 'Enable remote CDP';

  @override
  String get browserControlRemoteCdp => 'Remote CDP URL';

  @override
  String get browserControlRemoteToken => 'Remote CDP token';

  @override
  String get browserControlTokenSet => 'set';

  @override
  String get browserControlTokenPlaceholder => 'Leave blank to keep';

  @override
  String get browserControlRemoteReady => 'Remote CDP up';

  @override
  String get browserControlRemoteNotReady => 'Remote CDP down';

  @override
  String get browserControlOwnerOnly =>
      'Only the household Owner device can change browser control settings.';

  @override
  String get browserControlAcknowledged =>
      'Elevated risk acknowledged. Disable personal/remote to stop using them.';

  @override
  String get webSearchLede =>
      'Search the public web from chat. Default: DuckDuckGo, then Bing/Google/Baidu in the browser if needed (no API key). Brave and Tavily need an Owner API key.';

  @override
  String get webSearchEnabled => 'Enable web_search';

  @override
  String get webSearchProvider => 'Provider';

  @override
  String get webSearchProviderBrowser => 'Browser (Bing / Google / Baidu)';

  @override
  String get webSearchBrowserPrimaryHint =>
      'Searches Bing/Google/Baidu directly in the daemon host headless engine (Oasis). Attended chats ask once before each search.';

  @override
  String get webSearchDaemonHostNote =>
      'Engines and dig run on the home computer that hosts EnvoyHome. This phone only views and (Owner) edits the shared settings.';

  @override
  String get webSearchEffectiveUnresolved => 'not ready yet';

  @override
  String get webSearchApiKey => 'API key';

  @override
  String get webSearchApiKeyHint => 'Leave blank to keep the current key';

  @override
  String get webSearchReady => 'Ready';

  @override
  String get webSearchNotReady => 'Not ready';

  @override
  String get webSearchSave => 'Save';

  @override
  String get webSearchSaved => 'Web search settings saved.';

  @override
  String get webSearchSaveFailed => 'Could not save web search settings.';

  @override
  String get webSearchOwnerOnly =>
      'Only the Household Owner device can change web search.';

  @override
  String get webSearchBrowserFallback =>
      'Browser fallback (Bing/Google/Baidu when API/DDG fails or is unset)';

  @override
  String get webSearchBrowserFallbackHint =>
      'On by default for zero-config search. Attended chats ask before the browser leg. SERP pages may CAPTCHA or block.';

  @override
  String get webSearchResearchEnabled =>
      'Web research (search then dig top pages)';

  @override
  String get webSearchResearchHint =>
      'Off by default. Enables web_research: dig into top results and return an organized brief plus links.';

  @override
  String get webSearchDigDepth => 'Dig depth (1–10 pages)';

  @override
  String get webSearchExtractBackend => 'Page extract backend';

  @override
  String get webSearchExtractBackendAuto =>
      'Auto (Oasis if ready, else HTTP fetch)';

  @override
  String get webSearchExtractBackendFetch => 'HTTP fetch';

  @override
  String get webSearchExtractBackendHint =>
      'Auto prefers Oasis when installed on the daemon host, otherwise plain HTTP fetch.';

  @override
  String get webSearchEffectiveExtract => 'Effective dig backend now';

  @override
  String get webSearchNotReadyOwnerHint =>
      'Oasis is not ready on the daemon host. Check the daemon logs or reinstall the desktop app, or turn off browser fallback to use DuckDuckGo only.';

  @override
  String get webSearchNotReadyMemberHint =>
      'Ask the household owner to fix Web search on the EnvoyHome host (Connections on an owner device).';

  @override
  String get webSearchSerpBrowserEngine => 'Browser SERP engine';

  @override
  String get webSearchSerpBrowserEngineAuto => 'Auto (Oasis)';

  @override
  String get webSearchSerpBrowserEngineHint =>
      'Oasis fetches Bing/Google/Baidu fixed search pages.';

  @override
  String get webSearchEffectiveSerp => 'Effective SERP engine now';

  @override
  String get browserControlManagedEngine => 'Managed browser engine';

  @override
  String get browserControlManagedEngineAuto => 'Auto (Oasis)';

  @override
  String get browserControlManagedEngineHint =>
      'Managed browser uses Oasis. Personal/remote always use real Chrome CDP.';

  @override
  String get browserControlEffectiveManaged => 'Effective managed engine now';

  @override
  String get webSearchEngines =>
      'Search engines (order: Bing → Google → Baidu)';

  @override
  String get webSearchEnginesHint =>
      'When browser fallback runs, try checked engines in this order until one returns results.';

  @override
  String get webSearchEnginesRequired =>
      'Pick at least one of Bing, Google, or Baidu for browser fallback.';

  @override
  String get webSearchEngineBing => 'Bing';

  @override
  String get webSearchEngineGoogle => 'Google';

  @override
  String get webSearchEngineBaidu => 'Baidu';

  @override
  String get webSearchBrowserReady => 'Oasis ready on daemon host';

  @override
  String get webSearchBrowserMissing => 'Oasis not installed on daemon host';

  @override
  String get webSearchInstallHintNote =>
      'Oasis is part of the daemon. No separate download is needed; check that the daemon started with --experimental-vm-modules.';

  @override
  String get webSearchCopyHint => 'Copy install command';

  @override
  String get webSearchUnattendedBrowser =>
      'Allow browser fallback for schedules';

  @override
  String get connPairingHint =>
      'Household Owner devices can mint and revoke pairing here. Members see status only.';

  @override
  String get connNoDevices => 'No paired devices listed.';

  @override
  String get connEnabled => 'Enabled';

  @override
  String get connDisabled => 'Disabled';

  @override
  String get connReady => 'Ready';

  @override
  String get connHealthy => 'Healthy';

  @override
  String get connUnhealthy => 'Unhealthy';

  @override
  String get connHaUrl => 'HA base URL';

  @override
  String get connHaToken => 'Access token';

  @override
  String get connMqttUrl => 'Broker URL';

  @override
  String get connMqttPassword => 'Password';

  @override
  String get connSaveEnable => 'Save & enable';

  @override
  String get connBindTitle => 'Object bindings';

  @override
  String connBoundTo(String id) {
    return 'Bound to $id';
  }

  @override
  String get connUnbound => 'Unbound';

  @override
  String get connChannelsHint =>
      'Paste a bot token and enable. Prefer desktop for first-time setup.';

  @override
  String get connBotToken => 'Bot token';

  @override
  String get connDisable => 'Disable';

  @override
  String get connSenderBinds => 'Sender → profile';

  @override
  String get connSenderBindsHint =>
      'Link an IM sender id to the active profile.';

  @override
  String get connBindChannel => 'Channel';

  @override
  String get connChannelAccount => 'Channel account';

  @override
  String get connSenderId => 'Sender id';

  @override
  String get connBindSender => 'Bind sender';

  @override
  String get skillsTabSkills => 'Skills';

  @override
  String get skillsVerify => 'Verify';

  @override
  String get skillsVerified => 'Skill verified';

  @override
  String get skillsTabWorkflows => 'Workflows';

  @override
  String get skillsTabSchedules => 'Schedules';

  @override
  String get skillsTabScenes => 'Scenes';

  @override
  String get schedulesTabJobs => 'Jobs';

  @override
  String get scenesHint =>
      'When → do household automations (household rules). Presence templates need Privacy Mode.';

  @override
  String get scenesWhenPresence => 'Presence (no cron — sensor trigger)';

  @override
  String get scenesNone => 'No scenes yet.';

  @override
  String get scenesAddMorning => 'Add Good morning';

  @override
  String get scenesPrivacyRequired =>
      'Enable Privacy Mode (LLM → Routing) before presence scenes.';

  @override
  String get skillsBundledTitle => 'Shipped with your home';

  @override
  String get skillsBundledHint =>
      'Read-only packs on the home daemon. Install then Verify before enable.';

  @override
  String get skillsBundledSample => 'Household sample';

  @override
  String get skillsBundledHarness => 'Harness pack';

  @override
  String get skillsBundledEmpty =>
      'No bundled packs on this home (update the desktop app or daemon).';

  @override
  String get skillsBundledUnavailable =>
      'Could not load bundled packs (owner access required, or update the home daemon). URL and ClawHub below still work.';

  @override
  String get skillsInstallNeedsVerify =>
      'Skill installed — tap Verify in the list below before it can run.';

  @override
  String get skillsInstallUrl => 'Install from URL';

  @override
  String get skillsInstall => 'Install';

  @override
  String get skillsClawHubSearch => 'ClawHub search';

  @override
  String get schedWhenHint => 'When (natural language)';

  @override
  String get schedMessageHint => 'Reminder message';

  @override
  String get schedPropose => 'Propose';

  @override
  String get schedConfirm => 'Confirm';

  @override
  String get scheduleCardTitle => 'Set this reminder?';

  @override
  String get scheduleCardConfirm => 'Confirm';

  @override
  String get scheduleCardCancel => 'Cancel';

  @override
  String get scheduleCardConfirmedToast => 'Reminder set.';

  @override
  String get scheduleCardCanceledToast => 'Reminder canceled.';

  @override
  String get scheduleCardFailed => 'Could not update that reminder.';

  @override
  String get schedKindNotify => 'Notify';

  @override
  String get schedKindWorkflow => 'Workflow';

  @override
  String get schedKindTool => 'Tool';

  @override
  String get schedWorkflowId => 'Workflow id';

  @override
  String get schedToolName => 'Tool name';

  @override
  String get schedKindAgent => 'Agent';

  @override
  String get schedAgentPrompt => 'Agent prompt';

  @override
  String get schedTabRepeating => 'Repeating';

  @override
  String get schedTabOnce => 'Once';

  @override
  String get schedTabHistory => 'History';

  @override
  String get schedNoneRepeating =>
      'No repeating schedules yet. Try “every Monday at 9am”.';

  @override
  String get schedNoneOnce => 'No one-time reminders. Try “tomorrow at 8am”.';

  @override
  String get schedNoReceipts => 'No runs yet.';

  @override
  String get schedHistoryNotSet => 'Not set';

  @override
  String get schedHistoryRuns => 'Runs';

  @override
  String get schedNoDismissed => 'No canceled proposals.';

  @override
  String get schedDismissedCanceled => 'Canceled';

  @override
  String get schedDismissedExpired => 'Expired';

  @override
  String get schedNext => 'Next';

  @override
  String get schedKindRepeating => 'Repeats';

  @override
  String get schedKindOnce => 'Once';

  @override
  String get schedKindDaily => 'Daily';

  @override
  String get schedKindWeekdays => 'Weekdays';

  @override
  String get schedKindWeekly => 'Weekly';

  @override
  String get schedKindMonthly => 'Monthly';

  @override
  String get schedKindYearly => 'Yearly';

  @override
  String get schedKindEvery => 'Every';

  @override
  String schedDayOfMonth(String d) {
    return 'day $d';
  }

  @override
  String get wfEditorTitle => 'Workflow';

  @override
  String get wfEnable => 'Enable';

  @override
  String get wfDisable => 'Disable';

  @override
  String get wfTools => 'Insert tool';

  @override
  String get wfId => 'Workflow id';

  @override
  String get wfAiPrompt => 'Describe the workflow';

  @override
  String get wfAiPromptHint => 'e.g. turn off lights at 11pm if nobody home';

  @override
  String get wfAiDraft => 'Draft with AI';

  @override
  String get wfDiagramNodes => 'Nodes (phone diagram)';

  @override
  String get wfNoNodes => 'No nodes yet — draft or paste YAML.';

  @override
  String get wfYaml => 'YAML';

  @override
  String get wfSave => 'Validate & save';

  @override
  String get wfRun => 'Test run';

  @override
  String get wfDrafted => 'Draft applied';

  @override
  String get wfSaved => 'Saved';

  @override
  String get wfRan => 'Run started';

  @override
  String get sysTabFiles => 'Files';

  @override
  String get sysTabHealth => 'Health';

  @override
  String get sysTabGrants => 'Grants';

  @override
  String get sysTabMachine => 'This machine';

  @override
  String get sysMachineHint =>
      'Daemon listen status from home.health. OS service install/restart is loopback-only on the home desktop — not available over mesh.';

  @override
  String get sysMachineDaemonOk => 'Daemon reachable';

  @override
  String get sysMachineDaemonBad => 'Daemon health failed';

  @override
  String get sysMachineWsPort => 'WebSocket port';

  @override
  String get sysMachineHttpPort => 'HTTP hatch port';

  @override
  String get sysMachinePublicUrl => 'Public base URL';

  @override
  String get sysMachinePublicUrlEmpty => 'Not set';

  @override
  String get sysMachineUptime => 'Uptime';

  @override
  String get sysMachineConnections => 'Clients / active turns';

  @override
  String get sysMachineMesh => 'Mesh';

  @override
  String get sysMachineOsServiceNote =>
      'Install or restart the OS service from desktop Settings → System → This machine (loopback-owner).';

  @override
  String get sysMachineRefresh => 'Refresh';

  @override
  String get sysTestPush => 'Send test push';

  @override
  String get sysTestPushSent => 'Test push requested';

  @override
  String get wfModeYaml => 'YAML';

  @override
  String get wfModeDiagram => 'Diagram';

  @override
  String get wfDiagramEmpty => 'No steps yet — draft or edit YAML.';

  @override
  String get wfDiagramEdge => '↓';

  @override
  String get sysDoctorFix => 'Fix';

  @override
  String get sysDoctorFixAll => 'Fix all';

  @override
  String sysDoctorFixed(String ids) {
    return 'Fixed: $ids';
  }

  @override
  String get sysNoIssues => 'No doctor issues.';

  @override
  String get sysNoGrants => 'No grants.';

  @override
  String get chatNeedAccount => 'Set an account above before chatting.';

  @override
  String get chatEmptyMessage => 'Empty message.';

  @override
  String get chatSessionTitle => 'Phone chat';

  @override
  String get chatEmptyTitle => 'Message your home agent';

  @override
  String get chatEmptyHint =>
      'Turns run on the home daemon. When the agent needs permission, Allow/Deny appears here.';

  @override
  String get chatHint => 'Message…';

  @override
  String get chatThought => 'Thinking';

  @override
  String get chatNew => 'New chat';

  @override
  String get chatNewNamePrompt => 'Chat name';

  @override
  String get chatNewNamePlaceholder => 'e.g. Weekend plans';

  @override
  String get chatNewNameHint =>
      'Name it now, or start without a name and we’ll use the first message.';

  @override
  String get chatNewSkip => 'Start without name';

  @override
  String get chatNewCreate => 'Create';

  @override
  String get chatNewNeedName => 'Enter a name, or choose Start without name.';

  @override
  String get chatNewStart => 'Start chat';

  @override
  String get chatOpenArtifact => 'Open full reply';

  @override
  String get chatPromoteKnowledge => 'Add to Knowledge';

  @override
  String chatPromotedKnowledge(String path) {
    return 'Saved to $path';
  }

  @override
  String get chatPromoteFailed => 'Could not add to Knowledge.';

  @override
  String get chatRecents => 'Recents';

  @override
  String get chatRecentsEmpty => 'No earlier chats.';

  @override
  String get chatSessionsEmpty => 'No chats yet. Start a new one.';

  @override
  String get chatUntitled => 'Untitled chat';

  @override
  String get chatRenameAction => 'Rename';

  @override
  String get chatRenamePrompt => 'Chat name';

  @override
  String get chatRenameDone => 'Chat renamed.';

  @override
  String get chatRenameEmpty => 'Name can\'t be empty.';

  @override
  String get chatRenameNeedSession => 'Send a message first, then rename.';

  @override
  String get chatBusyTurn =>
      'Wait for the current reply to finish (or cancel it).';

  @override
  String get chatSaveWorkflowTurn => 'Save last turn as workflow';

  @override
  String get chatSaveWorkflowTurnNone =>
      'No finished turn to save — run a chat turn with tools first.';

  @override
  String get chatSaveWorkflowTurnConfirmTitle => 'Save as workflow?';

  @override
  String get chatSaveWorkflowTurnConfirmBody =>
      'Creates a disabled workflow from the last turn\'s tool steps. Review and enable it under Workflows.';

  @override
  String get chatSaveWorkflowSuggestKeyword =>
      'Add a spoken keyword phrase (workflow stays disabled until you turn it on)';

  @override
  String chatSaveWorkflowTurnDone(String id) {
    return 'Workflow saved (disabled): $id';
  }

  @override
  String chatWorkflowAutoSaved(String id) {
    return 'Workflow auto-saved (disabled): $id';
  }

  @override
  String get chatOpenWorkflow => 'Open';

  @override
  String get chatEmptyAction => 'Empty chat';

  @override
  String get chatEmptyConfirmTitle => 'Empty this chat?';

  @override
  String get chatEmptyConfirmBody =>
      'All messages in this thread will be removed. The chat itself stays.';

  @override
  String get chatTrashMenu => 'Chat actions';

  @override
  String get chatArchiveAction => 'Archive chat';

  @override
  String get chatUnarchiveAction => 'Restore to Chats';

  @override
  String get chatUnarchiveDone => 'Chat restored.';

  @override
  String get chatArchivedOpen => 'Archived';

  @override
  String get chatTabActive => 'Chats';

  @override
  String get chatTabArchived => 'Archived';

  @override
  String get homeFolderTitle => 'Choose folder';

  @override
  String get homeFolderSelect => 'Select';

  @override
  String get homeFolderDrives => 'Drives';

  @override
  String get homeFolderComputer => 'Computer';

  @override
  String get homeFolderHome => 'Home';

  @override
  String get homeFolderParent => 'Parent folder';

  @override
  String get homeFolderNoSubfolders => 'No subfolders';

  @override
  String get chatArchivedTitle => 'Archived chats';

  @override
  String get chatArchivedBack => 'Back to chats';

  @override
  String get chatArchivedEmpty => 'No archived chats.';

  @override
  String get chatRemoveAction => 'Delete chat';

  @override
  String get chatArchiveConfirmTitle => 'Archive this chat?';

  @override
  String get chatArchiveConfirmBody =>
      'It leaves the Chats list but stays on disk. Open Archived to restore or delete. Archive does not erase messages.';

  @override
  String get chatRemoveConfirmTitle => 'Delete this chat?';

  @override
  String get chatRemoveConfirmBody =>
      'Permanently delete this chat and all its messages. This cannot be undone.';

  @override
  String get chatRemoveDone => 'Chat deleted.';

  @override
  String get chatNoSession => 'No active chat session yet.';

  @override
  String get chatDeleteFailed => 'Could not delete that message on the server.';

  @override
  String get chatDeleteMessage => 'Delete message';

  @override
  String get chatCopyMessage => 'Copy message';

  @override
  String get chatCopied => 'Copied';

  @override
  String get chatCancel => 'Cancel';

  @override
  String chatSubscribeFailed(String error) {
    return 'subscribe failed: $error';
  }

  @override
  String get chatGroundingRuntimeMissingHint =>
      'Install Oasis on the EnvoyHome host (Connections → Web search).';

  @override
  String get chatGroundingOpenWebSearch => 'Open Web search settings';

  @override
  String get chatGroundingNone =>
      'Source: model knowledge (no web search this turn)';

  @override
  String chatGroundingSearchHits(String meta, int count) {
    return 'Web search$meta: $count result(s)';
  }

  @override
  String chatGroundingSearchEmpty(String meta, String code) {
    return 'Web search$meta: no results$code';
  }

  @override
  String chatGroundingResearchHits(String meta, int count) {
    return 'Web research$meta: $count link(s)';
  }

  @override
  String chatGroundingResearchEmpty(String meta) {
    return 'Web research$meta: no links';
  }

  @override
  String get chatGroundingExtractOk => 'Page extract: success';

  @override
  String get chatGroundingExtractEmpty => 'Page extract: empty or failed';

  @override
  String chatUsingModel(String name) {
    return 'Using $name';
  }

  @override
  String chatUsingFallback(String name) {
    return 'Using $name (cloud fallback)';
  }

  @override
  String chatStatus(String status) {
    return 'status: $status';
  }

  @override
  String chatError(String error) {
    return 'error: $error';
  }

  @override
  String get approvalsTitle => 'Approvals';

  @override
  String get approvalsHint =>
      'Tool and actuation requests waiting for a decision.';

  @override
  String get approvalsNeedAccount => 'Set an account to load approvals.';

  @override
  String get approvalsEmptyTitle => 'Inbox clear';

  @override
  String get approvalsEmptyHint => 'Nothing pending right now.';

  @override
  String get approvalsActuation => 'Actuation';

  @override
  String get approvalsAllow => 'Allow';

  @override
  String get approvalsDeny => 'Deny';

  @override
  String get approvalsAllowed => 'Allowed';

  @override
  String get approvalsDenied => 'Denied';

  @override
  String approvalsFailed(String error) {
    return 'Failed: $error';
  }

  @override
  String get approvalsExecTitle => 'Shell command (sandbox)';

  @override
  String get approvalsHttpFetchTitle => 'Fetch web page (HTTPS)';

  @override
  String get approvalsSandboxWriteTitle => 'Change sandbox file';

  @override
  String approvalsDigestOnly(String digest) {
    return 'No plain-language summary — fingerprint $digest. Deny if you do not recognize this action.';
  }

  @override
  String approvalsExecDigestOnly(String digest) {
    return 'The model asked to run a shell command but did not show the command text (fingerprint $digest). Deny unless you expected this — web search should use web_search, not exec.';
  }

  @override
  String get modelsTitle => 'Models';

  @override
  String get modelsOwnerHint =>
      'Providers and local engines live on the home machine. Changes sync with desktop automatically.';

  @override
  String get modelsReadonlyHint =>
      'You can see the pool for this profile. Owner devices can add keys and start local engines.';

  @override
  String get modelsLocal => 'Local model';

  @override
  String get modelsOwnerTrusted =>
      'Local engine controls need an Owner-bound device.';

  @override
  String get modelsSectionProviders => 'Cloud providers';

  @override
  String get modelsSectionProvidersHint =>
      'Add API keys and set the cloud default. Chat still follows Routing.';

  @override
  String get modelsSectionLocal => 'Local on this home';

  @override
  String get modelsSectionLocalHint =>
      'Engines run on the home computer (not this phone). One local engine at a time — Strata on desktop for large packs, or llama.cpp / Ollama for lighter chat. Routing (LLM tab on desktop) picks Cloud, Smart Routing, or Local only for every profile. Web search runs on the home machine too; check the chat footer for hits vs model-only answers.';

  @override
  String get modelsAddProvider => 'Add cloud provider';

  @override
  String get modelsApiKey => 'API key';

  @override
  String get modelsUpdateApiKey => 'Update API key';

  @override
  String get modelsAddApiKey => 'Add API key';

  @override
  String get modelsSaveKey => 'Save key';

  @override
  String get modelsRemove => 'Remove';

  @override
  String get modelsUsed => 'Used';

  @override
  String get modelsChatEngine => 'Chat engine';

  @override
  String get modelsManagedOnHome => 'Managed on home';

  @override
  String get modelsHasKey => 'Key on file';

  @override
  String get modelsMissingKey => 'No API key';

  @override
  String get modelsKeySaved => 'API key saved';

  @override
  String get modelsProviderAdded => 'Provider added';

  @override
  String get modelsProviderRemoved => 'Provider removed';

  @override
  String get modelsPresetLabel => 'Preset';

  @override
  String get modelsPresetHint =>
      'Pick a popular provider, or Custom OpenAI-compatible / Anthropic-compatible for any other endpoint.';

  @override
  String get modelsCustomId => 'Provider id';

  @override
  String get modelsBaseUrl => 'Base URL';

  @override
  String get modelsModelId => 'Model id';

  @override
  String get modelsModelCustom => 'Custom model id';

  @override
  String get modelsLabelField => 'Label';

  @override
  String get modelsVision => 'Vision';

  @override
  String get modelsNeedsApiKey => 'This provider needs an API key.';

  @override
  String get modelsApiKeyOptional => 'API key (optional)';

  @override
  String get modelsAddNeedId => 'Enter a provider id.';

  @override
  String get modelsAddNeedModel => 'Enter a model id.';

  @override
  String get modelsAddNeedBaseUrl => 'Enter a base URL.';

  @override
  String get modelsStrata => 'Strata';

  @override
  String get modelsStrataHint =>
      'Install packs on the home Mac, then tap Start — same as desktop.';

  @override
  String get modelsStrataNotReady =>
      'Not installed or no pack yet — use desktop Local Model → Strata first.';

  @override
  String get modelsStrataStart => 'Start';

  @override
  String get modelsStrataStop => 'Stop';

  @override
  String get modelsStrataStarting => 'Starting…';

  @override
  String get modelsStrataInUse => 'In use for chat';

  @override
  String get modelsStrataRunningIdle => 'Running — tap Start for chat';

  @override
  String get modelsStrataUse => 'Use for chat';

  @override
  String modelsRoutingNow(String filter) {
    return 'Chat routing: $filter';
  }

  @override
  String get modelsPoolCloudOnlyShort =>
      'Starting local asks once to switch here to Local only.';

  @override
  String get modelsOpenRouting => 'Change in Routing tab';

  @override
  String modelsOfferLocalOnlyBody(String engine) {
    return '$engine is ready. Switch Routing to Local only for every profile? Cloud soft-fallback still covers a down local when on.';
  }

  @override
  String get modelsTestFailed => 'Test failed';

  @override
  String modelsTestOkResult(String ms) {
    return 'Test OK · $ms ms';
  }

  @override
  String get modelsResponding => 'responding';

  @override
  String get modelsNotResponding => 'not responding';

  @override
  String get modelsDisabled => 'disabled';

  @override
  String get modelsGguf => 'GGUF on disk';

  @override
  String get modelsEnableLocal => 'Enable Local';

  @override
  String get modelsStartLocal => 'Start';

  @override
  String get modelsCloudOnlyStartTitle => 'Start local model?';

  @override
  String modelsCloudOnlyStartBody(String engine) {
    return 'Routing is Cloud only. Start $engine and switch every profile to Local only?\n\nCancel keeps Cloud only and does not start the engine.';
  }

  @override
  String get modelsCloudOnlyStartYes => 'Start and use Local only';

  @override
  String get modelsCloudOnlyStartNo => 'Cancel';

  @override
  String get modelsUseOllama => 'Use Ollama';

  @override
  String get modelsDisable => 'Disable';

  @override
  String get modelsLocalOnly => 'Local only (every profile)';

  @override
  String get modelsThisAccount => 'This account';

  @override
  String get modelsNeedAccount => 'Set accountId above.';

  @override
  String modelsDefault(String id) {
    return 'Default: $id';
  }

  @override
  String modelsPool(String filter) {
    return 'Pool: $filter';
  }

  @override
  String get modelsModeMesh => 'Mesh Local';

  @override
  String get modelsModeSpawn => 'Home llama-server';

  @override
  String get modelsModeOllama => 'Ollama';

  @override
  String get modelsModeOff => 'Off';

  @override
  String get modelsNotConnected => 'Not connected';

  @override
  String get modelsSetAccount => 'Set accountId to see default model and pool.';

  @override
  String get modelsUpdated => 'Updated';

  @override
  String get modelsLocalEnabled => 'Local enabled';

  @override
  String get modelsOllamaEnabled => 'Ollama enabled';

  @override
  String get modelsLocalDisabled => 'Local disabled';

  @override
  String get modelsLocalOnlySet => 'Local-only routing set';

  @override
  String get modelsDefaultLabel => 'default';

  @override
  String get modelsOffLabel => 'off';

  @override
  String get modelsTest => 'Test';

  @override
  String get modelsSetDefault => 'Set default';

  @override
  String modelsTestOk(String id) {
    return 'Tested $id';
  }

  @override
  String modelsDefaultSet(String id) {
    return 'Default → $id';
  }

  @override
  String get artifactsTitle => 'Files';

  @override
  String get artifactsHint =>
      'Browse folders this profile can access over your home connection. Open in-app, Share/Save, or Open in browser when a signed link is available.';

  @override
  String get artifactsNeedAccount => 'Set an account to browse files.';

  @override
  String get artifactsEmptyTitle => 'No folders yet';

  @override
  String get artifactsEmptyHint =>
      'Pull to refresh. Workspace appears when configured for this profile.';

  @override
  String get artifactsUrlCopied => 'Could not open — URL copied';

  @override
  String artifactsOpenFailed(String error) {
    return 'Open failed: $error';
  }

  @override
  String get artifactsTooLarge =>
      'This file is larger than the 8 MB in-app open limit. Ask the agent for a smaller export, or open it on the home machine.';

  @override
  String get artifactsRefresh => 'Refresh';

  @override
  String get artifactsRetry => 'Retry';

  @override
  String get artifactsBinaryHint =>
      'This file type isn’t previewable here. Use Share / Save to open it in another app, or ask the home agent for a text or markdown export.';

  @override
  String get artifactsShare => 'Share / Save';

  @override
  String artifactsShareFailed(String error) {
    return 'Could not share: $error';
  }

  @override
  String get artifactsCopyLink => 'Copy signed link';

  @override
  String get artifactsLinkCopied => 'Signed link copied';

  @override
  String get artifactsCopyLinkFailed => 'Could not copy link';

  @override
  String get artifactsOpenInBrowser => 'Open in browser';

  @override
  String get artifactsOpenInBrowserFailed => 'Could not open in browser';

  @override
  String get filesParent => 'Parent';

  @override
  String get filesRoots => 'Roots';

  @override
  String get filesEmptyFolder => 'This folder is empty';

  @override
  String get artifactsLoTitle => 'LibreOffice (home computer)';

  @override
  String get artifactsLoWhy =>
      'Print-ready Word, Excel, PowerPoint, and PDF exports run on your home computer (~1 GB, stays local). Without it, exports still work with a simpler layout. Documents are never sent to the cloud for conversion.';

  @override
  String get artifactsLoReady => 'Ready';

  @override
  String get artifactsLoMissing => 'Not installed';

  @override
  String get artifactsLoDownloading => 'Downloading…';

  @override
  String get artifactsLoFailed => 'Install failed';

  @override
  String get artifactsLoInstall => 'Install on home computer';

  @override
  String get artifactsLoCancel => 'Cancel download';

  @override
  String get artifactsLoNotNow => 'Not now';

  @override
  String get artifactsLoRefresh => 'Refresh status';

  @override
  String artifactsLoProgress(String received, String total) {
    return '$received / $total';
  }

  @override
  String get artifactsLoHintCopied => 'Install hint copied';

  @override
  String get artifactsLoCopyHint => 'Copy manual install hint';

  @override
  String get artifactsLoInstallNote =>
      'Managed install runs on the home daemon host — not on this phone.';

  @override
  String get artifactsDataPreferTitle => 'Data paths (prefer in order)';

  @override
  String get artifactsDataPreferStrip =>
      '1) Core table tools always on · 2) DuckDB for offline joins / SQL · 3) Owner MCP for cloud sheets / SaaS BI.';

  @override
  String get artifactsDataPreferJoinNeed => 'Needed for offline joins in chat.';

  @override
  String get artifactsDataBrowseTables => 'Browse output/tables';

  @override
  String get artifactsDataBrowseCharts => 'Browse output/charts';

  @override
  String get artifactsSqlTitle => 'Offline SQL (DuckDB)';

  @override
  String get artifactsSqlWhy =>
      'Install DuckDB on the home computer for offline SQL joins on jail files. Never automatic — you choose Install.';

  @override
  String get artifactsSqlReady => 'Ready';

  @override
  String get artifactsSqlMissing => 'Not installed (optional)';

  @override
  String get artifactsSqlDownloading => 'Downloading…';

  @override
  String get artifactsSqlFailed => 'Install failed';

  @override
  String get artifactsSqlCancelled => 'Download cancelled';

  @override
  String get artifactsSqlInstall => 'Install DuckDB on home computer';

  @override
  String get artifactsSqlCancel => 'Cancel download';

  @override
  String get artifactsSqlRefresh => 'Refresh status';

  @override
  String artifactsSqlProgress(String received, String total) {
    return '$received / $total';
  }

  @override
  String get artifactsSqlToolsReady =>
      'sql_load / sql_query are available to the agent.';

  @override
  String get artifactsSqlToolsAbsent =>
      'sql_load / sql_query stay out of the agent catalogue until DuckDB is ready.';

  @override
  String get artifactsSqlInstallNote =>
      'Managed install runs on the home daemon host — not on this phone.';

  @override
  String get chatDataAssistHint =>
      'Spreadsheet attached — pick a next step (seeds the composer; writes still need Allow):';

  @override
  String get chatDataAssistClean => 'Clean & chart';

  @override
  String get chatDataAssistAsk => 'Ask about this table';

  @override
  String get chatDataAssistJoin => 'Join / SQL';

  @override
  String get chatDataAssistInstallDuckdb => 'Install DuckDB…';

  @override
  String get chatDataAssistCleanSeed =>
      'Clean the attached spreadsheet with table_transform (normalize / filter / pipeline as needed), then chart_table, and show me the Open chips for the CSV and chart.';

  @override
  String get chatDataAssistAskSeed =>
      'What\'s in the attached spreadsheet? Summarize columns, row count, and a few sample rows.';

  @override
  String get chatDataAssistJoinSeed =>
      'Load the attached spreadsheet with sql_load, then use sql_query to answer (join if I attach more tables). Show Open chips for any result CSV.';

  @override
  String get chatDataAssistNeedDuckdb =>
      'DuckDB is not ready — Install under System → Files on the home computer.';

  @override
  String chatOpenFile(String name) {
    return 'Open $name';
  }

  @override
  String chatPendingApprovals(int count) {
    return '$count waiting for your approval';
  }

  @override
  String get choiceCardConfirm => 'Confirm';

  @override
  String get choiceCardOpen => 'Open';

  @override
  String get choiceCardChooseFile => 'Choose file';

  @override
  String get choiceCardBrowseJail => 'Browse files';

  @override
  String get choiceCardBrowseUp => 'Up';

  @override
  String choiceCardFilesChosen(int n) {
    return '$n files chosen';
  }

  @override
  String get choiceCardNoFile => 'No file chosen';

  @override
  String get choiceCardFileEmpty => 'That file is empty.';

  @override
  String choiceCardFileTypeRefused(String name) {
    return '$name is not an allowed form upload type.';
  }

  @override
  String get choiceCardHandoffHint =>
      'Opens in your browser or app so you can finish and pay there. Home will not enter card details.';

  @override
  String get choiceCardPickOne => 'Pick at least one option.';

  @override
  String get choiceCardAnswered => 'Got it.';

  @override
  String choiceCardFailed(String error) {
    return 'Could not send that choice: $error';
  }

  @override
  String chatPendingChoices(int count) {
    return '$count waiting for your choice';
  }

  @override
  String get choiceCardCancel => 'Cancel';

  @override
  String get choiceCardCanceled => 'Choice dismissed.';

  @override
  String get choiceCardExpired => 'Expired';

  @override
  String get choiceCardExpiredHint =>
      'This choice expired — ask again if you still need it.';

  @override
  String choiceCardExpiresIn(int mins) {
    return 'Expires in $mins min';
  }

  @override
  String get choiceCardTextPlaceholder => 'Type your answer';

  @override
  String get schedulesChatTabChat => 'Chat';

  @override
  String get schedulesChatTabHistories => 'Histories';

  @override
  String get schedulesChatHistoriesHint =>
      'Proposals you canceled, and recent job runs.';

  @override
  String get jobsHistoriesMovedHint => 'Not set and runs are under Histories';

  @override
  String schedulesChatClosedAt(String when) {
    return 'Closed $when';
  }

  @override
  String schedulesChatRanAt(String when) {
    return 'Ran $when';
  }

  @override
  String get welcomeSkip => 'Skip';

  @override
  String get welcomeNext => 'Next';

  @override
  String get commonContinue => 'Continue';

  @override
  String get welcomeSlide1Title => 'Welcome to EnvoyHome';

  @override
  String get welcomeSlide1Body =>
      'Your phone is a window into a self-hosted home agent — chat, approvals, and smart-home control stay on your desktop.';

  @override
  String get welcomeSlide2Title => 'The work runs on your computer';

  @override
  String get welcomeSlide2Body =>
      'Install EnvoyHome on a Mac or PC at home. The daemon, models, and household memory stay on that machine — the phone is a remote window.';

  @override
  String get welcomeSlide3Title => 'Pair with a QR code';

  @override
  String get welcomeSlide3Body =>
      'On the computer, open EnvoyHome and show the pairing QR. On this phone, tap Pair now and scan it. You can also paste a pairing link.';

  @override
  String get welcomeSlideRequiredTitle => 'Pair to get started';

  @override
  String get welcomeSlideRequiredBody =>
      'EnvoyHome needs a computer running the desktop app. Agents and home control run there — pair this phone with that computer to continue.';

  @override
  String get setupGuideTitle => 'How EnvoyHome works';

  @override
  String get setupGuideIntro =>
      'EnvoyHome on your phone talks to EnvoyHome on your home computer. Install the desktop app, pair once, then chat and approve from anywhere.';

  @override
  String get setupGuidePairRequiredTitle => 'Pair to continue';

  @override
  String get setupGuidePairRequiredBody =>
      'EnvoyHome is the phone companion for your home desktop. Without a paired computer there is nothing to show here yet.';

  @override
  String get setupGuideStep1Title => 'Get a computer ready';

  @override
  String get setupGuideStep1Body =>
      'You need a Mac or Windows/Linux PC at home. That machine becomes your EnvoyHome host — where the daemon and agents run.';

  @override
  String get setupGuideStep2Title => 'Download and install EnvoyHome';

  @override
  String get setupGuideStep2Body =>
      'Open the QuickStart and install the daemon plus desktop app on that computer. Launch them and keep them running.';

  @override
  String get setupGuideDownloadCta => 'Open EnvoyHome QuickStart';

  @override
  String get setupGuideStep3Title => 'Show the pairing QR';

  @override
  String get setupGuideStep3Body =>
      'In desktop EnvoyHome, open Settings → Pair devices. Keep the QR on screen (it should include mesh/relays, not LAN-only).';

  @override
  String get setupGuideStep4Title => 'Scan with this phone';

  @override
  String get setupGuideStep4Body =>
      'Tap Pair now below. Allow camera access, then scan the QR. You can also paste an envoy:// pair link, or use host:port / SSH.';

  @override
  String get setupGuideStep5Title => 'You’re connected';

  @override
  String get setupGuideStep5Body =>
      'When pairing finishes, this phone shows chats, approvals, and Settings for that home. The desktop keeps running whether or not the phone is connected.';

  @override
  String get setupGuideNoHomeTitle => 'Pairing later is fine';

  @override
  String get setupGuideNoHomeBody =>
      'You can continue now and pair any time from Connect. Without a paired computer, there is nothing to show here yet.';

  @override
  String get setupGuidePairCta => 'Pair now';

  @override
  String get setupGuidePairLaterCta => 'Pair later';

  @override
  String get setupGuideSkipCta => 'Explore first';

  @override
  String get setupGuideDoneCta => 'Got it';

  @override
  String get settingsSetupGuideSubtitle =>
      'How to install the desktop app and pair this phone.';

  @override
  String get browserControlCookieImportHint =>
      'Reuse an existing login: Import from Chrome reads cookies from the configured Chrome CDP endpoint. No domain filter means all valid cookies are imported.';

  @override
  String get browserControlCookieImportFromChrome => 'Import from Chrome';

  @override
  String get browserControlCookieImportConfirm =>
      'Import cookies from your configured Chrome CDP endpoint into this account\'s managed Oasis profile? With no domain filter, all valid Chrome cookies are imported; the current Oasis session is stopped.';

  @override
  String get browserControlCookieImportDone => 'Cookies imported from Chrome.';

  @override
  String get browserControlCookieImportClear => 'Clear managed Oasis cookies';

  @override
  String get browserControlCookieImportClearConfirm =>
      'Clear all cookies in this account\'s managed Oasis profile? This stops its current Oasis session and removes cookies from signing in inside Oasis.';

  @override
  String get browserControlCookieImportClearDone =>
      'Managed Oasis cookies cleared.';

  @override
  String get browserControlCookieImportFailed => 'Cookie import failed.';

  @override
  String get connTabWebSessions => 'Web Sessions';

  @override
  String get webSessionsLede =>
      'Connect common websites so the browser agent can use your existing login sessions.';

  @override
  String get webSessionsCustomTitle => 'Add a custom site';

  @override
  String get webSessionsName => 'Site name';

  @override
  String get webSessionsDomains => 'Cookie domains';

  @override
  String get webSessionsDomainsHint =>
      'Comma- or space-separated; subdomains are included.';

  @override
  String get webSessionsProbeUrl => 'Test URL (optional)';

  @override
  String get webSessionsAdd => 'Add site';

  @override
  String get webSessionsEdit => 'Edit site';

  @override
  String get webSessionsRemove => 'Remove site';

  @override
  String get webSessionsRemoveConfirm =>
      'Remove this custom site? Its cookies stay in the managed profile.';

  @override
  String get webSessionsTest => 'Test session';

  @override
  String get webSessionsNoCookies => 'No matching cookies yet';

  @override
  String get webSessionsCookieCount => 'Matching cookies';

  @override
  String get webSessionsActionFailed => 'Web session action failed';

  @override
  String get webSessionsSaved => 'Web session updated';

  @override
  String get webSessionsCustomBadge => 'custom';

  @override
  String get webSessionsTestSignedIn =>
      'Session looks active — no login wall detected.';

  @override
  String get webSessionsTestLoginWall =>
      'Login wall detected — cookies may be missing or expired.';

  @override
  String get webSessionsTestBlocked => 'Session test blocked by the site.';

  @override
  String get webSessionsTestUnavailable =>
      'Session test unavailable — check browser control/runtime.';

  @override
  String get webSessionsTestError => 'Session test failed.';
}
