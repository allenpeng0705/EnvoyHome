/**
 * Harness Message[] → OpenAI chat/completions wire (tool rounds).
 * Adapted from envoy-harness `llm/http.ts#messagesToOpenAI` (P2-E3 local tool parity).
 */

import type { ContentBlock, Message } from "@envoymesh/envoy-harness";
import type { CompletionToolDef, OpenAIMessageWire } from "@envoyhome/providers";

type OpenAIToolCallWire = NonNullable<
  Extract<OpenAIMessageWire, { role: "assistant" }>["tool_calls"]
>[number];

function blocksToText(blocks: ReadonlyArray<ContentBlock>): string {
  const parts: string[] = [];
  for (const b of blocks) {
    if (b.type === "text") parts.push(b.text);
  }
  return parts.join("\n").trim();
}

/** Convert harness transcript to OpenAI messages (assistant tool_calls + tool results). */
export function harnessMessagesToOpenAI(messages: ReadonlyArray<Message>): OpenAIMessageWire[] {
  const out: OpenAIMessageWire[] = [];
  const usedWireIds = new Set<string>();
  const lastWireIdByOriginal = new Map<string, string>();
  let generated = 0;
  const nextWireId = (original: string): string => {
    const source = original.trim();
    if (source.length > 0 && !usedWireIds.has(source)) {
      usedWireIds.add(source);
      lastWireIdByOriginal.set(original, source);
      return source;
    }
    generated += 1;
    let candidate = `call_${generated}`;
    while (usedWireIds.has(candidate)) {
      generated += 1;
      candidate = `call_${generated}`;
    }
    usedWireIds.add(candidate);
    lastWireIdByOriginal.set(original, candidate);
    return candidate;
  };

  for (const m of messages) {
    if (m.role === "system") {
      const text = blocksToText(m.content);
      if (text.length > 0) out.push({ role: "system", content: text });
      continue;
    }
    if (m.role === "user") {
      const text = blocksToText(m.content);
      if (text.length > 0) out.push({ role: "user", content: text });
      continue;
    }
    if (m.role === "assistant") {
      const text = blocksToText(m.content.filter((b) => b.type === "text"));
      const toolCalls: OpenAIToolCallWire[] = [];
      for (const b of m.content) {
        if (b.type === "tool_call") {
          const wireId = nextWireId(b.id);
          toolCalls.push({
            id: wireId,
            type: "function",
            function: {
              name: b.name,
              arguments: JSON.stringify(b.args ?? {}),
            },
          });
        }
      }
      out.push({
        role: "assistant",
        content: text.length > 0 ? text : null,
        ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
      });
      continue;
    }
    if (m.role === "tool") {
      for (const b of m.content) {
        if (b.type === "tool_result") {
          const body =
            typeof b.content === "string"
              ? b.content
              : JSON.stringify(b.content ?? "");
          out.push({
            role: "tool",
            tool_call_id: lastWireIdByOriginal.get(b.toolCallId) ?? b.toolCallId,
            content: body,
          });
        }
      }
    }
  }
  return out;
}

export function harnessToolsToOpenAI(
  tools: ReadonlyArray<{ name: string; description?: string }>,
): CompletionToolDef[] {
  return tools.map((t) => ({
    name: t.name,
    description: t.description ?? `EnvoyHome tool ${t.name}`,
    parameters: { type: "object", additionalProperties: true },
  }));
}

/** Merge standing memory inject into OpenAI wire (native tool rounds skip `messages`). */
export function prependOpenAISystem(
  messages: ReadonlyArray<OpenAIMessageWire>,
  systemText: string,
): OpenAIMessageWire[] {
  const extra = systemText.trim();
  if (!extra) return [...messages];
  const first = messages[0];
  if (first?.role === "system" && typeof first.content === "string") {
    return [
      { role: "system", content: `${first.content}\n${extra}` },
      ...messages.slice(1),
    ];
  }
  return [{ role: "system", content: extra }, ...messages];
}

type AnthropicAssistantBlock =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> };

/** Harness Message[] → Anthropic Messages API wire (tool rounds). */
export function harnessMessagesToAnthropic(messages: ReadonlyArray<Message>): {
  system?: string;
  messages: Array<Record<string, unknown>>;
} {
  const sysLines: string[] = [];
  const out: Array<{ role: "user" | "assistant"; content: unknown }> = [];
  const usedWireIds = new Set<string>();
  const lastWireIdByOriginal = new Map<string, string>();
  let generated = 0;
  const nextWireId = (original: string): string => {
    const source = original.trim();
    if (source.length > 0 && !usedWireIds.has(source)) {
      usedWireIds.add(source);
      lastWireIdByOriginal.set(original, source);
      return source;
    }
    generated += 1;
    let candidate = `call_${generated}`;
    while (usedWireIds.has(candidate)) {
      generated += 1;
      candidate = `call_${generated}`;
    }
    usedWireIds.add(candidate);
    lastWireIdByOriginal.set(original, candidate);
    return candidate;
  };

  for (const m of messages) {
    if (m.role === "system") {
      const text = blocksToText(m.content);
      if (text) sysLines.push(text);
      continue;
    }
    if (m.role === "user") {
      const text = blocksToText(m.content);
      if (text) out.push({ role: "user", content: text });
      continue;
    }
    if (m.role === "assistant") {
      const content: AnthropicAssistantBlock[] = [];
      for (const b of m.content) {
        if (b.type === "text") content.push({ type: "text", text: b.text });
        else if (b.type === "tool_call") {
          const input =
            b.args && typeof b.args === "object" && !Array.isArray(b.args)
              ? (b.args as Record<string, unknown>)
              : {};
          content.push({
            type: "tool_use",
            id: nextWireId(b.id),
            name: b.name,
            input,
          });
        }
      }
      if (content.length === 0) content.push({ type: "text", text: "" });
      out.push({ role: "assistant", content });
      continue;
    }
    if (m.role === "tool") {
      const results: Array<{ type: "tool_result"; tool_use_id: string; content: string }> = [];
      for (const b of m.content) {
        if (b.type === "tool_result") {
          const body =
            typeof b.content === "string"
              ? b.content
              : JSON.stringify(b.content ?? "");
          results.push({
            type: "tool_result",
            tool_use_id: lastWireIdByOriginal.get(b.toolCallId) ?? b.toolCallId,
            content: body,
          });
        }
      }
      if (results.length > 0) out.push({ role: "user", content: results });
    }
  }
  const system = sysLines.length > 0 ? sysLines.join("\n\n") : undefined;
  return { ...(system ? { system } : {}), messages: out };
}

export function mergeAnthropicSystem(
  wire: { system?: string; messages: Array<Record<string, unknown>> },
  extraSystem: string,
): { system?: string; messages: Array<Record<string, unknown>> } {
  const extra = extraSystem.trim();
  if (!extra) return wire;
  const system = wire.system?.trim() ? `${wire.system.trim()}\n${extra}` : extra;
  return { ...wire, system };
}