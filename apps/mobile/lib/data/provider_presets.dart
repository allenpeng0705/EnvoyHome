import 'dart:convert';

import 'package:flutter/services.dart';

/// Curated cloud provider catalog — exported from desktop `provider-presets.js`
/// (`PRESET_CATALOG_ASOF`). Keep in sync by re-running the export when desktop bumps.
class ProviderPresetModel {
  const ProviderPresetModel({
    required this.id,
    this.label,
    this.paramCountB,
    this.costRank,
    this.contextTokens,
    this.supportsVision = false,
  });

  final String id;
  final String? label;
  final num? paramCountB;
  final num? costRank;
  final int? contextTokens;
  final bool supportsVision;

  String get displayLabel => label?.isNotEmpty == true ? label! : id;

  factory ProviderPresetModel.fromJson(Map<String, dynamic> j) =>
      ProviderPresetModel(
        id: j['id']?.toString() ?? '',
        label: j['label']?.toString(),
        paramCountB: j['paramCountB'] as num?,
        costRank: j['costRank'] as num?,
        contextTokens: (j['contextTokens'] as num?)?.toInt(),
        supportsVision: j['supportsVision'] == true,
      );
}

class ProviderPreset {
  const ProviderPreset({
    required this.id,
    required this.label,
    required this.kind,
    this.baseUrl,
    this.defaultProviderId,
    this.needsSecret = true,
    this.hint,
    required this.models,
  });

  final String id;
  final String label;
  final String kind;
  final String? baseUrl;
  /// Wire provider id when added (may differ from catalog [id], e.g. custom-openai).
  final String? defaultProviderId;
  final bool needsSecret;
  final String? hint;
  final List<ProviderPresetModel> models;

  String get wireId =>
      (defaultProviderId != null && defaultProviderId!.isNotEmpty)
          ? defaultProviderId!
          : id;

  /// OpenAI/Anthropic-compatible presets need editable id + endpoint.
  bool get isCustomEndpoint =>
      id.endsWith('-compatible') || (baseUrl == null || baseUrl!.isEmpty);

  factory ProviderPreset.fromJson(Map<String, dynamic> j) {
    final raw = j['models'];
    final models = <ProviderPresetModel>[];
    if (raw is List) {
      for (final m in raw) {
        if (m is Map) {
          models.add(
            ProviderPresetModel.fromJson(Map<String, dynamic>.from(m)),
          );
        }
      }
    }
    return ProviderPreset(
      id: j['id']?.toString() ?? '',
      label: j['label']?.toString() ?? '',
      kind: j['kind']?.toString() ?? 'cloud_openai_compat',
      baseUrl: j['baseUrl']?.toString(),
      defaultProviderId: j['defaultProviderId']?.toString(),
      needsSecret: j['needsSecret'] != false,
      hint: j['hint']?.toString(),
      models: models,
    );
  }
}

class ProviderPresetCatalog {
  ProviderPresetCatalog._(this.asOf, this.presets);

  final String asOf;
  final List<ProviderPreset> presets;

  static ProviderPresetCatalog? _cached;

  /// Drop in-memory catalog (e.g. after shipping a newer asset in the same process).
  static void invalidateCache() => _cached = null;

  static Future<ProviderPresetCatalog> load() async {
    final hit = _cached;
    if (hit != null) return hit;
    final raw = await rootBundle.loadString('assets/provider_presets.json');
    final json = jsonDecode(raw) as Map<String, dynamic>;
    final list = <ProviderPreset>[];
    final presets = json['presets'];
    if (presets is List) {
      for (final p in presets) {
        if (p is Map) {
          list.add(ProviderPreset.fromJson(Map<String, dynamic>.from(p)));
        }
      }
    }
    final cat = ProviderPresetCatalog._(
      json['asOf']?.toString() ?? '',
      list,
    );
    _cached = cat;
    return cat;
  }

  ProviderPreset? byId(String id) {
    for (final p in presets) {
      if (p.id == id) return p;
    }
    return null;
  }
}
