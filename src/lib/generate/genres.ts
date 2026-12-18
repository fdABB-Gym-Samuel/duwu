/** Genres offered when writing, and used to shelve the library. */
export const GENRES = [
	'slice of life',
	'mystery',
	'romance',
	'adventure',
	'fantasy',
	'science fiction',
	'humour',
	'history',
	'fable',
	'horror',
	'diary',
	'dialogue',
	'news',
	'essay'
] as const;

export type Genre = (typeof GENRES)[number];

/** Content flags; texts flagged "strong" in any are hidden unless the reader opts in. */
export const FLAGS = ['sexual', 'violence', 'language', 'drugs', 'self_harm', 'disturbing'] as const;
export type Flag = (typeof FLAGS)[number];
export type FlagLevel = 'none' | 'mild' | 'strong';

export const FLAG_NAMES: Record<Flag, string> = {
	sexual: 'Sexual content',
	violence: 'Violence',
	language: 'Strong language',
	drugs: 'Drugs and alcohol',
	self_harm: 'Self-harm',
	disturbing: 'Disturbing themes'
};
