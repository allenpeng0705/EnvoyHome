part of '../chat_tab.dart';

class _ChatTabState extends State<ChatTab> with WidgetsBindingObserver {
  final _textCtrl = TextEditingController();
  final _scrollCtrl = ScrollController();
  final _inputFocus = FocusNode();
  final _bubbles = <ChatBubble>[];
  final _unsubs = <void Function()>[];
  final _pendingFiles = <PendingAttach>[];
  final _speech = SpeechToText();
  bool _localSqlReady = false;
  DateTime? _localSqlFetchedAt;

  String? _sessionId;
  /// Optional title chosen at New chat; applied on first `openSession`.
  String _pendingNewChatTitle = '';
  String? _turnId;
  /// Last successful turn in this thread — for explicit workflow save (§7.2.3).
  String? _lastFinishedTurnId;
  String? _assistantDraft;
  String? _draftFormat;
  String? _draftArtifactPath;
  String? _draftArtifactUrl;
  String? _trackedAccountId;
  bool _wasConnected = false;
  /// The [EnvoyHomeSession] whose transport we last bound in [_ensureSubscribed].
  /// Network redial replaces the session while [SessionController.isConnected]
  /// stays true — track identity so we rebind handlers (not only false→true).
  EnvoyHomeSession? _boundSession;
  /// Brief lock while upload + `home.sendMessage` RPC runs (not the whole turn).
  bool _sending = false;
  /// Turn ids cancelled/superseded — ignore late delta/finished events.
  final Set<String> _staleTurnIds = {};
  /// Bumped on optimistic send / cancel so in-flight transcript reloads cannot
  /// wipe a newer local bubble (turn-finished reload vs follow-up send race).
  int _transcriptEpoch = 0;
  bool _subscribed = false;
  bool _listening = false;
  bool _speechAvailable = false;
  List<Map<String, dynamic>> _pending = [];
  List<Map<String, dynamic>> _pendingChoices = [];
  final Map<String, Set<String>> _choiceManySelected = {};
  final Map<String, TextEditingController> _choiceTextCtrls = {};
  /// choiceId → fieldId → controller / checkbox value (§9.5g.3).
  final Map<String, Map<String, TextEditingController>> _choiceFormCtrls = {};
  final Map<String, Map<String, bool>> _choiceFormChecks = {};
  final Map<String, Map<String, String>> _choiceFormSelects = {};
  /// choiceId → fieldId → sandbox-relative uri after upload (P2-J file).
  final Map<String, Map<String, String>> _choiceFormFiles = {};
  final Map<String, Map<String, String>> _choiceFormFileNames = {};
  /// P2-E4 attended session plan checklist (null when idle/done).
  Map<String, dynamic>? _sessionPlan;
  List<Map<String, dynamic>> _boundSources = [];
  bool _approvalsLoading = false;
  bool _choicesLoading = false;
  /// Schedules chat: Chat vs Histories (Not set + Runs).
  String _schedulesPane = 'chat';
  List<Map<String, dynamic>> _scheduleDismissed = [];
  List<Map<String, dynamic>> _scheduleReceipts = [];
  bool _scheduleHistoryLoading = false;
  /// Unarmed agent proposal for this Schedules session (Confirm / Cancel card).
  Map<String, dynamic>? _pendingSchedule;
  bool _scheduleCardBusy = false;
  Timer? _pendingScheduleExpiry;
  /// General Chats: ChatGPT-style list ↔ thread (Home stays single-thread).
  bool _showSessionList = true;
  /// When true, the session list shows archived chats (includeArchived).
  bool _showArchived = false;
  List<Map<String, dynamic>> _sessionRows = [];
  bool _sessionsLoading = false;

  /// When [showHomeModeToggle], prefer Home chat purpose over general.
  bool _preferHome = false;
  /// Expanded sticky Needs-you strip (approvals / choices).
  bool _needsYouExpanded = true;
  int _lastNeedsYouOpenGen = 0;

  /// Last model route for this chat (home:route-decided + predicted seed).
  _ChatRouteChip? _routeChip;
  final Map<String, Map<String, dynamic>> _providerMetaCache = {};

  int get _needsYouCount =>
      _pending.length +
      _pendingChoices.length +
      (_pendingSchedule != null ? 1 : 0) +
      (_sessionPlan != null ? 1 : 0);

  void _reportNeedsYouToShell() {
    widget.needsYou?.reportCount(_needsYouCount);
  }

  void _onNeedsYouController() {
    final ny = widget.needsYou;
    if (ny == null) return;
    if (ny.openGeneration == _lastNeedsYouOpenGen) return;
    _lastNeedsYouOpenGen = ny.openGeneration;
    if (!mounted) return;
    // Expand strip; stay on session list when possible — approvals are account-wide.
    setState(() {
      _needsYouExpanded = true;
    });
  }

  String get _effectivePurpose {
    if (widget.purpose != 'general') return widget.purpose;
    if (widget.showHomeModeToggle && _preferHome) return 'home';
    return 'general';
  }

  bool get _isHome => _effectivePurpose == 'home';
  bool get _isSchedules => _effectivePurpose == 'schedules';
  /// Home and Schedules are one thread per profile (no Chats list).
  bool get _singleThread => _isHome || _isSchedules;

  String _sessionStorageKey(String accountId) {
    final slot = _isHome
        ? 'homeChat'
        : _isSchedules
            ? 'schedulesChat'
            : 'chat';
    return 'envoyhome.${slot}SessionId.$accountId';
  }

