/**
 * Tools the writing model may call while it writes: the browser passes each
 * call to duwu (POST /api/generate/:id/tool), which answers from the
 * learner's own words. Plain JSON Schema, so Anthropic and OpenAI-style
 * servers can both use them.
 */

export interface ToolDef {
	name: string;
	description: string;
	input_schema: Record<string, unknown>;
}

/** Runs one tool call and returns its result (any JSON). */
export type ToolRunner = (name: string, input: unknown) => Promise<unknown>;

/** How many rounds of tool calls a model gets before it must answer. */
export const MAX_TOOL_ROUNDS = 10;

export const WRITER_TOOLS: ToolDef[] = [
	{
		name: 'struggling_words',
		description:
			"Words the learner knows but keeps forgetting: words they pressed Again on in Anki in the last 30 days, and words they looked up again and again while reading. Also the characters that keep tripping them up, with the struggling words they appear in. Use these where they fit naturally; seeing a hard word in a story helps it stick.",
		input_schema: {
			type: 'object',
			properties: { limit: { type: 'integer', description: 'How many words, at most 50 (default 20).' } },
			additionalProperties: false
		}
	},
	{
		name: 'check_text',
		description:
			"Checks a draft the way duwu will check your answer: which words are not in the learner's list (and not new words you were given), the coverage, which new words count as used and which are not used yet, and the length. Pass the whole text, with names marked 【like this】. Check your draft before you answer.",
		input_schema: {
			type: 'object',
			properties: {
				text: { type: 'string', description: 'The Chinese text.' },
				sections: { type: 'array', items: { type: 'string' }, description: 'Or the sections, as in your answer.' }
			},
			additionalProperties: false
		}
	},
	{
		name: 'known_words_with',
		description: 'Words the learner knows that contain a given character, easiest first. Useful for practising a character, or for finding a known way to say something.',
		input_schema: {
			type: 'object',
			properties: { character: { type: 'string', description: 'One Chinese character.' } },
			required: ['character'],
			additionalProperties: false
		}
	},
	{
		name: 'lookup_word',
		description: "Whether the learner knows a word (and how well), whether it is one of the new words, and its dictionary entry.",
		input_schema: {
			type: 'object',
			properties: { word: { type: 'string' } },
			required: ['word'],
			additionalProperties: false
		}
	}
];
