import '../../l10n/app_localizations.dart';

String shortenShaDigest(String digest) {
  if (digest.length <= 20) return digest;
  return '${digest.substring(0, 12)}…${digest.substring(digest.length - 8)}';
}

String chatApprovalHeadline(Map<String, dynamic> row, AppLocalizations l10n) {
  final tool = row['tool']?.toString().trim() ?? '';
  switch (tool) {
    case 'exec':
      return l10n.approvalsExecTitle;
    case 'http_fetch':
      return l10n.approvalsHttpFetchTitle;
    case 'write_file':
    case 'edit_file':
    case 'apply_patch':
      return l10n.approvalsSandboxWriteTitle;
    default:
      return tool.isNotEmpty ? tool : l10n.approvalsTitle;
  }
}

String chatApprovalBody(Map<String, dynamic> row, AppLocalizations l10n) {
  final summary = row['summary']?.toString().trim() ?? '';
  if (summary.isNotEmpty) return summary;
  final tool = row['tool']?.toString() ?? '';
  final digest = row['argsDigest']?.toString() ?? '';
  final short = shortenShaDigest(digest);
  if (tool == 'exec') {
    return l10n.approvalsExecDigestOnly(short);
  }
  if (RegExp(r'^sha256:[a-f0-9]{64}$', caseSensitive: false).hasMatch(digest)) {
    return l10n.approvalsDigestOnly(short);
  }
  return digest;
}