  // --- lifecycle ---------------------------------------------------------

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _inputFocus.addListener(_onInputFocusChange);
    _trackedAccountId = widget.session.accountId;
    _wasConnected = widget.session.isConnected;
    _boundSession = widget.session.session;
    widget.session.addListener(_onSessionChanged);
    widget.needsYou?.addListener(_onNeedsYouController);
    _lastNeedsYouOpenGen = widget.needsYou?.openGeneration ?? 0;
    _ensureSubscribed();
    unawaited(_initSpeech());
    if (_singleThread) {
      _showSessionList = false;
      unawaited(_restoreSession());
    } else {
      unawaited(_loadSessionList());
    }
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) {
        unawaited(_refreshApprovals());
        unawaited(_refreshChoices());
        if (_isHome) unawaited(_loadBoundSources());
        unawaited(_seedRouteChip());
        _reportNeedsYouToShell();
      }
    });
  }

  @override
  void didChangeMetrics() {
    super.didChangeMetrics();
    // Soft keyboard open/close changes viewInsets after the first paint —
    // re-pin the latest bubble above the composer.
    if (!mounted) return;
    if (_inputFocus.hasFocus || _sending || (_assistantDraft?.isNotEmpty ?? false)) {
      _scrollToEnd();
    }
  }

  void _onInputFocusChange() {
    if (_inputFocus.hasFocus) _scrollToEnd();
  }

  String get _effectiveSchedulesPane {
    if (widget.embedInSchedulesHub) {
      final o = widget.schedulesPaneOverride;
      if (o == 'histories') return 'histories';
      return 'chat';
    }
    return _schedulesPane;
  }

  @override
  void didUpdateWidget(covariant ChatTab oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.needsYou != widget.needsYou) {
      oldWidget.needsYou?.removeListener(_onNeedsYouController);
      widget.needsYou?.addListener(_onNeedsYouController);
      _lastNeedsYouOpenGen = widget.needsYou?.openGeneration ?? 0;
      _reportNeedsYouToShell();
    }
    if (oldWidget.session != widget.session) {
      oldWidget.session.removeListener(_onSessionChanged);
      widget.session.addListener(_onSessionChanged);
    }
    if (oldWidget.purpose != widget.purpose) {
      _teardownSubs();
      _sessionId = null;
      _pendingNewChatTitle = '';
      _subscribed = false;
      _boundSession = widget.session.session;
      _bubbles.clear();
      _pendingFiles.clear();
      _pendingSchedule = null;
      _pendingScheduleExpiry?.cancel();
      _pendingScheduleExpiry = null;
      _routeChip = null;
      _ensureSubscribed();
      unawaited(_restoreSession());
      unawaited(_refreshApprovals());
      unawaited(_refreshChoices());
      if (_isHome) unawaited(_loadBoundSources());
      unawaited(_seedRouteChip(force: true));
    }
    if (widget.embedInSchedulesHub &&
        widget.schedulesPaneOverride != oldWidget.schedulesPaneOverride) {
      if (widget.schedulesPaneOverride == 'histories') {
        unawaited(_refreshScheduleHistories());
      } else if (widget.schedulesPaneOverride == 'chat' ||
          widget.schedulesPaneOverride == null) {
        unawaited(_refreshPendingSchedule());
      }
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _inputFocus.removeListener(_onInputFocusChange);
    _inputFocus.dispose();
    widget.session.removeListener(_onSessionChanged);
    widget.needsYou?.removeListener(_onNeedsYouController);
    _pendingScheduleExpiry?.cancel();
    _teardownSubs();
    unawaited(_speech.stop());
    _textCtrl.dispose();
    _scrollCtrl.dispose();
    for (final c in _choiceTextCtrls.values) {
      c.dispose();
    }
    _choiceTextCtrls.clear();
    for (final m in _choiceFormCtrls.values) {
      for (final c in m.values) {
        c.dispose();
      }
    }
    _choiceFormCtrls.clear();
    _choiceFormChecks.clear();
    _choiceFormSelects.clear();
    _choiceFormFiles.clear();
    _choiceFormFileNames.clear();
    super.dispose();
  }

  void _onSessionChanged() {
    final connected = widget.session.isConnected;
    final accountId = widget.session.accountId;
    final home = widget.session.session;
    // Redial disposes the old client and installs a new one without clearing
    // isConnected — rebind subscribe/onEvent or turn deltas go nowhere.
    if (!identical(home, _boundSession)) {
      _teardownSubs();
      _subscribed = false;
      _boundSession = home;
      if (home != null) unawaited(_ensureSubscribed());
    }
    if (accountId != _trackedAccountId) {
      _trackedAccountId = accountId;
      _sessionId = null;
      _pendingNewChatTitle = '';
      _bubbles.clear();
      _assistantDraft = null;
      _routeChip = null;
      _providerMetaCache.clear();
      _scheduleDismissed = [];
      _scheduleReceipts = [];
      _pendingSchedule = null;
      _pendingScheduleExpiry?.cancel();
      _pendingScheduleExpiry = null;
      if (_singleThread) {
        _showSessionList = false;
        unawaited(_restoreSession());
      } else {
        _showSessionList = true;
        unawaited(_loadSessionList());
      }
      if (_isSchedules && _effectiveSchedulesPane == 'histories') {
        unawaited(_refreshScheduleHistories());
      }
      unawaited(_seedRouteChip(force: true));
    } else if (connected && !_wasConnected) {
      // SessionController is the same object — compare connected edge, not
      // oldWidget.session.session (already updated when didUpdateWidget runs).
      if (_singleThread) {
        unawaited(_restoreSession());
      } else {
        unawaited(_loadSessionList());
      }
      unawaited(_seedRouteChip(force: true));
    } else if (!connected && _wasConnected) {
      _armPendingScheduleExpiry(null);
      if (mounted) setState(() => _pendingSchedule = null);
    }
    _wasConnected = connected;
    unawaited(_refreshApprovals());
    unawaited(_refreshChoices());
    if (_isHome) unawaited(_loadBoundSources());
  }

  Future<void> _initSpeech() async {
    try {
      final ok = await _speech.initialize(
        onError: (_) {
          if (mounted) setState(() => _listening = false);
        },
        onStatus: (status) {
          if (!mounted) return;
          if (status == 'done' || status == 'notListening') {
            setState(() => _listening = false);
          }
        },
      );
      if (mounted) setState(() => _speechAvailable = ok);
    } catch (_) {
      if (mounted) setState(() => _speechAvailable = false);
    }
  }

  Future<void> _restoreSession() async {
    final accountId = widget.session.accountId;
    final home = widget.session.session;
    if (accountId == null || accountId.isEmpty || home == null) return;
    final prefs = await SharedPreferences.getInstance();
    var id = prefs.getString(_sessionStorageKey(accountId));
    if (id != null && id.isNotEmpty) {
      if (!mounted) return;
      setState(() => _sessionId = id);
      unawaited(_seedRouteChip(force: true));
      try {
        await _reloadTranscript(id);
        unawaited(_refreshChoices());
        if (_isSchedules) unawaited(_refreshPendingSchedule());
        return;
      } catch (_) {
        // Stale pointer — fall through (Home may still have a daemon session).
        await prefs.remove(_sessionStorageKey(accountId));
        if (mounted) {
          setState(() {
            _sessionId = null;
            _bubbles.clear();
            _pendingSchedule = null;
          });
        }
        id = null;
      }
    }
    // Dedicated chat: one session per profile — reuse from daemon list if present.
    if (_singleThread) {
      try {
        final body = await home.listSessions(accountId: accountId);
        final raw = body['sessions'];
        if (raw is List) {
          for (final s in raw) {
            if (s is! Map) continue;
            if ((s['purpose']?.toString() ?? 'general') != _effectivePurpose) continue;
            final sid = s['sessionId']?.toString();
            if (sid == null || sid.isEmpty) continue;
            await _persistSession(sid);
            if (!mounted) return;
            setState(() => _sessionId = sid);
            unawaited(_seedRouteChip(force: true));
            await _reloadTranscript(sid);
            unawaited(_refreshChoices());
            if (_isSchedules) unawaited(_refreshPendingSchedule());
            return;
          }
        }
      } catch (_) {
        /* open on first send */
      }
    }
  }

  Future<void> _persistSession(String sessionId) async {
    final accountId = widget.session.accountId;
    if (accountId == null || accountId.isEmpty) return;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_sessionStorageKey(accountId), sessionId);
  }

  /// Home: prefer an existing daemon home session before minting.
  Future<String?> _ensureSessionId() async {
    if (_sessionId != null && _sessionId!.isNotEmpty) return _sessionId;
    final home = widget.session.session;
    final accountId = widget.session.accountId;
    final l10n = AppLocalizations.of(context);
    if (home == null || accountId == null) return null;
    if (_singleThread) {
      try {
        final body = await home.listSessions(accountId: accountId);
        final raw = body['sessions'];
        if (raw is List) {
          for (final s in raw) {
            if (s is! Map) continue;
            if ((s['purpose']?.toString() ?? 'general') != _effectivePurpose) continue;
            final sid = s['sessionId']?.toString();
            if (sid == null || sid.isEmpty) continue;
            await _persistSession(sid);
            if (mounted) setState(() => _sessionId = sid);
            return sid;
          }
        }
      } catch (_) {
        /* mint below */
      }
    }
    final pendingTitle = !_singleThread ? _pendingNewChatTitle.trim() : '';
    final opened = await home.openSession(
      accountId: accountId,
      // Dedicated: fixed title. General: optional New-chat name; else first-message auto-title.
      title: _isHome
          ? l10n.homeChatSessionTitle
          : _isSchedules
              ? l10n.schedulesChatSessionTitle
              : (pendingTitle.isEmpty ? null : pendingTitle),
      purpose: _effectivePurpose,
    );
    final sid = opened['sessionId'] as String?;
    if (sid == null || sid.isEmpty) return null;
    await _persistSession(sid);
    if (mounted) {
      setState(() {
        _sessionId = sid;
        if (!_singleThread) _pendingNewChatTitle = '';
      });
    } else if (!_singleThread) {
      _pendingNewChatTitle = '';
    }
    return sid;
  }

  void _teardownSubs() {
    for (final u in _unsubs) {
      u();
    }
    _unsubs.clear();
  }

  String _routeProviderLabel(String providerId, Map<String, dynamic>? meta) {
    final label = meta?['label']?.toString();
    if (label != null && label.isNotEmpty) return label;
    if (providerId == 'envoyhome-local') return 'llama.cpp';
    if (providerId == 'envoyhome-strata') return 'Strata';
    if (providerId == 'ollama') return 'Ollama';
    return providerId;
  }

  void _rememberProvidersMeta(Iterable providers) {
    _providerMetaCache.clear();
    for (final raw in providers) {
      if (raw is! Map) continue;
      final p = Map<String, dynamic>.from(raw);
      final id = p['id']?.toString();
      if (id == null || id.isEmpty) continue;
      _providerMetaCache[id] = p;
    }
  }

  void _enrichRouteFromCache() {
    final chip = _routeChip;
    if (chip == null) return;
    final meta = _providerMetaCache[chip.providerId];
    if (meta == null) return;
    final model = meta['model']?.toString();
    _routeChip = chip.copyWith(
      label: _routeProviderLabel(chip.providerId, meta),
      model: (model != null && model.isNotEmpty) ? model : chip.model,
    );
  }

  /// Seed “using …” from listProviders before the first turn (predicted).
  Future<void> _seedRouteChip({bool force = false}) async {
    final home = widget.session.session;
    final aid = widget.session.accountId;
    if (home == null || aid == null || aid.isEmpty) return;
    try {
      final result = await home.listProviders(accountId: aid);
      if (!mounted) return;
      final providersRaw = result['providers'];
      final providers = providersRaw is List ? providersRaw : const [];
      _rememberProvidersMeta(providers);
      final openSid = _sessionId ?? '';
      final chip = _routeChip;
      final sessionMismatch = chip?.sessionId != null &&
          chip!.sessionId!.isNotEmpty &&
          openSid.isNotEmpty &&
          chip.sessionId != openSid;
      final keepLive = !force &&
          !sessionMismatch &&
          chip?.accountId == aid &&
          (chip?.providerId.isNotEmpty ?? false) &&
          chip?.predicted != true &&
          chip?.reason != 'local_fallback';
      if (keepLive) {
        _enrichRouteFromCache();
        if (mounted) setState(() {});
        return;
      }
      final filter = result['placementFilter']?.toString() ?? 'any';
      final softFb = result['localCloudFallback'] != false;
      final defId = result['defaultProviderId']?.toString() ?? '';
      Map<String, dynamic>? pick;
      var reason = 'default';
      Map<String, dynamic>? asMap(dynamic raw) =>
          raw is Map ? Map<String, dynamic>.from(raw) : null;
      bool enabled(Map<String, dynamic> p) => p['enabled'] == true;
      bool healthy(Map<String, dynamic> p) => p['healthy'] == true;
      String placement(Map<String, dynamic> p) =>
          p['placement']?.toString() ?? '';
      if (filter == 'local') {
        for (final raw in providers) {
          final p = asMap(raw);
          if (p == null) continue;
          if (placement(p) == 'local' && enabled(p) && healthy(p)) {
            pick = p;
            break;
          }
        }
        if (pick == null && softFb) {
          if (defId.isNotEmpty) {
            for (final raw in providers) {
              final p = asMap(raw);
              if (p == null) continue;
              if (p['id']?.toString() == defId &&
                  placement(p) != 'local' &&
                  enabled(p)) {
                pick = p;
                break;
              }
            }
          }
          if (pick == null) {
            for (final raw in providers) {
              final p = asMap(raw);
              if (p == null) continue;
              if (placement(p) == 'cloud' && enabled(p)) {
                pick = p;
                break;
              }
            }
          }
          if (pick != null) reason = 'local_fallback';
        }
        if (pick == null) {
          for (final raw in providers) {
            final p = asMap(raw);
            if (p == null) continue;
            if (placement(p) == 'local' && enabled(p)) {
              pick = p;
              break;
            }
          }
          if (pick == null && defId.isNotEmpty) {
            for (final raw in providers) {
              final p = asMap(raw);
              if (p == null) continue;
              if (p['id']?.toString() == defId && enabled(p)) {
                pick = p;
                break;
              }
            }
          }
        }
      } else {
        if (defId.isNotEmpty) {
          for (final raw in providers) {
            final p = asMap(raw);
            if (p == null) continue;
            if (p['id']?.toString() == defId && enabled(p)) {
              pick = p;
              break;
            }
          }
        }
        if (pick == null) {
          for (final raw in providers) {
            final p = asMap(raw);
            if (p == null) continue;
            if (enabled(p)) {
              pick = p;
              break;
            }
          }
        }
      }
      final pickId = pick?['id']?.toString();
      if (pickId == null || pickId.isEmpty) return;
      final model = pick?['model']?.toString();
      if (!mounted) return;
      setState(() {
        _routeChip = _ChatRouteChip(
          accountId: aid,
          sessionId: openSid.isNotEmpty ? openSid : null,
          providerId: pickId,
          reason: reason,
          label: _routeProviderLabel(pickId, pick),
          model: (model != null && model.isNotEmpty) ? model : null,
          predicted: true,
        );
      });
    } catch (_) {
      /* best-effort chip */
    }
  }

  void _onRouteDecided(dynamic raw) {
    if (raw is! Map) return;
    final data = Map<String, dynamic>.from(raw);
    unawaited(_applyRouteDecided(data));
  }

  Future<void> _applyRouteDecided(Map<String, dynamic> data) async {
    final providerId = data['providerId']?.toString() ?? '';
    final aid = data['accountId']?.toString() ?? '';
    if (providerId.isEmpty || aid.isEmpty) return;
    if (aid != widget.session.accountId) return;
    final sessionId = data['sessionId']?.toString();
    final openSid = _sessionId ?? '';
    if (sessionId != null &&
        sessionId.isNotEmpty &&
        openSid.isNotEmpty &&
        sessionId != openSid) {
      return;
    }
    if (!_providerMetaCache.containsKey(providerId)) {
      try {
        final home = widget.session.session;
        if (home != null) {
          final result = await home.listProviders(accountId: aid);
          if (!mounted) return;
          final providersRaw = result['providers'];
          if (providersRaw is List) _rememberProvidersMeta(providersRaw);
        }
      } catch (_) {
        /* ignore */
      }
    }
    if (!mounted) return;
    final meta = _providerMetaCache[providerId];
    final model = meta?['model']?.toString();
    setState(() {
      _routeChip = _ChatRouteChip(
        accountId: aid,
        sessionId: (sessionId != null && sessionId.isNotEmpty)
            ? sessionId
            : (openSid.isNotEmpty ? openSid : null),
        providerId: providerId,
        reason: data['reason']?.toString(),
        label: _routeProviderLabel(providerId, meta),
        model: (model != null && model.isNotEmpty) ? model : null,
        predicted: false,
      );
    });
  }

  String? _routeChipText(AppLocalizations l10n) {
    final chip = _routeChip;
    if (chip == null || chip.providerId.isEmpty) return null;
    final name = chip.label ?? _routeProviderLabel(chip.providerId, null);
    final model = chip.model != null && chip.model!.isNotEmpty
        ? ' · ${chip.model}'
        : '';
    final detail = '$name$model';
    if (chip.reason == 'local_fallback') {
      return l10n.chatUsingFallback(detail);
    }
    return l10n.chatUsingModel(detail);
  }

  Future<void> _ensureSubscribed() async {
    final home = widget.session.session;
    if (home == null || _subscribed) return;
    try {
      await home.subscribe(const [
        'home:turn-delta',
        'home:turn-finished',
        'home:approval-needed',
        'home:approval-resolved',
        'home:choice-needed',
        'home:choice-resolved',
        'home:session-plan',
        'home:schedule-proposed',
        'home:schedule-proposal-closed',
        'home:route-decided',
      ]);
      // Redial may have replaced the session while subscribe awaited.
      if (!mounted || !identical(widget.session.session, home)) return;
      _unsubs.add(home.onEvent('home:turn-delta', _onTurnDelta));
      _unsubs.add(home.onEvent('home:turn-finished', _onTurnFinished));
      _unsubs.add(home.onEvent('home:approval-needed', _onApprovalEvent));
      _unsubs.add(home.onEvent('home:approval-resolved', _onApprovalEvent));
      _unsubs.add(home.onEvent('home:choice-needed', _onChoiceEvent));
      _unsubs.add(home.onEvent('home:choice-resolved', _onChoiceEvent));
      _unsubs.add(home.onEvent('home:session-plan', _onSessionPlanEvent));
      _unsubs.add(home.onEvent('home:schedule-proposed', _onScheduleProposed));
      _unsubs.add(
        home.onEvent('home:schedule-proposal-closed', _onScheduleProposalClosed),
      );
      _unsubs.add(home.onEvent('home:route-decided', _onRouteDecided));
      _subscribed = true;
      unawaited(_seedRouteChip());
    } catch (e) {
      if (!mounted || !identical(widget.session.session, home)) return;
      // Transport upgrade / brief drop retires the socket under this call —
      // do not flash `homeRemote.disconnected` as a subscribe failure.
      if (isTransientHomeRemoteDrop(e)) {
        unawaited(Future<void>.delayed(const Duration(milliseconds: 400), () {
          if (!mounted) return;
          unawaited(_ensureSubscribed());
        }));
        return;
      }
      setState(() {
        _bubbles.add(
          ChatBubble(
            role: 'system',
            text: AppLocalizations.of(context).chatSubscribeFailed('$e'),
          ),
        );
      });
    }
  }

  void _onApprovalEvent(dynamic _) {
    unawaited(_refreshApprovals());
  }

  void _onChoiceEvent(dynamic data) {
    if (data is Map) {
      final sid = data['sessionId']?.toString();
      if (sid != null && sid.isNotEmpty && _sessionId != null && sid != _sessionId) {
        return;
      }
    }
    unawaited(_refreshChoices());
  }

  void _onSessionPlanEvent(dynamic data) {
    if (data is! Map) return;
    final sid = data['sessionId']?.toString();
    if (sid != null && sid.isNotEmpty && _sessionId != null && sid != _sessionId) {
      return;
    }
    if (!mounted) return;
    final phase = data['phase']?.toString();
    setState(() {
      if (phase == null || phase == 'done') {
        _sessionPlan = null;
      } else {
        _sessionPlan = Map<String, dynamic>.from(data);
      }
    });
    _reportNeedsYouToShell();
  }

  void _onScheduleProposed(dynamic data) {
    if (!_isSchedules || data is! Map) return;
    final proposalId = data['proposalId']?.toString();
    if (proposalId == null || proposalId.isEmpty) return;
    final sid = data['sessionId']?.toString();
    if (sid != null &&
        sid.isNotEmpty &&
        _sessionId != null &&
        _sessionId!.isNotEmpty &&
        sid != _sessionId) {
      return;
    }
    final exp = data['expiresAt']?.toString();
    final at = exp != null && exp.isNotEmpty ? DateTime.tryParse(exp) : null;
    if (at != null && at.isBefore(DateTime.now())) return;
    final pending = <String, dynamic>{
      'proposalId': proposalId,
      'resolvedLocal': data['resolvedLocal']?.toString() ?? '',
      if (exp != null && exp.isNotEmpty) 'expiresAt': exp,
      if (data['message'] != null) 'message': data['message'].toString(),
      if (data['name'] != null) 'name': data['name'].toString(),
    };
    if (!mounted) return;
    _armPendingScheduleExpiry(pending);
    setState(() => _pendingSchedule = pending);
    _reportNeedsYouToShell();
  }

  void _onScheduleProposalClosed(dynamic data) {
    if (data is! Map) return;
    final proposalId = data['proposalId']?.toString();
    if (proposalId == null || proposalId.isEmpty) return;
    final current = _pendingSchedule?['proposalId']?.toString();
    if (current != proposalId) return;
    if (!mounted) return;
    _armPendingScheduleExpiry(null);
    setState(() => _pendingSchedule = null);
    _reportNeedsYouToShell();
  }

  Future<void> _loadBoundSources() async {
    final home = widget.session.session;
    final accountId = widget.session.accountId;
    if (home == null || accountId == null) {
      if (mounted) setState(() => _boundSources = []);
      return;
    }
    try {
      final body = await home.listSources(accountId: accountId);
      final raw = body['sources'];
      final rows = <Map<String, dynamic>>[];
      if (raw is List) {
        for (final s in raw) {
          if (s is! Map) continue;
          final m = Map<String, dynamic>.from(s);
          if (m['bound'] == true &&
              (m['accountId']?.toString() == accountId || m['shared'] == true)) {
            rows.add(m);
          }
        }
      }
      if (mounted) setState(() => _boundSources = rows);
    } catch (_) {
      if (mounted) setState(() => _boundSources = []);
    }
  }

  Future<void> _refreshApprovals() async {
    final home = widget.session.session;
    final accountId = widget.session.accountId;
    if (home == null || accountId == null || accountId.isEmpty) {
      if (mounted) {
        setState(() => _pending = []);
        _reportNeedsYouToShell();
      }
      return;
    }
    if (mounted) setState(() => _approvalsLoading = true);
    try {
      final listed = await home.listApprovals(accountId: accountId);
      final raw = listed['approvals'];
      final rows = raw is List
          ? raw.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList()
          : <Map<String, dynamic>>[];
      if (!mounted) return;
      setState(() {
        _pending = rows;
        _approvalsLoading = false;
        if (rows.isNotEmpty) _needsYouExpanded = true;
      });
      _reportNeedsYouToShell();
    } catch (_) {
      if (mounted) setState(() => _approvalsLoading = false);
    }
  }

  Future<void> _refreshChoices() async {
    final home = widget.session.session;
    final accountId = widget.session.accountId;
    final sessionId = _sessionId;
    if (home == null ||
        accountId == null ||
        accountId.isEmpty ||
        sessionId == null ||
        sessionId.isEmpty) {
      if (mounted) {
        setState(() => _pendingChoices = []);
        _reportNeedsYouToShell();
      }
      return;
    }
    if (mounted) setState(() => _choicesLoading = true);
    try {
      final listed = await home.listChoices(
        accountId: accountId,
        sessionId: sessionId,
      );
      final raw = listed['choices'];
      final rows = raw is List
          ? raw.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList()
          : <Map<String, dynamic>>[];
      if (!mounted) return;
      final alive = rows.map((r) => r['id']?.toString() ?? '').toSet();
      _choiceManySelected.removeWhere((k, _) => !alive.contains(k));
      for (final id in _choiceTextCtrls.keys.toList()) {
        if (!alive.contains(id)) {
          _choiceTextCtrls.remove(id)?.dispose();
        }
      }
      for (final id in _choiceFormCtrls.keys.toList()) {
        if (!alive.contains(id)) {
          final m = _choiceFormCtrls.remove(id);
          if (m != null) {
            for (final c in m.values) {
              c.dispose();
            }
          }
          _choiceFormChecks.remove(id);
          _choiceFormSelects.remove(id);
          _choiceFormFiles.remove(id);
          _choiceFormFileNames.remove(id);
        }
      }
      setState(() {
        _pendingChoices = rows;
        _choicesLoading = false;
        if (rows.isNotEmpty) _needsYouExpanded = true;
      });
      _reportNeedsYouToShell();
    } catch (_) {
      if (mounted) setState(() => _choicesLoading = false);
    }
  }

  Future<void> _answerChoice(
    Map<String, dynamic> row, {
    String? optionId,
    List<String>? optionIds,
    String? text,
    Map<String, dynamic>? fieldValues,
    bool cancel = false,
  }) async {
    final home = widget.session.session;
    final accountId = widget.session.accountId;
    if (home == null || accountId == null) return;
    final l10n = AppLocalizations.of(context);
    final id = row['id']?.toString();
    if (id == null || id.isEmpty) return;
    try {
      await home.answerChoice(
        accountId: accountId,
        id: id,
        optionId: optionId,
        optionIds: optionIds,
        text: text,
        fieldValues: fieldValues,
        cancel: cancel,
      );
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(cancel ? l10n.choiceCardCanceled : l10n.choiceCardAnswered),
        ),
      );
      await _refreshChoices();
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.choiceCardFailed('$e'))),
      );
    }
  }

  Future<void> _answer(Map<String, dynamic> row, String decision) async {
    final home = widget.session.session;
    if (home == null) return;
    final l10n = AppLocalizations.of(context);
    try {
      await home.answerApproval(
        id: row['id'] as String,
        decision: decision,
        argsDigest: row['argsDigest'] as String? ?? '',
      );
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            decision == 'allow' ? l10n.approvalsAllowed : l10n.approvalsDenied,
          ),
        ),
      );
      await _refreshApprovals();
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.approvalsFailed('$e'))),
      );
    }
  }

  void _scrollToEnd() {
    void pin() {
      if (!mounted || !_scrollCtrl.hasClients) return;
      final max = _scrollCtrl.position.maxScrollExtent;
      if ((_scrollCtrl.offset - max).abs() < 1) return;
      _scrollCtrl.jumpTo(max);
    }

    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || !_scrollCtrl.hasClients) return;
      final max = _scrollCtrl.position.maxScrollExtent;
      _scrollCtrl.animateTo(
        max,
        duration: const Duration(milliseconds: 220),
        curve: Curves.easeOut,
      ).whenComplete(() {
        // Keyboard inset often lands one frame later — snap if we undershot.
        WidgetsBinding.instance.addPostFrameCallback((_) => pin());
      });
    });
  }

  void _markTurnStale(String turnId) {
    _staleTurnIds.add(turnId);
    // Bound growth if the daemon never emits finished for a cancelled turn.
    while (_staleTurnIds.length > 32) {
      _staleTurnIds.remove(_staleTurnIds.first);
    }
  }

  void _onTurnDelta(dynamic data) {
    if (data is! Map) return;
    final map = Map<String, dynamic>.from(data);
    // Ignore turns for other sessions (Home + Chats both stay mounted).
    final sid = map['sessionId']?.toString();
    if (sid == null || sid.isEmpty || sid != _sessionId) return;
    final tid = map['turnId']?.toString();
    if (tid == null || tid.isEmpty) return;
    if (_staleTurnIds.contains(tid)) return;
    // After cancel, `_turnId` is null — do not adopt a non-matching live turn
    // unless we have no expected id yet (first chunk of the turn we just started).
    if (_turnId != null && tid != _turnId) return;
    if (map['kind']?.toString() != 'text') return;
    final text = map['text']?.toString();
    if (text == null || text.isEmpty) return;
    if (!mounted) return;
    setState(() {
      _turnId = tid;
      final fmt = normalizeChatFormat(map['format']);
      if (fmt != null) _draftFormat = fmt;
      final path = map['artifactPath']?.toString();
      if (path != null && path.isNotEmpty) _draftArtifactPath = path;
      final art = map['artifactUrl']?.toString();
      if (art != null && art.isNotEmpty) _draftArtifactUrl = art;
      // Thin-client spill: `link` + artifactPath replaces the streamed draft (not append).
      if (fmt == 'link' && path != null && path.isNotEmpty) {
        _assistantDraft = text;
      } else {
        _assistantDraft = (_assistantDraft ?? '') + text;
      }
    });
    _scrollToEnd();
  }

  void _onTurnFinished(dynamic data) {
    if (!mounted) return;
    if (data is! Map) return;
    final sid = data['sessionId']?.toString();
    if (sid == null || sid.isEmpty || sid != _sessionId) return;
    final tid = data['turnId']?.toString();
    if (tid == null || tid.isEmpty) return;
    if (_staleTurnIds.remove(tid)) return;
    // Superseded by a newer send — ignore (do not clear the new turn's draft).
    if (_turnId != null && tid != _turnId) return;
    final status = data['status']?.toString() ?? '';
    final workflowSavedId = data['workflowSavedId']?.toString();
    if (status == 'ok') {
      _lastFinishedTurnId = tid;
    }
    // Follow-up send in RPC flight — leave optimistic UI alone (still record ok turn above).
    if (_sending) return;
    setState(() {
      final draft = _assistantDraft?.trim();
      Map<String, dynamic>? webGrounding;
      final wg = data['webGrounding'];
      if (wg is Map) webGrounding = Map<String, dynamic>.from(wg);
      if (draft != null && draft.isNotEmpty) {
        final bubble = ChatBubble(
          role: 'assistant',
          text: draft,
          format: _draftFormat ?? classifyChatFormat(draft),
          artifactPath: _draftArtifactPath,
          artifactUrl: _draftArtifactUrl,
          webGrounding: webGrounding,
          turnId: tid,
        );
        final last = _bubbles.isNotEmpty ? _bubbles.last : null;
        if (last != null &&
            last.role == 'assistant' &&
            last.turnId == tid &&
            assistantTranscriptTextCompatible(last.text, draft)) {
          _bubbles[_bubbles.length - 1] = ChatBubble(
            role: 'assistant',
            text: draft.length >= last.text.length ? draft : last.text,
            format: bubble.format ?? last.format,
            artifactPath: bubble.artifactPath ?? last.artifactPath,
            artifactUrl: bubble.artifactUrl ?? last.artifactUrl,
            webGrounding: webGrounding ?? last.webGrounding,
            turnId: tid,
            messageId: last.messageId,
            media: last.media,
          );
        } else {
          _bubbles.add(bubble);
        }
      }
      _assistantDraft = null;
      _draftFormat = null;
      _draftArtifactPath = null;
      _draftArtifactUrl = null;
      _turnId = null;
      _sending = false;
    });
    final sessionId = _sessionId;
    if (sessionId != null) {
      unawaited(_reloadTranscript(sessionId));
    }
    if (!_singleThread) unawaited(_loadSessionList());
    unawaited(_refreshApprovals());
    unawaited(_refreshChoices());
    if (_isSchedules) unawaited(_refreshPendingSchedule());
    // Soft-fallback may recover; refresh predicted seed when live chip absent.
    unawaited(_seedRouteChip());
    _scrollToEnd();
    if (workflowSavedId != null && workflowSavedId.isNotEmpty) {
      _showWorkflowSavedSnack(
        AppLocalizations.of(context).chatWorkflowAutoSaved(workflowSavedId),
        workflowSavedId,
      );
    }
  }

  void _showWorkflowSavedSnack(String message, String workflowId) {
    if (!mounted) return;
    final l10n = AppLocalizations.of(context);
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(message),
        action: SnackBarAction(
          label: l10n.chatOpenWorkflow,
          onPressed: () => _openWorkflowEditor(workflowId),
        ),
      ),
    );
  }

  Future<void> _openWorkflowEditor(String workflowId) async {
    if (!mounted || workflowId.isEmpty) return;
    await Navigator.of(context).push(
      MaterialPageRoute(
        builder: (_) => WorkflowEditorPage(
          session: widget.session,
          workflowId: workflowId,
        ),
      ),
    );
  }

  Future<({bool confirmed, bool suggestKeyword})> _confirmSaveWorkflowFromTurn() async {
    final l10n = AppLocalizations.of(context);
    var suggestKeyword = false;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) {
        return StatefulBuilder(
          builder: (ctx, setLocal) {
            return AlertDialog(
              title: Text(l10n.chatSaveWorkflowTurnConfirmTitle),
              content: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(l10n.chatSaveWorkflowTurnConfirmBody),
                  const SizedBox(height: 12),
                  CheckboxListTile(
                    contentPadding: EdgeInsets.zero,
                    controlAffinity: ListTileControlAffinity.leading,
                    title: Text(
                      l10n.chatSaveWorkflowSuggestKeyword,
                      style: Theme.of(ctx).textTheme.bodyMedium,
                    ),
                    value: suggestKeyword,
                    onChanged: (v) => setLocal(() => suggestKeyword = v == true),
                  ),
                ],
              ),
              actions: [
                TextButton(
                  onPressed: () => Navigator.pop(ctx, false),
                  child: Text(l10n.chatCancel),
                ),
                FilledButton(
                  onPressed: () => Navigator.pop(ctx, true),
                  child: Text(l10n.chatSaveWorkflowTurn),
                ),
              ],
            );
          },
        );
      },
    );
    return (confirmed: confirmed == true, suggestKeyword: suggestKeyword);
  }

  Future<void> _saveLastTurnAsWorkflow() async {
    final home = widget.session.session;
    final accountId = widget.session.accountId;
    final l10n = AppLocalizations.of(context);
    final turnId = _lastFinishedTurnId;
    final sessionId = _sessionId;
    if (home == null || accountId == null || turnId == null || turnId.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.chatSaveWorkflowTurnNone)),
      );
      return;
    }
    final dialog = await _confirmSaveWorkflowFromTurn();
    if (!dialog.confirmed || !mounted) return;
    try {
      final body = await home.putWorkflowFromTurn(
        accountId: accountId,
        turnId: turnId,
        sessionId: sessionId,
        suggestKeyword: dialog.suggestKeyword,
      );
      if (!mounted) return;
      if (body['ok'] != true) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(body['message']?.toString() ?? 'Save failed')),
        );
        return;
      }
      final wid = body['id']?.toString() ?? '';
      _showWorkflowSavedSnack(
        l10n.chatSaveWorkflowTurnDone(wid),
        wid,
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    }
  }

  void _armPendingScheduleExpiry(Map<String, dynamic>? pending) {
    _pendingScheduleExpiry?.cancel();
    _pendingScheduleExpiry = null;
    if (pending == null) return;
    final raw = pending['expiresAt']?.toString();
    if (raw == null || raw.isEmpty) return;
    final at = DateTime.tryParse(raw);
    if (at == null) return;
    final delay = at.difference(DateTime.now());
    if (delay <= Duration.zero) return;
    _pendingScheduleExpiry = Timer(delay + const Duration(milliseconds: 50), () {
      if (!mounted) return;
      if (_pendingSchedule == null) return;
      setState(() => _pendingSchedule = null);
    });
  }

  /// Desktop parity: `listSessions[].pendingSchedule` for Confirm/Cancel card.
  Future<void> _refreshPendingSchedule() async {
    if (!_isSchedules) {
      if (mounted && _pendingSchedule != null) {
        setState(() => _pendingSchedule = null);
      }
      return;
    }
    final home = widget.session.session;
    final accountId = widget.session.accountId;
    final sessionId = _sessionId;
    if (home == null ||
        accountId == null ||
        accountId.isEmpty ||
        sessionId == null ||
        sessionId.isEmpty) {
      _armPendingScheduleExpiry(null);
      if (mounted) setState(() => _pendingSchedule = null);
      return;
    }
    try {
      final body = await home.listSessions(accountId: accountId);
      final raw = body['sessions'];
      Map<String, dynamic>? pending;
      if (raw is List) {
        for (final s in raw) {
          if (s is! Map) continue;
          if (s['sessionId']?.toString() != sessionId) continue;
          final ps = s['pendingSchedule'];
          if (ps is Map) {
            pending = Map<String, dynamic>.from(ps);
          }
          break;
        }
      }
      // Hide TTL-expired / malformed (same as desktop scheduleCardHtml).
      if (pending != null) {
        final pid = pending['proposalId']?.toString() ?? '';
        if (pid.isEmpty) {
          pending = null;
        } else {
          final exp = pending['expiresAt']?.toString();
          final at = exp != null && exp.isNotEmpty ? DateTime.tryParse(exp) : null;
          if (at != null && at.isBefore(DateTime.now())) {
            pending = null;
          }
        }
      }
      if (!mounted) return;
      _armPendingScheduleExpiry(pending);
      setState(() => _pendingSchedule = pending);
    } catch (_) {
      /* keep prior card */
    }
  }

  Future<void> _answerPendingSchedule({required bool confirm}) async {
    final home = widget.session.session;
    final accountId = widget.session.accountId;
    final pending = _pendingSchedule;
    final proposalId = pending?['proposalId']?.toString();
    if (home == null ||
        accountId == null ||
        proposalId == null ||
        proposalId.isEmpty ||
        _scheduleCardBusy) {
      return;
    }
    final l10n = AppLocalizations.of(context);
    setState(() => _scheduleCardBusy = true);
    try {
      if (confirm) {
        await home.confirmSchedule(
          accountId: accountId,
          proposalId: proposalId,
        );
      } else {
        await home.cancelScheduleProposal(
          accountId: accountId,
          proposalId: proposalId,
        );
      }
      if (!mounted) return;
      _armPendingScheduleExpiry(null);
      setState(() {
        _pendingSchedule = null;
        _scheduleCardBusy = false;
      });
      _reportNeedsYouToShell();
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            confirm
                ? l10n.scheduleCardConfirmedToast
                : l10n.scheduleCardCanceledToast,
          ),
        ),
      );
      if (_effectiveSchedulesPane == 'histories') {
        unawaited(_refreshScheduleHistories());
      }
    } catch (e) {
      if (!mounted) return;
      setState(() => _scheduleCardBusy = false);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.scheduleCardFailed)),
      );
    }
  }


  Future<void> _reloadTranscript(String sessionId) async {
    final home = widget.session.session;
    final accountId = widget.session.accountId;
    if (home == null || accountId == null) {
      throw StateError('not connected');
    }
    final epoch = _transcriptEpoch;
    final body = await home.getTranscript(
      accountId: accountId,
      sessionId: sessionId,
      limit: 80,
    );
    final messages = body['messages'];
    if (messages is! List) {
      throw StateError('bad transcript');
    }
    // Discard if a newer send/cancel happened while we awaited.
    if (!mounted || epoch != _transcriptEpoch || _sending) return;
    if (_sessionId != null && sessionId != _sessionId) return;
    final next = <ChatBubble>[];
    for (final m in messages) {
      if (m is! Map) continue;
      final role = (m['role'] ?? m['speaker'] ?? 'unknown').toString();
      final text = (m['text'] ?? m['content'] ?? '').toString();
      final messageId = m['messageId']?.toString();
      final mediaRaw = m['media'];
      final media = <Map<String, dynamic>>[];
      if (mediaRaw is List) {
        for (final item in mediaRaw) {
          if (item is Map) media.add(Map<String, dynamic>.from(item));
        }
      }
      if (text.isEmpty && media.isEmpty) continue;
      final format = normalizeChatFormat(m['format']);
      final artifactPath = m['artifactPath']?.toString();
      final artifactUrl = m['artifactUrl']?.toString();
      final turnId = m['turnId']?.toString();
      Map<String, dynamic>? webGrounding;
      final wg = m['webGrounding'];
      if (wg is Map) webGrounding = Map<String, dynamic>.from(wg);
      next.add(ChatBubble(
        role: role,
        text: text,
        media: media,
        messageId: messageId,
        format: role == 'assistant' ? (format ?? classifyChatFormat(text)) : format,
        artifactPath: (artifactPath != null && artifactPath.isNotEmpty) ? artifactPath : null,
        artifactUrl: (artifactUrl != null && artifactUrl.isNotEmpty) ? artifactUrl : null,
        webGrounding: webGrounding,
        turnId: (turnId != null && turnId.isNotEmpty) ? turnId : null,
      ));
    }
    final coalesced = coalesceAssistantBubblesByTurnId(next);
    final merged = mergeTranscriptWithCurrent(_bubbles, coalesced);
    if (transcriptBubblesUiEqual(_bubbles, merged)) {
      return;
    }
    setState(() {
      _bubbles
        ..clear()
        ..addAll(merged);
    });
    _scrollToEnd();
  }

  /// Chats list: only user-messaged general sessions (hide schedule/inbound/empty).
  bool _isUserFacingGeneralChat(Map s) {
    final purpose = s['purpose']?.toString() ?? 'general';
    if (purpose != 'general') return false;
    final count = s['messageCount'];
    final n = count is num ? count.toInt() : 0;
    if (n <= 0) return false;
    final channel = s['channel']?.toString();
    if (channel != null && channel.isNotEmpty) return false;
    final title = (s['title']?.toString() ?? '').trim();
    if (title.isEmpty) return true;
    final lower = title.toLowerCase();
    if (lower.startsWith('schedule:')) return false;
    if (lower.startsWith('workflow-test:')) return false;
    if (lower == 'hatch') return false;
    if (lower.endsWith(' inbound')) return false;
    return true;
  }

  Future<void> _loadSessionList() async {
    if (_singleThread) return;
    final home = widget.session.session;
    final accountId = widget.session.accountId;
    if (home == null || accountId == null) return;
    if (mounted) setState(() => _sessionsLoading = true);
    try {
      final body = await home.listSessions(
        accountId: accountId,
        includeArchived: _showArchived,
      );
      final raw = body['sessions'];
      final rows = <Map<String, dynamic>>[];
      if (raw is List) {
        for (final s in raw) {
          if (s is! Map) continue;
          if (!_isUserFacingGeneralChat(s)) continue;
          final archived = s['archivedAt'] != null;
          if (_showArchived != archived) continue;
          rows.add(Map<String, dynamic>.from(s));
        }
      }
      if (!mounted) return;
      setState(() {
        _sessionRows = rows.take(40).toList();
        _sessionsLoading = false;
      });
    } catch (_) {
      if (mounted) setState(() => _sessionsLoading = false);
    }
  }

  Future<void> _startNewChat({bool askName = true}) async {
    if (_singleThread) return;
    if (_sending) {
      final l10n = AppLocalizations.of(context);
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(l10n.chatBusyTurn)));
      return;
    }
    final l10n = AppLocalizations.of(context);
    var title = '';
    if (askName) {
      final chosen = await _promptOptionalNewChatTitle(l10n);
      if (chosen == null || !mounted) return;
      title = chosen;
    }
    final accountId = widget.session.accountId;
    // ChatGPT-style: don't mint a session until the first send — avoids empty
    // list rows the user never messaged.
    if (accountId != null) {
      final prefs = await SharedPreferences.getInstance();
      await prefs.remove(_sessionStorageKey(accountId));
    }
    if (!mounted) return;
    setState(() {
      _sessionId = null;
      _pendingNewChatTitle = title;
      _bubbles.clear();
      _assistantDraft = null;
      _turnId = null;
      _showSessionList = false;
      _routeChip = null;
    });
    unawaited(_pruneAndReloadSessions());
    unawaited(_seedRouteChip(force: true));
  }

  /// Returns null on cancel; empty string = untitled (auto-title later).
  Future<String?> _promptOptionalNewChatTitle(AppLocalizations l10n) async {
    final controller = TextEditingController();
    final next = await showDialog<String>(
      context: context,
      builder: (ctx) {
        String? error;
        return StatefulBuilder(
          builder: (ctx, setLocal) {
            void createNamed() {
              final trimmed = controller.text.trim();
              if (trimmed.isEmpty) {
                setLocal(() => error = l10n.chatNewNeedName);
                return;
              }
              Navigator.of(ctx).pop(trimmed.length > 120 ? trimmed.substring(0, 120) : trimmed);
            }

            return AlertDialog(
              title: Text(l10n.chatNew),
              content: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(
                    l10n.chatNewNameHint,
                    style: Theme.of(ctx).textTheme.bodyMedium?.copyWith(
                      color: Theme.of(ctx).colorScheme.onSurface.withValues(alpha: 0.65),
                    ),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: controller,
                    autofocus: true,
                    maxLength: 120,
                    decoration: InputDecoration(
                      labelText: l10n.chatNewNamePrompt,
                      hintText: l10n.chatNewNamePlaceholder,
                      errorText: error,
                    ),
                    onChanged: (_) {
                      if (error != null) setLocal(() => error = null);
                    },
                    onSubmitted: (_) {
                      final trimmed = controller.text.trim();
                      // Enter: named if filled, otherwise start without name.
                      Navigator.of(ctx).pop(
                        trimmed.isEmpty
                            ? ''
                            : (trimmed.length > 120 ? trimmed.substring(0, 120) : trimmed),
                      );
                    },
                  ),
                ],
              ),
              actionsAlignment: MainAxisAlignment.end,
              actions: [
                TextButton(
                  onPressed: () => Navigator.of(ctx).pop(),
                  child: Text(l10n.chatCancel),
                ),
                TextButton(
                  onPressed: () => Navigator.of(ctx).pop(''),
                  child: Text(l10n.chatNewSkip),
                ),
                FilledButton(
                  onPressed: createNamed,
                  child: Text(l10n.chatNewCreate),
                ),
              ],
            );
          },
        );
      },
    );
    controller.dispose();
    if (next == null) return null;
    return next.trim().length > 120 ? next.trim().substring(0, 120) : next.trim();
  }

  Future<void> _pruneAndReloadSessions() async {
    final home = widget.session.session;
    final accountId = widget.session.accountId;
    if (home == null || accountId == null) {
      await _loadSessionList();
      return;
    }
    try {
      final body = await home.listSessions(accountId: accountId);
      final raw = body['sessions'];
      if (raw is List) {
        for (final s in raw) {
          if (s is! Map) continue;
          if ((s['purpose']?.toString() ?? 'general') != 'general') continue;
          final count = s['messageCount'];
          final n = count is num ? count.toInt() : 0;
          if (n > 0) continue;
          final sid = s['sessionId']?.toString();
          if (sid == null || sid.isEmpty || sid == _sessionId) continue;
          await home.removeSession(accountId: accountId, sessionId: sid);
        }
      }
    } catch (_) {
      /* best-effort cleanup */
    }
    await _loadSessionList();
  }

  Future<void> _renamePendingOrSession({String? sessionId, String? currentTitle}) async {
    if (_singleThread) return;
    if (_sending) {
      final l10n = AppLocalizations.of(context);
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(l10n.chatBusyTurn)));
      return;
    }
    final l10n = AppLocalizations.of(context);
    // Named New chat before first send — edit the pending title locally.
    if (sessionId == null || sessionId.isEmpty) {
      final controller = TextEditingController(text: _pendingNewChatTitle);
      final next = await showDialog<String>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text(l10n.chatRenameAction),
          content: TextField(
            controller: controller,
            autofocus: true,
            maxLength: 120,
            decoration: InputDecoration(
              labelText: l10n.chatRenamePrompt,
              hintText: l10n.chatNewNamePlaceholder,
            ),
            onSubmitted: (v) => Navigator.of(ctx).pop(v),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(ctx).pop(),
              child: Text(MaterialLocalizations.of(ctx).cancelButtonLabel),
            ),
            FilledButton(
              onPressed: () => Navigator.of(ctx).pop(controller.text),
              child: Text(l10n.chatRenameAction),
            ),
          ],
        ),
      );
      controller.dispose();
      if (next == null || !mounted) return;
      final trimmed = next.trim();
      setState(() {
        _pendingNewChatTitle = trimmed.length > 120 ? trimmed.substring(0, 120) : trimmed;
      });
      return;
    }
    await _renameSession(sessionId, currentTitle: currentTitle);
  }

  Future<void> _renameSession(String sessionId, {String? currentTitle}) async {
    if (_singleThread) return;
    if (_sending) {
      final l10n = AppLocalizations.of(context);
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(l10n.chatBusyTurn)));
      return;
    }
    final home = widget.session.session;
    final accountId = widget.session.accountId;
    final l10n = AppLocalizations.of(context);
    if (home == null || accountId == null) return;
    final initial = (currentTitle ?? '').trim();
    final controller = TextEditingController(
      text: initial.isEmpty || initial == l10n.chatUntitled || initial == l10n.chatNew
          ? ''
          : initial,
    );
    final next = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(l10n.chatRenameAction),
        content: TextField(
          controller: controller,
          autofocus: true,
          maxLength: 120,
          decoration: InputDecoration(labelText: l10n.chatRenamePrompt),
          onSubmitted: (v) => Navigator.of(ctx).pop(v),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(),
            child: Text(l10n.chatCancel),
          ),
          FilledButton(
            onPressed: () => Navigator.of(ctx).pop(controller.text),
            child: Text(l10n.chatRenameAction),
          ),
        ],
      ),
    );
    controller.dispose();
    if (next == null || !mounted) return;
    final trimmed = next.trim();
    if (trimmed.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(l10n.chatRenameEmpty)));
      return;
    }
    try {
      final body = await home.renameSession(
        accountId: accountId,
        sessionId: sessionId,
        title: trimmed,
      );
      final title = body['title']?.toString() ?? trimmed;
      if (!mounted) return;
      setState(() {
        for (final s in _sessionRows) {
          if (s['sessionId']?.toString() == sessionId) {
            s['title'] = title;
          }
        }
      });
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(l10n.chatRenameDone)));
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    }
  }

  Future<void> _selectSession(String sessionId, {bool fromArchive = false}) async {
    if (_singleThread) return;
    if (_sending) {
      final l10n = AppLocalizations.of(context);
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(l10n.chatBusyTurn)));
      return;
    }
    final home = widget.session.session;
    final accountId = widget.session.accountId;
    if (fromArchive && home != null && accountId != null) {
      try {
        await home.unarchiveSession(accountId: accountId, sessionId: sessionId);
      } catch (e) {
        if (!mounted) return;
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
        return;
      }
    }
    await _persistSession(sessionId);
    if (!mounted) return;
    setState(() {
      _sessionId = sessionId;
      _pendingNewChatTitle = '';
      _bubbles.clear();
      _assistantDraft = null;
      _showSessionList = false;
      _showArchived = false;
      _routeChip = null;
    });
    unawaited(_seedRouteChip(force: true));
    try {
      await _reloadTranscript(sessionId);
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(AppLocalizations.of(context).chatError('$e'))),
      );
    }
  }

  Future<void> _unarchiveSession(String sessionId) async {
    final home = widget.session.session;
    final accountId = widget.session.accountId;
    final l10n = AppLocalizations.of(context);
    if (home == null || accountId == null) return;
    if (_sending) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(l10n.chatBusyTurn)));
      return;
    }
    try {
      await home.unarchiveSession(accountId: accountId, sessionId: sessionId);
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(l10n.chatUnarchiveDone)));
      await _loadSessionList();
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    }
  }

  Future<void> _openSessionList() async {
    if (_singleThread) return;
    setState(() {
      _showSessionList = true;
      _showArchived = false;
    });
    await _loadSessionList();
  }

  Future<void> _openArchivedList() async {
    if (_singleThread) return;
    setState(() {
      _showSessionList = true;
      _showArchived = true;
    });
    await _loadSessionList();
  }

  Future<void> _showTrashMenu() async {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    if (_sending) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(l10n.chatBusyTurn)));
      return;
    }
    final canAct = _sessionId != null || _pendingNewChatTitle.trim().isNotEmpty;
    final action = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      backgroundColor: theme.colorScheme.surface,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
      ),
      builder: (ctx) {
        final scheme = Theme.of(ctx).colorScheme;
        Widget tile({
          required IconData icon,
          required String label,
          required String value,
          bool enabled = true,
          bool danger = false,
        }) {
          final color = !enabled
              ? scheme.onSurface.withValues(alpha: 0.28)
              : danger
                  ? scheme.error
                  : scheme.onSurface;
          return ListTile(
            enabled: enabled,
            leading: Icon(icon, color: color, size: 22),
            title: Text(
              label,
              style: theme.textTheme.bodyLarge?.copyWith(
                color: color,
                fontWeight: danger ? FontWeight.w600 : FontWeight.w500,
              ),
            ),
            onTap: enabled ? () => Navigator.pop(ctx, value) : null,
            contentPadding: const EdgeInsets.symmetric(horizontal: 20, vertical: 2),
          );
        }

        return SafeArea(
          child: Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(20, 4, 20, 8),
                  child: Text(
                    l10n.chatTrashMenu,
                    style: theme.textTheme.titleSmall?.copyWith(
                      fontWeight: FontWeight.w700,
                      letterSpacing: -0.2,
                    ),
                  ),
                ),
                if (!_singleThread)
                  tile(
                    icon: Icons.drive_file_rename_outline,
                    label: l10n.chatRenameAction,
                    value: 'rename',
                    enabled: canAct,
                  ),
                if (!_singleThread)
                  tile(
                    icon: Icons.account_tree_outlined,
                    label: l10n.chatSaveWorkflowTurn,
                    value: 'save-workflow',
                    enabled: _sessionId != null && _lastFinishedTurnId != null,
                  ),
                tile(
                  icon: Icons.delete_sweep_outlined,
                  label: l10n.chatEmptyAction,
                  value: 'empty',
                  enabled: _sessionId != null && _bubbles.isNotEmpty,
                ),
                if (!_singleThread)
                  tile(
                    icon: Icons.archive_outlined,
                    label: l10n.chatArchiveAction,
                    value: 'archive',
                    enabled: _sessionId != null,
                  ),
                // Home / Schedules: no whole-chat delete — remove messages one-by-one.
                if (!_singleThread) ...[
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
                    child: Divider(
                      height: 1,
                      color: scheme.onSurface.withValues(alpha: 0.08),
                    ),
                  ),
                  tile(
                    icon: Icons.delete_outline,
                    label: l10n.chatRemoveAction,
                    value: 'remove',
                    enabled: canAct,
                    danger: true,
                  ),
                ],
              ],
            ),
          ),
        );
      },
    );
    if (!mounted || action == null) return;
    // Let the sheet finish dismissing before opening another route (iOS).
    await Future<void>.delayed(Duration.zero);
    if (!mounted) return;
    if (action == 'rename') {
      await _renamePendingOrSession(
        sessionId: _sessionId,
        currentTitle: _threadTitle(l10n),
      );
    } else if (action == 'save-workflow') {
      await _saveLastTurnAsWorkflow();
    } else if (action == 'empty') {
      await _emptyChat();
    } else if (action == 'archive') {
      await _archiveSession(_sessionId);
    } else if (action == 'remove') {
      if (_sessionId == null) {
        setState(() {
          _pendingNewChatTitle = '';
          _bubbles.clear();
          _assistantDraft = null;
          _showSessionList = true;
        });
        return;
      }
      await _removeSession(_sessionId);
    }
  }

  Future<bool> _confirm({
    required String title,
    required String body,
    required String confirmLabel,
    bool danger = false,
  }) async {
    final l10n = AppLocalizations.of(context);
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) {
        final scheme = Theme.of(ctx).colorScheme;
        return AlertDialog(
          title: Text(title),
          content: Text(body),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: Text(l10n.chatCancel),
            ),
            FilledButton(
              style: danger
                  ? FilledButton.styleFrom(
                      backgroundColor: scheme.error,
                      foregroundColor: scheme.onError,
                    )
                  : null,
              onPressed: () => Navigator.pop(ctx, true),
              child: Text(confirmLabel),
            ),
          ],
        );
      },
    );
    return ok == true;
  }

  Future<void> _emptyChat() async {
    final home = widget.session.session;
    final accountId = widget.session.accountId;
    final sessionId = _sessionId;
    final l10n = AppLocalizations.of(context);
    if (_sending) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(l10n.chatBusyTurn)));
      return;
    }
    if (home == null || accountId == null) return;
    if (sessionId == null) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.chatNoSession)),
      );
      return;
    }
    final ok = await _confirm(
      title: l10n.chatEmptyConfirmTitle,
      body: l10n.chatEmptyConfirmBody,
      confirmLabel: l10n.chatEmptyAction,
    );
    if (!ok || !mounted) return;
    try {
      await home.clearTranscript(accountId: accountId, sessionId: sessionId);
      if (!mounted) return;
      setState(() {
        _bubbles.clear();
        _assistantDraft = null;
      });
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.chatError('$e'))),
      );
    }
  }

  Future<void> _archiveSession(String? sessionId) async {
    if (_singleThread || sessionId == null || sessionId.isEmpty) return;
    final home = widget.session.session;
    final accountId = widget.session.accountId;
    final l10n = AppLocalizations.of(context);
    if (_sending) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(l10n.chatBusyTurn)));
      return;
    }
    if (home == null || accountId == null) return;
    final ok = await _confirm(
      title: l10n.chatArchiveConfirmTitle,
      body: l10n.chatArchiveConfirmBody,
      confirmLabel: l10n.chatArchiveAction,
    );
    if (!ok || !mounted) return;
    try {
      await home.archiveSession(accountId: accountId, sessionId: sessionId);
      if (!mounted) return;
      if (sessionId == _sessionId) {
        setState(() {
          _sessionId = null;
          _pendingNewChatTitle = '';
          _bubbles.clear();
          _assistantDraft = null;
          _showSessionList = true;
        });
        final prefs = await SharedPreferences.getInstance();
        await prefs.remove(_sessionStorageKey(accountId));
      }
      await _loadSessionList();
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.chatError('$e'))),
      );
    }
  }

  Future<void> _removeSession(String? sessionId) async {
    if (sessionId == null || sessionId.isEmpty) return;
    final home = widget.session.session;
    final accountId = widget.session.accountId;
    final l10n = AppLocalizations.of(context);
    if (_sending) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(l10n.chatBusyTurn)));
      return;
    }
    if (home == null || accountId == null) return;
    final ok = await _confirm(
      title: l10n.chatRemoveConfirmTitle,
      body: l10n.chatRemoveConfirmBody,
      confirmLabel: l10n.chatRemoveAction,
      danger: true,
    );
    if (!ok || !mounted) return;
    try {
      await home.removeSession(accountId: accountId, sessionId: sessionId);
      if (!mounted) return;
      if (sessionId == _sessionId) {
        setState(() {
          _sessionId = null;
          _pendingNewChatTitle = '';
          _bubbles.clear();
          _assistantDraft = null;
          if (!_singleThread) _showSessionList = true;
        });
        final prefs = await SharedPreferences.getInstance();
        await prefs.remove(_sessionStorageKey(accountId));
      }
      if (!_singleThread) await _loadSessionList();
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.chatRemoveDone)),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.chatError('$e'))),
      );
    }
  }

  Future<void> _copyBubble(ChatBubble b) async {
    final text = chatCopyTextForBubble(b);
    if (text.isEmpty) return;
    final l10n = AppLocalizations.of(context);
    await Clipboard.setData(ClipboardData(text: text));
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(l10n.chatCopied)),
    );
  }

  Future<void> _deleteBubble(ChatBubble b) async {
    final home = widget.session.session;
    final accountId = widget.session.accountId;
    final sessionId = _sessionId;
    final messageId = b.messageId;
    final l10n = AppLocalizations.of(context);
    if (_sending) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(l10n.chatBusyTurn)));
      return;
    }
    if (home == null || accountId == null) return;
    if (sessionId == null) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.chatNoSession)),
      );
      return;
    }
    if (messageId == null || messageId.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.chatDeleteFailed)),
      );
      return;
    }
    try {
      final result = await home.deleteTranscriptMessages(
        accountId: accountId,
        sessionId: sessionId,
        messageIds: [messageId],
      );
      final removed = result['removed'];
      if (removed is num && removed < 1) {
        throw StateError(l10n.chatDeleteFailed);
      }
      if (!mounted) return;
      setState(() => _bubbles.remove(b));
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.chatError('$e'))),
      );
    }
  }

  /// §9.5g.3 / P2-J — pick file(s), upload to jail, stash uri(s) on the form card.

  bool get _hasDataSpreadsheetPending =>
      _pendingFiles.any((f) => isDataSpreadsheetName(f.name));

  Future<void> _refreshLocalSqlReady({bool force = false}) async {
    final now = DateTime.now();
    if (!force &&
        _localSqlFetchedAt != null &&
        now.difference(_localSqlFetchedAt!) < const Duration(seconds: 15)) {
      return;
    }
    _localSqlFetchedAt = now;
    final home = widget.session.session;
    if (home == null) {
      if (mounted) setState(() => _localSqlReady = false);
      return;
    }
    try {
      final st = await home.getLocalSqlStatus();
      final ready = st['localSqlRuntime']?.toString() == 'ready';
      if (mounted) setState(() => _localSqlReady = ready);
    } catch (_) {
      if (mounted) setState(() => _localSqlReady = false);
    }
  }

  void _seedComposer(String text) {
    _textCtrl.value = TextEditingValue(
      text: text,
      selection: TextSelection.collapsed(offset: text.length),
    );
    _inputFocus.requestFocus();
  }

  void _openFilesForDuckdb() {
    final l10n = AppLocalizations.of(context);
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(l10n.chatDataAssistNeedDuckdb)),
    );
    unawaited(
      Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (_) => SystemScreen(
            session: widget.session,
            initialTab: 1,
          ),
        ),
      ),
    );
  }


  Future<void> _toggleVoice() async {
    final l10n = AppLocalizations.of(context);
    if (!_speechAvailable) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.chatVoiceUnsupported)),
      );
      return;
    }
    if (_listening) {
      await _speech.stop();
      setState(() => _listening = false);
      return;
    }
    setState(() => _listening = true);
    await _speech.listen(
      onResult: (result) {
        if (!mounted) return;
        setState(() {
          _textCtrl.text = result.recognizedWords;
          _textCtrl.selection = TextSelection.collapsed(
            offset: _textCtrl.text.length,
          );
        });
      },
      listenOptions: SpeechListenOptions(
        partialResults: true,
        cancelOnError: true,
      ),
    );
  }

  Future<void> _cancelTurn() async {
    final home = widget.session.session;
    final turnId = _turnId;
    if (home == null || turnId == null) return;
    _markTurnStale(turnId);
    _transcriptEpoch++;
    try {
      await home.cancelTurn(turnId: turnId);
    } catch (_) {}
    if (mounted) {
      setState(() {
        _sending = false;
        _turnId = null;
        _assistantDraft = null;
        _draftFormat = null;
        _draftArtifactPath = null;
        _draftArtifactUrl = null;
      });
    }
  }

  /// Send is non-blocking: show the user bubble immediately, return the composer
  /// as soon as `home.sendMessage` acknowledges start, and stream the reply via
  /// events. A new send while a turn is active cancels the prior turn first.
  // --- send / turn -------------------------------------------------------

  Future<void> _send() async {
    final home = widget.session.session;
    final accountId = widget.session.accountId;
    final text = _textCtrl.text.trim();
    final l10n = AppLocalizations.of(context);
    final hasMedia = _pendingFiles.isNotEmpty;
    if (home == null || accountId == null) {
      setState(() {
        _bubbles.add(ChatBubble(
          role: 'system',
          text: accountId == null ? l10n.chatNeedAccount : l10n.chatEmptyMessage,
        ));
      });
      return;
    }
    if (text.isEmpty && !hasMedia) {
      setState(() {
        _bubbles.add(ChatBubble(role: 'system', text: l10n.chatEmptyMessage));
      });
      return;
    }
    if (_sending) return; // brief RPC lock only — not the whole turn
    if (_listening) {
      await _speech.stop();
      if (mounted) setState(() => _listening = false);
    }

    // Cancel in-flight turn so a follow-up message can start immediately.
    if (_turnId != null) {
      final prev = _turnId!;
      _markTurnStale(prev);
      _transcriptEpoch++;
      setState(() {
        _turnId = null;
        _assistantDraft = null;
        _draftFormat = null;
        _draftArtifactPath = null;
        _draftArtifactUrl = null;
      });
      try {
        await home.cancelTurn(turnId: prev);
      } catch (_) {}
      if (!mounted) return;
    }

    final localFiles = List<PendingAttach>.from(_pendingFiles);
    final displayText = text.isEmpty ? l10n.chatAttachedOnly : text;
    // Optimistic UI before any network — never wait on the model for this paint.
    _transcriptEpoch++;
    setState(() {
      _bubbles.add(ChatBubble(role: 'user', text: displayText, media: [
        for (final f in localFiles)
          {
            'kind': 'file',
            'fileName': f.name,
            if (f.mimeType != null) 'mimeType': f.mimeType,
            'bytes': f.size,
          },
      ]));
      _assistantDraft = '';
      _textCtrl.clear();
      _pendingFiles.clear();
      _sending = true;
    });
    _scrollToEnd();

    try {
      await _ensureSubscribed();
      if (!mounted) return;
      final media = <Map<String, dynamic>>[];
      for (final item in localFiles) {
        final up = await home.uploadChatMedia(
          accountId: accountId,
          fileName: item.name,
          contentBase64: base64Encode(item.bytes),
          mimeType: item.mimeType,
        );
        media.add({
          'kind': up['kind'],
          'uri': up['uri'],
          'fileName': up['fileName'] ?? item.name,
          if (up['mimeType'] != null) 'mimeType': up['mimeType'],
          if (up['bytes'] != null) 'bytes': up['bytes'],
        });
      }
      if (media.isNotEmpty && mounted) {
        // Swap optimistic attach chips for server uris once upload finishes.
        setState(() {
          for (var i = _bubbles.length - 1; i >= 0; i--) {
            if (_bubbles[i].role == 'user' &&
                _bubbles[i].text == displayText) {
              _bubbles[i] = ChatBubble(
                role: 'user',
                text: displayText,
                media: media,
                messageId: _bubbles[i].messageId,
              );
              break;
            }
          }
        });
      }
      final sessionId = await _ensureSessionId();
      if (sessionId == null) throw StateError('no sessionId');
      if (!mounted) return;
      final clientContext = await buildClientContext(context);
      final sent = await home.sendMessage(
        accountId: accountId,
        sessionId: sessionId,
        text: text,
        media: media.isEmpty ? null : media,
        clientContext: clientContext,
      );
      if (!mounted) return;
      final turnId = sent['turnId']?.toString();
      final status = sent['status']?.toString();
      if (status != null && status != 'started' && status != 'ok') {
        setState(() {
          _bubbles.add(ChatBubble(role: 'system', text: l10n.chatStatus(status)));
          _assistantDraft = null;
          _turnId = null;
          _sending = false;
        });
        return;
      }
      // Unlock composer immediately — reply streams via home:turn-delta / finished.
      // Do NOT reload transcript here: the user line is written in the background
      // turn and a premature getTranscript would wipe the optimistic bubble.
      setState(() {
        if (turnId != null && turnId.isNotEmpty) {
          // Keep an early delta's turn id if it already matched; otherwise adopt.
          _turnId = turnId;
        }
        _sending = false;
      });
      if (!_singleThread) unawaited(_loadSessionList());
      unawaited(_refreshApprovals());
      unawaited(_refreshChoices());
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _bubbles.add(ChatBubble(role: 'system', text: l10n.chatError('$e')));
        _assistantDraft = null;
        _turnId = null;
        _sending = false;
      });
    }
  }

  String _threadTitle(AppLocalizations l10n) {
    if (_isHome) return l10n.navHomeChat;
    if (_isSchedules) return l10n.navSchedulesChat;
    if (_showSessionList) {
      return _showArchived ? l10n.chatArchivedTitle : l10n.navChat;
    }
    if (_sessionId == null) {
      final pending = _pendingNewChatTitle.trim();
      return pending.isEmpty ? l10n.chatNew : pending;
    }
    for (final s in _sessionRows) {
      if (s['sessionId']?.toString() == _sessionId) {
        final t = s['title']?.toString().trim();
        if (t != null && t.isNotEmpty) return t;
      }
    }
    for (final b in _bubbles) {
      if (b.role == 'user' && b.text.trim().isNotEmpty) {
        final t = b.text.trim().replaceAll(RegExp(r'\s+'), ' ');
        return t.length > 40 ? '${t.substring(0, 40)}…' : t;
      }
    }
    return l10n.chatUntitled;
  }

  // --- build -------------------------------------------------------------

  @override
  Widget build(BuildContext context) {
    final draft = _assistantDraft;
    final theme = Theme.of(context);
    final l10n = AppLocalizations.of(context);
    final connected = widget.session.isConnected;
    final empty = _bubbles.isEmpty && (draft == null || draft.isEmpty);

    if (!connected) {
      // Hub Histories: slim connect (Jobs/Scenes parity) — not the full chat guide.
      if (widget.embedInSchedulesHub && _effectiveSchedulesPane == 'histories') {
        final saved = widget.session.hasSavedPairing;
        final showBtn =
            !widget.deferOfflineActions && widget.onRequestConnect != null;
        return Center(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  l10n.remindersNeedConnect,
                  textAlign: TextAlign.center,
                  style: theme.textTheme.bodyMedium,
                ),
                if (showBtn) ...[
                  const SizedBox(height: 16),
                  FilledButton(
                    onPressed:
                        widget.session.busy ? null : widget.onRequestConnect,
                    child: Text(
                      saved ? l10n.shellReconnect : l10n.shellConnect,
                    ),
                  ),
                ],
              ],
            ),
          ),
        );
      }
      return ChatConnectGuide(
        hasSavedPairing: widget.session.hasSavedPairing,
        busy: widget.session.busy,
        error: widget.session.error,
        onConnect: widget.onRequestConnect,
        onPairAgain: widget.onRequestPairAgain,
        showActions: !widget.deferOfflineActions,
      );
    }

    final needsYouCount = _needsYouCount;
    // Don't flash "Needs you · 0" while a refresh is in flight with no items.
    final hasNeedsYou = needsYouCount > 0;

    if (!_singleThread && _showSessionList) {
      return Column(
        children: [
          _chatListTabs(l10n, theme),
          if (hasNeedsYou) _needsYouPanel(l10n, theme, needsYouCount),
          Expanded(child: _sessionList(l10n, theme)),
        ],
      );
    }

    final showSchedulesHistories =
        _isSchedules && _effectiveSchedulesPane == 'histories';

    return Column(
      children: [
        if (!_singleThread) _threadChrome(l10n, theme),
        if (widget.showHomeModeToggle && widget.purpose == 'general')
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 8, 12, 0),
            child: SegmentedButton<bool>(
              segments: [
                ButtonSegment(value: false, label: Text(l10n.navChat)),
                ButtonSegment(value: true, label: Text(l10n.navHomeChat)),
              ],
              selected: {_preferHome},
              onSelectionChanged: (s) {
                final next = s.first;
                if (next == _preferHome) return;
                setState(() {
                  _preferHome = next;
                  _teardownSubs();
                  _sessionId = null;
                  _pendingNewChatTitle = '';
                  _subscribed = false;
                  _boundSession = widget.session.session;
                  _bubbles.clear();
                  _pendingFiles.clear();
                  _pendingSchedule = null;
                  _sessionPlan = null;
                });
                _reportNeedsYouToShell();
                _ensureSubscribed();
                unawaited(_restoreSession());
                unawaited(_refreshApprovals());
                unawaited(_refreshChoices());
                if (_isHome) unawaited(_loadBoundSources());
              },
            ),
          ),
        if (_isSchedules && !widget.embedInSchedulesHub)
          _schedulesPaneTabs(l10n, theme),
        if (showSchedulesHistories)
          Expanded(child: _schedulesHistoriesBody(l10n, theme))
        else ...[
        if (_isHome && _boundSources.isNotEmpty)
          SizedBox(
            height: 44,
            child: ListView(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.fromLTRB(12, 8, 12, 0),
              children: [
                for (final s in _boundSources)
                  Padding(
                    padding: const EdgeInsets.only(right: 6),
                    child: Chip(
                      label: Text(
                        s['name']?.toString() ??
                            s['objectId']?.toString() ??
                            s['sourceId']?.toString() ??
                            '?',
                      ),
                      visualDensity: VisualDensity.compact,
                    ),
                  ),
              ],
            ),
          ),
        Expanded(
          child: empty
              ? Center(
                  child: Padding(
                    padding: const EdgeInsets.all(32),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(
                          _isHome
                              ? Icons.home_outlined
                              : _isSchedules
                                  ? Icons.event_outlined
                                  : Icons.chat_bubble_outline,
                          size: 40,
                          color: theme.colorScheme.primary.withValues(alpha: 0.45),
                        ),
                        const SizedBox(height: 12),
                        Text(
                          _isHome
                              ? l10n.homeChatEmptyTitle
                              : _isSchedules
                                  ? l10n.schedulesChatEmptyTitle
                                  : l10n.chatEmptyTitle,
                          style: theme.textTheme.titleMedium?.copyWith(
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                        const SizedBox(height: 6),
                        Text(
                          _isHome
                              ? l10n.homeChatEmptyHint
                              : _isSchedules
                                  ? l10n.schedulesChatEmptyHint
                                  : l10n.chatEmptyHint,
                          textAlign: TextAlign.center,
                          style: theme.textTheme.bodySmall,
                        ),
                      ],
                    ),
                  ),
                )
              : RefreshIndicator(
                  onRefresh: () async {
                    await _refreshApprovals();
                    await _refreshChoices();
                  },
                  child: ListView.builder(
                    controller: _scrollCtrl,
                    keyboardDismissBehavior:
                        ScrollViewKeyboardDismissBehavior.onDrag,
                    padding: const EdgeInsets.fromLTRB(16, 12, 16, 16),
                    itemCount: _bubbles.length +
                        (draft != null && draft.isNotEmpty ? 1 : 0),
                    itemBuilder: (_, i) {
                      if (i < _bubbles.length) return _bubble(_bubbles[i]);
                      return _bubble(ChatBubble(
                        role: 'assistant',
                        text: draft!,
                        format: _draftFormat ?? classifyChatFormat(draft),
                        artifactPath: _draftArtifactPath,
                        artifactUrl: _draftArtifactUrl,
                      ));
                    },
                  ),
                ),
        ),
        ..._composerFooter(
          theme: theme,
          l10n: l10n,
          hasNeedsYou: hasNeedsYou,
          needsYouCount: needsYouCount,
        ),
        ], // schedules chat pane (not histories)
      ],
    );
  }

  // --- needs-you cards ---------------------------------------------------

  Widget _scheduleCard(
    Map<String, dynamic> pending,
    AppLocalizations l10n,
    ThemeData theme,
  ) {
    final proposalId = pending['proposalId']?.toString() ?? '';
    if (proposalId.isEmpty) return const SizedBox.shrink();
    final when = pending['resolvedLocal']?.toString() ?? '';
    final msg = (pending['message'] ?? pending['name'])?.toString() ?? '';
    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      color: theme.colorScheme.secondaryContainer.withValues(alpha: 0.35),
      child: Padding(
        padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              l10n.scheduleCardTitle,
              style: theme.textTheme.titleSmall?.copyWith(
                fontWeight: FontWeight.w700,
              ),
            ),
            if (when.isNotEmpty) ...[
              const SizedBox(height: 6),
              Text(when, style: theme.textTheme.bodyMedium),
            ],
            if (msg.isNotEmpty) ...[
              const SizedBox(height: 4),
              Text(
                msg,
                style: theme.textTheme.bodySmall?.copyWith(
                  color: theme.colorScheme.onSurface.withValues(alpha: 0.7),
                ),
              ),
            ],
            const SizedBox(height: 10),
            Row(
              children: [
                FilledButton(
                  onPressed: _scheduleCardBusy
                      ? null
                      : () => unawaited(_answerPendingSchedule(confirm: true)),
                  child: Text(l10n.scheduleCardConfirm),
                ),
                const SizedBox(width: 8),
                OutlinedButton(
                  onPressed: _scheduleCardBusy
                      ? null
                      : () => unawaited(_answerPendingSchedule(confirm: false)),
                  child: Text(l10n.scheduleCardCancel),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Widget _choiceCard(Map<String, dynamic> row, AppLocalizations l10n, ThemeData theme) {
    final id = row['id']?.toString() ?? '';
    final selection = row['selection']?.toString() ?? 'one';
    final question = row['question']?.toString() ?? '';
    final expiry = _choiceExpiryLabel(row, l10n);
    final expired = expiry == l10n.choiceCardExpired;
    final optionsRaw = row['options'];
    final options = optionsRaw is List
        ? optionsRaw.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList()
        : <Map<String, dynamic>>[];

    Widget cancelBtn = OutlinedButton(
      onPressed: expired ? null : () => unawaited(_answerChoice(row, cancel: true)),
      child: Text(l10n.choiceCardCancel),
    );

    Widget body;
    if (expired) {
      body = Text(
        l10n.choiceCardExpiredHint,
        style: theme.textTheme.bodySmall?.copyWith(
          color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
        ),
      );
    } else if (row['purpose']?.toString() == 'outbound_handoff' &&
        isSafeHandoffOpenUrl(row['openUrl']?.toString() ?? '')) {
      final openUrl = row['openUrl']!.toString();
      final stepsRaw = row['steps'];
      final steps = stepsRaw is List
          ? stepsRaw.map((e) => e.toString()).where((s) => s.isNotEmpty).toList()
          : <String>[];
      final handoffTitle = row['title']?.toString();
      body = Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (handoffTitle != null && handoffTitle.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: Text(
                handoffTitle,
                style: theme.textTheme.bodySmall?.copyWith(
                  color: theme.colorScheme.onSurface.withValues(alpha: 0.7),
                ),
              ),
            ),
          if (steps.isNotEmpty)
            ...[
              for (var i = 0; i < steps.length; i++)
                Padding(
                  padding: const EdgeInsets.only(bottom: 4),
                  child: Text('${i + 1}. ${steps[i]}'),
                ),
              const SizedBox(height: 6),
            ],
          Text(
            l10n.choiceCardHandoffHint,
            style: theme.textTheme.bodySmall?.copyWith(
              color: theme.colorScheme.onSurface.withValues(alpha: 0.65),
            ),
          ),
          const SizedBox(height: 10),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              FilledButton(
                onPressed: () {
                  unawaited(openHandoffUrl(openUrl));
                  unawaited(_answerChoice(row, optionId: 'open'));
                },
                child: Text(l10n.choiceCardOpen),
              ),
              cancelBtn,
            ],
          ),
        ],
      );
    } else if (selection == 'form') {
      final fieldsRaw = row['fields'];
      final fields = fieldsRaw is List
          ? fieldsRaw.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList()
          : <Map<String, dynamic>>[];
      final ctrls = _choiceFormCtrls.putIfAbsent(id, () => <String, TextEditingController>{});
      final checks = _choiceFormChecks.putIfAbsent(id, () => <String, bool>{});
      final selects = _choiceFormSelects.putIfAbsent(id, () => <String, String>{});
      final files = _choiceFormFiles.putIfAbsent(id, () => <String, String>{});
      final fileNames = _choiceFormFileNames.putIfAbsent(id, () => <String, String>{});
      body = Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (final f in fields) ...[
            Builder(builder: (_) {
              final fid = f['id']?.toString() ?? '';
              final label = f['label']?.toString() ?? fid;
              final kind = f['kind']?.toString() ?? 'text';
              final sensitive = f['sensitive'] == true ||
                  kind == 'password' ||
                  kind == 'otp';
              if (kind == 'checkbox') {
                checks.putIfAbsent(fid, () => false);
                return CheckboxListTile(
                  dense: true,
                  contentPadding: EdgeInsets.zero,
                  value: checks[fid] ?? false,
                  title: Text(label),
                  onChanged: (v) {
                    setState(() => checks[fid] = v == true);
                  },
                );
              }
              if (kind == 'select') {
                final optsRaw = f['options'];
                final opts = optsRaw is List
                    ? optsRaw
                        .whereType<Map>()
                        .map((e) => Map<String, dynamic>.from(e))
                        .toList()
                    : <Map<String, dynamic>>[];
                final current = selects[fid] ??
                    (opts.isNotEmpty ? opts.first['value']?.toString() ?? '' : '');
                if (current.isNotEmpty) selects.putIfAbsent(fid, () => current);
                return Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: InputDecorator(
                    decoration: InputDecoration(
                      border: const OutlineInputBorder(),
                      isDense: true,
                      labelText: label,
                    ),
                    child: DropdownButtonHideUnderline(
                      child: DropdownButton<String>(
                        isExpanded: true,
                        value: selects[fid]?.isNotEmpty == true ? selects[fid] : null,
                        items: [
                          for (final o in opts)
                            DropdownMenuItem(
                              value: o['value']?.toString() ?? '',
                              child: Text(o['label']?.toString() ?? o['value']?.toString() ?? ''),
                            ),
                        ],
                        onChanged: (v) {
                          if (v == null) return;
                          setState(() => selects[fid] = v);
                        },
                      ),
                    ),
                  ),
                );
              }
              if (kind == 'file') {
                final chosen = fileNames[fid];
                final accept = f['accept']?.toString();
                final multiple = f['multiple'] == true;
                return Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: InputDecorator(
                    decoration: InputDecoration(
                      border: const OutlineInputBorder(),
                      isDense: true,
                      labelText: label,
                    ),
                    child: Wrap(
                      spacing: 4,
                      runSpacing: 4,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        TextButton(
                          onPressed: () => unawaited(
                            _pickFormFile(
                              choiceId: id,
                              fieldId: fid,
                              accept: accept,
                              multiple: multiple,
                            ),
                          ),
                          child: Text(l10n.choiceCardChooseFile),
                        ),
                        TextButton(
                          onPressed: () => unawaited(
                            _browseJailFormFile(
                              choiceId: id,
                              fieldId: fid,
                              accept: accept,
                              multiple: multiple,
                            ),
                          ),
                          child: Text(l10n.choiceCardBrowseJail),
                        ),
                        Text(
                          chosen?.isNotEmpty == true
                              ? chosen!
                              : l10n.choiceCardNoFile,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ],
                    ),
                  ),
                );
              }
              final ctrl = ctrls.putIfAbsent(fid, TextEditingController.new);
              return Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: TextField(
                  controller: ctrl,
                  obscureText: sensitive,
                  keyboardType: kind == 'otp'
                      ? TextInputType.number
                      : TextInputType.text,
                  maxLines: kind == 'textarea' ? 3 : 1,
                  decoration: InputDecoration(
                    border: const OutlineInputBorder(),
                    isDense: true,
                    labelText: label,
                  ),
                ),
              );
            }),
          ],
          const SizedBox(height: 4),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              FilledButton(
                onPressed: () {
                  final values = <String, dynamic>{};
                  for (final f in fields) {
                    final fid = f['id']?.toString() ?? '';
                    if (fid.isEmpty) continue;
                    final kind = f['kind']?.toString() ?? 'text';
                    final required = f['required'] == true;
                    if (kind == 'checkbox') {
                      values[fid] = checks[fid] == true;
                      continue;
                    }
                    if (kind == 'select') {
                      final v = selects[fid] ?? '';
                      if (v.isEmpty && required) {
                        ScaffoldMessenger.of(context).showSnackBar(
                          SnackBar(content: Text(l10n.choiceCardPickOne)),
                        );
                        return;
                      }
                      if (v.isNotEmpty) values[fid] = v;
                      continue;
                    }
                    if (kind == 'file') {
                      final v = files[fid] ?? '';
                      if (v.isEmpty && required) {
                        ScaffoldMessenger.of(context).showSnackBar(
                          SnackBar(content: Text(l10n.choiceCardPickOne)),
                        );
                        return;
                      }
                      if (v.isNotEmpty) values[fid] = v;
                      continue;
                    }
                    final v = ctrls[fid]?.text.trim() ?? '';
                    if (v.isEmpty && required) {
                      ScaffoldMessenger.of(context).showSnackBar(
                        SnackBar(content: Text(l10n.choiceCardPickOne)),
                      );
                      return;
                    }
                    if (v.isNotEmpty) values[fid] = v;
                  }
                  if (values.isEmpty) {
                    ScaffoldMessenger.of(context).showSnackBar(
                      SnackBar(content: Text(l10n.choiceCardPickOne)),
                    );
                    return;
                  }
                  unawaited(_answerChoice(row, fieldValues: values));
                },
                child: Text(l10n.choiceCardConfirm),
              ),
              cancelBtn,
            ],
          ),
        ],
      );
    } else if (selection == 'text') {
      final ctrl = _choiceTextCtrls.putIfAbsent(id, TextEditingController.new);
      body = Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          TextField(
            controller: ctrl,
            maxLines: row['multiline'] == true ? 4 : 2,
            decoration: InputDecoration(
              border: const OutlineInputBorder(),
              isDense: true,
              hintText: l10n.choiceCardTextPlaceholder,
            ),
          ),
          const SizedBox(height: 10),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              FilledButton(
                onPressed: () {
                  final text = ctrl.text.trim();
                  if (text.isEmpty) {
                    ScaffoldMessenger.of(context).showSnackBar(
                      SnackBar(content: Text(l10n.choiceCardPickOne)),
                    );
                    return;
                  }
                  unawaited(_answerChoice(row, text: text));
                },
                child: Text(l10n.choiceCardConfirm),
              ),
              cancelBtn,
            ],
          ),
        ],
      );
    } else if (selection == 'many') {
      final selected = _choiceManySelected.putIfAbsent(id, () => <String>{});
      body = Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (final o in options)
            CheckboxListTile(
              dense: true,
              contentPadding: EdgeInsets.zero,
              value: selected.contains(o['id']?.toString()),
              title: Text(o['label']?.toString() ?? ''),
              onChanged: (v) {
                setState(() {
                  final oid = o['id']?.toString();
                  if (oid == null) return;
                  if (v == true) {
                    selected.add(oid);
                  } else {
                    selected.remove(oid);
                  }
                });
              },
            ),
          const SizedBox(height: 4),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              FilledButton(
                onPressed: () {
                  if (selected.isEmpty) {
                    ScaffoldMessenger.of(context).showSnackBar(
                      SnackBar(content: Text(l10n.choiceCardPickOne)),
                    );
                    return;
                  }
                  unawaited(_answerChoice(row, optionIds: selected.toList()));
                },
                child: Text(l10n.choiceCardConfirm),
              ),
              cancelBtn,
            ],
          ),
        ],
      );
    } else {
      body = Wrap(
        spacing: 8,
        runSpacing: 8,
        children: [
          for (final o in options)
            o['destructive'] == true
                ? OutlinedButton(
                    style: OutlinedButton.styleFrom(
                      foregroundColor: theme.colorScheme.error,
                    ),
                    onPressed: () => unawaited(
                      _answerChoice(row, optionId: o['id']?.toString()),
                    ),
                    child: Text(o['label']?.toString() ?? ''),
                  )
                : FilledButton.tonal(
                    onPressed: () => unawaited(
                      _answerChoice(row, optionId: o['id']?.toString()),
                    ),
                    child: Text(o['label']?.toString() ?? ''),
                  ),
          cancelBtn,
        ],
      );
    }

    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      color: theme.colorScheme.secondaryContainer.withValues(alpha: expired ? 0.18 : 0.35),
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: Text(
                    question,
                    style: theme.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w700),
                  ),
                ),
                if (expiry != null)
                  Padding(
                    padding: const EdgeInsets.only(left: 8),
                    child: Chip(
                      label: Text(expiry),
                      visualDensity: VisualDensity.compact,
                      labelStyle: theme.textTheme.labelSmall,
                    ),
                  ),
              ],
            ),
            const SizedBox(height: 10),
            body,
          ],
        ),
      ),
    );
  }

  Widget _approvalCard(Map<String, dynamic> row, AppLocalizations l10n, ThemeData theme) {
    return ChatApprovalCard(
      row: row,
      onAllow: () => unawaited(_answer(row, 'allow')),
      onDeny: () => unawaited(_answer(row, 'deny')),
    );
  }

  /// Sticky Needs-you strip + attach chips + data-assist + composer row.

  String? _choiceExpiryLabel(Map<String, dynamic> row, AppLocalizations l10n) {
    final raw = row['expiresAt']?.toString();
    if (raw == null || raw.isEmpty) return null;
    final ms = DateTime.tryParse(raw)?.difference(DateTime.now()).inMilliseconds;
    if (ms == null) return null;
    if (ms <= 0) return l10n.choiceCardExpired;
    final mins = (ms / 60000).ceil().clamp(1, 9999);
    return l10n.choiceCardExpiresIn(mins);
  }

  Widget _sessionPlanChip(ThemeData theme) {
    final plan = _sessionPlan;
    if (plan == null) return const SizedBox.shrink();
    final entries = plan['entries'];
    final list = entries is List
        ? entries.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList()
        : <Map<String, dynamic>>[];
    final done = list
        .where((e) => e['status'] == 'completed' || e['status'] == 'cancelled')
        .length;
    final phase = plan['phase']?.toString() ?? '';
    final hop = plan['hopCount'] ?? 0;
    final budget = plan['hopBudget'] ?? 0;
    final phaseLabel = phase == 'awaiting_confirm'
        ? 'Confirm to run'
        : phase == 'executing'
            ? 'Working'
            : 'Planning';
    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      child: Padding(
        padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'Plan · $done/${list.length} · hop $hop/$budget · $phaseLabel',
              style: theme.textTheme.labelLarge,
            ),
            if (list.isNotEmpty) ...[
              const SizedBox(height: 6),
              ...list.take(8).map((e) {
                final status = e['status']?.toString() ?? 'pending';
                final mark = status == 'completed'
                    ? '✓'
                    : status == 'in_progress'
                        ? '…'
                        : status == 'cancelled'
                            ? '–'
                            : '○';
                return Padding(
                  padding: const EdgeInsets.only(top: 2),
                  child: Text(
                    '$mark ${e['content'] ?? ''}',
                    style: theme.textTheme.bodySmall,
                  ),
                );
              }),
            ],
          ],
        ),
      ),
    );
  }

  Widget _underlineTabs({
    required ThemeData theme,
    required List<({String id, String label})> tabs,
    required String selectedId,
    required ValueChanged<String> onSelect,
    Widget? trailing,
  }) {
    Widget tab(String id, String label) {
      final selected = selectedId == id;
      return Expanded(
        child: InkWell(
          onTap: _sending
              ? null
              : () {
                  if (id == selectedId) return;
                  onSelect(id);
                },
          child: Container(
            alignment: Alignment.center,
            padding: const EdgeInsets.symmetric(vertical: 12),
            decoration: BoxDecoration(
              border: Border(
                bottom: BorderSide(
                  width: 2,
                  color: selected ? theme.colorScheme.primary : Colors.transparent,
                ),
              ),
            ),
            child: Text(
              label,
              style: theme.textTheme.labelLarge?.copyWith(
                color: selected
                    ? theme.colorScheme.primary
                    : theme.colorScheme.onSurface.withValues(alpha: 0.55),
                fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
              ),
            ),
          ),
        ),
      );
    }

    return Material(
      color: theme.scaffoldBackgroundColor,
      child: DecoratedBox(
        decoration: BoxDecoration(
          border: Border(
            bottom: BorderSide(color: theme.dividerColor.withValues(alpha: 0.6)),
          ),
        ),
        child: Row(
          children: [
            for (final t in tabs) tab(t.id, t.label),
            if (trailing != null) trailing,
          ],
        ),
      ),
    );
  }

  Widget _chatListTabs(AppLocalizations l10n, ThemeData theme) {
    return _underlineTabs(
      theme: theme,
      tabs: [
        (id: 'active', label: l10n.chatTabActive),
        (id: 'archived', label: l10n.chatTabArchived),
      ],
      selectedId: _showArchived ? 'archived' : 'active',
      onSelect: (id) {
        if (id == 'archived') {
          unawaited(_openArchivedList());
        } else {
          unawaited(_openSessionList());
        }
      },
    );
  }

  Widget _schedulesPaneTabs(AppLocalizations l10n, ThemeData theme) {
    // Schedules is a single durable thread — no whole-chat remove/empty menu.
    // Users delete messages one-by-one via the bubble delete control.
    return _underlineTabs(
      theme: theme,
      tabs: [
        (id: 'chat', label: l10n.schedulesChatTabChat),
        (id: 'histories', label: l10n.schedulesChatTabHistories),
      ],
      selectedId: _schedulesPane,
      onSelect: (id) {
        setState(() => _schedulesPane = id);
        if (id == 'histories') unawaited(_refreshScheduleHistories());
      },
    );
  }

  Widget _threadChrome(AppLocalizations l10n, ThemeData theme) {
    return Material(
      color: theme.scaffoldBackgroundColor,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(4, 0, 4, 0),
        child: Row(
          children: [
            IconButton(
              tooltip: l10n.navChat,
              onPressed: _sending ? null : () => unawaited(_openSessionList()),
              icon: const Icon(Icons.arrow_back, size: 20),
            ),
            Expanded(
              child: InkWell(
                onTap: _sending
                    ? null
                    : () {
                        unawaited(
                          _renamePendingOrSession(
                            sessionId: _sessionId,
                            currentTitle: _threadTitle(l10n),
                          ),
                        );
                      },
                child: Text(
                  _threadTitle(l10n),
                  style: theme.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w700),
                  overflow: TextOverflow.ellipsis,
                ),
              ),
            ),
            IconButton(
              tooltip: l10n.chatTrashMenu,
              onPressed: _sending ? null : _showTrashMenu,
              icon: const Icon(Icons.more_horiz, size: 20),
            ),
          ],
        ),
      ),
    );
  }

  Widget _newChatListItem(AppLocalizations l10n, ThemeData theme) {
    final scheme = theme.colorScheme;
    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 10, 12, 4),
      child: Material(
        color: scheme.primaryContainer.withValues(alpha: 0.55),
        borderRadius: BorderRadius.circular(14),
        child: InkWell(
          borderRadius: BorderRadius.circular(14),
          onTap: _sending ? null : _startNewChat,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
            child: Row(
              children: [
                Container(
                  width: 40,
                  height: 40,
                  decoration: BoxDecoration(
                    color: scheme.primary.withValues(alpha: 0.14),
                    shape: BoxShape.circle,
                  ),
                  child: Icon(Icons.add, size: 22, color: scheme.primary),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Text(
                    l10n.chatNew,
                    style: theme.textTheme.titleSmall?.copyWith(
                      fontWeight: FontWeight.w700,
                      color: scheme.primary,
                    ),
                  ),
                ),
                Icon(
                  Icons.chevron_right,
                  size: 20,
                  color: scheme.primary.withValues(alpha: 0.55),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _sessionListItem({
    required AppLocalizations l10n,
    required ThemeData theme,
    required Map<String, dynamic> session,
  }) {
    final scheme = theme.colorScheme;
    final sid = session['sessionId']?.toString() ?? '';
    final title = (session['title']?.toString().trim().isNotEmpty == true)
        ? session['title'].toString()
        : l10n.chatUntitled;
    final current = sid == _sessionId;
    final when = chatRelativeSessionTime(session['updatedAt']?.toString());

    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 3),
      child: Material(
        color: current
            ? scheme.primary.withValues(alpha: 0.08)
            : scheme.surfaceContainer,
        borderRadius: BorderRadius.circular(14),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: () => unawaited(_selectSession(sid, fromArchive: _showArchived)),
          child: Padding(
            padding: const EdgeInsets.fromLTRB(12, 10, 4, 10),
            child: Row(
              children: [
                Container(
                  width: 40,
                  height: 40,
                  decoration: BoxDecoration(
                    color: current
                        ? scheme.primary.withValues(alpha: 0.16)
                        : scheme.surfaceContainerHighest,
                    shape: BoxShape.circle,
                  ),
                  child: Icon(
                    _showArchived ? Icons.archive_outlined : Icons.chat_bubble_outline,
                    size: 18,
                    color: current
                        ? scheme.primary
                        : scheme.onSurface.withValues(alpha: 0.55),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        title,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: theme.textTheme.bodyLarge?.copyWith(
                          fontWeight: current ? FontWeight.w700 : FontWeight.w600,
                          letterSpacing: -0.2,
                        ),
                      ),
                      if (when.isNotEmpty) ...[
                        const SizedBox(height: 2),
                        Text(
                          when,
                          style: theme.textTheme.bodySmall?.copyWith(
                            color: scheme.onSurface.withValues(alpha: 0.45),
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
                PopupMenuButton<String>(
                  tooltip: l10n.chatTrashMenu,
                  icon: Icon(
                    Icons.more_horiz,
                    size: 20,
                    color: scheme.onSurface.withValues(alpha: 0.4),
                  ),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                  onSelected: (action) {
                    // Defer until the popup route has popped — otherwise iOS drops the confirm dialog.
                    WidgetsBinding.instance.addPostFrameCallback((_) {
                      if (!mounted) return;
                      if (action == 'rename') {
                        unawaited(_renameSession(sid, currentTitle: title));
                      } else if (action == 'archive') {
                        unawaited(_archiveSession(sid));
                      } else if (action == 'unarchive') {
                        unawaited(_unarchiveSession(sid));
                      } else if (action == 'remove') {
                        unawaited(_removeSession(sid));
                      }
                    });
                  },
                  itemBuilder: (ctx) {
                    final popScheme = Theme.of(ctx).colorScheme;
                    PopupMenuItem<String> item({
                      required String value,
                      required IconData icon,
                      required String label,
                      bool danger = false,
                    }) {
                      final color = danger ? popScheme.error : popScheme.onSurface;
                      return PopupMenuItem(
                        value: value,
                        child: Row(
                          children: [
                            Icon(icon, size: 20, color: color),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Text(
                                label,
                                style: theme.textTheme.bodyMedium?.copyWith(
                                  color: color,
                                  fontWeight: danger ? FontWeight.w600 : FontWeight.w500,
                                ),
                              ),
                            ),
                          ],
                        ),
                      );
                    }

                    if (_showArchived) {
                      return [
                        item(
                          value: 'unarchive',
                          icon: Icons.unarchive_outlined,
                          label: l10n.chatUnarchiveAction,
                        ),
                        const PopupMenuDivider(),
                        item(
                          value: 'remove',
                          icon: Icons.delete_outline,
                          label: l10n.chatRemoveAction,
                          danger: true,
                        ),
                      ];
                    }
                    return [
                      item(
                        value: 'rename',
                        icon: Icons.drive_file_rename_outline,
                        label: l10n.chatRenameAction,
                      ),
                      item(
                        value: 'archive',
                        icon: Icons.archive_outlined,
                        label: l10n.chatArchiveAction,
                      ),
                      const PopupMenuDivider(),
                      item(
                        value: 'remove',
                        icon: Icons.delete_outline,
                        label: l10n.chatRemoveAction,
                        danger: true,
                      ),
                    ];
                  },
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _sessionList(AppLocalizations l10n, ThemeData theme) {
    if (_sessionsLoading && _sessionRows.isEmpty) {
      return const Center(child: CircularProgressIndicator());
    }

    final showNew = !_showArchived;
    final sessions = _sessionRows;
    // Active: pinned New chat + sessions. Archived: sessions or empty hint.
    final itemCount = showNew
        ? 1 + (sessions.isEmpty ? 1 : sessions.length)
        : (sessions.isEmpty ? 1 : sessions.length);

    return RefreshIndicator(
      onRefresh: _loadSessionList,
      child: ListView.builder(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.only(bottom: 16),
        itemCount: itemCount,
        itemBuilder: (_, i) {
          if (showNew && i == 0) {
            return _newChatListItem(l10n, theme);
          }
          final sessionIndex = showNew ? i - 1 : i;
          if (sessions.isEmpty) {
            return Padding(
              padding: const EdgeInsets.fromLTRB(24, 28, 24, 12),
              child: Text(
                _showArchived ? l10n.chatArchivedEmpty : l10n.chatSessionsEmpty,
                textAlign: TextAlign.center,
                style: theme.textTheme.bodyMedium?.copyWith(
                  color: theme.colorScheme.onSurface.withValues(alpha: 0.5),
                ),
              ),
            );
          }
          return _sessionListItem(
            l10n: l10n,
            theme: theme,
            session: sessions[sessionIndex],
          );
        },
      ),
    );
  }

  // --- transcript bubbles ------------------------------------------------

  Widget _bubble(ChatBubble b) {
    final theme = Theme.of(context);
    final l10n = AppLocalizations.of(context);
    final bodyChildren = <Widget>[];
    if (b.role == 'user') {
      if (b.text.isNotEmpty) {
        bodyChildren.add(Text(b.text, style: theme.textTheme.bodyMedium));
      }
    } else if (b.role != 'system') {
      bodyChildren.addAll(_assistantBody(b, theme, l10n));
    }
    final runtimeMissing = b.webGrounding?['code']?.toString() == 'runtime_missing';
    return ChatMessageBubble(
      bubble: b,
      bodyChildren: bodyChildren,
      busy: _sending,
      onCopy: () => unawaited(_copyBubble(b)),
      onDelete: () => unawaited(_deleteBubble(b)),
      onOpenWebSearchSettings: runtimeMissing
          ? () {
              Navigator.of(context).push<void>(
                MaterialPageRoute<void>(
                  builder: (_) => ConnectionsScreen(
                    session: widget.session,
                    initialTabIndex: 4,
                  ),
                ),
              );
            }
          : null,
    );
  }

  /// Collapsed-by-default think tiles + visible reply (EnvoyCoder `_ThoughtTile` peer).
  List<Widget> _assistantBody(ChatBubble b, ThemeData theme, AppLocalizations l10n) {
    final segments = splitAssistantSegments(humanizeScheduleChatText(b.text));
    final format = b.format ?? classifyChatFormat(
      segments.where((s) => !s.isThink).map((s) => s.text).join(),
    );
    final out = <Widget>[];
    for (final seg in segments) {
      if (seg.isThink) {
        out.add(
          Theme(
            data: theme.copyWith(dividerColor: Colors.transparent),
            child: ExpansionTile(
              tilePadding: EdgeInsets.zero,
              childrenPadding: const EdgeInsets.only(bottom: 4),
              dense: true,
              visualDensity: VisualDensity.compact,
              title: Text(
                l10n.chatThought,
                style: theme.textTheme.bodySmall?.copyWith(
                  color: theme.colorScheme.onSurface.withValues(alpha: 0.55),
                  fontWeight: FontWeight.w500,
                ),
              ),
              children: [
                Align(
                  alignment: Alignment.centerLeft,
                  child: Text(
                    seg.text,
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: theme.colorScheme.onSurface.withValues(alpha: 0.65),
                      height: 1.4,
                    ),
                  ),
                ),
              ],
            ),
          ),
        );
      } else if (seg.text.isNotEmpty) {
        if (format == 'plain') {
          out.add(Text(seg.text, style: theme.textTheme.bodyMedium));
        } else {
          out.add(
            MarkdownBody(
              data: seg.text,
              selectable: true,
              styleSheet: MarkdownStyleSheet.fromTheme(theme).copyWith(
                p: theme.textTheme.bodyMedium,
                code: theme.textTheme.bodySmall?.copyWith(
                  fontFamily: 'monospace',
                  backgroundColor: theme.colorScheme.onSurface.withValues(alpha: 0.06),
                ),
              ),
              onTapLink: (text, href, title) {
                if (href == null || href.isEmpty) return;
                // Design §9.5d — sandbox/workspace href → mesh open (no public URL).
                final sandbox = parseSandboxArtifactHref(href);
                if (sandbox != null) {
                  unawaited(
                    Navigator.of(context).push(
                      MaterialPageRoute<void>(
                        builder: (_) => ArtifactViewerScreen(
                          session: widget.session,
                          path: sandbox,
                        ),
                      ),
                    ),
                  );
                  return;
                }
                unawaited(
                  launchUrl(Uri.parse(href), mode: LaunchMode.externalApplication),
                );
              },
            ),
          );
        }
      }
    }
    final path = b.artifactPath;
    final artUrl = b.artifactUrl;
    // Mesh-first: show open whenever artifactPath is set (EnvoyMesh libraryRead peer).
    final canOpen =
        (path != null && path.isNotEmpty) ||
        (format == 'link' && artUrl != null && artUrl.isNotEmpty);
    if (canOpen) {
      out.add(
        Padding(
          padding: const EdgeInsets.only(top: 8),
          child: TextButton.icon(
            onPressed: () {
              if (path != null && path.isNotEmpty) {
                unawaited(
                  Navigator.of(context).push(
                    MaterialPageRoute<void>(
                      builder: (_) => ArtifactViewerScreen(
                        session: widget.session,
                        path: path,
                      ),
                    ),
                  ),
                );
                return;
              }
              // Fallback only when path is missing (legacy) and URL is reachable.
              if (artUrl != null && artUrl.isNotEmpty) {
                unawaited(launchUrl(Uri.parse(artUrl), mode: LaunchMode.externalApplication));
              }
            },
            icon: const Icon(Icons.article_outlined, size: 16),
            label: Text(l10n.chatOpenArtifact),
          ),
        ),
      );
    }
    // Sandbox paths mentioned in the reply (e.g. export_document uri) — open over home.*.
    final mentioned = extractSandboxFilePaths(b.text)
        .where((p) => p != path)
        .toList();
    if (mentioned.isNotEmpty) {
      out.add(
        Padding(
          padding: const EdgeInsets.only(top: 4),
          child: Wrap(
            spacing: 4,
            runSpacing: 0,
            children: [
              for (final p in mentioned)
                TextButton.icon(
                  onPressed: () {
                    unawaited(
                      Navigator.of(context).push(
                        MaterialPageRoute<void>(
                          builder: (_) => ArtifactViewerScreen(
                            session: widget.session,
                            path: p,
                          ),
                        ),
                      ),
                    );
                  },
                  icon: const Icon(Icons.insert_drive_file_outlined, size: 16),
                  label: Text(
                    l10n.chatOpenFile(p.split('/').last),
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
            ],
          ),
        ),
      );
    }
    return out;
  }

  // --- schedules histories -----------------------------------------------

  Future<void> _refreshScheduleHistories() async {
    final home = widget.session.session;
    final accountId = widget.session.accountId;
    if (!_isSchedules || home == null || accountId == null || accountId.isEmpty) {
      if (mounted) {
        setState(() {
          _scheduleDismissed = [];
          _scheduleReceipts = [];
        });
      }
      return;
    }
    if (mounted) setState(() => _scheduleHistoryLoading = true);
    try {
      final listed = await home.listSchedules(accountId: accountId);
      final dismissedRaw = listed['dismissed'];
      final dismissed = <Map<String, dynamic>>[];
      if (dismissedRaw is List) {
        for (final d in dismissedRaw) {
          if (d is Map) {
            final m = Map<String, dynamic>.from(d);
            // Hide TTL-expired; keep user-canceled in Not set.
            if (m['status']?.toString() == 'expired') continue;
            dismissed.add(m);
          }
        }
      }
      final receiptsBody = await home.listScheduleReceipts(
        accountId: accountId,
        limit: 20,
      );
      final receiptsRaw = receiptsBody['receipts'];
      final receipts = <Map<String, dynamic>>[];
      if (receiptsRaw is List) {
        for (final r in receiptsRaw) {
          if (r is Map) receipts.add(Map<String, dynamic>.from(r));
        }
      }
      if (!mounted) return;
      setState(() {
        _scheduleDismissed = dismissed;
        _scheduleReceipts = receipts;
        _scheduleHistoryLoading = false;
      });
    } catch (_) {
      if (mounted) setState(() => _scheduleHistoryLoading = false);
    }
  }

  Widget _histRow({
    required ThemeData theme,
    required String title,
    required String badge,
    Color? badgeFg,
    Color? badgeBg,
    String? meta,
    String? foot,
  }) {
    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      child: Padding(
        padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: Text(
                    title,
                    style: theme.textTheme.titleSmall?.copyWith(
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                  decoration: BoxDecoration(
                    color: badgeBg ??
                        theme.colorScheme.onSurface.withValues(alpha: 0.08),
                    borderRadius: BorderRadius.circular(999),
                  ),
                  child: Text(
                    badge,
                    style: theme.textTheme.labelSmall?.copyWith(
                      color: badgeFg ?? theme.colorScheme.onSurface.withValues(alpha: 0.7),
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
              ],
            ),
            if (meta != null && meta.isNotEmpty) ...[
              const SizedBox(height: 6),
              Text(meta, style: theme.textTheme.bodySmall),
            ],
            if (foot != null && foot.isNotEmpty) ...[
              const SizedBox(height: 4),
              Text(
                foot,
                style: theme.textTheme.bodySmall?.copyWith(
                  color: theme.colorScheme.onSurface.withValues(alpha: 0.55),
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }

  Widget _schedulesHistoriesBody(AppLocalizations l10n, ThemeData theme) {
    if (_scheduleHistoryLoading &&
        _scheduleDismissed.isEmpty &&
        _scheduleReceipts.isEmpty) {
      return const Center(child: CircularProgressIndicator());
    }
    return RefreshIndicator(
      onRefresh: _refreshScheduleHistories,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
        children: [
          Text(
            l10n.schedulesChatHistoriesHint,
            style: theme.textTheme.bodySmall?.copyWith(
              color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
              height: 1.4,
            ),
          ),
          const SizedBox(height: 16),
          Text(
            l10n.schedHistoryNotSet,
            style: theme.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w700),
          ),
          const SizedBox(height: 8),
          if (_scheduleDismissed.isEmpty)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 8),
              child: Text(
                l10n.schedNoDismissed,
                style: theme.textTheme.bodyMedium?.copyWith(
                  color: theme.colorScheme.onSurface.withValues(alpha: 0.55),
                ),
              ),
            )
          else
            ..._scheduleDismissed.take(20).map((d) {
              return _histRow(
                theme: theme,
                title: chatDismissedTitle(d, l10n),
                badge: l10n.schedDismissedCanceled,
                badgeFg: theme.colorScheme.onSurface.withValues(alpha: 0.7),
                badgeBg: theme.colorScheme.onSurface.withValues(alpha: 0.08),
                meta: chatDismissedWhen(d),
                foot: l10n.schedulesChatClosedAt(
                  chatFormatHistWhen(d['closedAt']?.toString()),
                ),
              );
            }),
          const SizedBox(height: 16),
          Text(
            l10n.schedHistoryRuns,
            style: theme.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w700),
          ),
          const SizedBox(height: 8),
          if (_scheduleReceipts.isEmpty)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 8),
              child: Text(
                l10n.schedNoReceipts,
                style: theme.textTheme.bodyMedium?.copyWith(
                  color: theme.colorScheme.onSurface.withValues(alpha: 0.55),
                ),
              ),
            )
          else
            ..._scheduleReceipts.take(20).map((r) {
              final status = r['execStatus']?.toString() ?? '—';
              final ok = status == 'ok';
              final err = status == 'error';
              return _histRow(
                theme: theme,
                title: (r['jobId']?.toString() ?? '—'),
                badge: status,
                badgeFg: ok
                    ? theme.colorScheme.primary
                    : err
                        ? theme.colorScheme.error
                        : null,
                badgeBg: ok
                    ? theme.colorScheme.primary.withValues(alpha: 0.12)
                    : err
                        ? theme.colorScheme.error.withValues(alpha: 0.12)
                        : null,
                foot: l10n.schedulesChatRanAt(
                  chatFormatHistWhen(
                    r['finishedAt']?.toString() ?? r['startedAt']?.toString(),
                  ),
                ),
              );
            }),
        ],
      ),
    );
  }

  // --- composer / needs-you strip ----------------------------------------

  Widget _needsYouPanel(
    AppLocalizations l10n,
    ThemeData theme,
    int needsYouCount,
  ) {
    return ChatNeedsYouPanel(
      count: needsYouCount,
      expanded: _needsYouExpanded,
      onToggleExpanded: () =>
          setState(() => _needsYouExpanded = !_needsYouExpanded),
      children: [
        if (_approvalsLoading && _pending.isEmpty)
          const LinearProgressIndicator(),
        ..._pending.map((row) => _approvalCard(row, l10n, theme)),
        if (_sessionPlan != null) _sessionPlanChip(theme),
        if (_pendingSchedule != null)
          _scheduleCard(_pendingSchedule!, l10n, theme),
        if (_choicesLoading && _pendingChoices.isEmpty)
          const LinearProgressIndicator(),
        ..._pendingChoices.map((row) => _choiceCard(row, l10n, theme)),
      ],
    );
  }

  Widget _dataAssistStrip(ThemeData theme, AppLocalizations l10n) {
    if (!_hasDataSpreadsheetPending) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 0, 12, 8),
      child: DecoratedBox(
        decoration: BoxDecoration(
          border: Border.all(color: theme.dividerColor),
          borderRadius: BorderRadius.circular(10),
          color: theme.colorScheme.surfaceContainerHighest.withValues(alpha: 0.45),
        ),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(10, 8, 10, 10),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(l10n.chatDataAssistHint, style: theme.textTheme.bodySmall),
              const SizedBox(height: 8),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  ActionChip(
                    label: Text(l10n.chatDataAssistClean),
                    onPressed: _sending
                        ? null
                        : () => _seedComposer(l10n.chatDataAssistCleanSeed),
                  ),
                  ActionChip(
                    label: Text(l10n.chatDataAssistAsk),
                    onPressed: _sending
                        ? null
                        : () => _seedComposer(l10n.chatDataAssistAskSeed),
                  ),
                  ActionChip(
                    label: Text(
                      _localSqlReady
                          ? l10n.chatDataAssistJoin
                          : l10n.chatDataAssistInstallDuckdb,
                    ),
                    onPressed: _sending
                        ? null
                        : () {
                            if (_localSqlReady) {
                              _seedComposer(l10n.chatDataAssistJoinSeed);
                            } else {
                              _openFilesForDuckdb();
                            }
                          },
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  List<Widget> _composerFooter({
    required ThemeData theme,
    required AppLocalizations l10n,
    required bool hasNeedsYou,
    required int needsYouCount,
  }) {
    final routeText = _routeChipText(l10n);
    final chip = _routeChip;
    final isFallback = chip?.reason == 'local_fallback';
    final predicted = chip?.predicted == true;
    return [
      if (routeText != null)
        Padding(
          padding: const EdgeInsets.fromLTRB(8, 2, 8, 0),
          child: Align(
            alignment: Alignment.centerLeft,
            child: InkWell(
              borderRadius: BorderRadius.circular(8),
              onTap: () {
                Navigator.of(context).push(
                  MaterialPageRoute<void>(
                    builder: (_) => LlmScreen(session: widget.session),
                  ),
                );
              },
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                child: Text(
                  routeText,
                  style: theme.textTheme.labelSmall?.copyWith(
                    color: (isFallback
                            ? theme.colorScheme.tertiary
                            : theme.colorScheme.onSurfaceVariant)
                        .withValues(alpha: predicted ? 0.72 : 1),
                    fontStyle:
                        predicted ? FontStyle.italic : FontStyle.normal,
                  ),
                ),
              ),
            ),
          ),
        ),
      if (!_isSchedules && _pendingFiles.isNotEmpty)
        SizedBox(
          height: 40,
          child: ListView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: 12),
            children: [
              for (final f in _pendingFiles)
                Padding(
                  padding: const EdgeInsets.only(right: 6),
                  child: InputChip(
                    label: Text(f.name),
                    onDeleted: _sending
                        ? null
                        : () => setState(() => _pendingFiles.remove(f)),
                  ),
                ),
            ],
          ),
        ),
      if (!_isSchedules) _dataAssistStrip(theme, l10n),
      if (hasNeedsYou) _needsYouPanel(l10n, theme, needsYouCount),
      ChatComposerBar(
        textController: _textCtrl,
        focusNode: _inputFocus,
        sending: _sending,
        listening: _listening,
        turnActive: _turnId != null,
        isHome: _isHome,
        isSchedules: _isSchedules,
        onAttach: () => unawaited(_pickFiles()),
        onToggleVoice: () => unawaited(_toggleVoice()),
        onSend: () => unawaited(_send()),
        onCancelTurn: () => unawaited(_cancelTurn()),
        onFieldTap: _scrollToEnd,
      ),
    ];
  }

  // --- attachments / form files ------------------------------------------

  Future<void> _pickFormFile({
    required String choiceId,
    required String fieldId,
    String? accept,
    bool multiple = false,
  }) async {
    final l10n = AppLocalizations.of(context);
    final home = widget.session.session;
    final accountId = widget.session.accountId;
    if (home == null || accountId == null) return;
    List<String>? allowedExts;
    final acceptRaw = accept?.trim() ?? '';
    if (acceptRaw.isNotEmpty) {
      final parts = acceptRaw
          .split(',')
          .map((s) => s.trim())
          .where((s) => s.startsWith('.') && !s.contains('/'))
          .map((s) => s.substring(1).toLowerCase())
          .where((s) => s.isNotEmpty)
          .toList();
      if (parts.isNotEmpty) allowedExts = parts;
    }
    final result = await FilePicker.platform.pickFiles(
      allowMultiple: multiple,
      withData: true,
      type: allowedExts != null ? FileType.custom : FileType.any,
      allowedExtensions: allowedExts,
    );
    if (result == null || !mounted) return;
    final messenger = ScaffoldMessenger.of(context);
    if ((!multiple && result.files.length > 1) ||
        result.files.length > kChatAttachMaxFiles) {
      messenger.showSnackBar(
        SnackBar(content: Text(l10n.chatAttachTooMany(kChatAttachMaxFiles))),
      );
      return;
    }
    final take = multiple ? result.files : result.files.take(1);
    final uris = <String>[];
    final names = <String>[];
    for (final f in take) {
      final bytes = f.bytes;
      if (bytes == null) continue;
      if (bytes.isEmpty) {
        messenger.showSnackBar(
          SnackBar(content: Text(l10n.choiceCardFileEmpty)),
        );
        return;
      }
      if (bytes.length > kChatAttachMaxBytes) {
        messenger.showSnackBar(
          SnackBar(
            content: Text(
              l10n.chatAttachTooLarge(
                f.name,
                '${kChatAttachMaxBytes ~/ (1024 * 1024)}',
              ),
            ),
          ),
        );
        return;
      }
      if (!isAllowedBrowserFormFileName(f.name)) {
        messenger.showSnackBar(
          SnackBar(content: Text(l10n.choiceCardFileTypeRefused(f.name))),
        );
        return;
      }
      final mimeHint =
          f.extension != null ? chatMimeFromExt(f.extension!) : null;
      if (!matchesBrowserFormFileAccept(
        f.name,
        accept: accept,
        mimeHint: mimeHint,
      )) {
        messenger.showSnackBar(
          SnackBar(content: Text(l10n.choiceCardFileTypeRefused(f.name))),
        );
        return;
      }
      try {
        final up = await home.uploadChatMedia(
          accountId: accountId,
          fileName: f.name,
          contentBase64: base64Encode(bytes),
          mimeType: f.extension != null ? chatMimeFromExt(f.extension!) : null,
        );
        final uri = up['uri']?.toString() ?? '';
        if (uri.isEmpty) throw Exception('missing uri');
        uris.add(uri);
        names.add(f.name);
      } catch (e) {
        if (!mounted) return;
        messenger.showSnackBar(
          SnackBar(content: Text(l10n.choiceCardFailed('$e'))),
        );
        return;
      }
    }
    if (uris.isEmpty || !mounted) return;
    setState(() {
      _choiceFormFiles.putIfAbsent(choiceId, () => <String, String>{})[fieldId] =
          uris.join('\n');
      _choiceFormFileNames.putIfAbsent(choiceId, () => <String, String>{})[fieldId] =
          names.length == 1 ? names.first : l10n.choiceCardFilesChosen(names.length);
    });
  }

  /// §9.5g.3 — pick existing sandbox/workspace path(s) via listSandboxEntries.

  Future<void> _browseJailFormFile({
    required String choiceId,
    required String fieldId,
    String? accept,
    bool multiple = false,
  }) async {
    final l10n = AppLocalizations.of(context);
    final home = widget.session.session;
    final accountId = widget.session.accountId;
    if (home == null || accountId == null) return;
    var path = '';
    final picked = <String>[];
    while (mounted) {
      Map<String, dynamic> body;
      try {
        body = await home.listSandboxEntries(accountId: accountId, path: path);
      } catch (e) {
        if (!mounted) return;
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(l10n.choiceCardFailed('$e'))),
        );
        return;
      }
      if (!mounted) return;
      final entriesRaw = body['entries'];
      final entries = entriesRaw is List
          ? entriesRaw
              .whereType<Map>()
              .map((e) => Map<String, dynamic>.from(e))
              .toList()
          : <Map<String, dynamic>>[];
      final parent = body['parent']?.toString();
      final currentPath = body['path']?.toString() ?? path;
      final selected = await showModalBottomSheet<Object?>(
        context: context,
        isScrollControlled: true,
        builder: (ctx) {
          return SafeArea(
            child: SizedBox(
              height: MediaQuery.of(ctx).size.height * 0.55,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  ListTile(
                    title: Text(l10n.choiceCardBrowseJail),
                    subtitle: Text(currentPath.isEmpty ? '/' : currentPath),
                    trailing: IconButton(
                      icon: const Icon(Icons.close),
                      onPressed: () => Navigator.pop(ctx, null),
                    ),
                  ),
                  if (parent != null)
                    ListTile(
                      leading: const Icon(Icons.arrow_upward),
                      title: Text(l10n.choiceCardBrowseUp),
                      onTap: () => Navigator.pop(ctx, {'up': parent}),
                    ),
                  Expanded(
                    child: ListView.builder(
                      itemCount: entries.length,
                      itemBuilder: (_, i) {
                        final e = entries[i];
                        final ep = e['path']?.toString() ?? '';
                        final name = e['name']?.toString() ?? ep;
                        final isDir = e['kind']?.toString() == 'dir';
                        return ListTile(
                          leading: Icon(isDir ? Icons.folder : Icons.insert_drive_file),
                          title: Text(name),
                          onTap: () => Navigator.pop(
                            ctx,
                            isDir ? {'dir': ep} : {'file': ep, 'name': name},
                          ),
                        );
                      },
                    ),
                  ),
                  if (multiple)
                    Padding(
                      padding: const EdgeInsets.all(12),
                      child: FilledButton(
                        onPressed: () => Navigator.pop(ctx, {'done': true}),
                        child: Text(l10n.choiceCardConfirm),
                      ),
                    ),
                ],
              ),
            ),
          );
        },
      );
      if (selected == null) return;
      if (!mounted) return;
      final messenger = ScaffoldMessenger.of(context);
      if (selected is Map) {
        if (selected['up'] != null) {
          path = selected['up']?.toString() ?? '';
          continue;
        }
        if (selected['dir'] != null) {
          path = selected['dir']?.toString() ?? '';
          continue;
        }
        if (selected['done'] == true) break;
        final ep = selected['file']?.toString() ?? '';
        final name = selected['name']?.toString() ?? ep;
        if (ep.isEmpty) continue;
        if (!isAllowedBrowserFormFileName(name)) {
          messenger.showSnackBar(
            SnackBar(content: Text(l10n.choiceCardFileTypeRefused(name))),
          );
          continue;
        }
        if (!matchesBrowserFormFileAccept(name, accept: accept)) {
          messenger.showSnackBar(
            SnackBar(content: Text(l10n.choiceCardFileTypeRefused(name))),
          );
          continue;
        }
        if (!multiple) {
          setState(() {
            _choiceFormFiles.putIfAbsent(choiceId, () => <String, String>{})[fieldId] =
                ep;
            _choiceFormFileNames
                .putIfAbsent(choiceId, () => <String, String>{})[fieldId] = name;
          });
          return;
        }
        if (picked.length >= kChatAttachMaxFiles) {
          messenger.showSnackBar(
            SnackBar(content: Text(l10n.chatAttachTooMany(kChatAttachMaxFiles))),
          );
          continue;
        }
        if (!picked.contains(ep)) picked.add(ep);
      }
    }
    if (!mounted || picked.isEmpty) return;
    setState(() {
      _choiceFormFiles.putIfAbsent(choiceId, () => <String, String>{})[fieldId] =
          picked.join('\n');
      _choiceFormFileNames.putIfAbsent(choiceId, () => <String, String>{})[fieldId] =
          picked.length == 1
              ? (picked.first.split('/').last)
              : l10n.choiceCardFilesChosen(picked.length);
    });
  }

  Future<void> _pickFiles() async {
    final l10n = AppLocalizations.of(context);
    if (_pendingFiles.length >= kChatAttachMaxFiles) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.chatAttachTooMany(kChatAttachMaxFiles))),
      );
      return;
    }
    final result = await FilePicker.platform.pickFiles(
      allowMultiple: true,
      withData: true,
    );
    if (result == null || !mounted) return;
    final messenger = ScaffoldMessenger.of(context);
    final room = kChatAttachMaxFiles - _pendingFiles.length;
    var added = 0;
    for (final f in result.files.take(room)) {
      final bytes = f.bytes;
      if (bytes == null) continue;
      if (bytes.length > kChatAttachMaxBytes) {
        messenger.showSnackBar(
          SnackBar(
            content: Text(
              l10n.chatAttachTooLarge(f.name, '${kChatAttachMaxBytes ~/ (1024 * 1024)}'),
            ),
          ),
        );
        continue;
      }
      _pendingFiles.add(
        PendingAttach(
          id: '${DateTime.now().microsecondsSinceEpoch}_${f.name}',
          name: f.name,
          bytes: bytes,
          mimeType: f.extension != null ? chatMimeFromExt(f.extension!) : null,
        ),
      );
      added++;
    }
    setState(() {});
    if (_pendingFiles.any((f) => isDataSpreadsheetName(f.name))) {
      unawaited(_refreshLocalSqlReady());
    }
    if (added > 0 && mounted) {
      messenger.showSnackBar(
        SnackBar(content: Text(l10n.chatAttachAdded(added))),
      );
    }
  }

}

class _ChatRouteChip {
  const _ChatRouteChip({
    required this.accountId,
    this.sessionId,
    required this.providerId,
    this.reason,
    this.label,
    this.model,
    this.predicted = false,
  });

  final String accountId;
  final String? sessionId;
  final String providerId;
  final String? reason;
  final String? label;
  final String? model;
  final bool predicted;

  _ChatRouteChip copyWith({
    String? accountId,
    String? sessionId,
    String? providerId,
    String? reason,
    String? label,
    String? model,
    bool? predicted,
  }) {
    return _ChatRouteChip(
      accountId: accountId ?? this.accountId,
      sessionId: sessionId ?? this.sessionId,
      providerId: providerId ?? this.providerId,
      reason: reason ?? this.reason,
      label: label ?? this.label,
      model: model ?? this.model,
      predicted: predicted ?? this.predicted,
    );
  }
}
