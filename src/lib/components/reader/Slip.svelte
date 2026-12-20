
<script lang="ts">
	import { Plus, Check, X, Volume2, ArrowLeft } from '@lucide/svelte';
	import Ask, { type Turn } from './Ask.svelte';
	import { canSpeak, speak } from '../../client/speech';
	import { api, message } from '../../client/api';
	import { addCard } from '../../client/anki';

	/** The dictionary slip for one word: entry, questions about it in its sentence, Anki card, marks. */
	let {
		word,
		sentence,
		translation,
		body,
		textId,
		language,
		ankiUrl,
		name = false,
		threads,
		onback,
		onclose,
		onmark
	}: {
		/** A name in the text (【小林】): its reading, not a word to learn. */
		name?: boolean;
		/** Conversations so far, kept while the text is open. */
		threads: Map<string, Turn[]>;
		/** Back to what was open before, if anything. */
		onback?: (() => void) | null;
		word: string;
		sentence: string;
		translation: string;
		body: string;
		textId: string;
		language: string;
		ankiUrl: string | null;
		onclose: () => void;
		onmark: (word: string, mark: 'known' | 'not_interested' | 'unknown' | null) => void;
	} = $props();

	interface Entry {
		simplified: string;
		pinyinMarks: string;
		senses: string[];
	}

	let entries = $state<Entry[]>([]);
	let level = $state('unknown');
	let hsk = $state<number | null>(null);
	let characters = $state<{ char: string; pinyinMarks: string; senses: string[] }[]>([]);
	let parts = $state<{ word: string; pinyinMarks: string; senses: string[]; level: string }[]>([]);
	let fromParts = $state(false);
	let read = $state<{ texts: number; clean: number; need: number }>({ texts: 0, clean: 0, need: 0 });
	let loading = $state(true);
	let card = $state<'none' | 'adding' | 'added'>('none');
	let error = $state('');

	$effect(() => {
		const w = word;
		loading = true;
		card = 'none';
		error = '';
		const isName = name;
		api.post<{ entries?: Entry[]; level?: string; hsk?: number | null; characters?: typeof characters; parts?: typeof parts; fromParts?: boolean; read?: typeof read }>(
			'/api/words/lookup',
			isName ? { word: w, name: true } : { word: w, textId }
		)
			.then((r) => {
				if (w !== word) return;
				entries = r.entries ?? [];
				level = r.level ?? 'unknown';
				hsk = r.hsk ?? null;
				characters = r.characters ?? [];
				parts = r.parts ?? [];
				fromParts = r.fromParts ?? false;
				read = r.read ?? { texts: 0, clean: 0, need: 0 };
			})
			.catch((e) => (error = message(e)))
			.finally(() => (loading = false));
	});

	const pinyin = $derived(
		name ? characters.map((c) => c.pinyinMarks).join(' ') : entries.length ? entries[0].pinyinMarks : parts.map((p) => p.pinyinMarks).join(' ')
	);
	const senses = $derived(entries.flatMap((e) => e.senses).slice(0, 4));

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

	const readNote = $derived.by(() => {
		const { texts, clean, need } = read;
		if (!need || !texts) return '';
		const met = `Met in ${texts} text${texts === 1 ? '' : 's'} you read${clean < texts ? `, ${clean} without looking it up` : ''}.`;
		if (clean >= need) return `${met} Learnt by reading.`;
		const more = need - clean;
		return `${met} ${more} more without looking it up and it counts as known.`;
	});

	const LEVEL: Record<string, string> = { unknown: '生 new to you', learning: 'learning', seen: 'seen in Anki', known: 'known', solid: 'known well' };
</script>

