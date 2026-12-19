import Anthropic from '@anthropic-ai/sdk';
import type { ModelRequest } from './schema';
import { MAX_TOOL_ROUNDS, type ToolRunner } from './tools';

/**
 * Calling a model, from the reader's browser with the reader's own key or
 * their own local model (and on the server for the host's review). Keys are
 * kept in the browser and never sent to duwu.
 */

export type ProviderKind = 'anthropic' | 'openai-compatible';

export interface ModelConfig {
	kind: ProviderKind;
	/** e.g. claude-opus-5-5, or qwen3:32b on Ollama. */
	model: string;
	apiKey?: string;
	/** For OpenAI-compatible servers: e.g. http://localhost:11434/v1 (Ollama), http://localhost:8080/v1 (llama.cpp). */
	baseUrl?: string;
	/** Offer the model duwu's tools while writing (default: on for Anthropic, off for OpenAI-style servers, where support varies). */
	tools?: boolean;
}

export const DEFAULT_ANTHROPIC_MODEL = 'claude-opus-5-5';

/** The model declined to write this (its safety policy). */
export class ModelRefusal extends Error {}
export class ModelError extends Error {}

export interface ModelAnswer {
	/** Parsed JSON when the request had a schema, else the text. */
	output: unknown;
	text: string;
	model: string;
	usage?: { input: number; output: number };
}

/** runTool answers the model's tool calls when the request has tools; without it the tools are not offered. */
export type Caller = (req: ModelRequest, signal?: AbortSignal, runTool?: ToolRunner) => Promise<ModelAnswer>;

function parseJson(text: string): unknown {
	const trimmed = text
		.trim()
		.replace(/^```(?:json)?\s*/i, '')
		.replace(/\s*```$/, '');
	try {
		return JSON.parse(trimmed);
	} catch {
		// Some local models wrap the JSON in prose.
		const a = trimmed.indexOf('{');
		const b = trimmed.lastIndexOf('}');
		if (a >= 0 && b > a) {
			try {
				return JSON.parse(trimmed.slice(a, b + 1));
			} catch {
				/* fall through */
			}
		}
		return text;
	}
}

/** Runs one tool call; errors go back to the model as text, so it can carry on. */
async function toolResult(runTool: ToolRunner, name: string, input: unknown): Promise<{ content: string; error: boolean }> {
	try {
		return { content: JSON.stringify(await runTool(name, input)), error: false };
	} catch (e) {
		return { content: e instanceof Error ? e.message : String(e), error: true };
	}
}

export function anthropicCaller(cfg: ModelConfig, opts: { browser?: boolean } = {}): Caller {
	if (!cfg.apiKey) throw new ModelError('Add your Anthropic API key in Settings');
	const client = new Anthropic({ apiKey: cfg.apiKey, dangerouslyAllowBrowser: opts.browser ?? true });
	return async (req, signal, runTool) => {
		const tools = runTool && req.tools?.length ? req.tools : undefined;
		const messages: Anthropic.MessageParam[] = req.messages.map((m) => ({ role: m.role, content: m.content }));
		const usage = { input: 0, output: 0 };
		for (let round = 0; ; round++) {
			let message;
			try {
				const stream = client.messages.stream(
					{
						model: cfg.model || DEFAULT_ANTHROPIC_MODEL,
						max_tokens: req.maxTokens,
						system: req.system,
						messages,
						...(tools
							? {
									tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema as Anthropic.Tool.InputSchema })),
									// After enough rounds, the model must answer.
									tool_choice: round >= MAX_TOOL_ROUNDS ? { type: 'none' as const } : { type: 'auto' as const }
								}
							: {}),
						...(req.schema ? { output_config: { format: { type: 'json_schema' as const, schema: req.schema as Record<string, unknown> } } } : {})
					},
					{ signal }
				);
				message = await stream.finalMessage();
			} catch (e) {
				if (e instanceof Anthropic.AuthenticationError) throw new ModelError('Anthropic did not accept your API key');
				if (e instanceof Anthropic.RateLimitError) throw new ModelError('Anthropic is rate-limiting your key; wait a moment and try again');
				if (e instanceof Anthropic.APIError) throw new ModelError(`Anthropic: ${e.message}`);
				throw e;
			}
			usage.input += message.usage.input_tokens;
			usage.output += message.usage.output_tokens;
			if (message.stop_reason === 'refusal') throw new ModelRefusal('The model declined to write this. Try another topic or genre.');
			if (message.stop_reason === 'max_tokens') throw new ModelError('The answer was cut off (too long). Try a shorter length.');
			if (message.stop_reason === 'tool_use' && tools && runTool) {
				messages.push({ role: 'assistant', content: message.content });
				const results: Anthropic.ToolResultBlockParam[] = [];
				for (const b of message.content) {
					if (b.type !== 'tool_use') continue;
					const r = await toolResult(runTool, b.name, b.input);
					results.push({ type: 'tool_result', tool_use_id: b.id, content: r.content, is_error: r.error });
				}
				messages.push({ role: 'user', content: results });
				continue;
			}
			const text = message.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
			return { output: req.schema ? parseJson(text) : text, text, model: message.model, usage };
		}
	};
}

