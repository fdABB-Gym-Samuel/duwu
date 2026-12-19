
<script lang="ts">
	import { goto } from '$app/navigation';
	import { onMount } from 'svelte';
	import { Minus, Plus, X } from '@lucide/svelte';
	import { api, message } from '../../../lib/client/api';
	import { writeText, type Progress } from '../../../lib/client/generate';
	import { describeModel, loadModels, modelFor, type SavedModel } from '../../../lib/client/models';
	import { GENRES } from '../../../lib/generate/genres';
	import { GENRE_ZH, lessonName } from '../../../lib/zh';

	let { data } = $props();

	const LENGTHS = [
		{ id: 'short', zh: '短', chars: 200 },
		{ id: 'medium', zh: '中', chars: 400 },
		{ id: 'long', zh: '长', chars: 800 }
	] as const;

	let topic = $state('');
	let genre = $state<string>('slice of life');
	// svelte-ignore state_referenced_locally
	let listId = $state(data.defaultList);
	let target = $state(4);
	const POOL = 12;
	let excluded = $state<string[]>([]);
	let length = $state<'short' | 'medium' | 'long'>('medium');
	let chapters = $state(1);
	const story = $derived(data.story);
	const nextChapter = $derived(story ? story.chapters.length + 1 : 1);
	let share = $state(true);
	let pool = $state<{ word: string; gloss?: string }[]>([]);
	let practise = $state<string[]>([]);
	let struggling = $state<string[]>([]);
	let focus = $state(false);
	let previewError = $state('');
	let writer = $state<SavedModel | null>(null);
	let progress = $state<Progress | null>(null);
	let error = $state('');
	let controller: AbortController | null = null;

	onMount(() => (writer = modelFor('writer', loadModels())));

	const listName = $derived(data.lists.find((l) => l.id === listId)?.name ?? '');

	$effect(() => {
		const body = { listId, poolSize: POOL, target, excluded: [...excluded] };
		previewError = '';
		api.post<{ pool: typeof pool; practise: string[]; struggling: string[] }>('/api/generate/preview', body)
			.then((r) => {
				pool = r.pool;
				practise = r.practise;
				struggling = r.struggling;
				if (!r.struggling.length) focus = false;
				if (target > r.pool.length) target = Math.max(1, r.pool.length);
			})
			.catch((e) => (previewError = message(e)));
	});

	function chooseList(id: string) {
		listId = id;
		excluded = [];
		api.patch('/api/me', { settings: { defaultList: id } }).catch(() => {});
	}

	async function write(e: SubmitEvent) {
		e.preventDefault();
		error = '';
		controller = new AbortController();
		try {
			const textId = await writeText(
				story ? { series: story.id } : { genre, topic: topic.trim() || undefined, length, listId, target, poolSize: POOL, excluded, focus, chapters },
				(p) => (progress = p),
				controller.signal
			);
			if (share) await api.post(`/api/texts/${textId}/share`, { review: false }).catch(() => {});
			await goto(`/read/${textId}`);
		} catch (err) {
			error = controller.signal.aborted ? 'Stopped.' : message(err);
			progress = null;
		}
	}

	const TOOL_TEXT: Record<string, string> = {
		struggling_words: 'Looking at the words you keep forgetting…',
		check_text: 'Checking its draft against your words…',
		known_words_with: 'Looking for words you know…',
		lookup_word: 'Looking up a word…'
	};

	const stepText = (p: Progress) =>
		p.step === 'planning'
			? 'Planning the lesson…'
			: p.step === 'writing'
				? p.attempt === 1
					? `${p.model} is writing…`
					: `${p.model} is fixing it (round ${p.attempt})…`
				: p.step === 'looking'
					? TOOL_TEXT[p.tool] ?? 'Looking something up…'
					: p.step === 'checking'
					? 'Checking every word against yours…'
					: `A few words to fix: ${p.problems.slice(0, 6).join('、')}`;
</script>

<svelte:head><title>写一篇 Write · 读物</title></svelte:head>

