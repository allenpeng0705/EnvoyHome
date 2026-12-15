// Anthropic Messages API adapter (Design §8.1 cloud_anthropic_compat).

import type {
  ChatContentPart,
  ChatMessage,
  CompletionRequest,
  CompletionResult,
  CompletionToolCall,
  ModelProvider,
  ProviderSecretStore,
} from "./provider.js";
import { chatContentToText } from "./provider.js";
import { isAnthropicToolsWireRejection, toolsToAnthropicWire } from "./anthropic-wire.js";
import { joinProviderUrl } from "./url.js";

export interface AnthropicCompatOptions {
  id: string;
  label: string;
  baseUrl: string;
  defaultModel: string;
  secrets: ProviderSecretStore;
  fetchImpl?: typeof fetch;
  anthropicVersion?: string;
}

type AnthropicContentBlock =
  | { type: "text"; text: string }
  | {
      type: "image";
      source: { type: "base64"; media_type: string; data: string };
    };

type AnthropicMsg = {
  role: "user" | "assistant";
  content: string | AnthropicContentBlock[];
};

function contentToAnthropic(content: string | ChatContentPart[]): string | AnthropicContentBlock[] {
  if (typeof content === "string") return content;
  const blocks: AnthropicContentBlock[] = [];
  for (const p of content) {
    if (p.type === "text") {
      blocks.push({ type: "text", text: p.text });
      continue;
    }
    const url = p.image_url?.url ?? "";
    const m = /^data:([^;]+);base64,(.+)$/s.exec(url);
    if (m) {
      blocks.push({
        type: "image",
        source: { type: "base64", media_type: m[1]!, data: m[2]! },
      });
    } else {
      blocks.push({ type: "text", text: "[image]" });
    }
  }
  return blocks.length === 1 && blocks[0]!.type === "text" ? blocks[0]!.text : blocks;
}

function coalesceContent(
  a: string | AnthropicContentBlock[],
  b: string | AnthropicContentBlock[],
): string | AnthropicContentBlock[] {
  if (typeof a === "string" && typeof b === "string") {
    return `${a}\n${b}`;
  }
  const toBlocks = (c: string | AnthropicContentBlock[]): AnthropicContentBlock[] =>
    typeof c === "string" ? [{ type: "text", text: c }] : c;
  const blocks = [...toBlocks(a), ...toBlocks(b)];
  if (blocks.length > 0 && blocks.every((x) => x.type === "text")) {
    return blocks.map((x) => x.text).join("\n");
  }
  return blocks;
}

function toAnthropicBody(req: CompletionRequest, defaultModel: string): Record<string, unknown> {
  const model = req.model ?? defaultModel;
  let system: string | undefined = req.anthropicWire?.system?.trim() || undefined;
  const messages: AnthropicMsg[] = [];
  if (req.anthropicWire?.messages?.length) {
    for (const raw of req.anthropicWire.messages) {
      if (!raw || typeof raw !== "object") continue;
      const m = raw as { role?: string; content?: unknown };
      if (m.role === "user" || m.role === "assistant") {
        messages.push({ role: m.role, content: m.content as never });
      }
    }
  } else {
    for (const m of req.messages) {
      if (m.role === "system") {
        const text = chatContentToText(m.content);
        system = system ? `${system}\n${text}` : text;
        continue;
      }
      if (m.role === "tool") {
        messages.push({ role: "user", content: chatContentToText(m.content) });
        continue;
      }
      messages.push({
        role: m.role === "assistant" ? "assistant" : "user",
        content: contentToAnthropic(m.content),
      });
    }
  }
  if (messages.length === 0) {
    messages.push({ role: "user", content: "(empty)" });
  }
  const normalized: AnthropicMsg[] = [];
  for (const m of messages) {
    const last = normalized[normalized.length - 1];
    if (last && last.role === m.role) {
      last.content = coalesceContent(last.content, m.content);
    } else {
      normalized.push({ role: m.role, content: m.content });
    }
  }
  if (normalized[0]?.role === "assistant") {
    normalized.unshift({ role: "user", content: "(continue)" });
  }
  const body: Record<string, unknown> = {
    model,
    max_tokens: req.maxTokens ?? 1024,
    messages: normalized,
  };
  if (system) body.system = system;
  if (req.tools?.length) {
    body.tools = toolsToAnthropicWire(req.tools);
  }
  return body;
}

