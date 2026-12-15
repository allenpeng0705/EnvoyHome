// OpenAI chat/completions wire helpers (tool calling). Design §8.1.

import type { ChatMessage, CompletionToolDef } from "./provider.js";
import { chatContentToText } from "./provider.js";

export type OpenAIToolCallWire = {
  id: string;
  type?: "function";
  function?: { name: string; arguments: string };
  name?: string;
  arguments?: string;
};

export type OpenAIMessageWire =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | {
      role: "assistant";
      content: string | null;
      tool_calls?: OpenAIToolCallWire[];
    }
  | { role: "tool"; tool_call_id: string; content: string };

export function toolsToOpenAIWire(
  tools: ReadonlyArray<CompletionToolDef>,
): Array<{
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
}> {
  return tools.map((t) => ({
    type: "function",
    function: {
      name: t.name,
      description: t.description ?? "",
      parameters: t.parameters ?? {
        type: "object",
        additionalProperties: true,
      },
    },
  }));
}

/** Simple ChatMessage[] → OpenAI messages (no assistant tool_calls history). */
export function chatMessagesToOpenAI(messages: ReadonlyArray<ChatMessage>): OpenAIMessageWire[] {
  const out: OpenAIMessageWire[] = [];
  for (const m of messages) {
    const text = chatContentToText(m.content);
    if (!text && m.role !== "assistant") continue;
    if (m.role === "system") out.push({ role: "system", content: text });
    else if (m.role === "assistant") out.push({ role: "assistant", content: text || null });
    else if (m.role === "tool") {
      out.push({ role: "tool", tool_call_id: "legacy", content: text });
    } else out.push({ role: "user", content: text });
  }
  return out;
}

export function readOpenAIToolCallNameArgs(tc: OpenAIToolCallWire): {
  name: string | undefined;
  arguments: string | undefined;
} {
  return {
    name: tc.function?.name ?? tc.name,
    arguments: tc.function?.arguments ?? tc.arguments,
  };
}