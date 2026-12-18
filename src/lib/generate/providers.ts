import Anthropic from '@anthropic-ai/sdk';
import type { ModelRequest } from './schema';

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

export type Caller = (req: ModelRequest, signal?: AbortSignal) => Promise<ModelAnswer>;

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

export function anthropicCaller(cfg: ModelConfig, opts: { browser?: boolean } = {}): Caller {
	if (!cfg.apiKey) throw new ModelError('Add your Anthropic API key in Settings');
	const client = new Anthropic({ apiKey: cfg.apiKey, dangerouslyAllowBrowser: opts.browser ?? true });
	return async (req, signal) => {
		let message;
		try {
			const stream = client.messages.stream(
				{
					model: cfg.model || DEFAULT_ANTHROPIC_MODEL,
					max_tokens: req.maxTokens,
					system: req.system,
					messages: req.messages,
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
		if (message.stop_reason === 'refusal') throw new ModelRefusal('The model declined to write this. Try another topic or genre.');
		if (message.stop_reason === 'max_tokens') throw new ModelError('The answer was cut off (too long). Try a shorter length.');
		const text = message.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
		return {
			output: req.schema ? parseJson(text) : text,
			text,
			model: message.model,
			usage: { input: message.usage.input_tokens, output: message.usage.output_tokens }
		};
	};
}

/** Ollama, llama.cpp, LM Studio, vLLM, OpenRouter and other servers with an OpenAI-style chat API. */
export function openAiCompatibleCaller(cfg: ModelConfig, f: typeof fetch = fetch): Caller {
	const base = (cfg.baseUrl || 'http://localhost:11434/v1').replace(/\/$/, '');
	return async (req, signal) => {
		let res: Response;
		try {
			res = await f(`${base}/chat/completions`, {
				method: 'POST',
				signal,
				headers: { 'Content-Type': 'application/json', ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}) },
				body: JSON.stringify({
					model: cfg.model,
					max_tokens: req.maxTokens,
					messages: [{ role: 'system', content: req.system }, ...req.messages],
					...(req.schema ? { response_format: { type: 'json_schema', json_schema: { name: req.schemaName ?? 'answer', schema: req.schema, strict: true } } } : {})
				})
			});
		} catch {
			throw new ModelError(`Can't reach ${base}. Is the model server running, and does it allow requests from this site (CORS)?`);
		}
		if (!res.ok) throw new ModelError(`${base} answered ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
		const body = (await res.json()) as {
			model?: string;
			choices?: { message?: { content?: string; refusal?: string | null }; finish_reason?: string }[];
			usage?: { prompt_tokens: number; completion_tokens: number };
		};
		const choice = body.choices?.[0];
		if (choice?.message?.refusal) throw new ModelRefusal('The model declined to write this. Try another topic or genre.');
		if (choice?.finish_reason === 'length') throw new ModelError('The answer was cut off (too long). Try a shorter length.');
		const text = choice?.message?.content ?? '';
		if (!text) throw new ModelError('The model gave an empty answer');
		return {
			output: req.schema ? parseJson(text) : text,
			text,
			model: body.model ?? cfg.model,
			usage: body.usage ? { input: body.usage.prompt_tokens, output: body.usage.completion_tokens } : undefined
		};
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
