// Owns: calling Claude for the AI tutor, and reporting the tutor unavailable when there is no API key. Not here: the prompt (src/server/tutor-prompt.ts) or the tutor rules and storage (src/server/tutor.ts).

import Anthropic from "@anthropic-ai/sdk";
import type { TutorModel } from "#/server/tutor";
import { env } from "#/env";

// Haiku is the cheapest model that follows a prompt this strict. About Rp11 per reply (PLAN.md).
const MODEL = "claude-haiku-5-5";
// Three short sentences fit in far less. The ceiling only stops a runaway reply.
const MAX_TOKENS = 400;

// Null when ANTHROPIC_API_KEY is missing or empty, which is how a local checkout runs. The caller
// turns that into a refusal, so the rest of the LMS works with no key at all.
export function claudeTutor(): TutorModel | null {
	const apiKey = env.ANTHROPIC_API_KEY;
	if (!apiKey) return null;
	// The SDK waits 10 minutes and retries twice by default, which would leave a chat spinning.
	// A tutor reply is short, so 30 seconds and one retry is plenty.
	const client = new Anthropic({ apiKey, timeout: 30_000, maxRetries: 1 });
	return async ({ system, data, history }) => {
		const message = await client.messages.create({
			model: MODEL,
			max_tokens: MAX_TOKENS,
			// The data block is a second system block, so the chat history alternates student and
			// tutor exactly as the API wants it.
			system: [
				{ type: "text", text: system },
				{ type: "text", text: data },
			],
			messages: history.map((turn) => ({
				role: turn.role === "student" ? "user" : "assistant",
				content: turn.text,
			})),
		});
		const text = message.content
			.filter((block) => block.type === "text")
			.map((block) => block.text)
			.join("")
			.trim();
		if (!text)
			throw new Error(`The tutor model returned no text (stop reason: ${message.stop_reason})`);
		// Cache fields are left out: nothing is cached yet, and both are billed differently.
		return {
			text,
			inputTokens: message.usage.input_tokens,
			outputTokens: message.usage.output_tokens,
		};
	};
}
