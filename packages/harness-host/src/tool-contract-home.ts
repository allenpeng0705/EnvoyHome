import { z } from "zod";
import {
  type HomeToolContract,
  MESSAGE_ACTIONS,
  empty,
  hasText,
  lowerEnum,
  jsonShape,
  jsonValueOut,
  obj,
  objectId,
  textOut,
} from "./tool-contract-shape.js";

export const HOME_CONTRACTS: Record<string, HomeToolContract> = {
  message: {
    parameters: obj({
      action: lowerEnum(MESSAGE_ACTIONS, "send").default("send"),
      channel: z.string().min(1),
      channelAccount: z.string().min(1),
      peerId: z.string().optional(),
      senderId: z.string().optional(),
      text: z.string().optional(),
      reaction: z.string().optional(),
      rawRef: z.string().optional(),
    }).superRefine((args, ctx) => {
      if (!hasText(args.peerId) && !hasText(args.senderId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "message requires channel, channelAccount, peerId|senderId",
        });
      }
      const text = hasText(args.text);
      const rawRef = hasText(args.rawRef);
      if (args.action === "react") {
        if (!hasText(args.reaction)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "message action react requires reaction",
          });
        }
        if (!rawRef) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "message action react requires rawRef",
          });
        }
      } else if (args.action === "reply" || args.action === "edit") {
        if (!rawRef) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `message action ${args.action} requires rawRef`,
          });
        }
        if (!text) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `message action ${args.action} requires text`,
          });
        }
      } else if (args.action === "delete" || args.action === "pin" || args.action === "unpin") {
        if (!rawRef) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `message action ${args.action} requires rawRef`,
          });
        }
      } else if (!text) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "message requires text" });
      }
    }),
    output: jsonShape(
      obj({
        ok: z.literal(true),
        action: z.string(),
        kind: z.string(),
        channel: z.string(),
        peerId: z.string(),
      }),
    ),
  },
  sessions_list: {
    parameters: obj({ limit: z.number().optional() }),
    output: jsonShape(obj({ sessions: z.array(z.unknown()), capped: z.boolean() })),
  },
  sessions_history: {
    parameters: obj({ sessionId: z.string().min(1) }),
    output: jsonShape(
      obj({ sessionId: z.string(), messages: z.array(z.unknown()), capped: z.boolean() }),
    ),
  },
  sessions_status: {
    parameters: obj({ sessionId: z.string().min(1) }),
    output: jsonShape(
      obj({
        sessionId: z.string(),
        status: z.string(),
        purpose: z.string(),
        updatedAt: z.string(),
        pendingApprovals: z.number(),
      }),
    ),
  },
  sessions_send: {
    parameters: obj({
      sessionId: z.string().min(1),
      text: z.string().min(1),
      run: z.boolean().optional(),
      waitMs: z.number().optional(),
    }),
    output: jsonShape(
      obj({
        ok: z.literal(true),
        sessionId: z.string(),
        bytes: z.number(),
        capped: z.boolean(),
        run: z.boolean(),
      }),
    ),
  },
  view_image: {
    parameters: obj({
      path: z.string().optional(),
      uri: z.string().optional(),
    }).refine(
      (args) => hasText(args.path) || hasText(args.uri),
      "view_image requires path or uri",
    ),
    output: jsonShape(
      obj({
        path: z.string(),
        mimeType: z.string(),
        bytes: z.number(),
        source: z.enum(["url", "jail"]),
      }),
    ),
  },
  image_generate: {
    parameters: obj({ prompt: z.string().min(1), wait: z.boolean().optional() }),
    output: jsonShape(
      z.union([
        obj({ ok: z.literal(true), jobId: z.string(), status: z.literal("pending") }),
        obj({
          ok: z.literal(true),
          path: z.string(),
          mimeType: z.string(),
          bytes: z.number(),
          status: z.literal("done"),
        }),
      ]),
    ),
  },
  skills_list: {
    parameters: empty,
    output: jsonShape(obj({ skills: z.array(z.unknown()), count: z.number() })),
  },
  skill_view: {
    parameters: obj({ id: z.string().min(1), path: z.string().optional(), file: z.string().optional() }),
    output: textOut,
  },
  skill_propose: {
    parameters: obj({
      action: z.enum(["create", "patch", "delete"]),
      id: z.string().min(1),
      content: z.string().optional(),
    }).refine(
      (args) => args.action === "delete" || hasText(args.content),
      "skill_propose create|patch requires non-empty content",
    ),
    output: jsonShape(
      obj({
        ok: z.literal(true),
        learnId: z.string(),
        coalesced: z.boolean(),
        kind: z.string(),
        id: z.string(),
        applied: z.literal(false),
        note: z.string(),
      }),
    ),
  },
  spawn_helper: {
    parameters: obj({
      prompt: z.string().optional(),
      objective: z.string().optional(),
      allowTools: z.array(z.string()).optional(),
    }).refine(
      (args) => hasText(args.prompt) || hasText(args.objective),
      "spawn_helper requires prompt",
    ),
    output: jsonShape(
      obj({
        ok: z.literal(true),
        origin: z.string(),
        allowTools: z.array(z.string()),
        reply: z.string(),
        via: z.literal("task"),
        engine: z.string(),
      }),
    ),
  },
  task: {
    parameters: obj({
      objective: z.string().optional(),
      prompt: z.string().optional(),
      tasks: z.array(z.unknown()).optional(),
    }).refine((args) => {
      if (hasText(args.objective) || hasText(args.prompt)) return true;
      return Array.isArray(args.tasks) && args.tasks.length > 0;
    }, "task requires objective|prompt or non-empty tasks[]"),
    output: jsonShape(
      obj({
        ok: z.boolean(),
        origin: z.string(),
        count: z.number(),
        maxParallel: z.number(),
        engine: z.string(),
        results: z.array(z.unknown()),
      }),
    ),
  },
  ha_list_entities: { parameters: empty, output: jsonValueOut },
  ha_list_services: { parameters: empty, output: jsonValueOut },
  ha_get_state: { parameters: obj({ objectId }), output: jsonValueOut },
  ha_call_service: {
    parameters: obj({
      objectId,
      domain: z.string().min(1),
      service: z.string().min(1),
    }),
    output: z.literal("ok"),
  },
  mqtt_subscribe: { parameters: obj({ objectId }), output: z.literal("ok") },
  mqtt_read: { parameters: obj({ objectId }), output: jsonValueOut },
  mqtt_publish: {
    parameters: obj({ objectId, payload: z.string() }),
    output: z.literal("ok"),
  },
};
