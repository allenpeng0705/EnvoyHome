import 'dart:async';

import 'package:flutter/material.dart';

import '../../l10n/app_localizations.dart';
import '../../utils/open_external_url.dart';
import 'chat_grounding.dart';
import 'chat_helpers.dart';
import 'chat_models.dart';

/// Transcript bubble chrome (body widgets supplied by parent for assistant).
class ChatMessageBubble extends StatelessWidget {
  const ChatMessageBubble({
    super.key,
    required this.bubble,
    required this.bodyChildren,
    required this.busy,
    this.onCopy,
    this.onDelete,
    this.onOpenWebSearchSettings,
  });

  final ChatBubble bubble;
  final List<Widget> bodyChildren;
  final bool busy;
  final VoidCallback? onCopy;
  final VoidCallback? onDelete;
  final VoidCallback? onOpenWebSearchSettings;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = AppLocalizations.of(context);
    final isUser = bubble.role == 'user';
    final isSystem = bubble.role == 'system';
    if (isSystem) {
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: 6),
        child: Center(
          child: Text(
            bubble.text,
            textAlign: TextAlign.center,
            style: theme.textTheme.bodySmall?.copyWith(
              color: theme.colorScheme.onSurface.withValues(alpha: 0.55),
            ),
          ),
        ),
      );
    }

    final children = <Widget>[...bodyChildren];
    if (bubble.media.isNotEmpty) {
      if (children.isNotEmpty) children.add(const SizedBox(height: 6));
      children.add(
        Wrap(
          spacing: 6,
          runSpacing: 4,
          children: [
            for (final m in bubble.media)
              Chip(
                avatar: Icon(
                  chatMediaIcon(m['kind']?.toString()),
                  size: 16,
                ),
                label: Text(
                  m['fileName']?.toString() ??
                      m['uri']?.toString() ??
                      m['kind']?.toString() ??
                      'file',
                ),
                visualDensity: VisualDensity.compact,
              ),
          ],
        ),
      );
    }
    if (children.isEmpty) return const SizedBox.shrink();

    final groundingLabel =
        !isUser ? chatWebGroundingLabel(l10n, bubble.webGrounding) : null;
    final groundingUrls =
        !isUser ? chatWebGroundingUrls(bubble.webGrounding) : const <String>[];

    final canDelete =
        bubble.messageId != null && bubble.messageId!.isNotEmpty && !busy;
    final canCopy = chatCopyTextForBubble(bubble).isNotEmpty && !busy && onCopy != null;

    final bubbleBox = Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      decoration: BoxDecoration(
        color: isUser
            ? theme.colorScheme.primary.withValues(alpha: 0.16)
            : theme.colorScheme.surfaceContainerHighest,
        borderRadius: BorderRadius.only(
          topLeft: const Radius.circular(16),
          topRight: const Radius.circular(16),
          bottomLeft: Radius.circular(isUser ? 16 : 4),
          bottomRight: Radius.circular(isUser ? 4 : 16),
        ),
        border: Border.all(
          color: theme.colorScheme.primary.withValues(alpha: isUser ? 0.35 : 0.08),
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          ...children,
          if (groundingLabel != null) ...[
            const SizedBox(height: 8),
            Divider(
              height: 1,
              color: theme.colorScheme.outline.withValues(alpha: 0.35),
            ),
            const SizedBox(height: 6),
            Text(
              groundingLabel,
              style: theme.textTheme.bodySmall?.copyWith(
                color: theme.colorScheme.onSurface.withValues(alpha: 0.58),
                height: 1.35,
              ),
            ),
            for (final url in groundingUrls) ...[
              const SizedBox(height: 4),
              InkWell(
                onTap: () => unawaited(openExternalUrl(url)),
                child: Text(
                  url,
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: theme.colorScheme.primary,
                    decoration: TextDecoration.underline,
                    decorationColor: theme.colorScheme.primary.withValues(alpha: 0.45),
                    height: 1.3,
                  ),
                ),
              ),
            ],
            if (bubble.webGrounding?['code']?.toString() == 'runtime_missing' &&
                onOpenWebSearchSettings != null) ...[
              const SizedBox(height: 6),
              Text(
                l10n.chatGroundingRuntimeMissingHint,
                style: theme.textTheme.bodySmall?.copyWith(
                  color: theme.colorScheme.error.withValues(alpha: 0.85),
                  height: 1.35,
                ),
              ),
              Align(
                alignment: Alignment.centerLeft,
                child: TextButton(
                  onPressed: onOpenWebSearchSettings,
                  child: Text(l10n.chatGroundingOpenWebSearch),
                ),
              ),
            ],
          ],
        ],
      ),
    );

    return Align(
      alignment: isUser ? Alignment.centerRight : Alignment.centerLeft,
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxWidth: MediaQuery.sizeOf(context).width * 0.82,
        ),
        child: Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: Column(
            crossAxisAlignment:
                isUser ? CrossAxisAlignment.end : CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              bubbleBox,
              if ((canCopy && onCopy != null) || (canDelete && onDelete != null))
                Padding(
                  padding: const EdgeInsets.only(top: 2),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      if (canCopy && onCopy != null)
                        ChatBubbleIconButton(
                          icon: Icons.content_copy,
                          tooltip: l10n.chatCopyMessage,
                          onPressed: onCopy!,
                        ),
                      if (canDelete && onDelete != null)
                        ChatBubbleIconButton(
                          icon: Icons.delete_outline,
                          tooltip: l10n.chatDeleteMessage,
                          onPressed: onDelete!,
                        ),
                    ],
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}
