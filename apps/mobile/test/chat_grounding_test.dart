import 'package:envoyhome/l10n/app_localizations.dart';
import 'package:envoyhome/screens/chat/chat_grounding.dart';
import 'package:envoyhome/screens/chat/chat_helpers.dart';
import 'package:envoyhome/screens/chat/chat_models.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('chatWebGroundingLabel hides source none', (tester) async {
    late AppLocalizations l10n;
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: const [
          AppLocalizations.delegate,
          GlobalMaterialLocalizations.delegate,
          GlobalWidgetsLocalizations.delegate,
        ],
        supportedLocales: AppLocalizations.supportedLocales,
        home: Builder(
          builder: (context) {
            l10n = AppLocalizations.of(context);
            return const SizedBox.shrink();
          },
        ),
      ),
    );
    expect(chatWebGroundingLabel(l10n, {'source': 'none'}), isNull);
    expect(
      chatWebGroundingLabel(l10n, {
        'source': 'web_search',
        'hitCount': 2,
        'ok': true,
        'engine': 'bing',
      }),
      isNotNull,
    );
  });

  test('transcriptBubblesUiEqual treats compatible assistant text as equal', () {
    final a = [
      ChatBubble(role: 'assistant', text: 'Hello', turnId: 't1'),
    ];
    final b = [
      ChatBubble(role: 'assistant', text: 'Hello world', turnId: 't1'),
    ];
    expect(transcriptBubblesUiEqual(a, b), isTrue);
  });

  test('mergeTranscriptWithCurrent keeps server grounding on compatible text', () {
    final current = [
      ChatBubble(role: 'assistant', text: 'Hi', turnId: 't1'),
    ];
    final server = [
      ChatBubble(
        role: 'assistant',
        text: 'Hi there',
        turnId: 't1',
        messageId: 'm1',
        webGrounding: {'source': 'web_search', 'hitCount': 2, 'ok': true},
      ),
    ];
    final merged = mergeTranscriptWithCurrent(current, server);
    expect(merged.single.messageId, 'm1');
    expect(merged.single.webGrounding?['hitCount'], 2);
    expect(assistantTranscriptTextCompatible(current.single.text, merged.single.text), isTrue);
  });

  test('coalesceAssistantBubblesByTurnId merges chunks', () {
    final out = coalesceAssistantBubblesByTurnId([
      ChatBubble(role: 'assistant', text: 'Hel', turnId: 't1'),
      ChatBubble(
        role: 'assistant',
        text: 'Hello',
        turnId: 't1',
        webGrounding: {'source': 'web_search', 'hitCount': 1, 'ok': true},
      ),
    ]);
    expect(out.length, 1);
    expect(out.single.text, 'Hello');
    expect(out.single.webGrounding?['source'], 'web_search');
  });
}