<aside class="slip" aria-label="Dictionary">
	{#if onback}<button class="back" onclick={onback} aria-label="Back"><ArrowLeft size={16} /></button>{/if}
	<button class="close" onclick={onclose} aria-label="Close"><X size={16} /></button>
	<div class="hw">{word}</div>
	<div class="py">
		{pinyin}
		{#if canSpeak()}<button class="say" onclick={() => speak(word, { rate: 0.8 })} aria-label="Say {word}"><Volume2 size={16} /></button>{/if}
	</div>
	{#if name}
		<p class="tags"><span>名字 a name</span></p>
		{#if loading}<p class="muted">…</p>
		{:else}
			<ul class="chars">
				{#each characters as c, i (i)}<li><b>{c.char}</b> <span class="cpy">{c.pinyinMarks}</span> <span class="muted">{c.senses.join('; ')}</span></li>{/each}
			</ul>
		{/if}
	{:else}
	<p class="tags"><span>{#if hsk}HSK {hsk === 7 ? '7–9' : hsk} · {/if}{fromParts ? 'known from its parts' : (LEVEL[level] ?? level)}</span></p>
	{#if readNote && !name}<p class="readnote">{readNote}</p>{/if}
	{#if loading}
		<p class="muted">…</p>
	{:else if senses.length}
		<ol class="senses">{#each senses as s, i (i)}<li>{s}</li>{/each}</ol>
	{:else}
		{#if parts.length > 1}
			<p class="muted">Not a dictionary word: it’s made of</p>
			<ul class="chars">
				{#each parts as p, i (i)}<li><b>{p.word}</b> <span class="cpy">{p.pinyinMarks}</span> <span class="muted">{p.senses.join('; ')}</span>{#if p.level === 'unknown'} <span class="new">new</span>{/if}</li>{/each}
			</ul>
		{:else}
			<p class="muted">Not in the dictionary. Ask for an explanation below.</p>
		{/if}
	{/if}
	{/if}

	{#key word + sentence}
		<Ask
			{word}
			{sentence}
			{translation}
			{body}
			{language}
			{name}
			bind:thread={() => threads.get(word + '\u0000' + sentence) ?? [], (t) => threads.set(word + '\u0000' + sentence, t)}
			onexplained={() => !name && api.post('/api/words/event', { word, kind: 'explain', textId }).catch(() => {})}
		/>
	{/key}

	{#if !name}
	{#if ankiUrl}
		<div class="acts">
			<button class="btn" onclick={makeCard} disabled={card !== 'none'}>
				{#if card === 'added'}<Check size={16} /> Card added to “duwu”{:else}<Plus size={16} /> Make an Anki card{/if}
			</button>
		</div>
	{/if}
	<p class="marks">
		{#if fromParts}
			<span class="muted">It counts as known because you know each part.</span>
		{:else if level === 'unknown' || level === 'learning' || level === 'seen'}
			<button class="link" onclick={() => onmark(word, 'known')}>I know this</button> ·
			<button class="link" onclick={() => onmark(word, 'not_interested')}>Don’t teach me this</button>
		{:else}
			<button class="link" onclick={() => onmark(word, 'unknown')}>I don’t know this after all</button>
		{/if}
	</p>
	{/if}
	{#if error}<p class="error" role="alert">{error}</p>{/if}
</aside>

<style>
	.back {
		position: absolute;
		top: 10px;
		right: 40px;
		border: none;
		background: none;
		color: var(--muted);
		cursor: pointer;
	}
	.chars {
		list-style: none;
		margin: 6px 0 0;
		padding: 0;
		display: grid;
		gap: 4px;
		font-size: 14px;
	}
	.chars b {
		font-family: var(--serif);
		font-size: 20px;
		font-weight: 600;
	}
	.new {
		color: var(--red);
		font-size: 12px;
		border: 1px solid var(--red-soft);
		padding: 0 4px;
	}
	.cpy {
		color: var(--red);
		font-size: 15px;
	}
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
	.acts {
		display: grid;
		gap: 8px;
		margin-top: 14px;
	}
	.acts .btn {
		justify-content: flex-start;
		font-size: 14px;
	}
	.readnote {
		font-size: 12.5px;
		color: var(--muted);
		margin-bottom: 4px;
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
