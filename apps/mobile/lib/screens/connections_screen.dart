import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../l10n/app_localizations.dart';
import '../state/session_controller.dart';

/// Merge install + web-search Obscura status (in-progress download wins over ready).
String _mergeObscuraRuntime(String? installRt, String? configRt) {
  String norm(String? s) => (s == null || s.isEmpty) ? 'missing' : s;
  final a = norm(installRt);
  final b = norm(configRt);
  if (a == 'downloading' || b == 'downloading') return 'downloading';
  const rank = {'ready': 4, 'failed': 3, 'missing': 1};
  return (rank[a] ?? 0) >= (rank[b] ?? 0) ? a : b;
}

/// Connections: Pairing | HA | MQTT | Channels | Web search | Browser | MCP.
class ConnectionsScreen extends StatelessWidget {
  const ConnectionsScreen({super.key, required this.session, this.initialTabIndex = 0});

  final SessionController session;
  /// Tab index in [Pairing, HA, MQTT, Channels, Web search, Browser, MCP].
  final int initialTabIndex;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return DefaultTabController(
      length: 7,
      initialIndex: initialTabIndex.clamp(0, 6),
      child: Scaffold(
        appBar: AppBar(
          title: Text(l10n.navConnections),
          bottom: TabBar(
            isScrollable: true,
            tabs: [
              Tab(text: l10n.connTabPairing),
              Tab(text: l10n.connTabHa),
              Tab(text: l10n.connTabMqtt),
              Tab(text: l10n.connTabChannels),
              Tab(text: l10n.connTabWebSearch),
              Tab(text: l10n.connTabBrowser),
              Tab(text: l10n.connTabMcp),
            ],
          ),
        ),
        body: TabBarView(
          children: [
            _PairingTab(session: session),
            _ChannelConfigTab(session: session, channelId: 'homeassistant'),
            _ChannelConfigTab(session: session, channelId: 'mqtt'),
            _ImChannelsTab(session: session),
            _WebSearchTab(session: session),
            _BrowserControlTab(session: session),
            _McpServersTab(session: session),
          ],
        ),
      ),
    );
  }
}

class _PairingTab extends StatefulWidget {
  const _PairingTab({required this.session});
  final SessionController session;

  @override
  State<_PairingTab> createState() => _PairingTabState();
}

class _PairingTabState extends State<_PairingTab> {
  List<Map<String, dynamic>> _devices = [];
  List<Map<String, dynamic>> _accounts = [];
  String? _ownerAccountId;
  String? _lastMintUri;
  String? _error;
  bool _busy = false;

  bool get _isOwnerDevice {
    final owner = _ownerAccountId;
    if (owner == null || owner.isEmpty) return false;
    final raw = widget.session.hello?['accountIds'];
    if (raw is! List) return false;
    final ids = raw.map((e) => e.toString()).where((s) => s.isNotEmpty).toList();
    return ids.length == 1 && ids.first == owner;
  }

  @override
  void initState() {
    super.initState();
    unawaited(_reload());
  }

  Future<void> _reload() async {
    final home = widget.session.session;
    if (home == null) return;
    try {
      String? ownerId;
      try {
        final own = await home.getHouseholdOwner();
        ownerId = own['ownerAccountId']?.toString();
      } catch (_) {}

      final accounts = <Map<String, dynamic>>[];
      try {
        final listed = await home.listAccounts();
        final ar = listed['accounts'];
        if (ar is List) {
          for (final a in ar) {
            if (a is Map) accounts.add(Map<String, dynamic>.from(a));
          }
        }
      } catch (_) {}

      // listPairedDevices is Owner-scope — members skip without treating as error.
      final helloIds = widget.session.hello?['accountIds'];
      final isOwner = ownerId != null &&
          helloIds is List &&
          helloIds.length == 1 &&
          helloIds.first.toString() == ownerId;

      final list = <Map<String, dynamic>>[];
      if (isOwner) {
        try {
          final body = await home.listPairedDevices();
          final raw = body['devices'] ?? body['pairedDevices'];
          if (raw is List) {
            for (final d in raw) {
              if (d is Map) list.add(Map<String, dynamic>.from(d));
            }
          }
        } catch (e) {
          if (mounted) setState(() => _error = '$e');
          return;
        }
      }

      if (mounted) {
        setState(() {
          _devices = list;
          _accounts = accounts;
          _ownerAccountId = ownerId;
          _error = null;
        });
      }
    } catch (e) {
      if (mounted) setState(() => _error = '$e');
    }
  }

