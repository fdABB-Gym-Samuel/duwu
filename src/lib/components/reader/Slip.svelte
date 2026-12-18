
<script lang="ts">
	import { Sparkles, Plus, Check, X, Volume2 } from '@lucide/svelte';
	import { canSpeak, speak } from '../../client/speech';
	import { api, message } from '../../client/api';
	import { callerForRole } from '../../client/models';
	import { addCard } from '../../client/anki';
	import { languageNameOf } from '../../languages';

	/** The dictionary slip for one word: entry, AI explanation in its sentence, Anki card, marks. */
	let {
		word,
		sentence,
		textId,
		language,
		ankiUrl,
		onclose,
		onmark
	}: {
		word: string;
		sentence: string;
		textId: string;
		language: string;
		ankiUrl: string | null;
		onclose: () => void;
		onmark: (word: string, mark: 'known' | 'not_interested' | null) => void;
	} = $props();

	interface Entry {
		simplified: string;
		pinyinMarks: string;
		senses: string[];
	}

	let entries = $state<Entry[]>([]);
	let level = $state('unknown');
	let hsk = $state<number | null>(null);
	let loading = $state(true);
	let explanation = $state('');
	let explaining = $state(false);
	let card = $state<'none' | 'adding' | 'added'>('none');
	let error = $state('');

	$effect(() => {
		const w = word;
		loading = true;
		explanation = '';
		card = 'none';
		error = '';
		api.post<{ entries: Entry[]; level: string; hsk: number | null }>('/api/words/lookup', { word: w, textId })
			.then((r) => {
				if (w !== word) return;
				entries = r.entries;
				level = r.level;
				hsk = r.hsk;
			})
			.catch((e) => (error = message(e)))
			.finally(() => (loading = false));
	});

	const pinyin = $derived(entries[0]?.pinyinMarks ?? '');
	const senses = $derived(entries.flatMap((e) => e.senses).slice(0, 4));

	async function explain() {
		explaining = true;
		error = '';
		try {
			const { caller } = callerForRole('explainer');
			const a = await caller({
				system: `You explain Chinese to a learner, in ${languageNameOf(language)}. Be brief and concrete: what the word means here and why it is used in this sentence, in two to four sentences. Mention a related grammar point only if it matters here.`,
				messages: [{ role: 'user', content: `Word: ${word}\nSentence: ${sentence}` }],
				maxTokens: 1000
			});
			explanation = a.text.trim();
			api.post('/api/words/event', { word, kind: 'explain', textId }).catch(() => {});
		} catch (e) {
			error = message(e);
		} finally {
			explaining = false;
		}
	}

	async function makeCard() {
		if (!ankiUrl) return;
		card = 'adding';
		error = '';
		try {
			await addCard(ankiUrl, 'duwu', word, pinyin, senses.slice(0, 2).join('; '), sentence);
			card = 'added';
			api.post('/api/words/event', { word, kind: 'card', textId }).catch(() => {});
		} catch (e) {
			card = 'none';
			error = message(e);
		}
	}

	const LEVEL: Record<string, string> = { unknown: '生 new to you', learning: 'learning', seen: 'seen in Anki', known: 'known', solid: 'known well' };
</script>

<aside class="slip" aria-label="Dictionary">
	<button class="close" onclick={onclose} aria-label="Close"><X size={16} /></button>
	<div class="hw">{word}</div>
	<div class="py">
		{pinyin}
		{#if canSpeak()}<button class="say" onclick={() => speak(word, { rate: 0.8 })} aria-label="Say {word}"><Volume2 size={16} /></button>{/if}
	</div>
	<p class="tags"><span>{#if hsk}HSK {hsk === 7 ? '7–9' : hsk} · {/if}{LEVEL[level] ?? level}</span></p>
	{#if loading}
		<p class="muted">…</p>
	{:else if senses.length}
		<ol class="senses">{#each senses as s, i (i)}<li>{s}</li>{/each}</ol>
	{:else}
		<p class="muted">Not in the dictionary. Ask for an explanation below.</p>
	{/if}

	{#if explanation}<p class="explained">{explanation}</p>{/if}

	<div class="acts">
		<button class="btn primary" onclick={explain} disabled={explaining}><Sparkles size={16} strokeWidth={1.75} /> {explaining ? 'Explaining…' : 'Explain in this sentence'}</button>
		{#if ankiUrl}
			<button class="btn" onclick={makeCard} disabled={card !== 'none'}>
				{#if card === 'added'}<Check size={16} /> Card added to “duwu”{:else}<Plus size={16} /> Make an Anki card{/if}
			</button>
		{/if}
	</div>
	<p class="marks">
		{#if level === 'unknown' || level === 'learning' || level === 'seen'}
			<button class="link" onclick={() => onmark(word, 'known')}>I know this</button> ·
			<button class="link" onclick={() => onmark(word, 'not_interested')}>Don’t teach me this</button>
		{:else}
			<button class="link" onclick={() => onmark(word, null)}>I don’t know this after all</button>
		{/if}
	</p>
	{#if error}<p class="error" role="alert">{error}</p>{/if}
</aside>

<style>
	.slip {
		position: relative;
		background: var(--slip);
		border: 1.5px solid var(--red);
		padding: 18px 20px;
		display: grid;
		gap: 4px;
		align-content: start;
	}
	.close {
		position: absolute;
		top: 8px;
		right: 8px;
		border: none;
		background: none;
		color: var(--muted);
		cursor: pointer;
		padding: 4px;
		display: grid;
	}
	.hw {
		font-family: var(--serif);
		font-size: 36px;
		font-weight: 600;
		line-height: 1.15;
	}
	.py {
		font-family: var(--latin);
		font-weight: 500;
		font-size: 18px;
		color: var(--red);
	}
	.say {
		border: none;
		background: none;
		color: var(--red);
		cursor: pointer;
		padding: 2px 4px;
		vertical-align: -3px;
	}
	.tags span {
		display: inline-block;
		font-size: 11.5px;
		border: 1px solid var(--red);
		color: var(--red);
		padding: 1px 6px;
		margin: 6px 0;
	}
	.senses {
		margin: 0;
		padding-left: 20px;
		font-size: 14.5px;
		line-height: 1.6;
	}
	.muted {
		color: var(--muted);
		font-size: 14px;
	}
	.explained {
		margin-top: 10px;
		padding-top: 10px;
		border-top: 1px solid var(--red-line);
		font-size: 14.5px;
		line-height: 1.65;
		white-space: pre-line;
	}
	.acts {
		display: grid;
		gap: 8px;
		margin-top: 14px;
	}
	.acts .btn {
		justify-content: flex-start;
		font-size: 14px;
	}
	.marks {
		margin-top: 12px;
		padding-top: 8px;
		border-top: 1px solid var(--red-line);
		font-size: 12.5px;
		color: var(--faint);
	}
	.link {
		border: none;
		background: none;
		padding: 0;
		color: var(--muted);
		text-decoration: underline;
		text-underline-offset: 3px;
		cursor: pointer;
		font-size: 12.5px;
	}
	.link:hover {
		color: var(--red);
	}
</style>
