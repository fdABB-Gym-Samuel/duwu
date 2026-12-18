import { api } from './api';
import { callerForRole } from './models';
import type { ModelRequest } from '../generate/schema';

/**
 * Writing a text: the server plans and checks, the reader's model writes. Up
 * to three rounds: write, then fix what the server found.
 */

export interface PlanSummary {
	pool: { word: string; pinyin?: string; gloss?: string }[];
	minPool: number;
	maxPool: number;
	practise: string[];
	known: number;
	lengthChars: number;
}

export type Progress =
	| { step: 'planning' }
	| { step: 'writing'; attempt: number; model: string }
	| { step: 'checking'; attempt: number }
	| { step: 'fixing'; attempt: number; problems: string[] };

export interface WriteInput {
	genre: string;
	topic?: string;
	length: 'short' | 'medium' | 'long';
	listId: string;
	target: number;
	poolSize: number;
	excluded: string[];
}

export async function writeText(input: WriteInput, onProgress: (p: Progress) => void, signal?: AbortSignal): Promise<string> {
	onProgress({ step: 'planning' });
	const { caller, model } = callerForRole('writer');
	const start = await api.post<{ generationId: string; request: ModelRequest; plan: PlanSummary }>('/api/generate', input);
	let request = start.request;
	for (let attempt = 1; ; attempt++) {
		onProgress({ step: 'writing', attempt, model: model.model });
		const answer = await caller(request, signal);
		onProgress({ step: 'checking', attempt });
		const out = await api.post<
			| { status: 'accepted'; textId: string }
			| { status: 'repair'; request: ModelRequest; problems: { unknown: { word: string }[]; structure: string[] } }
			| { status: 'failed'; reason: string }
		>(`/api/generate/${start.generationId}`, { model: answer.model, output: answer.output });
		if (out.status === 'accepted') return out.textId;
		if (out.status === 'failed') throw new Error(out.reason);
		onProgress({ step: 'fixing', attempt, problems: [...out.problems.structure, ...out.problems.unknown.map((u) => u.word)] });
		request = out.request;
	}
}