{#if story}
<form id="plan" class="sheet" onsubmit={write}>
	<header>
		<h1>续 写</h1>
		<span class="meta">Chapter {nextChapter} of {story.of} · {GENRE_ZH[story.genre] ?? ''} {story.genre}</span>
	</header>
	<div class="row">
		<div class="k"><b>前文</b><small>So far</small></div>
		<div class="v">
			<ol class="chapters">
				{#each story.chapters as c (c.id)}<li><a href="/read/{c.id}">第{c.chapter}章 {c.title}</a></li>{/each}
			</ol>
			<p class="muted">
				{#if nextChapter > story.of}This story is finished.
				{:else}The writer follows the plan it made in chapter 1, with the story so far in front of it. New words from earlier chapters come back, and
					the next few words from your list join them.{/if}
			</p>
		</div>
	</div>
	<div class="row">
		<div class="k"><b>执笔</b><small>Written by</small></div>
		<div class="v">
			{#if writer}{describeModel(writer)} <a class="small" href="/settings">change</a>
			{:else}<span class="error">No model yet.</span> <a href="/settings">Add one in Settings</a>{/if}
		</div>
	</div>
</form>
{:else}
<form id="plan" class="sheet" onsubmit={write}>
	<header>
		<h1>教 案</h1>
		<span class="meta">Lesson plan · {lessonName(data.lesson)}</span>
	</header>

	<div class="row">
		<div class="k"><b>课题</b><small>Topic</small></div>
		<div class="v"><input class="line" bind:value={topic} maxlength="200" placeholder="Buying fresh fish at a busy market (optional)" /></div>
	</div>

	<div class="row">
		<div class="k"><b>体裁</b><small>Genre</small></div>
		<div class="v chips">
			{#each GENRES as g (g)}
				<button type="button" class="chip" aria-pressed={genre === g} onclick={() => (genre = g)}>{GENRE_ZH[g]} {g}</button>
			{/each}
		</div>
	</div>

	<div class="row">
		<div class="k"><b>生字</b><small>New words</small></div>
		<div class="v">
			<div class="pool-line">
				Use about
				<span class="stepper">
					<button type="button" aria-label="Fewer" onclick={() => (target = Math.max(1, target - 1))}><Minus size={14} /></button>
					<output class="num">{target}</output>
					<button type="button" aria-label="More" onclick={() => (target = Math.min(8, pool.length, target + 1))}><Plus size={14} /></button>
				</span>
				of the next {pool.length || ''} words in
				<select class="list" value={listId} onchange={(e) => chooseList(e.currentTarget.value)} aria-label="Word list">
					{#each data.lists as l (l.id)}<option value={l.id}>{l.name}</option>{/each}
				</select>
			</div>
			<div class="pool">
				{#each pool as w (w.word)}
					<span class="word" title={w.gloss}>
						{w.word}<button type="button" aria-label="Not this time: {w.word}" onclick={() => (excluded = [...excluded, w.word])}><X size={12} /></button>
					</span>
				{:else}
					<span class="muted">{previewError || `You know every word in ${listName}. Pick another list.`}</span>
				{/each}
			</div>
			<p class="muted">The writer uses the ones that fit the story; the rest wait for next time.</p>
		</div>
	</div>

	<div class="row">
		<div class="k"><b>复习</b><small>Also practise</small></div>
		<div class="v">
			{#if practise.length}
				<span class="practise">
					{#each practise as w, i (w)}{#if i}<span class="sep"> · </span>{/if}<span class:hard={struggling.includes(w)}>{w}</span>{/each}
				</span>
				<span class="muted">{struggling.length ? 'red: words you keep forgetting' : 'words you’re learning'}</span>
				{#if struggling.length}
					<label class="focus"><input type="checkbox" bind:checked={focus} /> Write the text around the ones I keep forgetting</label>
				{/if}
			{:else}<span class="muted">Words you’re learning, and the ones you keep forgetting, show up here once Anki is connected.</span>{/if}
		</div>
	</div>

	<div class="row">
		<div class="k"><b>字数</b><small>Length</small></div>
		<div class="v chips">
			{#each LENGTHS as l (l.id)}
				<button type="button" class="chip num" aria-pressed={length === l.id} onclick={() => (length = l.id)}>{l.zh} ~{l.chars}</button>
			{/each}
		</div>
	</div>

	<div class="row">
		<div class="k"><b>章节</b><small>Chapters</small></div>
		<div class="v">
			<div class="pool-line">
				<span class="stepper">
					<button type="button" aria-label="Fewer chapters" onclick={() => (chapters = Math.max(1, chapters - 1))}><Minus size={14} /></button>
					<output class="num">{chapters}</output>
					<button type="button" aria-label="More chapters" onclick={() => (chapters = Math.min(12, chapters + 1))}><Plus size={14} /></button>
				</span>
				{chapters === 1 ? 'A single text' : `A story in ${chapters} chapters, one at a time`}
			</div>
			{#if chapters > 1}<p class="muted">The writer plans the whole story first, then writes chapter 1. You write each next chapter from the end of the last one; its new words come back in later chapters.</p>{/if}
		</div>
	</div>

	<div class="row">
		<div class="k"><b>执笔</b><small>Written by</small></div>
		<div class="v">
			{#if writer}{describeModel(writer)} <a class="small" href="/settings">change</a>
			{:else}<span class="error">No model yet.</span> <a href="/settings">Add one in Settings</a>{/if}
		</div>
	</div>
</form>
{/if}

<div class="go">
	{#if progress}
		<p class="progress" role="status"><span class="dot"></span>{stepText(progress)}</p>
		<button class="btn" onclick={() => controller?.abort()}>Stop</button>
	{:else}
		{#if story}
			<button class="btn primary" type="submit" form="plan" disabled={!writer || nextChapter > story.of}>Write chapter {nextChapter}</button>
		{:else}
			<button class="btn primary" type="submit" form="plan" disabled={!writer || pool.length === 0}>{chapters > 1 ? 'Write chapter 1' : 'Write my text'}</button>
		{/if}
		<label class="share"><input type="checkbox" bind:checked={share} /> Then share it to the library, without my name</label>
	{/if}
</div>
{#if error}<p class="error" role="alert">{error}</p>{/if}

<style>
	.chapters {
		margin: 0;
		padding-left: 0;
		list-style: none;
		display: grid;
		gap: 4px;
	}
	.sheet {
		border: 2px solid var(--red);
		background: var(--slip);
	}
	header {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		padding: 18px 20px;
		border-bottom: 2px solid var(--red);
	}
	h1 {
		font-weight: 900;
		font-size: 30px;
		letter-spacing: 0.3em;
	}
	.meta {
		font-size: 13px;
		color: var(--muted);
	}
	.row {
		display: grid;
		grid-template-columns: 150px 1fr;
		border-bottom: 1.5px solid var(--red);
	}
	.row:last-child {
		border-bottom: none;
	}
	.k {
		padding: 16px 18px;
		border-right: 1.5px solid var(--red);
		display: grid;
		align-content: start;
	}
	.k b {
		font-family: var(--serif);
		font-weight: 900;
		color: var(--red);
		font-size: 17px;
		letter-spacing: 0.25em;
	}
	.k small {
		font-family: var(--latin);
		font-size: 12px;
		color: var(--muted);
	}
	.v {
		padding: 14px 18px;
		display: grid;
		gap: 10px;
		align-content: center;
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.line {
		border: none;
		border-bottom: 1.5px solid var(--ink);
		background: transparent;
		padding: 6px 4px;
		width: min(100%, 440px);
		font-size: 16px;
	}
	.line:focus {
		outline: none;
		border-color: var(--red);
	}
	.pool-line {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}
	.stepper {
		display: inline-flex;
		border: 1.5px solid var(--red-soft);
	}
	.stepper button {
		border: none;
		background: none;
		color: var(--red);
		width: 30px;
		cursor: pointer;
		display: grid;
		place-items: center;
	}
	.stepper output {
		min-width: 30px;
		text-align: center;
		border-inline: 1.5px solid var(--red-soft);
		padding: 3px 0;
		font-weight: 600;
	}
	.list {
		border: none;
		border-bottom: 1.5px solid var(--ink);
		background: transparent;
		font-weight: 600;
		padding: 2px 0;
	}
	.pool {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.word {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		border: 1.5px solid var(--red-soft);
		padding: 3px 6px 3px 10px;
		font-family: var(--serif);
		font-size: 20px;
	}
	.word button {
		border: none;
		background: none;
		color: var(--red);
		cursor: pointer;
		padding: 2px;
		display: grid;
	}
	.practise {
		font-family: var(--serif);
		font-size: 18px;
	}
	.practise .hard {
		color: var(--red);
	}
	.sep {
		color: var(--faint);
	}
	.focus {
		display: flex;
		gap: 8px;
		align-items: center;
		margin-top: 6px;
		font-size: 14px;
		color: var(--ink-2);
	}
	.muted {
		color: var(--muted);
		font-size: 13.5px;
	}
	.small {
		font-size: 13px;
		margin-left: 8px;
	}
	.go {
		display: flex;
		gap: 16px;
		align-items: center;
		margin-top: 20px;
		flex-wrap: wrap;
	}
	.share {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 14px;
		color: var(--muted);
	}
	.progress {
		display: flex;
		align-items: center;
		gap: 10px;
		font-family: var(--serif);
		font-size: 17px;
	}
	.dot {
		width: 10px;
		height: 10px;
		background: var(--red);
		animation: pulse 1.2s var(--ease) infinite alternate;
	}
	@keyframes pulse {
		from {
			opacity: 1;
		}
		to {
			opacity: 0.25;
		}
	}
	.error {
		margin-top: 10px;
	}
	@media (max-width: 640px) {
		.row {
			grid-template-columns: 76px 1fr;
		}
		.k {
			padding: 12px 10px;
		}
		.k b {
			font-size: 15px;
		}
		.k small {
			display: none;
		}
		.v {
			padding: 12px;
		}
	}
</style>