  Future<void> _mint() async {
    final l10n = AppLocalizations.of(context);
    final home = widget.session.session;
    if (home == null) return;
    // Default exclusive Owner bind for household admin phones.
    final accountIds = _ownerAccountId != null ? [_ownerAccountId!] : <String>[];
    setState(() => _busy = true);
    try {
      final res = await home.mintPairing(
        deviceLabel: 'Phone',
        accountIds: accountIds.isEmpty ? null : accountIds,
        fresh: true,
      );
      final uri = res['uri']?.toString();
      if (mounted) {
        setState(() => _lastMintUri = uri);
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(l10n.connMintOk)),
        );
      }
      await _reload();
    } catch (e) {
      if (mounted) setState(() => _error = '$e');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _revoke(String deviceId) async {
    final l10n = AppLocalizations.of(context);
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(l10n.connRevokeDevice),
        content: Text(l10n.connRevokeConfirm(deviceId)),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: Text(l10n.shellCancel),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: Text(l10n.connRevokeDevice),
          ),
        ],
      ),
    );
    if (ok != true) return;
    final home = widget.session.session;
    if (home == null) return;
    try {
      await home.revokePairedDevice(deviceId: deviceId);
      await _reload();
    } catch (e) {
      if (mounted) setState(() => _error = '$e');
    }
  }

  Future<void> _forget(String deviceId) async {
    final l10n = AppLocalizations.of(context);
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(l10n.connForgetDevice),
        content: Text(l10n.connForgetConfirm(deviceId)),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: Text(l10n.shellCancel),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: Text(l10n.connForgetDevice),
          ),
        ],
      ),
    );
    if (ok != true) return;
    final home = widget.session.session;
    if (home == null) return;
    try {
      await home.forgetPairedDevice(deviceId: deviceId);
      await _reload();
    } catch (e) {
      if (mounted) setState(() => _error = '$e');
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    return RefreshIndicator(
      onRefresh: _reload,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Text(l10n.connPairingHint, style: theme.textTheme.bodySmall),
          if (_isOwnerDevice) ...[
            const SizedBox(height: 12),
            FilledButton.icon(
              onPressed: _busy ? null : _mint,
              icon: const Icon(Icons.qr_code_2),
              label: Text(l10n.connMintPairing),
            ),
            if (_lastMintUri != null) ...[
              const SizedBox(height: 8),
              SelectableText(
                _lastMintUri!,
                style: theme.textTheme.bodySmall?.copyWith(fontFamily: 'monospace'),
              ),
              Text(
                l10n.connMintUriHint,
                style: theme.textTheme.labelSmall,
              ),
            ],
          ] else ...[
            const SizedBox(height: 8),
            Text(
              l10n.connPairingOwnerOnly,
              style: theme.textTheme.bodySmall?.copyWith(
                color: theme.colorScheme.onSurface.withValues(alpha: 0.62),
              ),
            ),
          ],
          if (_error != null)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Text(
                _error!,
                style: TextStyle(color: theme.colorScheme.error),
              ),
            ),
          const SizedBox(height: 12),
          ..._devices.map(
            (d) {
              final id = d['deviceId']?.toString() ?? d['id']?.toString() ?? '?';
              final revoked = d['revoked'] == true;
              final accounts = '${d['accountIds'] ?? d['accounts'] ?? ''}';
              return ListTile(
                title: Text(d['label']?.toString() ?? id),
                subtitle: Text(
                  l10n.connDeviceSubtitle(
                    id,
                    accounts,
                    revoked ? ' · ${l10n.connDeviceRevoked}' : '',
                  ),
                ),
                trailing: _isOwnerDevice
                    ? PopupMenuButton<String>(
                        onSelected: (v) {
                          if (v == 'revoke') unawaited(_revoke(id));
                          if (v == 'forget') unawaited(_forget(id));
                        },
                        itemBuilder: (_) => [
                          if (!revoked)
                            PopupMenuItem(
                              value: 'revoke',
                              child: Text(l10n.connRevokeDevice),
                            ),
                          PopupMenuItem(
                            value: 'forget',
                            child: Text(l10n.connForgetDevice),
                          ),
                        ],
                      )
                    : null,
              );
            },
          ),
          if (_devices.isEmpty)
            Text(l10n.connNoDevices, style: theme.textTheme.bodySmall),
          if (_accounts.isNotEmpty) ...[
            const SizedBox(height: 16),
            Text(l10n.connAccountsHint, style: theme.textTheme.labelMedium),
            ..._accounts.map(
              (a) => Text(
                '· ${a['displayName'] ?? a['accountId']}',
                style: theme.textTheme.bodySmall,
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class _ChannelConfigTab extends StatefulWidget {
  const _ChannelConfigTab({
    required this.session,
    required this.channelId,
  });
  final SessionController session;
  final String channelId;

  @override
  State<_ChannelConfigTab> createState() => _ChannelConfigTabState();
}

class _ChannelConfigTabState extends State<_ChannelConfigTab> {
  final _urlCtrl = TextEditingController();
  final _tokenCtrl = TextEditingController();
  Map<String, dynamic>? _status;
  List<Map<String, dynamic>> _sources = [];
  String? _ownerAccountId;
  String? _error;
  bool _busy = false;

  bool get _isOwnerDevice {
    final owner = _ownerAccountId;
    if (owner == null || owner.isEmpty) return false;
    final raw = widget.session.hello?['accountIds'];
    if (raw is! List) return false;
    return raw.length == 1 && raw.first.toString() == owner;
  }

  @override
  void initState() {
    super.initState();
    unawaited(_reload());
  }

  @override
  void dispose() {
    _urlCtrl.dispose();
    _tokenCtrl.dispose();
    super.dispose();
  }

  Future<void> _reload() async {
    final home = widget.session.session;
    if (home == null) return;
    setState(() => _busy = true);
    try {
      try {
        final own = await home.getHouseholdOwner();
        _ownerAccountId = own['ownerAccountId']?.toString();
      } catch (_) {
        _ownerAccountId = null;
      }
      final status = await home.getChannelStatus(id: widget.channelId);
      final cfg = status['config'];
      if (cfg is Map) {
        _urlCtrl.text =
            cfg['baseUrl']?.toString() ?? cfg['brokerUrl']?.toString() ?? '';
      }
      final sourcesBody = await home.listSources(
        accountId: widget.session.accountId,
      );
      final raw = sourcesBody['sources'];
      final list = <Map<String, dynamic>>[];
      if (raw is List) {
        for (final s in raw) {
          if (s is! Map) continue;
          final m = Map<String, dynamic>.from(s);
          final kind = m['kind']?.toString() ?? m['channelId']?.toString() ?? '';
          if (kind.contains(widget.channelId) ||
              (widget.channelId == 'homeassistant' &&
                  (kind == 'ha' || kind.contains('home'))) ||
              (widget.channelId == 'mqtt' && kind.contains('mqtt')) ||
              m['channelId']?.toString() == widget.channelId) {
            list.add(m);
          } else if (widget.channelId == 'homeassistant' ||
              widget.channelId == 'mqtt') {
            // Show all if channel filter unknown — bind panel still useful.
            list.add(m);
          }
        }
      }
      if (mounted) {
        setState(() {
          _status = status;
          _sources = list;
          _error = null;
        });
      }
    } catch (e) {
      if (mounted) setState(() => _error = '$e');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _saveEnable() async {
    final home = widget.session.session;
    if (home == null) return;
    setState(() => _busy = true);
    try {
      final config = <String, dynamic>{};
      if (widget.channelId == 'homeassistant') {
        config['baseUrl'] = _urlCtrl.text.trim();
      } else {
        config['brokerUrl'] = _urlCtrl.text.trim();
      }
      final secrets = <String, dynamic>{};
      if (_tokenCtrl.text.trim().isNotEmpty) {
        secrets[widget.channelId == 'homeassistant' ? 'accessToken' : 'password'] =
            _tokenCtrl.text.trim();
      }
      await home.setChannelConfig(
        id: widget.channelId,
        config: config,
        secrets: secrets.isEmpty ? null : secrets,
      );
      await home.enableChannel(id: widget.channelId);
      await _reload();
    } catch (e) {
      if (mounted) setState(() => _error = '$e');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _bind(Map<String, dynamic> source, {bool neverUnattended = false}) async {
    final home = widget.session.session;
    final accountId = widget.session.accountId;
    final sourceId = source['sourceId']?.toString() ?? source['id']?.toString();
    final channel = source['channel']?.toString() ?? widget.channelId;
    final channelAccount =
        source['channelAccount']?.toString() ?? source['channelAccountId']?.toString() ?? 'default';
    if (home == null || accountId == null || sourceId == null) return;
    setState(() => _busy = true);
    try {
      await home.setSourceBinding(
        channel: channel,
        channelAccount: channelAccount,
        sourceId: sourceId,
        accountId: accountId,
        neverUnattended: neverUnattended,
      );
      await _reload();
    } catch (e) {
      if (mounted) setState(() => _error = '$e');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _unbind(Map<String, dynamic> source) async {
    final home = widget.session.session;
    final sourceId = source['sourceId']?.toString() ?? source['id']?.toString();
    final channel = source['channel']?.toString() ?? widget.channelId;
    final channelAccount =
        source['channelAccount']?.toString() ?? source['channelAccountId']?.toString() ?? 'default';
    if (home == null || sourceId == null) return;
    await home.removeSourceBinding(
      channel: channel,
      channelAccount: channelAccount,
      sourceId: sourceId,
    );
    await _reload();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final enabled = _status?['enabled'] == true;
    final ready = _status?['ready'] == true;
    final healthy = _status?['healthy'] == true;
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Wrap(
          spacing: 8,
          children: [
            Chip(label: Text(enabled ? l10n.connEnabled : l10n.connDisabled)),
            if (ready) Chip(label: Text(l10n.connReady)),
            Chip(label: Text(healthy ? l10n.connHealthy : l10n.connUnhealthy)),
          ],
        ),
        if (_error != null)
          Text(_error!, style: TextStyle(color: theme.colorScheme.error)),
        const SizedBox(height: 12),
        if (!_isOwnerDevice)
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: Text(
              l10n.connOwnerWriteOnly,
              style: theme.textTheme.bodySmall?.copyWith(
                color: theme.colorScheme.onSurface.withValues(alpha: 0.62),
              ),
            ),
          ),
        TextField(
          controller: _urlCtrl,
          readOnly: !_isOwnerDevice,
          decoration: InputDecoration(
            labelText: widget.channelId == 'homeassistant'
                ? l10n.connHaUrl
                : l10n.connMqttUrl,
          ),
        ),
        const SizedBox(height: 8),
        if (_isOwnerDevice)
          TextField(
            controller: _tokenCtrl,
            obscureText: true,
            decoration: InputDecoration(
              labelText: widget.channelId == 'homeassistant'
                  ? l10n.connHaToken
                  : l10n.connMqttPassword,
            ),
          ),
        if (_isOwnerDevice) ...[
          const SizedBox(height: 12),
          FilledButton(
            onPressed: _busy ? null : _saveEnable,
            child: Text(l10n.connSaveEnable),
          ),
        ],
        const SizedBox(height: 20),
        Text(l10n.connBindTitle, style: theme.textTheme.titleMedium),
        ..._sources.map((s) {
          final bound = s['bound'] == true;
          final name = s['name']?.toString() ??
              s['objectId']?.toString() ??
              s['sourceId']?.toString() ??
              '?';
          return Card(
            child: ListTile(
              title: Text(name),
              subtitle: Text(
                bound
                    ? l10n.connBoundTo(s['accountId']?.toString() ?? '')
                    : l10n.connUnbound,
              ),
              trailing: !_isOwnerDevice
                  ? null
                  : bound
                      ? IconButton(
                          icon: const Icon(Icons.link_off),
                          onPressed: _busy ? null : () => _unbind(s),
                        )
                      : IconButton(
                          icon: const Icon(Icons.link),
                          onPressed: _busy ? null : () => _bind(s),
                        ),
              onLongPress: !_isOwnerDevice || !bound
                  ? null
                  : () => _bind(s, neverUnattended: true),
            ),
          );
        }),
        if (_busy) const LinearProgressIndicator(),
      ],
    );
  }
}

class _ImChannelsTab extends StatefulWidget {
  const _ImChannelsTab({required this.session});
  final SessionController session;

  @override
  State<_ImChannelsTab> createState() => _ImChannelsTabState();
}

class _ImChannelsTabState extends State<_ImChannelsTab> {
  static const _ids = [
    'telegram',
    'discord',
    'slack',
    'feishu',
    'dingtalk',
    'wecom',
  ];
  final _tokenCtrls = {for (final id in _ids) id: TextEditingController()};
  final _senderCtrl = TextEditingController();
  final _channelAccountCtrl = TextEditingController(text: 'default');
  String _bindChannel = 'telegram';
  final _status = <String, Map<String, dynamic>>{};
  List<Map<String, dynamic>> _bindings = [];
  String? _ownerAccountId;
  String? _error;
  bool _busy = false;

  bool get _isOwnerDevice {
    final owner = _ownerAccountId;
    if (owner == null || owner.isEmpty) return false;
    final raw = widget.session.hello?['accountIds'];
    if (raw is! List) return false;
    final ids = raw.map((e) => e.toString()).where((s) => s.isNotEmpty).toList();
    return ids.length == 1 && ids.first == owner;
  }

  @override
  void initState() {
    super.initState();
    unawaited(_reload());
  }

  @override
  void dispose() {
    for (final c in _tokenCtrls.values) {
      c.dispose();
    }
    _senderCtrl.dispose();
    _channelAccountCtrl.dispose();
    super.dispose();
  }

  Future<void> _reload() async {
    final home = widget.session.session;
    if (home == null) return;
    String? ownerId;
    try {
      final own = await home.getHouseholdOwner();
      ownerId = own['ownerAccountId']?.toString();
    } catch (_) {}
    for (final id in _ids) {
      try {
        _status[id] = await home.getChannelStatus(id: id);
      } catch (_) {
        // channel may be unavailable
      }
    }
    try {
      final body = await home.listBindings(
        accountId: widget.session.accountId,
      );
      final raw = body['bindings'];
      final list = <Map<String, dynamic>>[];
      if (raw is List) {
        for (final b in raw) {
          if (b is Map) list.add(Map<String, dynamic>.from(b));
        }
      }
      _bindings = list;
    } catch (_) {
      _bindings = [];
    }
    if (mounted) {
      setState(() {
        _ownerAccountId = ownerId;
      });
    }
  }

  Future<void> _enable(String id) async {
    if (!_isOwnerDevice) return;
    final home = widget.session.session;
    if (home == null) return;
    setState(() => _busy = true);
    try {
      final token = _tokenCtrls[id]!.text.trim();
      if (token.isNotEmpty) {
        await home.setChannelConfig(
          id: id,
          secrets: {'botToken': token},
        );
      }
      await home.enableChannel(id: id);
      await _reload();
    } catch (e) {
      if (mounted) setState(() => _error = '$e');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _disable(String id) async {
    if (!_isOwnerDevice) return;
    final home = widget.session.session;
    if (home == null) return;
    setState(() => _busy = true);
    try {
      await home.disableChannel(id: id);
      await _reload();
    } catch (e) {
      if (mounted) setState(() => _error = '$e');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _bindSender() async {
    if (!_isOwnerDevice) return;
    final home = widget.session.session;
    final accountId = widget.session.accountId;
    final senderId = _senderCtrl.text.trim();
    if (home == null || accountId == null || senderId.isEmpty) return;
    setState(() => _busy = true);
    try {
      await home.setBinding(
        channel: _bindChannel,
        channelAccount: _channelAccountCtrl.text.trim().isEmpty
            ? 'default'
            : _channelAccountCtrl.text.trim(),
        senderId: senderId,
        accountId: accountId,
      );
      _senderCtrl.clear();
      await _reload();
    } catch (e) {
      if (mounted) setState(() => _error = '$e');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Text(l10n.connChannelsHint, style: theme.textTheme.bodySmall),
        if (!_isOwnerDevice) ...[
          const SizedBox(height: 8),
          Text(
            l10n.connOwnerWriteOnly,
            style: theme.textTheme.bodySmall?.copyWith(
              color: theme.colorScheme.onSurface.withValues(alpha: 0.62),
            ),
          ),
        ],
        if (_error != null)
          Text(_error!, style: TextStyle(color: theme.colorScheme.error)),
        ..._ids.map((id) {
          final st = _status[id];
          final enabled = st?['enabled'] == true;
          return Card(
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(id, style: theme.textTheme.titleSmall),
                  Text(
                    enabled ? l10n.connEnabled : l10n.connDisabled,
                    style: theme.textTheme.bodySmall,
                  ),
                  if (_isOwnerDevice)
                    TextField(
                      controller: _tokenCtrls[id],
                      obscureText: true,
                      decoration: InputDecoration(labelText: l10n.connBotToken),
                    ),
                  if (_isOwnerDevice)
                    Row(
                      mainAxisAlignment: MainAxisAlignment.end,
                      children: [
                        if (enabled)
                          TextButton(
                            onPressed: _busy ? null : () => _disable(id),
                            child: Text(l10n.connDisable),
                          ),
                        FilledButton(
                          onPressed: _busy ? null : () => _enable(id),
                          child: Text(l10n.connSaveEnable),
                        ),
                      ],
                    ),
                ],
              ),
            ),
          );
        }),
        const SizedBox(height: 16),
        Text(l10n.connSenderBinds, style: theme.textTheme.titleMedium),
        Text(l10n.connSenderBindsHint, style: theme.textTheme.bodySmall),
        if (_isOwnerDevice) ...[
          DropdownButtonFormField<String>(
            value: _bindChannel,
            items: [
              for (final id in _ids)
                DropdownMenuItem(value: id, child: Text(id)),
            ],
            onChanged: (v) {
              if (v != null) setState(() => _bindChannel = v);
            },
            decoration: InputDecoration(labelText: l10n.connBindChannel),
          ),
          TextField(
            controller: _channelAccountCtrl,
            decoration: InputDecoration(labelText: l10n.connChannelAccount),
          ),
          TextField(
            controller: _senderCtrl,
            decoration: InputDecoration(labelText: l10n.connSenderId),
          ),
          Align(
            alignment: Alignment.centerRight,
            child: FilledButton.tonal(
              onPressed: _busy ? null : _bindSender,
              child: Text(l10n.connBindSender),
            ),
          ),
        ],
        ..._bindings.map((b) {
          final bindingId = b['bindingId']?.toString() ?? b['id']?.toString() ?? '';
          return ListTile(
            title: Text(
              '${b['channel'] ?? '?'} · ${b['senderId'] ?? b['externalUserId'] ?? '?'}',
            ),
            subtitle: Text(
              '→ ${b['accountId'] ?? ''} · ${b['channelAccount'] ?? ''}',
            ),
            trailing: !_isOwnerDevice
                ? null
                : IconButton(
                    icon: const Icon(Icons.link_off),
                    onPressed: bindingId.isEmpty || _busy
                        ? null
                        : () async {
                            await widget.session.session
                                ?.removeBinding(bindingId: bindingId);
                            await _reload();
                          },
                  ),
          );
        }),
      ],
    );
  }
}

class _WebSearchTab extends StatefulWidget {
  const _WebSearchTab({required this.session});
  final SessionController session;

  @override
  State<_WebSearchTab> createState() => _WebSearchTabState();
}

class _WebSearchTabState extends State<_WebSearchTab> {
  Timer? _obscuraPollTimer;
  bool _enabled = true;
  String _provider = 'duckduckgo';
  bool _hasApiKey = false;
  bool _ready = false;
  bool _browserFallback = true;
  bool _unattendedBrowser = false;
  bool _researchEnabled = false;
  int _digDepth = 3;
  String _extractBackend = 'auto';
  String _serpBrowserEngine = 'auto';
  String _effectiveExtractBackend = 'fetch';
  String? _effectiveSerpBrowserEngine;
  bool _engineBing = true;
  bool _engineGoogle = true;
  bool _engineBaidu = false;
  String _browserRuntime = 'missing';
  String? _browserInstallHint;
  String _obscuraRuntime = 'missing';
  String? _obscuraInstallHint;
  String? _obscuraLastError;
  String? _unavailableReason;
  String? _error;
  bool _busy = false;
  bool _isOwnerDevice = false;
  final _apiKeyCtrl = TextEditingController();

  @override
  void initState() {
    super.initState();
    unawaited(_reload());
  }

  @override
  void dispose() {
    _obscuraPollTimer?.cancel();
    _apiKeyCtrl.dispose();
    super.dispose();
  }

  void _syncObscuraPollTimer() {
    _obscuraPollTimer?.cancel();
    if (_obscuraRuntime == 'downloading') {
      _obscuraPollTimer = Timer.periodic(const Duration(seconds: 3), (_) {
        unawaited(_pollObscuraStatus());
      });
    }
  }

  Future<void> _pollObscuraStatus() async {
    final home = widget.session.session;
    if (home == null || !_isOwnerDevice || !mounted) return;
    try {
      final st = await home.getObscuraInstallStatus();
      if (!mounted) return;
      final rt = st['obscuraRuntime']?.toString() ?? _obscuraRuntime;
      if (rt != _obscuraRuntime || rt == 'ready') {
        await _reload();
      }
    } catch (_) {
      /* keep polling */
    }
  }

  Future<void> _reload() async {
    final home = widget.session.session;
    if (home == null) return;
    try {
      String? ownerId;
      try {
        final ow = await home.getHouseholdOwner();
        ownerId = ow['ownerAccountId']?.toString();
      } catch (_) {}
      final rawIds = widget.session.hello?['accountIds'];
      final ids = rawIds is List
          ? rawIds.map((e) => e.toString()).where((s) => s.isNotEmpty).toList()
          : <String>[];
      final isOwner =
          ownerId != null && ownerId.isNotEmpty && ids.length == 1 && ids.first == ownerId;
      final cfg = await home.getWebSearchConfig();
      Map<String, dynamic>? obscuraSt;
      if (isOwner) {
        try {
          obscuraSt = await home.getObscuraInstallStatus();
        } catch (_) {}
      }
      if (!mounted) return;
      final enginesRaw = cfg['browserEngines'];
      final engines = enginesRaw is List
          ? enginesRaw.map((e) => e.toString()).toList()
          : const <String>['bing', 'google'];
      setState(() {
        _isOwnerDevice = isOwner;
        _enabled = cfg['enabled'] != false;
        _provider = cfg['provider']?.toString() ?? 'duckduckgo';
        _hasApiKey = cfg['hasApiKey'] == true;
        _ready = cfg['ready'] == true;
        _browserFallback = cfg['fallback']?.toString() == 'browser';
        _unattendedBrowser = cfg['unattendedBrowser'] == true;
        _researchEnabled = cfg['researchEnabled'] == true;
        final dig = cfg['digDepth'];
        _digDepth = dig is num
            ? dig.toInt().clamp(1, 10)
            : int.tryParse(dig?.toString() ?? '')?.clamp(1, 10) ?? 3;
        final eb = cfg['extractBackend']?.toString();
        _extractBackend =
            eb == 'obscura' || eb == 'fetch' || eb == 'auto' ? eb! : 'auto';
        final se = cfg['serpBrowserEngine']?.toString();
        _serpBrowserEngine =
            se == 'obscura' || se == 'chromium' || se == 'auto' ? se! : 'auto';
        final eeb = cfg['effectiveExtractBackend']?.toString();
        _effectiveExtractBackend =
            eeb == 'obscura' || eeb == 'fetch' ? eeb! : 'fetch';
        final ese = cfg['effectiveSerpBrowserEngine']?.toString();
        _effectiveSerpBrowserEngine =
            ese == 'obscura' || ese == 'chromium' ? ese : null;
        _engineBing = engines.contains('bing');
        _engineGoogle = engines.contains('google');
        _engineBaidu = engines.contains('baidu');
        // Keep at least the design default when an empty list comes back.
        if (!_engineBing && !_engineGoogle && !_engineBaidu) {
          _engineBing = true;
          _engineGoogle = true;
        }
        _browserRuntime = cfg['browserRuntime']?.toString() ?? 'missing';
        _browserInstallHint = cfg['browserInstallHint']?.toString();
        _obscuraRuntime = _mergeObscuraRuntime(
          obscuraSt?['obscuraRuntime']?.toString(),
          cfg['obscuraRuntime']?.toString(),
        );
        _obscuraInstallHint =
            obscuraSt?['obscuraInstallHint']?.toString() ?? cfg['obscuraInstallHint']?.toString();
        _obscuraLastError = obscuraSt?['lastError']?.toString();
        _unavailableReason = cfg['unavailableReason']?.toString();
        _error = null;
      });
      _syncObscuraPollTimer();
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = e.toString());
    }
  }

  Widget? _webSearchReadySubtitle(AppLocalizations l10n) {
    if (_unavailableReason != null && _unavailableReason!.isNotEmpty) {
      return Text(_unavailableReason!);
    }
    if (!_ready) {
      return Text(
        _isOwnerDevice ? l10n.webSearchNotReadyOwnerHint : l10n.webSearchNotReadyMemberHint,
      );
    }
    return null;
  }

  Future<void> _installObscuraOnHost() async {
    final home = widget.session.session;
    final l10n = AppLocalizations.of(context);
    if (home == null || !_isOwnerDevice) return;
    setState(() => _busy = true);
    try {
      await home.installObscura();
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.webSearchObscuraInstallStarted)),
      );
      await _reload();
    } catch (_) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.webSearchObscuraInstallFailed)),
      );
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _cancelObscuraOnHost() async {
    final home = widget.session.session;
    if (home == null || !_isOwnerDevice) return;
    setState(() => _busy = true);
    try {
      await home.cancelObscuraInstall();
      await _reload();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _obscuraNotNow() async {
    final home = widget.session.session;
    if (home == null || !_isOwnerDevice) return;
    setState(() => _busy = true);
    try {
      await home.setObscuraInstallPreference(declined: true);
      await _reload();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _save() async {
    final home = widget.session.session;
    final l10n = AppLocalizations.of(context);
    if (home == null || !_isOwnerDevice) return;
    setState(() => _busy = true);
    try {
      final key = _apiKeyCtrl.text.trim();
      final engines = <String>[
        if (_engineBing) 'bing',
        if (_engineGoogle) 'google',
        if (_engineBaidu) 'baidu',
      ];
      final browserPrimary = _provider == 'browser';
      if ((browserPrimary || _browserFallback) && engines.isEmpty) {
        if (!mounted) return;
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(l10n.webSearchEnginesRequired)),
        );
        setState(() => _busy = false);
        return;
      }
      await home.setWebSearchConfig(
        enabled: _enabled,
        provider: _provider,
        apiKey: key.isEmpty ? null : key,
        fallback: browserPrimary ? 'none' : (_browserFallback ? 'browser' : 'none'),
        browserEngines: engines.isEmpty ? const ['bing', 'google'] : engines,
        unattendedBrowser: _unattendedBrowser,
        researchEnabled: _researchEnabled,
        digDepth: _digDepth,
        extractBackend: _extractBackend,
        serpBrowserEngine: _serpBrowserEngine,
      );
      _apiKeyCtrl.clear();
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(l10n.webSearchSaved)));
      await _reload();
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.webSearchSaveFailed)),
      );
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final needsKey = _provider == 'brave' || _provider == 'tavily';
    final browserPrimary = _provider == 'browser';
    final enginesEnabled = browserPrimary || _browserFallback;
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Text(l10n.webSearchLede),
        const SizedBox(height: 8),
        Text(
          l10n.webSearchDaemonHostNote,
          style: Theme.of(context).textTheme.bodySmall,
        ),
        if (_error != null) ...[
          const SizedBox(height: 8),
          Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
        ],
        if (!_isOwnerDevice) ...[
          const SizedBox(height: 12),
          Text(l10n.webSearchOwnerOnly),
        ],
        const SizedBox(height: 12),
        ListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(_ready ? l10n.webSearchReady : l10n.webSearchNotReady),
          subtitle: _webSearchReadySubtitle(l10n),
        ),
        // Compact host-engine status (same data desktop Connections shows).
        Card(
          margin: const EdgeInsets.only(bottom: 8),
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  _obscuraRuntime == 'ready'
                      ? l10n.webSearchObscuraReady
                      : _obscuraRuntime == 'downloading'
                          ? l10n.webSearchObscuraDownloading
                          : _obscuraRuntime == 'failed'
                              ? l10n.webSearchObscuraFailed
                              : l10n.webSearchObscuraMissing,
                ),
                if (_obscuraRuntime == 'downloading') ...[
                  const SizedBox(height: 8),
                  LinearProgressIndicator(
                    minHeight: 3,
                    borderRadius: BorderRadius.circular(2),
                  ),
                ],
                if (_obscuraRuntime == 'downloading') ...[
                  const SizedBox(height: 4),
                  Text(
                    l10n.webSearchObscuraDownloadingNote,
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                ],
                if (_obscuraRuntime == 'failed') ...[
                  const SizedBox(height: 4),
                  Text(
                    l10n.webSearchObscuraFailedNote,
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                  if (_obscuraLastError != null && _obscuraLastError!.isNotEmpty)
                    Text(
                      _obscuraLastError!,
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                            color: Theme.of(context).colorScheme.error,
                          ),
                    ),
                ],
                if ((_obscuraRuntime == 'missing' ||
                        _obscuraRuntime == 'failed') &&
                    (_obscuraInstallHint?.isNotEmpty ?? false)) ...[
                  const SizedBox(height: 8),
                  SelectableText(
                    _obscuraInstallHint!,
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          fontFamily: 'monospace',
                        ),
                  ),
                ],
                const SizedBox(height: 4),
                Text(
                  _browserRuntime == 'ready'
                      ? l10n.webSearchBrowserReady
                      : l10n.webSearchBrowserMissing,
                ),
                const SizedBox(height: 4),
                Text(
                  '${l10n.webSearchEffectiveSerp}: ${_effectiveSerpBrowserEngine ?? l10n.webSearchEffectiveUnresolved}',
                  style: Theme.of(context).textTheme.bodySmall,
                ),
                Text(
                  '${l10n.webSearchEffectiveExtract}: $_effectiveExtractBackend',
                  style: Theme.of(context).textTheme.bodySmall,
                ),
                if (_isOwnerDevice &&
                    (browserPrimary || _browserFallback) &&
                    _obscuraRuntime != 'ready') ...[
                  const SizedBox(height: 8),
                  Text(
                    l10n.webSearchObscuraInstallHintNote,
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 8,
                    runSpacing: 4,
                    children: [
                      if (_obscuraRuntime == 'downloading')
                        FilledButton.tonal(
                          onPressed: _busy ? null : () => unawaited(_cancelObscuraOnHost()),
                          child: Text(l10n.webSearchObscuraCancel),
                        )
                      else if (_obscuraRuntime != 'ready')
                        FilledButton(
                          onPressed: _busy ? null : () => unawaited(_installObscuraOnHost()),
                          child: Text(l10n.webSearchObscuraInstall),
                        ),
                      if (_obscuraRuntime != 'ready' && _obscuraRuntime != 'downloading')
                        TextButton(
                          onPressed: _busy ? null : () => unawaited(_obscuraNotNow()),
                          child: Text(l10n.webSearchObscuraNotNow),
                        ),
                      TextButton(
                        onPressed: _busy ? null : () => unawaited(_reload()),
                        child: Text(l10n.webSearchObscuraRefresh),
                      ),
                    ],
                  ),
                ],
              ],
            ),
          ),
        ),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(l10n.webSearchEnabled),
          value: _enabled,
          onChanged: !_isOwnerDevice || _busy
              ? null
              : (v) => setState(() => _enabled = v),
        ),
        const SizedBox(height: 8),
        Text(l10n.webSearchProvider),
        DropdownButtonFormField<String>(
          value: _provider,
          items: [
            const DropdownMenuItem(value: 'duckduckgo', child: Text('DuckDuckGo')),
            const DropdownMenuItem(value: 'brave', child: Text('Brave')),
            const DropdownMenuItem(value: 'tavily', child: Text('Tavily')),
            DropdownMenuItem(value: 'browser', child: Text(l10n.webSearchProviderBrowser)),
          ],
          onChanged: !_isOwnerDevice || _busy
              ? null
              : (v) {
                  if (v != null) setState(() => _provider = v);
                },
        ),
        if (needsKey) ...[
          const SizedBox(height: 12),
          TextField(
            controller: _apiKeyCtrl,
            obscureText: true,
            enabled: _isOwnerDevice && !_busy,
            decoration: InputDecoration(
              labelText: l10n.webSearchApiKey + (_hasApiKey ? ' ✓' : ''),
              hintText: l10n.webSearchApiKeyHint,
            ),
          ),
        ],
        if (!browserPrimary)
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: Text(l10n.webSearchBrowserFallback),
            subtitle: Text(l10n.webSearchBrowserFallbackHint),
            value: _browserFallback,
            onChanged: !_isOwnerDevice || _busy
                ? null
                : (v) => setState(() => _browserFallback = v),
          ),
        if (browserPrimary) ...[
          const SizedBox(height: 8),
          Text(
            l10n.webSearchBrowserPrimaryHint,
            style: Theme.of(context).textTheme.bodySmall,
          ),
        ],
        const SizedBox(height: 8),
        Text(l10n.webSearchEngines),
        Text(
          l10n.webSearchEnginesHint,
          style: Theme.of(context).textTheme.bodySmall,
        ),
        CheckboxListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(l10n.webSearchEngineBing),
          value: _engineBing,
          onChanged: !_isOwnerDevice || _busy || !enginesEnabled
              ? null
              : (v) => setState(() => _engineBing = v ?? false),
        ),
        CheckboxListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(l10n.webSearchEngineGoogle),
          value: _engineGoogle,
          onChanged: !_isOwnerDevice || _busy || !enginesEnabled
              ? null
              : (v) => setState(() => _engineGoogle = v ?? false),
        ),
        CheckboxListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(l10n.webSearchEngineBaidu),
          value: _engineBaidu,
          onChanged: !_isOwnerDevice || _busy || !enginesEnabled
              ? null
              : (v) => setState(() => _engineBaidu = v ?? false),
        ),
        // Auto + Obscura ready: Chromium install is optional — don't nudge.
        if ((browserPrimary || _browserFallback) &&
            (_serpBrowserEngine == 'chromium' ||
                (_serpBrowserEngine == 'auto' && _obscuraRuntime != 'ready')) &&
            _browserRuntime != 'ready' &&
            (_browserInstallHint?.isNotEmpty ?? false)) ...[
          const SizedBox(height: 8),
          Text(l10n.webSearchInstallHintNote),
          const SizedBox(height: 8),
          SelectableText(
            _browserInstallHint!,
            style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                  fontFamily: 'monospace',
                ),
          ),
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton(
              onPressed: () async {
                await Clipboard.setData(ClipboardData(text: _browserInstallHint!));
                if (!context.mounted) return;
                ScaffoldMessenger.of(context).showSnackBar(
                  SnackBar(content: Text(l10n.webSearchCopyHint)),
                );
              },
              child: Text(l10n.webSearchCopyHint),
            ),
          ),
        ],
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(l10n.webSearchUnattendedBrowser),
          value: _unattendedBrowser,
          onChanged: !_isOwnerDevice || _busy
              ? null
              : (v) => setState(() => _unattendedBrowser = v),
        ),
        const SizedBox(height: 8),
        Text(l10n.webSearchSerpBrowserEngine),
        Text(
          l10n.webSearchSerpBrowserEngineHint,
          style: Theme.of(context).textTheme.bodySmall,
        ),
        DropdownButtonFormField<String>(
          value: _serpBrowserEngine,
          items: [
            DropdownMenuItem(
              value: 'auto',
              child: Text(l10n.webSearchSerpBrowserEngineAuto),
            ),
            DropdownMenuItem(
              value: 'obscura',
              child: Text(l10n.webSearchSerpBrowserEngineObscura),
            ),
            DropdownMenuItem(
              value: 'chromium',
              child: Text(l10n.webSearchSerpBrowserEngineChromium),
            ),
          ],
          onChanged: !_isOwnerDevice || _busy || !enginesEnabled
              ? null
              : (v) {
                  if (v != null) setState(() => _serpBrowserEngine = v);
                },
        ),
        ListTile(
          contentPadding: EdgeInsets.zero,
          dense: true,
          title: Text(
            '${l10n.webSearchEffectiveSerp}: ${_effectiveSerpBrowserEngine ?? l10n.webSearchEffectiveUnresolved}',
            style: Theme.of(context).textTheme.bodySmall,
          ),
        ),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(l10n.webSearchResearchEnabled),
          subtitle: Text(l10n.webSearchResearchHint),
          value: _researchEnabled,
          onChanged: !_isOwnerDevice || _busy
              ? null
              : (v) => setState(() => _researchEnabled = v),
        ),
        if (_researchEnabled) ...[
          const SizedBox(height: 8),
          Text(l10n.webSearchDigDepth),
          Slider(
            value: _digDepth.toDouble(),
            min: 1,
            max: 10,
            divisions: 9,
            label: '$_digDepth',
            onChanged: !_isOwnerDevice || _busy
                ? null
                : (v) => setState(() => _digDepth = v.round()),
          ),
        ],
        const SizedBox(height: 12),
        Text(l10n.webSearchExtractBackend),
        Text(
          l10n.webSearchExtractBackendHint,
          style: Theme.of(context).textTheme.bodySmall,
        ),
        DropdownButtonFormField<String>(
          value: _extractBackend,
          items: [
            DropdownMenuItem(
              value: 'auto',
              child: Text(l10n.webSearchExtractBackendAuto),
            ),
            DropdownMenuItem(
              value: 'obscura',
              child: Text(l10n.webSearchExtractBackendObscura),
            ),
            DropdownMenuItem(
              value: 'fetch',
              child: Text(l10n.webSearchExtractBackendFetch),
            ),
          ],
          onChanged: !_isOwnerDevice || _busy
              ? null
              : (v) {
                  if (v != null) setState(() => _extractBackend = v);
                },
        ),
        ListTile(
          contentPadding: EdgeInsets.zero,
          dense: true,
          title: Text(
            '${l10n.webSearchEffectiveExtract}: $_effectiveExtractBackend',
            style: Theme.of(context).textTheme.bodySmall,
          ),
        ),
        ListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(
            _obscuraRuntime == 'ready'
                ? l10n.webSearchObscuraReady
                : l10n.webSearchObscuraMissing,
          ),
        ),
        if ((_extractBackend == 'obscura' ||
                _extractBackend == 'auto' ||
                _serpBrowserEngine == 'obscura' ||
                _serpBrowserEngine == 'auto') &&
            _obscuraRuntime != 'ready' &&
            (_obscuraInstallHint?.isNotEmpty ?? false)) ...[
          const SizedBox(height: 8),
          Text(l10n.webSearchObscuraInstallHintNote),
          const SizedBox(height: 8),
          SelectableText(
            _obscuraInstallHint!,
            style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                  fontFamily: 'monospace',
                ),
          ),
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton(
              onPressed: () async {
                await Clipboard.setData(ClipboardData(text: _obscuraInstallHint!));
                if (!context.mounted) return;
                ScaffoldMessenger.of(context).showSnackBar(
                  SnackBar(content: Text(l10n.webSearchCopyHint)),
                );
              },
              child: Text(l10n.webSearchCopyHint),
            ),
          ),
        ],
        const SizedBox(height: 16),
        FilledButton(
          onPressed: !_isOwnerDevice || _busy ? null : _save,
          child: Text(l10n.webSearchSave),
        ),
      ],
    );
  }
}

