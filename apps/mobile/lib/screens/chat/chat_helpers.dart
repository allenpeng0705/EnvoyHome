/// Pure helpers shared by [ChatTab] UI (no State / BuildContext).
library;

import 'package:flutter/material.dart';

import '../../chat_think.dart';
import '../../l10n/app_localizations.dart';
import 'chat_models.dart';

IconData chatMediaIcon(String? kind) {
  switch (kind) {
    case 'image':
      return Icons.image_outlined;
    case 'audio':
      return Icons.audiotrack_outlined;
    case 'video':
      return Icons.videocam_outlined;
    default:
      return Icons.attach_file;
  }
}

String chatCopyTextForBubble(ChatBubble b) {
  if (b.role == 'assistant') {
    final visible = splitAssistantSegments(b.text)
        .where((s) => !s.isThink)
        .map((s) => s.text)
        .join()
        .trim();
    if (visible.isNotEmpty) return visible;
  }
  return b.text.trim();
}

String chatDismissedTitle(Map<String, dynamic> d, AppLocalizations l10n) {
  final name = d['name']?.toString().trim() ?? '';
  if (name.isNotEmpty) return name;
  final msg = d['message']?.toString().trim() ?? '';
  if (msg.isNotEmpty) return msg;
  final local = d['resolvedLocal']?.toString().trim() ?? '';
  if (local.isEmpty) return '—';
  if (local.toLowerCase().startsWith('cron ')) return l10n.schedTabRepeating;
  return local;
}

String? chatDismissedWhen(Map<String, dynamic> d) {
  final local = d['resolvedLocal']?.toString().trim() ?? '';
  if (local.isEmpty || local.toLowerCase().startsWith('cron ')) return null;
  return local;
}

String chatRelativeSessionTime(String? iso) {
  if (iso == null || iso.isEmpty) return '';
  final t = DateTime.tryParse(iso)?.toLocal();
  if (t == null) return '';
  final now = DateTime.now();
  final diff = now.difference(t);
  if (diff.inMinutes < 1) return 'now';
  if (diff.inMinutes < 60) return '${diff.inMinutes}m';
  if (diff.inHours < 24) return '${diff.inHours}h';
  if (diff.inDays < 7) return '${diff.inDays}d';
  final sameYear = t.year == now.year;
  final m = t.month.toString().padLeft(2, '0');
  final d = t.day.toString().padLeft(2, '0');
  return sameYear ? '$m/$d' : '${t.year}/$m/$d';
}

String chatFormatHistWhen(String? iso) {
  if (iso == null || iso.isEmpty) return '—';
  final dt = DateTime.tryParse(iso);
  if (dt == null) return iso;
  return '${dt.year}-${dt.month.toString().padLeft(2, '0')}-${dt.day.toString().padLeft(2, '0')} '
      '${dt.hour.toString().padLeft(2, '0')}:${dt.minute.toString().padLeft(2, '0')}';
}

bool assistantTranscriptTextCompatible(String current, String server) {
  final c = current.trim();
  final s = server.trim();
  if (c.isEmpty || s.isEmpty) return c == s;
  if (c == s) return true;
  if (s.startsWith(c)) return true;
  if (c.startsWith(s)) return true;
  return false;
}

bool _bubbleContentSame(ChatBubble a, ChatBubble b) {
  if (a.role != b.role) return false;
  if (a.role == 'assistant') {
    return assistantTranscriptTextCompatible(a.text, b.text);
  }
  return a.text == b.text;
}

ChatBubble _mergeBubbleFields(ChatBubble prior, ChatBubble server) {
  return ChatBubble(
    role: server.role,
    text: server.text,
    media: server.media.isNotEmpty ? server.media : prior.media,
    messageId: server.messageId ?? prior.messageId,
    format: server.format ?? prior.format,
    artifactPath: server.artifactPath ?? prior.artifactPath,
    artifactUrl: server.artifactUrl ?? prior.artifactUrl,
    webGrounding: server.webGrounding ?? prior.webGrounding,
    turnId: server.turnId ?? prior.turnId,
  );
}