interface ChatMessage {
	role: 'system' | 'user' | 'assistant' | 'tool';
	content: string | null;
	tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[];
	tool_call_id?: string;
}

/** Ollama, llama.cpp, LM Studio, vLLM, OpenRouter and other servers with an OpenAI-style chat API. */
export function openAiCompatibleCaller(cfg: ModelConfig, f: typeof fetch = fetch): Caller {
	const base = (cfg.baseUrl || 'http://localhost:11434/v1').replace(/\/$/, '');
	return async (req, signal, runTool) => {
		const tools = runTool && req.tools?.length ? req.tools : undefined;
		const messages: ChatMessage[] = [{ role: 'system', content: req.system }, ...req.messages];
		let usage: { input: number; output: number } | undefined;
		for (let round = 0; ; round++) {
			let res: Response;
			try {
				res = await f(`${base}/chat/completions`, {
					method: 'POST',
					signal,
					headers: { 'Content-Type': 'application/json', ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}) },
					body: JSON.stringify({
						model: cfg.model,
						max_tokens: req.maxTokens,
						messages,
						...(tools
							? {
									tools: tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } })),
									tool_choice: round >= MAX_TOOL_ROUNDS ? 'none' : 'auto'
								}
							: {}),
						...(req.schema ? { response_format: { type: 'json_schema', json_schema: { name: req.schemaName ?? 'answer', schema: req.schema, strict: true } } } : {})
					})
				});
			} catch {
				throw new ModelError(`Can't reach ${base}. Is the model server running, and does it allow requests from this site (CORS)?`);
			}
			if (!res.ok) throw new ModelError(`${base} answered ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
			const body = (await res.json()) as {
				model?: string;
				choices?: { message?: { content?: string | null; refusal?: string | null; tool_calls?: ChatMessage['tool_calls'] }; finish_reason?: string }[];
				usage?: { prompt_tokens: number; completion_tokens: number };
			};
			if (body.usage)
				usage = { input: (usage?.input ?? 0) + body.usage.prompt_tokens, output: (usage?.output ?? 0) + body.usage.completion_tokens };
			const choice = body.choices?.[0];
			if (choice?.message?.refusal) throw new ModelRefusal('The model declined to write this. Try another topic or genre.');
			if (choice?.finish_reason === 'length') throw new ModelError('The answer was cut off (too long). Try a shorter length.');
			const calls = choice?.message?.tool_calls;
			if (tools && runTool && calls?.length) {
				messages.push({ role: 'assistant', content: choice?.message?.content ?? null, tool_calls: calls });
				for (const c of calls) {
					let input: unknown = {};
					try {
						input = JSON.parse(c.function.arguments || '{}');
					} catch {
						/* the tool reports what is missing */
					}
					const r = await toolResult(runTool, c.function.name, input);
					messages.push({ role: 'tool', tool_call_id: c.id, content: r.content });
				}
				continue;
			}
			const text = choice?.message?.content ?? '';
			if (!text) throw new ModelError('The model gave an empty answer');
			return { output: req.schema ? parseJson(text) : text, text, model: body.model ?? cfg.model, usage };
		}
	};
}

export function callerFor(cfg: ModelConfig, opts: { browser?: boolean; fetch?: typeof fetch } = {}): Caller {
	return cfg.kind === 'anthropic' ? anthropicCaller(cfg, opts) : openAiCompatibleCaller(cfg, opts.fetch);
}

/** Model presets shown in Settings (cost per million tokens, input / output, as of 2026-12). */
export const ANTHROPIC_MODELS = [
	{ id: 'claude-opus-5-5', name: 'Claude Opus 5.5', note: 'Best Chinese; $4 / $20 per million tokens' },
	{ id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', note: '$2 / $10 per million tokens' },
	{ id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', note: 'Cheapest; $0.10 / $0.50 per million tokens' }
];

/** Whether to offer this model the writing tools. */
export function usesTools(cfg: ModelConfig): boolean {
	return cfg.tools ?? cfg.kind === 'anthropic';
}