class _BrowserControlTab extends StatefulWidget {
  const _BrowserControlTab({required this.session});
  final SessionController session;

  @override
  State<_BrowserControlTab> createState() => _BrowserControlTabState();
}

class _BrowserControlTabState extends State<_BrowserControlTab> {
  bool _enabled = false;
  bool _unattended = false;
  bool _ready = false;
  String _browserRuntime = 'missing';
  String _defaultProfile = 'managed';
  String _managedEngine = 'auto';
  String? _effectiveManagedEngine;
  String _obscuraRuntime = 'missing';
  String? _obscuraInstallHint;
  bool _personalEnabled = false;
  String _personalCdp = 'http://127.0.0.1:9222';
  bool _personalReady = false;
  bool _remoteEnabled = false;
  String _remoteCdpUrl = '';
  String _remoteToken = '';
  bool _hasRemoteToken = false;
  bool _remoteReady = false;
  bool _elevatedAck = false;
  String? _browserInstallHint;
  String? _unavailableReason;
  String? _error;
  bool _busy = false;
  bool _isOwnerDevice = false;

  @override
  void initState() {
    super.initState();
    unawaited(_reload());
  }

  Future<void> _reload() async {
    final home = widget.session.session;
    if (home == null) return;
    try {
      String? ownerId;
      try {
        final ow = await home.getHouseholdOwner();
        ownerId = ow['ownerAccountId']?.toString();
      } catch (_) {}
      final rawIds = widget.session.hello?['accountIds'];
      final ids = rawIds is List
          ? rawIds.map((e) => e.toString()).where((s) => s.isNotEmpty).toList()
          : <String>[];
      final isOwner =
          ownerId != null && ownerId.isNotEmpty && ids.length == 1 && ids.first == ownerId;
      if (!mounted) return;
      if (!isOwner) {
        setState(() {
          _isOwnerDevice = false;
          _error = null;
        });
        return;
      }
      final cfg = await home.getBrowserControlConfig();
      if (!mounted) return;
      setState(() {
        _isOwnerDevice = true;
        _enabled = cfg['enabled'] == true;
        _unattended = cfg['unattendedEnabled'] == true;
        _ready = cfg['ready'] == true;
        _browserRuntime = cfg['browserRuntime']?.toString() ?? 'missing';
        _defaultProfile = cfg['defaultProfile']?.toString() ?? 'managed';
        final me = cfg['managedEngine']?.toString();
        _managedEngine =
            me == 'obscura' || me == 'chromium' || me == 'auto' ? me! : 'auto';
        final eme = cfg['effectiveManagedEngine']?.toString();
        _effectiveManagedEngine =
            eme == 'obscura' || eme == 'chromium' ? eme : null;
        _obscuraRuntime = cfg['obscuraRuntime']?.toString() ?? 'missing';
        _obscuraInstallHint = cfg['obscuraInstallHint']?.toString();
        _personalEnabled = cfg['personalEnabled'] == true;
        _personalCdp =
            cfg['personalCdpEndpoint']?.toString() ?? 'http://127.0.0.1:9222';
        _personalReady = cfg['personalReady'] == true;
        _remoteEnabled = cfg['remoteEnabled'] == true;
        _remoteCdpUrl = cfg['remoteCdpUrl']?.toString() ?? '';
        _hasRemoteToken = cfg['hasRemoteToken'] == true;
        _remoteReady = cfg['remoteReady'] == true;
        _elevatedAck = cfg['elevatedAcknowledged'] == true;
        _browserInstallHint = cfg['browserInstallHint']?.toString();
        _unavailableReason = cfg['unavailableReason']?.toString();
        _remoteToken = '';
        _error = null;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = e.toString());
    }
  }

  Future<void> _save() async {
    final home = widget.session.session;
    final l10n = AppLocalizations.of(context);
    if (home == null || !_isOwnerDevice) return;
    setState(() => _busy = true);
    try {
      await home.setBrowserControlConfig(
        enabled: _enabled,
        unattendedEnabled: _unattended,
        defaultProfile: _defaultProfile,
        managedEngine: _managedEngine,
        personalEnabled: _personalEnabled,
        personalCdpEndpoint: _personalCdp,
        remoteEnabled: _remoteEnabled,
        remoteCdpUrl: _remoteCdpUrl,
        remoteToken: _remoteToken.isEmpty ? null : _remoteToken,
        acknowledgeElevated: _elevatedAck ? true : null,
      );
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.browserControlSaved)),
      );
      await _reload();
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.browserControlSaveFailed)),
      );
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final canEdit = _isOwnerDevice && !_busy;
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Text(l10n.browserControlLede),
        const SizedBox(height: 8),
        Text(
          l10n.browserControlDaemonHostNote,
          style: Theme.of(context).textTheme.bodySmall,
        ),
        if (_error != null) ...[
          const SizedBox(height: 8),
          Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
        ],
        if (!_isOwnerDevice) ...[
          const SizedBox(height: 12),
          Text(l10n.browserControlOwnerOnly),
        ],
        const SizedBox(height: 12),
        ListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(_ready ? l10n.browserControlReady : l10n.browserControlNotReady),
          subtitle: Text(
            _unavailableReason?.isNotEmpty == true
                ? _unavailableReason!
                : (_browserRuntime == 'ready'
                    ? l10n.webSearchBrowserReady
                    : l10n.webSearchBrowserMissing),
          ),
        ),
        Card(
          margin: const EdgeInsets.only(bottom: 8),
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  _obscuraRuntime == 'ready'
                      ? l10n.webSearchObscuraReady
                      : l10n.webSearchObscuraMissing,
                ),
                const SizedBox(height: 4),
                Text(
                  _browserRuntime == 'ready'
                      ? l10n.webSearchBrowserReady
                      : l10n.webSearchBrowserMissing,
                ),
                const SizedBox(height: 4),
                Text(
                  '${l10n.browserControlEffectiveManaged}: ${_effectiveManagedEngine ?? l10n.webSearchEffectiveUnresolved}',
                  style: Theme.of(context).textTheme.bodySmall,
                ),
              ],
            ),
          ),
        ),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(l10n.browserControlEnabled),
          value: _enabled,
          onChanged: !canEdit ? null : (v) => setState(() => _enabled = v),
        ),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(l10n.browserControlUnattended),
          value: _unattended,
          onChanged: !canEdit ? null : (v) => setState(() => _unattended = v),
        ),
        const SizedBox(height: 8),
        Text(l10n.browserControlManagedEngine),
        Text(
          l10n.browserControlManagedEngineHint,
          style: Theme.of(context).textTheme.bodySmall,
        ),
        DropdownButtonFormField<String>(
          value: _managedEngine,
          items: [
            DropdownMenuItem(
              value: 'auto',
              child: Text(l10n.browserControlManagedEngineAuto),
            ),
            DropdownMenuItem(
              value: 'obscura',
              child: Text(l10n.browserControlManagedEngineObscura),
            ),
            DropdownMenuItem(
              value: 'chromium',
              child: Text(l10n.browserControlManagedEngineChromium),
            ),
          ],
          onChanged: !canEdit
              ? null
              : (v) {
                  if (v != null) setState(() => _managedEngine = v);
                },
        ),
        ListTile(
          contentPadding: EdgeInsets.zero,
          dense: true,
          title: Text(
            '${l10n.browserControlEffectiveManaged}: ${_effectiveManagedEngine ?? l10n.webSearchEffectiveUnresolved}',
            style: Theme.of(context).textTheme.bodySmall,
          ),
        ),
        ListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(
            _obscuraRuntime == 'ready'
                ? l10n.webSearchObscuraReady
                : l10n.webSearchObscuraMissing,
          ),
        ),
        if ((_managedEngine == 'obscura' || _managedEngine == 'auto') &&
            _obscuraRuntime != 'ready' &&
            (_obscuraInstallHint?.isNotEmpty ?? false)) ...[
          Text(l10n.webSearchObscuraInstallHintNote),
          SelectableText(
            _obscuraInstallHint!,
            style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                  fontFamily: 'monospace',
                ),
          ),
        ],
        ListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(l10n.browserControlDefaultProfile),
          subtitle: DropdownButton<String>(
            isExpanded: true,
            value: _defaultProfile,
            items: [
              DropdownMenuItem(
                value: 'managed',
                child: Text(l10n.browserControlProfileManaged),
              ),
              DropdownMenuItem(
                value: 'personal',
                child: Text(l10n.browserControlProfilePersonal),
              ),
              DropdownMenuItem(
                value: 'remote',
                child: Text(l10n.browserControlProfileRemote),
              ),
            ],
            onChanged: !canEdit
                ? null
                : (v) {
                    if (v != null) setState(() => _defaultProfile = v);
                  },
          ),
        ),
        Text(l10n.browserControlElevatedWarn),
        if (_elevatedAck)
          ListTile(
            contentPadding: EdgeInsets.zero,
            title: Text(l10n.browserControlAcknowledged),
          )
        else
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: Text(l10n.browserControlAcknowledge),
            value: false,
            onChanged: !canEdit
                ? null
                : (v) {
                    if (v) setState(() => _elevatedAck = true);
                  },
          ),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(l10n.browserControlPersonalEnabled),
          subtitle: Text(
            _personalReady
                ? l10n.browserControlPersonalReady
                : l10n.browserControlPersonalNotReady,
          ),
          value: _personalEnabled,
          onChanged: !canEdit ? null : (v) => setState(() => _personalEnabled = v),
        ),
        TextFormField(
          key: ValueKey('personal-cdp-$_personalCdp'),
          enabled: canEdit,
          initialValue: _personalCdp,
          decoration: InputDecoration(labelText: l10n.browserControlPersonalCdp),
          onChanged: (v) => _personalCdp = v,
        ),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(l10n.browserControlRemoteEnabled),
          subtitle: Text(
            _remoteReady
                ? l10n.browserControlRemoteReady
                : l10n.browserControlRemoteNotReady,
          ),
          value: _remoteEnabled,
          onChanged: !canEdit ? null : (v) => setState(() => _remoteEnabled = v),
        ),
        TextFormField(
          key: ValueKey('remote-cdp-$_remoteCdpUrl'),
          enabled: canEdit,
          initialValue: _remoteCdpUrl,
          decoration: InputDecoration(labelText: l10n.browserControlRemoteCdp),
          onChanged: (v) => _remoteCdpUrl = v,
        ),
        TextFormField(
          enabled: canEdit,
          obscureText: true,
          initialValue: '',
          decoration: InputDecoration(
            labelText: _hasRemoteToken
                ? '${l10n.browserControlRemoteToken} (${l10n.browserControlTokenSet})'
                : l10n.browserControlRemoteToken,
            hintText: l10n.browserControlTokenPlaceholder,
          ),
          onChanged: (v) => _remoteToken = v,
        ),
        if ((_managedEngine == 'chromium' ||
                (_managedEngine == 'auto' && _obscuraRuntime != 'ready')) &&
            _browserRuntime != 'ready' &&
            (_browserInstallHint?.isNotEmpty ?? false)) ...[
          const SizedBox(height: 8),
          Text(l10n.webSearchInstallHintNote),
          const SizedBox(height: 8),
          SelectableText(
            _browserInstallHint!,
            style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                  fontFamily: 'monospace',
                ),
          ),
        ],
        if (_isOwnerDevice) ...[
          const SizedBox(height: 16),
          FilledButton(
            onPressed: _busy ? null : _save,
            child: Text(l10n.browserControlSave),
          ),
        ],
      ],
    );
  }
}

