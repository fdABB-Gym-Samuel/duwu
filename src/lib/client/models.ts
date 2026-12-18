import { callerFor, ModelError, type Caller, type ModelConfig } from '../generate/providers';

/**
 * The reader's models, kept in this browser only (keys never reach duwu).
 * One is the default for writing, one for explanations.
 */

export interface SavedModel extends ModelConfig {
	id: string;
	label: string;
}

export interface ModelSettings {
	models: SavedModel[];
	writer: string | null;
	explainer: string | null;
}

const KEY = 'duwu.models.v1';

export function loadModels(): ModelSettings {
	if (typeof localStorage === 'undefined') return { models: [], writer: null, explainer: null };
	try {
		const s = JSON.parse(localStorage.getItem(KEY) ?? '') as ModelSettings;
		if (Array.isArray(s.models)) return s;
	} catch {
		/* none saved */
	}
	return { models: [], writer: null, explainer: null };
}

export function saveModels(s: ModelSettings): void {
	localStorage.setItem(KEY, JSON.stringify(s));
}

export function modelFor(role: 'writer' | 'explainer', s = loadModels()): SavedModel | null {
	const id = s[role];
	return s.models.find((m) => m.id === id) ?? s.models[0] ?? null;
}

export function callerForRole(role: 'writer' | 'explainer'): { caller: Caller; model: SavedModel } {
	const model = modelFor(role);
	if (!model) throw new ModelError('Add a model in Settings first: your own Anthropic key, or a model running on your computer.');
	return { caller: callerFor(model, { browser: true }), model };
}

export function describeModel(m: SavedModel): string {
	return m.kind === 'anthropic' ? `Anthropic · ${m.model}` : `${m.label || 'Local'} · ${m.model}`;
}

/** A small request to see that a model answers. */
export async function testModel(m: ModelConfig): Promise<string> {
	const caller = callerFor(m, { browser: true });
	const a = await caller({ system: 'Answer with one Chinese word.', messages: [{ role: 'user', content: 'Say hello.' }], maxTokens: 50 });
	return a.text.trim().slice(0, 20);
}
