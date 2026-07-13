import Anthropic from "@anthropic-ai/sdk";
import { env } from "@/lib/env";

/**
 * One Claude call per comment: query type + language + extracted name/city.
 * Forced tool use with a strict schema and enums built from the workspace's
 * active templates — the model cannot return an unknown key.
 */

export interface Classification {
  queryType: string; // template key or "unknown"
  language: string;
  confidence: number;
  commenterName: string | null;
  city: string | null;
  isSpam: boolean;
  /** Model id used, surfaced so callers can record ai_logs. */
  model: string;
  /** Token usage for this call, surfaced so callers can record ai_logs. */
  usage: { inputTokens: number; outputTokens: number };
}

export interface ClassifierContext {
  /** key → display label of active query types for this workspace */
  queryTypes: Array<{ key: string; label: string }>;
  /** available language keys, e.g. ["hindi","english","hinglish","bengali","marathi"] */
  languages: string[];
}

const MODEL = "claude-haiku-4-5-20251001";
const MAX_MESSAGE_CHARS = 1000;

let client: Anthropic | null = null;
function anthropic(): Anthropic {
  if (!client) {
    client = new Anthropic({
      apiKey: env().ANTHROPIC_API_KEY,
      maxRetries: 3,
      timeout: 30_000,
    });
  }
  return client;
}

export async function classifyComment(
  message: string,
  ctx: ClassifierContext,
): Promise<Classification> {
  const queryTypeKeys = [...ctx.queryTypes.map((t) => t.key), "unknown"];
  const languages =
    ctx.languages.length > 0 ? ctx.languages : ["english", "hindi", "hinglish"];

  const typeList = ctx.queryTypes
    .map((t) => `- ${t.key}: "${t.label}"`)
    .join("\n");

  const system = `You classify public social-media comments left on a business's Facebook/Instagram posts so an auto-responder can pick a canned reply.

Available reply categories (key: label):
${typeList}
- unknown: none of the above clearly applies

Language rules:
- "hinglish" means Hindi written in Latin script ("IVF ka kharcha kitna hai").
- Comments in Devanagari script are "hindi" or "marathi" — decide from vocabulary.
- Mixed comments: pick the language the reply should be written in (the commenter's dominant language).
- Allowed language keys: ${languages.join(", ")}. If none fits, pick the closest (default "english").

Classification rules:
- Very short greetings ("hi", "hello", "namaste") → the greeting category if one exists.
- A phone number in the comment usually means the commenter is sharing their contact → prefer a thank-you/contact category if one exists.
- Reviews: distinguish positive review, doctor praise, pregnancy-success stories, and negative reviews if such categories exist.
- Questions about price/cost of IVF vs IUI are DIFFERENT categories when both exist.
- is_spam: promotional links, crypto, follow-for-follow, abusive trolling with no query.
- confidence: your probability (0-1) that query_type is right. Be honest — ambiguous or off-topic chatter should score low.
- commenter_name: a personal name the commenter states for THEMSELVES in the text (null if absent). Do not invent.
- city: an Indian city the commenter mentions as their location (null if absent).`;

  const res = await anthropic().messages.create({
    model: MODEL,
    max_tokens: 512,
    temperature: 0,
    // The system block is static per workspace, so cache it (tools render
    // before system, so this breakpoint caches tools + system together).
    // Haiku's minimum cacheable prefix is 4096 tokens; below that it silently
    // won't cache, which is harmless.
    system: [
      { type: "text", text: system, cache_control: { type: "ephemeral" } },
    ],
    messages: [
      {
        role: "user",
        content: `Classify this comment:\n\n"""${message.slice(0, MAX_MESSAGE_CHARS)}"""`,
      },
    ],
    tools: [
      {
        name: "classify_comment",
        description: "Report the classification of the comment.",
        strict: true,
        input_schema: {
          type: "object" as const,
          properties: {
            query_type: { type: "string", enum: queryTypeKeys },
            language: { type: "string", enum: languages },
            confidence: { type: "number" },
            commenter_name: { type: ["string", "null"] },
            city: { type: ["string", "null"] },
            is_spam: { type: "boolean" },
          },
          required: [
            "query_type",
            "language",
            "confidence",
            "commenter_name",
            "city",
            "is_spam",
          ],
          additionalProperties: false,
        },
      },
    ],
    tool_choice: { type: "tool", name: "classify_comment" },
  });

  const toolUse = res.content.find((b) => b.type === "tool_use");
  if (!toolUse || toolUse.type !== "tool_use") {
    throw new Error("Classifier returned no tool_use block");
  }

  const input = toolUse.input as {
    query_type: string;
    language: string;
    confidence: number;
    commenter_name: string | null;
    city: string | null;
    is_spam: boolean;
  };

  return {
    queryType: input.query_type,
    language: input.language,
    confidence: Math.max(0, Math.min(1, input.confidence)),
    commenterName: input.commenter_name,
    city: input.city,
    isSpam: input.is_spam,
    model: MODEL,
    usage: {
      inputTokens:
        res.usage.input_tokens +
        (res.usage.cache_creation_input_tokens ?? 0) +
        (res.usage.cache_read_input_tokens ?? 0),
      outputTokens: res.usage.output_tokens,
    },
  };
}