/// Design §9.5h — Owner MCP servers: list, add stdio/http, Test, enable, remove.
class _McpServersTab extends StatefulWidget {
  const _McpServersTab({required this.session});

  final SessionController session;

  @override
  State<_McpServersTab> createState() => _McpServersTabState();
}

class _McpServersTabState extends State<_McpServersTab> {
  List<Map<String, dynamic>> _servers = [];
  String? _error;
  String? _testResult;
  bool _busy = false;
  final _labelCtrl = TextEditingController();
  final _commandCtrl = TextEditingController();
  final _argsCtrl = TextEditingController();
  final _urlCtrl = TextEditingController();
  final _envCtrl = TextEditingController();
  final _authCtrl = TextEditingController();
  String _transport = 'stdio';

  @override
  void initState() {
    super.initState();
    unawaited(_reload());
  }

  @override
  void dispose() {
    _labelCtrl.dispose();
    _commandCtrl.dispose();
    _argsCtrl.dispose();
    _urlCtrl.dispose();
    _envCtrl.dispose();
    _authCtrl.dispose();
    super.dispose();
  }

  /// Parse `KEY=value` lines into an env map (blank → omit).
  Map<String, String>? _parseEnvLines(String raw) {
    final trimmed = raw.trim();
    if (trimmed.isEmpty) return null;
    final out = <String, String>{};
    for (final line in trimmed.split(RegExp(r'[\r\n]+'))) {
      final t = line.trim();
      if (t.isEmpty || t.startsWith('#')) continue;
      final eq = t.indexOf('=');
      if (eq <= 0) continue;
      final k = t.substring(0, eq).trim();
      final v = t.substring(eq + 1);
      if (k.isEmpty) continue;
      out[k] = v;
    }
    return out.isEmpty ? null : out;
  }

