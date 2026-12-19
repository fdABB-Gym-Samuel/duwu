import { api } from './api';
import { callerForRole } from './models';
import type { ModelRequest } from '../generate/schema';
import { usesTools } from '../generate/providers';
import { WRITER_TOOLS, type ToolRunner } from '../generate/tools';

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
	| { step: 'looking'; attempt: number; tool: string }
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
	/** A text for practising the words they keep forgetting. */
	focus?: boolean;
	/** A story in this many chapters (this writes the first). */
	chapters?: number;
}

/** Or the next chapter of one of the reader's stories. */
export interface NextChapter {
	series: string;
}

export async function writeText(input: WriteInput | NextChapter, onProgress: (p: Progress) => void, signal?: AbortSignal): Promise<string> {
	onProgress({ step: 'planning' });
	const { caller, model } = callerForRole('writer');
	const start = await api.post<{ generationId: string; request: ModelRequest; plan: PlanSummary }>('/api/generate', input);
	let request = start.request;
	const tools = usesTools(model);
	for (let attempt = 1; ; attempt++) {
		onProgress({ step: 'writing', attempt, model: model.model });
		// The model may look things up while it writes; each call goes to duwu.
		const runTool: ToolRunner = async (name, toolInput) => {
			onProgress({ step: 'looking', attempt, tool: name });
			const r = await api.post<{ result: unknown }>(`/api/generate/${start.generationId}/tool`, { name, input: toolInput });
			onProgress({ step: 'writing', attempt, model: model.model });
			return r.result;
		};
		const answer = tools ? await caller({ ...request, tools: WRITER_TOOLS }, signal, runTool) : await caller(request, signal);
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
