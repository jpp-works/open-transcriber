import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import * as z from "zod";
import {
  BRIEF_MAX_CHARS,
  BRIEF_SYSTEM,
  briefUserMessage,
  PERSONAL_SYSTEM,
  personalUserMessage,
  SUMMARY_SYSTEM,
  summaryUserMessage,
} from "./prompt";
import {
  SummaryError,
  type BriefClient,
  type BriefInput,
  type PersonalInput,
  type SummaryClient,
  type SummaryInput,
} from "./types";

// Real Claude (Anthropic API). The model comes from ANTHROPIC_MODEL. Structured output with Zod
// (the SDK validates the answer) and, if the model refuses, the same request runs on another model
// automatically (fallbacks "default", beta). The SDK already retries 429, 5xx and network failures.

const OutputSchema = z.object({
  title: z.string().nullable(),
  paragraphs: z.array(z.string()),
  decisions: z.array(z.object({ text: z.string(), segment: z.number().int().nullable() })),
  tasks: z.array(
    z.object({
      text: z.string(),
      owner: z.string().nullable(),
      dueDate: z.string().nullable(),
      notes: z.string().nullable(),
      mentioned: z.string().nullable(),
    }),
  ),
});

const PersonalSchema = z.object({
  paragraph: z.string(),
  yours: z.array(z.string()),
  mentions: z.array(z.object({ segment: z.number().int(), quote: z.string() })),
  relevant: z.array(z.string()),
});

export class HttpSummaryClient implements SummaryClient, BriefClient {
  private readonly client: Anthropic;

  constructor(
    apiKey: string,
    private readonly model: string,
  ) {
    this.client = new Anthropic({ apiKey, maxRetries: 3 });
  }

  async summarize(input: SummaryInput) {
    const response = await this.client.beta.messages.parse({
      model: this.model,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: betaZodOutputFormat(OutputSchema) },
      system: [{ type: "text", text: SUMMARY_SYSTEM, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: summaryUserMessage(input) }],
    });
    if (response.stop_reason === "refusal") {
      const category = response.stop_details?.category ?? "no category";
      throw new SummaryError("refusal", `Claude refused the summary (${category}).`);
    }
    if (response.stop_reason === "max_tokens") {
      throw new SummaryError("truncated", "Summary cut short (max_tokens).");
    }
    if (!response.parsed_output) {
      throw new SummaryError("invalid", "Claude's answer is not in the requested format.");
    }
    return { output: response.parsed_output, model: response.model };
  }

  async personal(input: PersonalInput) {
    const response = await this.client.beta.messages.parse({
      model: this.model,
      max_tokens: 8000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: betaZodOutputFormat(PersonalSchema) },
      system: [{ type: "text", text: PERSONAL_SYSTEM, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: personalUserMessage(input) }],
    });
    if (response.stop_reason === "refusal") {
      throw new SummaryError("refusal", 'Claude refused the "For me" summary.');
    }
    if (response.stop_reason === "max_tokens") {
      throw new SummaryError("truncated", '"For me" summary cut short (max_tokens).');
    }
    if (!response.parsed_output) {
      throw new SummaryError("invalid", "Claude's answer is not in the requested format.");
    }
    return { output: response.parsed_output, model: response.model };
  }

  async brief(input: BriefInput) {
    const response = await this.client.beta.messages.create({
      model: this.model,
      max_tokens: 6000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium" },
      system: [{ type: "text", text: BRIEF_SYSTEM, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: briefUserMessage(input) }],
    });
    if (response.stop_reason === "refusal") {
      throw new SummaryError("refusal", "Claude refused the project brief.");
    }
    if (response.stop_reason === "max_tokens") {
      throw new SummaryError("truncated", "Project brief cut short (max_tokens).");
    }
    const text = response.content
      .flatMap((block) => (block.type === "text" ? [block.text] : []))
      .join("")
      .trim();
    if (!text) throw new SummaryError("invalid", "Claude's answer has no text.");
    return { text: text.slice(0, BRIEF_MAX_CHARS), model: response.model };
  }
}