  List<String>? _parseArgs(String raw) {
    final trimmed = raw.trim();
    if (trimmed.isEmpty) return null;
    return trimmed
        .split(RegExp(r'\s+'))
        .map((s) => s.trim())
        .where((s) => s.isNotEmpty)
        .toList();
  }

  Future<void> _reload() async {
    final home = widget.session.session;
    if (home == null) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final res = await home.listMcpServers();
      final raw = res['servers'];
      final list = raw is List
          ? raw
              .whereType<Map>()
              .map((e) => Map<String, dynamic>.from(e))
              .toList()
          : <Map<String, dynamic>>[];
      if (mounted) {
        setState(() {
          _servers = list;
          _busy = false;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = e.toString();
          _busy = false;
        });
      }
    }
  }

  Future<void> _add() async {
    final home = widget.session.session;
    if (home == null) return;
    final label = _labelCtrl.text.trim();
    if (label.isEmpty) return;
    setState(() => _busy = true);
    try {
      final params = <String, dynamic>{
        'label': label,
        'transport': _transport,
      };
      if (_transport == 'stdio') {
        params['command'] = _commandCtrl.text.trim();
        final args = _parseArgs(_argsCtrl.text);
        if (args != null) params['args'] = args;
      } else {
        params['url'] = _urlCtrl.text.trim();
        final auth = _authCtrl.text.trim();
        if (auth.isNotEmpty) params['authToken'] = auth;
      }
      final env = _parseEnvLines(_envCtrl.text);
      if (env != null) params['env'] = env;
      await home.upsertMcpServer(params);
      _labelCtrl.clear();
      _commandCtrl.clear();
      _argsCtrl.clear();
      _urlCtrl.clear();
      _envCtrl.clear();
      _authCtrl.clear();
      await _reload();
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _test(String id) async {
    final home = widget.session.session;
    if (home == null) return;
    final l10n = AppLocalizations.of(context);
    setState(() {
      _busy = true;
      _testResult = null;
    });
    try {
      final res = await home.testMcpServer(id: id);
      final ok = res['ok'] == true;
      final tools = res['tools'];
      final n = tools is List ? tools.length : 0;
      final err = res['error']?.toString();
      if (!mounted) return;
      setState(() {
        _testResult = ok
            ? l10n.mcpTestOk(n)
            : l10n.mcpTestFailed(err ?? l10n.mcpUnknownError);
      });
      await _reload();
    } catch (e) {
      if (mounted) setState(() => _testResult = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Text(
          l10n.mcpLede,
          style: Theme.of(context).textTheme.bodyMedium,
        ),
        if (_error != null) ...[
          const SizedBox(height: 8),
          Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
        ],
        if (_testResult != null) ...[
          const SizedBox(height: 8),
          Text(_testResult!),
        ],
        const SizedBox(height: 12),
        ..._servers.map((s) {
          final id = s['id']?.toString() ?? '';
          final label = s['label']?.toString() ?? id;
          final ready = s['ready'] == true;
          final enabled = s['enabled'] == true;
          final transport = s['transport']?.toString() ?? '';
          final toolCount = (s['toolCount'] is int)
              ? s['toolCount'] as int
              : int.tryParse('${s['toolCount'] ?? 0}') ?? 0;
          return Card(
            child: ListTile(
              title: Text(label),
              subtitle: Text(
                l10n.mcpServerSubtitle(
                  transport,
                  ready ? l10n.mcpReady : l10n.mcpNotTested,
                  toolCount,
                ),
              ),
              trailing: Wrap(
                spacing: 4,
                children: [
                  TextButton(
                    onPressed: _busy ? null : () => _test(id),
                    child: Text(l10n.mcpTest),
                  ),
                  Switch(
                    value: enabled,
                    onChanged: _busy || !ready
                        ? null
                        : (v) async {
                            final home = widget.session.session;
                            if (home == null) return;
                            try {
                              await home.setMcpServerEnabled(id: id, enabled: v);
                              await _reload();
                            } catch (e) {
                              if (mounted) setState(() => _error = e.toString());
                            }
                          },
                  ),
                  IconButton(
                    icon: const Icon(Icons.delete_outline),
                    onPressed: _busy
                        ? null
                        : () async {
                            final home = widget.session.session;
                            if (home == null) return;
                            await home.removeMcpServer(id: id);
                            await _reload();
                          },
                  ),
                ],
              ),
            ),
          );
        }),
        const Divider(),
        Text(l10n.mcpAddServer, style: Theme.of(context).textTheme.titleMedium),
        DropdownButton<String>(
          value: _transport,
          items: const [
            DropdownMenuItem(value: 'stdio', child: Text('stdio')),
            DropdownMenuItem(value: 'http', child: Text('http')),
            DropdownMenuItem(value: 'sse', child: Text('sse')),
          ],
          onChanged: _busy
              ? null
              : (v) {
                  if (v != null) setState(() => _transport = v);
                },
        ),
        TextField(
          controller: _labelCtrl,
          decoration: InputDecoration(labelText: l10n.mcpLabel),
          enabled: !_busy,
        ),
        if (_transport == 'stdio') ...[
          TextField(
            controller: _commandCtrl,
            decoration: InputDecoration(labelText: l10n.mcpCommand),
            enabled: !_busy,
          ),
          TextField(
            controller: _argsCtrl,
            decoration: InputDecoration(labelText: l10n.mcpArgs),
            enabled: !_busy,
          ),
        ] else ...[
          TextField(
            controller: _urlCtrl,
            decoration: InputDecoration(labelText: l10n.mcpUrl),
            enabled: !_busy,
          ),
          TextField(
            controller: _authCtrl,
            decoration: InputDecoration(labelText: l10n.mcpAuthToken),
            obscureText: true,
            enabled: !_busy,
          ),
        ],
        TextField(
          controller: _envCtrl,
          decoration: InputDecoration(labelText: l10n.mcpEnv),
          minLines: 2,
          maxLines: 6,
          enabled: !_busy,
        ),
        const SizedBox(height: 12),
        FilledButton(
          onPressed: _busy ? null : _add,
          child: Text(l10n.mcpSave),
        ),
      ],
    );
  }
}
