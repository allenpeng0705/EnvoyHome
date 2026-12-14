import 'dart:async';

import 'package:envoyhome_mobile_client/envoyhome_mobile_client.dart';
import 'package:flutter/material.dart';

import '../data/provider_presets.dart';
import '../l10n/app_localizations.dart';
import '../state/session_controller.dart';

/// Models: cloud providers + local engines (Design §8.5 / §10.1).
///
/// Same daemon state as desktop — no separate sync store.
class ModelsTab extends StatefulWidget {
  const ModelsTab({super.key, required this.session});

  final SessionController session;

  @override
  State<ModelsTab> createState() => _ModelsTabState();
}

class _ModelsTabState extends State<ModelsTab> {
  Map<String, dynamic>? _providers;
  Map<String, dynamic>? _local;
  Map<String, dynamic>? _strata;
  String? _error;
  String? _note;
  bool _loading = false;
  bool _busy = false;
  bool _ownerScope = false;

  @override
  void initState() {
    super.initState();
    widget.session.addListener(_onSession);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _reload();
    });
  }

  @override
  void dispose() {
    widget.session.removeListener(_onSession);
    super.dispose();
  }

  void _onSession() {
    if (mounted) _reload();
  }

  EnvoyHomeSession? get _home => widget.session.session;

  Future<void> _reload() async {
    final home = _home;
    final accountId = widget.session.accountId;
    if (home == null) {
      setState(() {
        _providers = null;
        _local = null;
        _strata = null;
        _error = AppLocalizations.of(context).modelsNotConnected;
        _ownerScope = false;
      });
      return;
    }
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      Map<String, dynamic>? local;
      Map<String, dynamic>? strata;
      var owner = false;
      try {
        local = await home.getLocalEngineStatus();
        owner = true;
        try {
          strata = await home.getStrataStatus();
        } catch (_) {
          strata = null;
        }
      } catch (_) {
        local = null;
        strata = null;
        owner = false;
      }
      Map<String, dynamic>? providers;
      if (accountId != null && accountId.isNotEmpty) {
        providers = await home.listProviders(accountId: accountId);
      }
      if (!mounted) return;
      setState(() {
        _local = local;
        _strata = strata;
        _providers = providers;
        _ownerScope = owner;
        _loading = false;
        if (accountId == null || accountId.isEmpty) {
          _note = AppLocalizations.of(context).modelsSetAccount;
        }
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.toString();
        _loading = false;
      });
    }
  }

  Future<Map<String, dynamic>?> _run(
    Future<Map<String, dynamic>> Function(EnvoyHomeSession home) op, {
    String? okNote,
    bool checkOk = false,
  }) async {
    final home = _home;
    if (home == null) return null;
    setState(() {
      _busy = true;
      _error = null;
      _note = null;
    });
    try {
      final result = await op(home);
      if (!mounted) return result;
      if (checkOk && result['ok'] != true) {
        setState(() {
          _error = result['error']?.toString() ??
              AppLocalizations.of(context).modelsTestFailed;
        });
        await _reload();
        return result;
      }
      setState(() => _note = okNote ?? AppLocalizations.of(context).modelsUpdated);
      await _reload();
      return result;
    } catch (e) {
      if (!mounted) return null;
      setState(() => _error = e.toString());
      return null;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  /// Cloud only: confirm before start; Cancel aborts without enabling.
  Future<bool> _confirmCloudOnlyBeforeStart(String engineLabel) async {
    final home = _home;
    final accountId = widget.session.accountId;
    final l10n = AppLocalizations.of(context);
    if (home == null ||
        accountId == null ||
        accountId.isEmpty ||
        !mounted) {
      return true;
    }
    try {
      final listed = await home.listProviders(accountId: accountId);
      if (listed['localOnly'] == true ||
          listed['placementFilter']?.toString() == 'local') {
        return true;
      }
      if (listed['placementFilter']?.toString() != 'cloud') {
        return true;
      }
      if (!mounted) return false;
      final ok = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text(l10n.modelsCloudOnlyStartTitle),
          content: Text(l10n.modelsCloudOnlyStartBody(engineLabel)),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: Text(l10n.modelsCloudOnlyStartNo),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: Text(l10n.modelsCloudOnlyStartYes),
            ),
          ],
        ),
      );
      if (ok != true || !mounted) return false;
      await home.setPlacementFilter(
        accountId: accountId,
        filter: 'local',
        shared: true,
      );
      return true;
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
      return false;
    }
  }

  Future<void> _waitForEngineReady({
    required Future<bool> Function() isReady,
    String? okNote,
  }) async {
    setState(() => _busy = true);
    try {
      for (var i = 0; i < 180; i++) {
        if (!mounted) return;
        if (await isReady()) {
          await _reload();
          if (okNote != null && mounted) {
            setState(() => _note = okNote);
          }
          return;
        }
        await Future<void>.delayed(const Duration(seconds: 1));
      }
      if (mounted) {
        setState(() => _error = AppLocalizations.of(context).modelsTestFailed);
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _editApiKey(Map<String, dynamic> p) async {
    final l10n = AppLocalizations.of(context);
    final id = p['id']?.toString() ?? '';
    if (id.isEmpty || !_ownerScope) return;
    final ctrl = TextEditingController();
    final has = p['hasSecret'] == true;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(has ? l10n.modelsUpdateApiKey : l10n.modelsAddApiKey),
        content: TextField(
          controller: ctrl,
          obscureText: true,
          autofocus: true,
          decoration: InputDecoration(
            labelText: l10n.modelsApiKey,
            border: const OutlineInputBorder(),
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: Text(l10n.shellCancel),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: Text(l10n.modelsSaveKey),
          ),
        ],
      ),
    );
    final value = ctrl.text.trim();
    ctrl.dispose();
    if (ok != true || value.isEmpty) return;
    await _run(
      (h) => h.setProviderSecret(id: id, value: value),
      okNote: l10n.modelsKeySaved,
    );
  }

  Future<void> _addProvider() async {
    if (!_ownerScope) return;
    final l10n = AppLocalizations.of(context);
    final result = await showModalBottomSheet<_AddProviderResult>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (ctx) => const _AddProviderSheet(),
    );
    if (result == null || !mounted) return;
    await _run((h) async {
      await h.setProvider(
        id: result.id,
        kind: result.kind,
        baseUrl: result.baseUrl,
        model: result.model,
        label: result.label,
        enabled: true,
        placement: 'cloud',
        supportsVision: result.supportsVision,
        supportsTools: true,
        costRank: result.costRank,
        paramCountB: result.paramCountB,
        contextTokens: result.contextTokens,
      );
      if (result.apiKey.isNotEmpty) {
        await h.setProviderSecret(id: result.id, value: result.apiKey);
      }
      return {'ok': true};
    }, okNote: l10n.modelsProviderAdded);
  }

  Future<void> _removeProvider(String id) async {
    final l10n = AppLocalizations.of(context);
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(l10n.modelsRemove),
        content: Text(id),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: Text(l10n.shellCancel),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: Text(l10n.modelsRemove),
          ),
        ],
      ),
    );
    if (ok != true) return;
    await _run(
      (h) => h.removeProvider(id: id),
      okNote: l10n.modelsProviderRemoved,
    );
  }

  String _filterLabel(AppLocalizations l10n, String filter) {
    switch (filter) {
      case 'local':
        return l10n.llmFilterLocal;
      case 'cloud':
        return l10n.llmFilterCloud;
      default:
        return l10n.llmFilterAny;
    }
  }

  static bool _strataNeedsStart({
    required bool running,
    required bool selected,
  }) {
    return !(selected && running);
  }

  // Mirror apps/desktop/public/strata-ui.js `isLocalChatEngineProvider`.
  bool _providerIsChatEngine(Map<String, dynamic> p) {
    if (p['enabled'] != true) return false;
    final id = p['id']?.toString() ?? '';
    final strata = _strata;
    final local = _local;
    final strataActive =
        strata?['providerSelected'] == true && strata?['running'] == true;
    if (id == 'envoyhome-strata') return strataActive;
    if (strataActive) return false;
    if (id == 'envoyhome-local') {
      return local?['enabled'] == true &&
          local?['healthy'] == true &&
          local?['mode']?.toString() == 'spawn';
    }
    if (id == 'ollama') {
      return local?['enabled'] == true &&
          local?['mode']?.toString() == 'ollama';
    }
    return false;
  }

  String _modeLabel(AppLocalizations l10n, String? mode) {
    switch (mode) {
      case 'attach':
        return l10n.modelsModeMesh;
      case 'spawn':
        return l10n.modelsModeSpawn;
      case 'ollama':
        return l10n.modelsModeOllama;
      default:
        return l10n.modelsModeOff;
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final accountId = widget.session.accountId;
    final aid = (accountId != null && accountId.isNotEmpty) ? accountId : null;
    final theme = Theme.of(context);
    final local = _local;
    final strata = _strata;
    final enabled = local?['enabled'] == true;
    final mode = local?['mode']?.toString() ?? 'off';
    final healthy = local?['healthy'] == true;
    final defaultId = _providers?['defaultProviderId']?.toString();
    final filter = _providers?['placementFilter']?.toString() ?? 'any';
    final localOnlyPool = _providers?['localOnly'] == true;
    final routingFilter = localOnlyPool ? 'local' : filter;
    final providerRows = (_providers?['providers'] as List?) ?? const [];
    final clouds = providerRows.whereType<Map>().where((raw) {
      final place = raw['placement']?.toString();
      final kind = raw['kind']?.toString() ?? '';
      return place == 'cloud' || kind.startsWith('cloud_');
    }).toList();
    final locals = providerRows.whereType<Map>().where((raw) {
      final place = raw['placement']?.toString();
      final kind = raw['kind']?.toString() ?? '';
      return place == 'local' ||
          kind.startsWith('local_') ||
          raw['id'] == 'envoyhome-strata' ||
          raw['id'] == 'envoyhome-local' ||
          raw['id'] == 'ollama';
    }).toList();

    final strataReady = strata?['packReady'] == true;
    final strataRunning = strata?['running'] == true;
    final strataSelected = strata?['providerSelected'] == true;
    final strataBusy = strata?['operationInProgress'] == true;

    return RefreshIndicator(
      onRefresh: _reload,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 32),
        children: [
          Text(l10n.modelsTitle, style: theme.textTheme.titleLarge),
          const SizedBox(height: 4),
          Text(
            _ownerScope ? l10n.modelsOwnerHint : l10n.modelsReadonlyHint,
            style: theme.textTheme.bodySmall?.copyWith(
              color: theme.colorScheme.onSurfaceVariant,
            ),
          ),
          const SizedBox(height: 12),
          // Routing summary — tap opens Routing tab (index 2).
          Material(
            color: theme.colorScheme.surfaceContainerHighest.withValues(alpha: 0.55),
            borderRadius: BorderRadius.circular(12),
            child: InkWell(
              borderRadius: BorderRadius.circular(12),
              onTap: () => DefaultTabController.of(context).animateTo(2),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Icon(
                      Icons.alt_route,
                      size: 20,
                      color: theme.colorScheme.primary,
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            l10n.modelsRoutingNow(
                              _filterLabel(l10n, routingFilter),
                            ),
                            style: theme.textTheme.titleSmall,
                          ),
                          if (aid != null &&
                              filter == 'cloud' &&
                              !localOnlyPool) ...[
                            const SizedBox(height: 4),
                            Text(
                              l10n.modelsPoolCloudOnlyShort,
                              style: theme.textTheme.bodySmall?.copyWith(
                                color: theme.colorScheme.onSurfaceVariant,
                              ),
                            ),
                          ],
                        ],
                      ),
                    ),
                    Text(
                      l10n.modelsOpenRouting,
                      style: theme.textTheme.labelSmall?.copyWith(
                        color: theme.colorScheme.primary,
                      ),
                    ),
                    Icon(
                      Icons.chevron_right,
                      size: 18,
                      color: theme.colorScheme.primary,
                    ),
                  ],
                ),
              ),
            ),
          ),
          if (_loading) ...[
            const SizedBox(height: 8),
            const LinearProgressIndicator(),
          ],
          if (_error != null) ...[
            const SizedBox(height: 8),
            Text(_error!, style: TextStyle(color: theme.colorScheme.error)),
          ],
          if (_note != null) ...[
            const SizedBox(height: 8),
            Text(
              _note!,
              style: theme.textTheme.bodySmall?.copyWith(
                color: theme.colorScheme.primary,
              ),
            ),
          ],

          const SizedBox(height: 20),
          _SectionHeader(
            title: l10n.modelsSectionProviders,
            subtitle: l10n.modelsSectionProvidersHint,
          ),
          const SizedBox(height: 8),
          if (aid == null)
            Text(l10n.modelsNeedAccount, style: theme.textTheme.bodySmall)
          else if (clouds.isEmpty)
            Text(
              l10n.modelsSectionProvidersHint,
              style: theme.textTheme.bodySmall,
            ),
          if (aid != null)
            ...clouds.map((raw) {
            final p = Map<String, dynamic>.from(raw);
            return _ProviderCard(
              provider: p,
              isDefault: p['id']?.toString() == defaultId,
              chatEngineActive: _providerIsChatEngine(p),
              ownerScope: _ownerScope,
              busy: _busy,
              onTest: !_ownerScope
                  ? null
                  : () async {
                      final id = p['id']!.toString();
                      final result = await _run(
                        (h) => h.testProvider(id: id),
                        checkOk: true,
                      );
                      if (!mounted || result == null) return;
                      if (result['ok'] == true) {
                        final ms = result['latencyMs']?.toString() ?? '—';
                        setState(
                          () => _note = l10n.modelsTestOkResult(ms),
                        );
                      }
                    },
              onDefault: () => _run(
                (h) => h.setDefaultProvider(
                  accountId: aid,
                  providerId: p['id']!.toString(),
                ),
                okNote: l10n.modelsDefaultSet(p['id']!.toString()),
              ),
              onApiKey: () => _editApiKey(p),
              onRemove: () => _removeProvider(p['id']!.toString()),
            );
          }),
          if (_ownerScope) ...[
            const SizedBox(height: 8),
            OutlinedButton.icon(
              onPressed: _busy ? null : _addProvider,
              icon: const Icon(Icons.add),
              label: Text(l10n.modelsAddProvider),
            ),
          ],

          const SizedBox(height: 28),
          _SectionHeader(
            title: l10n.modelsSectionLocal,
            subtitle: l10n.modelsSectionLocalHint,
          ),
          const SizedBox(height: 8),
          if (!_ownerScope)
            Text(l10n.modelsOwnerTrusted, style: theme.textTheme.bodySmall)
          else ...[
            // Active local provider rows (Used badge).
            ...locals.map((raw) {
              final p = Map<String, dynamic>.from(raw);
              if (!_providerIsChatEngine(p)) {
                return const SizedBox.shrink();
              }
              return Card(
                margin: const EdgeInsets.only(bottom: 8),
                child: ListTile(
                  title: Text(p['label']?.toString() ?? p['id']?.toString() ?? '?'),
                  subtitle: Text(
                    '${p['model'] ?? p['kind'] ?? ''}',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                  trailing: Chip(
                    label: Text(l10n.modelsChatEngine),
                    visualDensity: VisualDensity.compact,
                    backgroundColor: theme.colorScheme.primaryContainer,
                  ),
                ),
              );
            }),
            Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            l10n.modelsLocal,
                            style: theme.textTheme.titleMedium,
                          ),
                        ),
                        Chip(
                          label: Text(_modeLabel(l10n, mode)),
                          visualDensity: VisualDensity.compact,
                        ),
                        const SizedBox(width: 6),
                        Chip(
                          label: Text(
                            enabled
                                ? (healthy
                                    ? l10n.modelsResponding
                                    : l10n.modelsNotResponding)
                                : l10n.modelsDisabled,
                          ),
                          visualDensity: VisualDensity.compact,
                        ),
                      ],
                    ),
                    if (local?['hint'] != null) ...[
                      const SizedBox(height: 8),
                      Text(
                        '${local!['hint']}',
                        style: theme.textTheme.bodySmall,
                      ),
                    ],
                    const SizedBox(height: 12),
                    Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      children: [
                        FilledButton(
                          onPressed: _busy
                              ? null
                              : () async {
                                  if (!await _confirmCloudOnlyBeforeStart(
                                    l10n.modelsModeSpawn,
                                  )) {
                                    return;
                                  }
                                  await _run(
                                    (h) => h.enableLocalEngine(
                                      accountId: aid,
                                      prefer: 'auto',
                                    ),
                                  );
                                  await _waitForEngineReady(
                                    isReady: () async {
                                      final st =
                                          await _home?.getLocalEngineStatus();
                                      return st != null &&
                                          st['operationInProgress'] != true &&
                                          st['enabled'] == true;
                                    },
                                    okNote: l10n.modelsLocalEnabled,
                                  );
                                },
                          child: Text(l10n.modelsStartLocal),
                        ),
                        FilledButton.tonal(
                          onPressed: _busy
                              ? null
                              : () async {
                                  if (!await _confirmCloudOnlyBeforeStart(
                                    l10n.modelsModeOllama,
                                  )) {
                                    return;
                                  }
                                  await _run(
                                    (h) => h.enableOllama(accountId: aid),
                                  );
                                  await _waitForEngineReady(
                                    isReady: () async {
                                      final st =
                                          await _home?.getLocalEngineStatus();
                                      return st != null &&
                                          st['operationInProgress'] != true &&
                                          st['enabled'] == true &&
                                          st['mode']?.toString() == 'ollama';
                                    },
                                    okNote: l10n.modelsOllamaEnabled,
                                  );
                                },
                          child: Text(l10n.modelsUseOllama),
                        ),
                        OutlinedButton(
                          onPressed: !_busy && enabled
                              ? () => _run(
                                    (h) => h.disableLocalEngine(),
                                    okNote: l10n.modelsLocalDisabled,
                                  )
                              : null,
                          child: Text(l10n.modelsDisable),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 8),
            Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(l10n.modelsStrata, style: theme.textTheme.titleMedium),
                    const SizedBox(height: 4),
                    Text(
                      l10n.modelsStrataHint,
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: theme.colorScheme.onSurfaceVariant,
                      ),
                    ),
                    const SizedBox(height: 10),
                    if (!strataReady)
                      Text(
                        l10n.modelsStrataNotReady,
                        style: theme.textTheme.bodySmall,
                      )
                    else ...[
                      Wrap(
                        spacing: 8,
                        runSpacing: 8,
                        children: [
                          Chip(
                            label: Text(
                              strataBusy
                                  ? l10n.modelsStrataStarting
                                  : strataRunning && strataSelected
                                      ? l10n.modelsStrataInUse
                                      : strataRunning
                                          ? l10n.modelsStrataRunningIdle
                                          : l10n.modelsDisabled,
                            ),
                            visualDensity: VisualDensity.compact,
                          ),
                        ],
                      ),
                      const SizedBox(height: 10),
                      Wrap(
                        spacing: 8,
                        runSpacing: 8,
                        children: [
                          if (strataReady &&
                              !strataBusy &&
                              (_strataNeedsStart(
                                running: strataRunning,
                                selected: strataSelected,
                              )))
                            FilledButton(
                              onPressed: _busy || strataBusy
                                  ? null
                                  : () async {
                                      if (!await _confirmCloudOnlyBeforeStart(
                                        l10n.modelsStrata,
                                      )) {
                                        return;
                                      }
                                      await _run((h) => h.startStrata());
                                      await _waitForEngineReady(
                                        isReady: () async {
                                          final st =
                                              await _home?.getStrataStatus();
                                          return st != null &&
                                              st['operationInProgress'] !=
                                                  true &&
                                              st['providerSelected'] == true;
                                        },
                                        okNote: l10n.modelsUpdated,
                                      );
                                    },
                              child: Text(l10n.modelsStrataStart),
                            ),
                          if (strataRunning && strataSelected && !strataBusy)
                            OutlinedButton(
                              onPressed: _busy || strataBusy
                                  ? null
                                  : () => _run(
                                        (h) => h.stopStrata(),
                                        okNote: l10n.modelsUpdated,
                                      ),
                              child: Text(l10n.modelsStrataStop),
                            ),
                        ],
                      ),
                    ],
                  ],
                ),
              ),
            ),
          ],
          if (_busy) ...[
            const SizedBox(height: 20),
            const Center(child: CircularProgressIndicator()),
          ],
        ],
      ),
    );
  }
}

