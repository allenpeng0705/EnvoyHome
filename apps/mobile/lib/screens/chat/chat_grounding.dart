import '../../l10n/app_localizations.dart';

/// Daemon `home:turn-finished.webGrounding` → bubble footer label.
String? chatWebGroundingLabel(AppLocalizations l10n, Map<String, dynamic>? g) {
  if (g == null) return null;
  final src = g['source']?.toString() ?? 'none';
  // Hide chip when no web tool ran — avoids clutter on every turn (desktop parity).
  if (src == 'none' || src.isEmpty) return null;
  final engine = g['engine']?.toString().trim() ?? '';
  final provider = g['provider']?.toString().trim() ?? '';
  final meta = engine.isNotEmpty ? engine : provider;
  final metaSuffix = meta.isNotEmpty ? ' · $meta' : '';
  final hitCount = g['hitCount'] is int ? g['hitCount'] as int : 0;
  final ok = g['ok'] != false;
  switch (src) {
    case 'web_extract':
      return ok && hitCount > 0
          ? l10n.chatGroundingExtractOk
          : l10n.chatGroundingExtractEmpty;
    case 'web_research':
      return ok && hitCount > 0
          ? l10n.chatGroundingResearchHits(metaSuffix, hitCount)
          : l10n.chatGroundingResearchEmpty(metaSuffix);
    case 'web_search':
      if (ok && hitCount > 0) {
        return l10n.chatGroundingSearchHits(metaSuffix, hitCount);
      }
      final code = g['code']?.toString().trim() ?? '';
      final failureKind = g['failureKind']?.toString().trim() ?? '';
      final elapsedMs = g['elapsedMs'];
      final budgetMs = g['budgetMs'];
      final wall = elapsedMs is num && elapsedMs.isFinite
          ? 'wall ${(elapsedMs / 1000).toStringAsFixed(1)}s'
          : '';
      final cap = failureKind == 'harness_tool_timeout' &&
              budgetMs is num &&
              budgetMs.isFinite
          ? 'cap ${(budgetMs / 1000).round()}s'
          : '';
      final timingParts = [if (wall.isNotEmpty) wall, if (cap.isNotEmpty) cap];
      final timing =
          timingParts.isNotEmpty ? ' · ${timingParts.join(' · ')}' : '';
      final kindSuffix = failureKind.isNotEmpty ? ' · $failureKind' : '';
      final label = code.isNotEmpty ? code : (failureKind.isNotEmpty ? 'fail' : '');
      final codeSuffix =
          label.isNotEmpty || timing.isNotEmpty ? ' ($label$kindSuffix$timing)' : '';
      return l10n.chatGroundingSearchEmpty(metaSuffix, codeSuffix);
    default:
      return null;
  }
}

List<String> chatWebGroundingUrls(Map<String, dynamic>? g) {
  if (g == null) return const [];
  final raw = g['urls'];
  if (raw is! List) return const [];
  final out = <String>[];
  for (final u in raw) {
    if (u is! String) continue;
    final t = u.trim();
    if (t.isEmpty) continue;
    out.add(t);
    if (out.length >= 6) break;
  }
  return out;
}