/// True when reload would not change what the user sees (skip setState / flicker).
bool transcriptBubblesUiEqual(List<ChatBubble> a, List<ChatBubble> b) {
  if (a.length != b.length) return false;
  for (var i = 0; i < a.length; i++) {
    final x = a[i];
    final y = b[i];
    if (x.role != y.role) return false;
    if (x.role == 'assistant') {
      if (!assistantTranscriptTextCompatible(x.text, y.text)) return false;
    } else if (x.text != y.text) {
      return false;
    }
    if (x.messageId != y.messageId) return false;
    if (x.format != y.format) return false;
    if (x.artifactPath != y.artifactPath || x.artifactUrl != y.artifactUrl) return false;
    if (x.turnId != y.turnId) return false;
    final xg = x.webGrounding;
    final yg = y.webGrounding;
    if (xg == null && yg == null) continue;
    if (xg == null || yg == null) return false;
    if (xg['source'] != yg['source']) return false;
    if (xg['hitCount'] != yg['hitCount']) return false;
    if (xg['code'] != yg['code']) return false;
  }
  return true;
}

/// Prefer server ids/grounding when message text still matches (turn-finished reload).
List<ChatBubble> mergeTranscriptWithCurrent(
  List<ChatBubble> current,
  List<ChatBubble> server,
) {
  if (server.isEmpty) return current;
  if (current.isEmpty) return server;
  if (current.length != server.length) {
    if (server.length >= current.length && current.isNotEmpty) {
      final tail = current.length - 1;
      final c = current[tail];
      final s = server[tail];
      if (c.role == s.role && _bubbleContentSame(c, s)) {
        var prefixOk = true;
        for (var i = 0; i < tail; i++) {
          if (!_bubbleContentSame(current[i], server[i])) {
            prefixOk = false;
            break;
          }
        }
        if (prefixOk) {
          final out = <ChatBubble>[];
          for (var i = 0; i < server.length; i++) {
            if (i < current.length && _bubbleContentSame(current[i], server[i])) {
              out.add(_mergeBubbleFields(current[i], server[i]));
            } else {
              out.add(server[i]);
            }
          }
          return out;
        }
      }
    }
    return server;
  }
  final out = <ChatBubble>[];
  for (var i = 0; i < server.length; i++) {
    final s = server[i];
    final c = current[i];
    if (_bubbleContentSame(c, s)) {
      out.add(_mergeBubbleFields(c, s));
    } else {
      return server;
    }
  }
  return out;
}

/// Merge consecutive assistant bubbles with the same [ChatBubble.turnId].
List<ChatBubble> coalesceAssistantBubblesByTurnId(List<ChatBubble> lines) {
  final out = <ChatBubble>[];
  for (final line in lines) {
    final last = out.isNotEmpty ? out.last : null;
    final tid = line.turnId;
    if (last != null &&
        line.role == 'assistant' &&
        last.role == 'assistant' &&
        tid != null &&
        tid.isNotEmpty &&
        tid == last.turnId) {
      final prevText = last.text;
      final nextText = line.text;
      String merged;
      if (nextText.startsWith(prevText)) {
        merged = nextText;
      } else if (!prevText.endsWith(nextText)) {
        merged = prevText + nextText;
      } else {
        merged = prevText;
      }
      out[out.length - 1] = ChatBubble(
        role: 'assistant',
        text: merged,
        media: [...last.media, ...line.media],
        messageId: last.messageId ?? line.messageId,
        format: line.format ?? last.format,
        artifactPath: line.artifactPath ?? last.artifactPath,
        artifactUrl: line.artifactUrl ?? last.artifactUrl,
        webGrounding: line.webGrounding ?? last.webGrounding,
        turnId: tid,
      );
      continue;
    }
    out.add(line);
  }
  return out;
}

String? chatMimeFromExt(String ext) {
  switch (ext.toLowerCase()) {
    case 'png':
      return 'image/png';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'gif':
      return 'image/gif';
    case 'webp':
      return 'image/webp';
    case 'pdf':
      return 'application/pdf';
    case 'mp3':
      return 'audio/mpeg';
    case 'mp4':
      return 'video/mp4';
    default:
      return null;
  }
}