class _SectionHeader extends StatelessWidget {
  const _SectionHeader({required this.title, required this.subtitle});
  final String title;
  final String subtitle;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(title, style: theme.textTheme.titleMedium),
        const SizedBox(height: 2),
        Text(
          subtitle,
          style: theme.textTheme.bodySmall?.copyWith(
            color: theme.colorScheme.onSurfaceVariant,
          ),
        ),
      ],
    );
  }
}

class _ProviderCard extends StatelessWidget {
  const _ProviderCard({
    required this.provider,
    required this.isDefault,
    required this.chatEngineActive,
    required this.ownerScope,
    required this.busy,
    required this.onTest,
    required this.onDefault,
    required this.onApiKey,
    required this.onRemove,
  });

  final Map<String, dynamic> provider;
  final bool isDefault;
  final bool chatEngineActive;
  final bool ownerScope;
  final bool busy;
  final VoidCallback? onTest;
  final VoidCallback onDefault;
  final VoidCallback onApiKey;
  final VoidCallback onRemove;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final id = provider['id']?.toString() ?? '?';
    final label = provider['label']?.toString() ?? id;
    final model = provider['model']?.toString() ?? '';
    final on = provider['enabled'] != false;
    final hasSecret = provider['hasSecret'] == true;
    final managed = id == 'envoyhome-strata' ||
        id == 'envoyhome-local' ||
        id == 'ollama';

    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      child: Padding(
        padding: const EdgeInsets.fromLTRB(14, 12, 8, 10),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(label, style: theme.textTheme.titleSmall),
                ),
                if (isDefault)
                  Padding(
                    padding: const EdgeInsets.only(right: 6),
                    child: Chip(
                      label: Text(l10n.modelsDefaultLabel),
                      visualDensity: VisualDensity.compact,
                      backgroundColor: theme.colorScheme.secondaryContainer,
                    ),
                  ),
                if (!on)
                  Text(
                    l10n.modelsOffLabel,
                    style: theme.textTheme.labelSmall,
                  ),
              ],
            ),
            if (model.isNotEmpty)
              Text(
                model,
                style: theme.textTheme.bodySmall?.copyWith(
                  color: theme.colorScheme.onSurfaceVariant,
                ),
              ),
            const SizedBox(height: 4),
            Text(
              chatEngineActive
                  ? l10n.modelsChatEngine
                  : managed
                      ? l10n.modelsManagedOnHome
                      : (hasSecret ? l10n.modelsHasKey : l10n.modelsMissingKey),
              style: theme.textTheme.labelSmall?.copyWith(
                color: chatEngineActive || hasSecret
                    ? theme.colorScheme.primary
                    : managed
                        ? theme.colorScheme.onSurfaceVariant
                        : theme.colorScheme.error,
              ),
            ),
            const SizedBox(height: 4),
            Wrap(
              spacing: 0,
              children: [
                if (ownerScope)
                  IconButton(
                    tooltip: l10n.modelsTest,
                    icon: const Icon(Icons.science_outlined, size: 20),
                    onPressed: busy ? null : onTest,
                  ),
                if (!managed)
                  IconButton(
                    tooltip: l10n.modelsSetDefault,
                    icon: Icon(
                      isDefault ? Icons.star : Icons.star_outline,
                      size: 20,
                    ),
                    onPressed: busy || isDefault ? null : onDefault,
                  ),
                if (ownerScope && !managed)
                  IconButton(
                    tooltip: hasSecret
                        ? l10n.modelsUpdateApiKey
                        : l10n.modelsAddApiKey,
                    icon: const Icon(Icons.key_outlined, size: 20),
                    onPressed: busy ? null : onApiKey,
                  ),
                if (ownerScope && !managed)
                  IconButton(
                    tooltip: l10n.modelsRemove,
                    icon: const Icon(Icons.delete_outline, size: 20),
                    onPressed: busy ? null : onRemove,
                  ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class _AddProviderResult {
  const _AddProviderResult({
    required this.id,
    required this.kind,
    required this.baseUrl,
    required this.model,
    required this.label,
    required this.apiKey,
    required this.supportsVision,
    this.costRank,
    this.paramCountB,
    this.contextTokens,
  });
  final String id;
  final String kind;
  final String baseUrl;
  final String model;
  final String label;
  final String apiKey;
  final bool supportsVision;
  final num? costRank;
  final num? paramCountB;
  final int? contextTokens;
}

class _AddProviderSheet extends StatefulWidget {
  const _AddProviderSheet();

  @override
  State<_AddProviderSheet> createState() => _AddProviderSheetState();
}

class _AddProviderSheetState extends State<_AddProviderSheet> {
  static const _otherModelValue = '__other__';

  ProviderPresetCatalog? _catalog;
  String? _loadError;
  ProviderPreset? _vendor;
  ProviderPresetModel? _model;
  bool _otherModel = false;
  late final TextEditingController _id;
  late final TextEditingController _label;
  late final TextEditingController _base;
  late final TextEditingController _modelCtrl;
  late final TextEditingController _key;

  @override
  void initState() {
    super.initState();
    _id = TextEditingController();
    _label = TextEditingController();
    _base = TextEditingController();
    _modelCtrl = TextEditingController();
    _key = TextEditingController();
    unawaited(_load());
  }

  Future<void> _load() async {
    try {
      ProviderPresetCatalog.invalidateCache();
      final cat = await ProviderPresetCatalog.load();
      if (!mounted) return;
      final first = cat.presets.isNotEmpty ? cat.presets.first : null;
      setState(() {
        _catalog = cat;
        if (first != null) _applyVendor(first);
      });
    } catch (e) {
      if (mounted) setState(() => _loadError = '$e');
    }
  }

  void _applyVendor(ProviderPreset p) {
    _vendor = p;
    _id.text = p.wireId;
    _label.text = p.label;
    _base.text = p.baseUrl?.trim() ?? '';
    if (p.models.isEmpty) {
      _otherModel = true;
      _model = null;
      _modelCtrl.text = '';
    } else {
      _otherModel = false;
      _model = p.models.first;
      _modelCtrl.text = p.models.first.id;
    }
  }

  bool get _editIdentity => _vendor?.isCustomEndpoint == true;

  String get _modelDropdownValue {
    if (_otherModel || (_vendor?.models.isEmpty ?? true)) {
      return _otherModelValue;
    }
    return _model?.id ?? _otherModelValue;
  }

  void _submit(AppLocalizations l10n) {
    final messenger = ScaffoldMessenger.of(context);
    final vendor = _vendor;
    if (vendor == null) return;

    final id = (_editIdentity ? _id.text : vendor.wireId).trim();
    if (id.isEmpty) {
      messenger.showSnackBar(SnackBar(content: Text(l10n.modelsAddNeedId)));
      return;
    }
    final base = _base.text.trim();
    if (_editIdentity && base.isEmpty) {
      messenger.showSnackBar(SnackBar(content: Text(l10n.modelsAddNeedBaseUrl)));
      return;
    }
    final modelId = (_otherModel || vendor.models.isEmpty
            ? _modelCtrl.text
            : (_model?.id ?? _modelCtrl.text))
        .trim();
    if (modelId.isEmpty) {
      messenger.showSnackBar(SnackBar(content: Text(l10n.modelsAddNeedModel)));
      return;
    }
    if (vendor.needsSecret && _key.text.trim().isEmpty) {
      messenger.showSnackBar(SnackBar(content: Text(l10n.modelsNeedsApiKey)));
      // Soft: still allow add so Owner can paste the key later on the card.
    }
    final profile =
        (_otherModel || vendor.models.isEmpty) ? null : _model;
    final label = _editIdentity
        ? (_label.text.trim().isEmpty ? id : _label.text.trim())
        : vendor.label;
    Navigator.pop(
      context,
      _AddProviderResult(
        id: id,
        kind: vendor.kind,
        baseUrl: base,
        model: modelId,
        label: label,
        apiKey: _key.text.trim(),
        supportsVision: profile?.supportsVision ?? false,
        costRank: profile?.costRank,
        paramCountB: profile?.paramCountB,
        contextTokens: profile?.contextTokens,
      ),
    );
  }

  @override
  void dispose() {
    _id.dispose();
    _label.dispose();
    _base.dispose();
    _modelCtrl.dispose();
    _key.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final inset = MediaQuery.viewInsetsOf(context).bottom;
    final cat = _catalog;
    final height = MediaQuery.sizeOf(context).height * 0.85;
    final vendor = _vendor;

    return SizedBox(
      height: height,
      child: Padding(
        padding: EdgeInsets.fromLTRB(16, 0, 16, 16 + inset),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              l10n.modelsAddProvider,
              style: theme.textTheme.titleLarge,
            ),
            const SizedBox(height: 4),
            Text(
              l10n.modelsPresetHint,
              style: theme.textTheme.bodySmall?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
            const SizedBox(height: 12),
            if (_loadError != null)
              Text(_loadError!, style: TextStyle(color: theme.colorScheme.error)),
            if (cat == null && _loadError == null)
              const Expanded(child: Center(child: CircularProgressIndicator()))
            else if (cat != null && vendor != null) ...[
              Expanded(
                child: ListView(
                  children: [
                    DropdownButtonFormField<String>(
                      // ignore: deprecated_member_use — value still used on this Flutter
                      value: vendor.id,
                      decoration: InputDecoration(
                        labelText: l10n.modelsPresetLabel,
                        border: const OutlineInputBorder(),
                      ),
                      isExpanded: true,
                      items: [
                        for (final p in cat.presets)
                          DropdownMenuItem(
                            value: p.id,
                            child: Text(p.label, overflow: TextOverflow.ellipsis),
                          ),
                      ],
                      onChanged: (id) {
                        if (id == null) return;
                        final next = cat.byId(id);
                        if (next != null) setState(() => _applyVendor(next));
                      },
                    ),
                    if (vendor.hint != null && vendor.hint!.isNotEmpty) ...[
                      const SizedBox(height: 8),
                      Text(
                        vendor.hint!,
                        style: theme.textTheme.bodySmall?.copyWith(
                          color: theme.colorScheme.onSurfaceVariant,
                        ),
                      ),
                    ],
                    const SizedBox(height: 14),
                    if (vendor.models.isNotEmpty) ...[
                      DropdownButtonFormField<String>(
                        value: _modelDropdownValue,
                        decoration: InputDecoration(
                          labelText: l10n.modelsModelId,
                          border: const OutlineInputBorder(),
                        ),
                        isExpanded: true,
                        items: [
                          for (final m in vendor.models)
                            DropdownMenuItem(
                              value: m.id,
                              child: Text(
                                m.supportsVision
                                    ? '${m.displayLabel} · ${l10n.modelsVision}'
                                    : m.displayLabel,
                                overflow: TextOverflow.ellipsis,
                              ),
                            ),
                          DropdownMenuItem(
                            value: _otherModelValue,
                            child: Text(l10n.modelsModelCustom),
                          ),
                        ],
                        onChanged: (id) {
                          if (id == null) return;
                          setState(() {
                            if (id == _otherModelValue) {
                              _otherModel = true;
                              _model = null;
                              _modelCtrl.text = '';
                            } else {
                              _otherModel = false;
                              ProviderPresetModel? found;
                              for (final m in vendor.models) {
                                if (m.id == id) {
                                  found = m;
                                  break;
                                }
                              }
                              _model = found;
                              _modelCtrl.text = found?.id ?? '';
                            }
                          });
                        },
                      ),
                      const SizedBox(height: 10),
                    ],
                    if (_otherModel || vendor.models.isEmpty) ...[
                      TextField(
                        controller: _modelCtrl,
                        decoration: InputDecoration(
                          labelText: l10n.modelsModelCustom,
                          border: const OutlineInputBorder(),
                        ),
                      ),
                      const SizedBox(height: 10),
                    ],
                    if (_editIdentity) ...[
                      TextField(
                        controller: _id,
                        decoration: InputDecoration(
                          labelText: l10n.modelsCustomId,
                          border: const OutlineInputBorder(),
                        ),
                      ),
                      const SizedBox(height: 10),
                      TextField(
                        controller: _label,
                        decoration: InputDecoration(
                          labelText: l10n.modelsLabelField,
                          border: const OutlineInputBorder(),
                        ),
                      ),
                      const SizedBox(height: 10),
                    ],
                    TextField(
                      controller: _base,
                      decoration: InputDecoration(
                        labelText: l10n.modelsBaseUrl,
                        border: const OutlineInputBorder(),
                      ),
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: _key,
                      obscureText: true,
                      decoration: InputDecoration(
                        labelText: vendor.needsSecret
                            ? l10n.modelsApiKey
                            : l10n.modelsApiKeyOptional,
                        border: const OutlineInputBorder(),
                      ),
                    ),
                    if (vendor.needsSecret) ...[
                      const SizedBox(height: 6),
                      Text(
                        l10n.modelsNeedsApiKey,
                        style: theme.textTheme.bodySmall?.copyWith(
                          color: theme.colorScheme.onSurfaceVariant,
                        ),
                      ),
                    ],
                  ],
                ),
              ),
              const SizedBox(height: 12),
              FilledButton(
                onPressed: () => _submit(l10n),
                child: Text(l10n.modelsAddProvider),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
