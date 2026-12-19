import type { ToolDef } from './tools';
/**
 * What a model returns, shared by the server (which checks it) and the browser
 * (which asks the model for it). Kept as plain JSON Schema so any provider
 * with structured output can use it.
 */

export interface GeneratedText {
	/** A short Chinese title. */
	title: string;
	/** The text as units of meaning, in order; names marked 【小林】. */
	sections: string[];
	/** One translation per section, in the reader's language. */
	translations: string[];
	/** Words used on purpose that may not be in a dictionary (optional). */
	declared_words: string[];
}

export const GENERATED_TEXT_SCHEMA = {
	type: 'object',
	properties: {
		title: { type: 'string' },
		sections: { type: 'array', items: { type: 'string' } },
		translations: { type: 'array', items: { type: 'string' } },
		declared_words: { type: 'array', items: { type: 'string' } }
	},
	required: ['title', 'sections', 'translations', 'declared_words'],
	additionalProperties: false
} as const;

export interface GrammarNote {
	pattern: string;
	meaning: string;
	/** The sentence from the text where it occurs. */
	example: string;
	explanation: string;
}

export const GRAMMAR_SCHEMA = {
	type: 'object',
	properties: {
		notes: {
			type: 'array',
			items: {
				type: 'object',
				properties: {
					pattern: { type: 'string' },
					meaning: { type: 'string' },
					example: { type: 'string' },
					explanation: { type: 'string' }
				},
				required: ['pattern', 'meaning', 'example', 'explanation'],
				additionalProperties: false
			}
		}
	},
	required: ['notes'],
	additionalProperties: false
} as const;

export interface ReviewResult {
	natural: number;
	grammatical: number;
	coherent: number;
	errors: string[];
	genre: string;
	topics: string[];
	flags: Record<'sexual' | 'violence' | 'language' | 'drugs' | 'self_harm' | 'disturbing', 'none' | 'mild' | 'strong'>;
}

const FLAG = { type: 'string', enum: ['none', 'mild', 'strong'] } as const;

export const REVIEW_SCHEMA = {
	type: 'object',
	properties: {
		natural: { type: 'integer', minimum: 1, maximum: 5 },
		grammatical: { type: 'integer', minimum: 1, maximum: 5 },
		coherent: { type: 'integer', minimum: 1, maximum: 5 },
		errors: { type: 'array', items: { type: 'string' } },
		genre: { type: 'string' },
		topics: { type: 'array', items: { type: 'string' } },
		flags: {
			type: 'object',
			properties: { sexual: FLAG, violence: FLAG, language: FLAG, drugs: FLAG, self_harm: FLAG, disturbing: FLAG },
			required: ['sexual', 'violence', 'language', 'drugs', 'self_harm', 'disturbing'],
			additionalProperties: false
		}
	},
	required: ['natural', 'grammatical', 'coherent', 'errors', 'genre', 'topics', 'flags'],
	additionalProperties: false
} as const;

/** A model call, independent of provider. */
export interface ModelRequest {
	system: string;
	messages: { role: 'user' | 'assistant'; content: string }[];
	/** JSON Schema the answer must follow; absent for plain-text answers. */
	schema?: object;
	schemaName?: string;
	maxTokens: number;
	/** Tools the model may call before answering (the caller runs them). */
	tools?: ToolDef[];
}

/** Validates the shape of a generated text (the server re-checks everything else). */
export function parseGeneratedText(raw: unknown): GeneratedText | string {
	if (typeof raw !== 'object' || raw === null) return 'the answer is not a JSON object';
	const o = raw as Record<string, unknown>;
	const strings = (v: unknown) => Array.isArray(v) && v.every((s) => typeof s === 'string');
	if (typeof o.title !== 'string') return 'missing title';
	if (!strings(o.sections)) return 'sections must be a list of strings';
	if (!strings(o.translations)) return 'translations must be a list of strings';
	const declared = o.declared_words === undefined ? [] : o.declared_words;
	if (!strings(declared)) return 'declared_words must be a list of strings';
	return { title: o.title, sections: o.sections as string[], translations: o.translations as string[], declared_words: declared as string[] };
}