function parseAnthropicToolCalls(
  content: Array<{ type?: string; id?: string; name?: string; input?: unknown; text?: string }>,
): { text: string; toolCalls: CompletionToolCall[] } {
  let text = "";
  const toolCalls: CompletionToolCall[] = [];
  for (const block of content) {
    if (block.type === "text" && block.text) text += block.text;
    if (block.type === "tool_use" && block.name?.trim()) {
      const args =
        block.input && typeof block.input === "object" && !Array.isArray(block.input)
          ? (block.input as Record<string, unknown>)
          : {};
      toolCalls.push({
        id: block.id?.trim() || `anthropic-${toolCalls.length + 1}`,
        name: block.name.trim(),
        args,
      });
    }
  }
  return { text, toolCalls };
}

export function createAnthropicCompatProvider(opts: AnthropicCompatOptions): ModelProvider {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const version = opts.anthropicVersion ?? "2023-06-01";
  return {
    id: opts.id,
    kind: "cloud",
    label: opts.label,
    describe() {
      return {
        id: opts.id,
        kind: "cloud",
        label: opts.label,
        hasSecret: opts.secrets.get(opts.id) !== undefined,
      };
    },
    async complete(req: CompletionRequest): Promise<CompletionResult> {
      const model = req.model ?? opts.defaultModel;
      const secret = opts.secrets.get(opts.id);
      const headers: Record<string, string> = {
        "content-type": "application/json",
        "anthropic-version": version,
      };
      if (secret) headers["x-api-key"] = secret;
      const url = joinProviderUrl(opts.baseUrl, "/v1/messages");
      const post = async (body: Record<string, unknown>) => {
        const init: RequestInit = {
          method: "POST",
          headers,
          body: JSON.stringify(body),
        };
        if (req.signal !== undefined) init.signal = req.signal;
        return fetchImpl(url, init);
      };

      let bodyRecord = toAnthropicBody(req, opts.defaultModel);
      let res = await post(bodyRecord);
      if (!res.ok && req.tools && req.tools.length > 0) {
        const detail = await res.text().catch(() => "");
        if (isAnthropicToolsWireRejection(res.status, detail)) {
          const { tools: _t, ...rest } = bodyRecord;
          bodyRecord = rest;
          res = await post(bodyRecord);
        } else {
          throw new Error(
            `provider ${opts.id} HTTP ${res.status}${detail ? `: ${detail.slice(0, 200)}` : ""}`,
          );
        }
      } else if (!res.ok) {
        const detail = await res.text().catch(() => "");
        throw new Error(
          `provider ${opts.id} HTTP ${res.status}${detail ? `: ${detail.slice(0, 200)}` : ""}`,
        );
      }
      const body = (await res.json()) as {
        model?: string;
        content?: Array<{ type?: string; id?: string; name?: string; input?: unknown; text?: string }>;
        usage?: { input_tokens?: number; output_tokens?: number };
      };
      const parsed = parseAnthropicToolCalls(body.content ?? []);
      const result: CompletionResult = {
        text: parsed.text,
        model: body.model ?? model,
        ...(parsed.toolCalls.length > 0 ? { toolCalls: parsed.toolCalls } : {}),
      };
      if (body.usage) {
        result.usage = {
          promptTokens: body.usage.input_tokens ?? 0,
          completionTokens: body.usage.output_tokens ?? 0,
        };
      }
      return result;
    },
  };
}

export function __anthropicBodyForTests(
  messages: ChatMessage[],
  defaultModel = "claude-test",
): Record<string, unknown> {
  return toAnthropicBody({ messages }, defaultModel);
}