
<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { ArrowLeft, Bookmark, BookmarkCheck, Flag, Sparkles, Volume2, Square, X } from '@lucide/svelte';
	import { canSpeak, speak, stopSpeaking } from '../../../../lib/client/speech';
	import Ask, { type Turn } from '../../../../lib/components/reader/Ask.svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import Slip from '../../../../lib/components/reader/Slip.svelte';
	import { api, message } from '../../../../lib/client/api';
	import { callerForRole } from '../../../../lib/client/models';
	import { GRAMMAR_SCHEMA, type GrammarNote } from '../../../../lib/generate/schema';
	import { languageNameOf } from '../../../../lib/languages';
	import { GENRE_ZH, lessonName } from '../../../../lib/zh';
	import type { ReaderToken } from '../../../../lib/server/texts/read';

	let { data } = $props();
	const text = $derived(data.text);

	type Tab = 'text' | 'words' | 'grammar';
	let tab = $state<Tab>('text');
	let all = $state(false);
	let selected = $state<{ word: string; section: number; name?: boolean } | null>(null);
	let section = $state<number | null>(null);
	/** The sentence the reader is asking about, in the side panel. */
	let asking = $state<number | null>(null);
	/** Questions and answers so far, per word-in-sentence and per sentence, while the text is open. */
	const threads = new SvelteMap<string, Turn[]>();

	// What the side panel showed before, so the reader can go back to it.
	type View = { kind: 'word'; word: string; section: number; name?: boolean } | { kind: 'sentence'; section: number };
	let history = $state<View[]>([]);
	const current = (): View | null =>
		selected ? { kind: 'word', ...selected } : asking !== null ? { kind: 'sentence', section: asking } : null;
	function show(v: View | null) {
		selected = v?.kind === 'word' ? { word: v.word, section: v.section, name: v.name } : null;
		asking = v?.kind === 'sentence' ? v.section : null;
	}
	function open(v: View) {
		const cur = current();
		if (cur && JSON.stringify(cur) !== JSON.stringify(v)) history = [...history.filter((h) => JSON.stringify(h) !== JSON.stringify(cur)), cur].slice(-20);
		show(v);
	}
	function back() {
		const prev = history.at(-1);
		if (!prev) return;
		history = history.slice(0, -1);
		show(prev);
	}
	const viewName = (v: View) => (v.kind === 'word' ? v.word : sectionText(v.section).replace(/\n/g, '').slice(0, 12) + '…');
	// Marks made while reading, shown at once.
	let marks = $state<Record<string, string>>({});

	const genre = $derived(text.tags.find((t) => t.kind === 'genre')?.value ?? null);
	const levelOf = (t: ReaderToken) => marks[t.text] ?? t.level ?? 'known';

	// Paragraphs (from line breaks) of section pieces, so a section can be highlighted inline.
	const paragraphs = $derived.by(() => {
		const out: { section: number; tokens: ReaderToken[] }[][] = [[]];
		let s = 0;
		for (const t of text.tokens) {
			while (s < text.sections.length - 1 && t.start >= text.sections[s].end) s++;
			if (t.kind === 'space' && t.text.includes('\n')) {
				if (out.at(-1)!.length) out.push([]);
				continue;
			}
			const para = out.at(-1)!;
			if (para.at(-1)?.section === s) para.at(-1)!.tokens.push(t);
			else para.push({ section: s, tokens: [t] });
		}
		return out.filter((p) => p.length);
	});

	const sectionTokens = (i: number) => text.tokens.filter((t) => t.start >= text.sections[i].start && t.start < text.sections[i].end);
	const sectionText = (i: number) => text.body.slice(text.sections[i].start, text.sections[i].end);

	// The lesson's new words, boxed above the text.
	const newWords = $derived(text.vocab.filter((v) => (marks[v.word] ?? v.level) === 'unknown'));

	// ---- Reading counters ----
	let seconds = 0;
	let lookups = 0;
	let translations = 0;
	// svelte-ignore state_referenced_locally
	let position = $state(text.reading?.position ?? 0);
	const stoppedAt = $derived.by(() => {
		const p = data.text.reading?.position ?? 0;
		return p > 0 ? text.sections.findIndex((s) => p >= s.start && p < s.end) : -1;
	});

	function pick(t: ReaderToken, i: number) {
		section = i;
		if (t.kind !== 'word' && t.kind !== 'name') {
			if (asking !== i) asking = null;
			selected = null;
			return;
		}
		open({ kind: 'word', word: t.text, section: i, name: t.kind === 'name' });
		if (t.kind === 'word') lookups++;
	}

	function pickSection(i: number) {
		section = i;
		if (asking !== i) asking = null;
		translations++;
	}

	async function mark(word: string, m: 'known' | 'not_interested' | 'unknown' | null) {
		try {
			await api.post('/api/words/mark', { word, mark: m });
			marks[word] = m === 'known' ? 'known' : m === null || m === 'unknown' ? 'unknown' : (text.tokens.find((t) => t.text === word)?.level ?? 'unknown');
			if (m) selected = null;
		} catch (e) {
			alert(message(e));
		}
	}

	function progressBody() {
		return JSON.stringify({ position, seconds: Math.round(seconds), lookups, translations });
	}
	function sendProgress(beacon = false) {
		const url = `/api/texts/${text.id}/progress`;
		if (beacon && navigator.sendBeacon) navigator.sendBeacon(url, new Blob([progressBody()], { type: 'application/json' }));
		else fetch(url, { method: 'POST', body: progressBody(), headers: { 'Content-Type': 'application/json' } }).catch(() => {});
	}

	let col = $state<HTMLElement>();
	let flagTop = $state<number | null>(null);

	async function placeFlag() {
		await tick();
		if (stoppedAt < 0 || !col) return (flagTop = null);
		const el = col.querySelector<HTMLElement>(`[data-sec="${stoppedAt}"]`);
		const r = el?.getClientRects()[0];
		flagTop = r ? r.top - col.getBoundingClientRect().top + r.height / 2 - 8 : null;
	}

	function continueReading() {
		col?.querySelector(`[data-sec="${stoppedAt}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
	}

	onMount(() => {
		let last = performance.now();
		const timer = setInterval(() => {
			const now = performance.now();
			if (document.visibilityState === 'visible') seconds += (now - last) / 1000;
			last = now;
		}, 1000);
		const save = setInterval(() => sendProgress(), 30_000);
		// The furthest section scrolled into view is where you stopped.
		const seen = new IntersectionObserver(
			(entries) => {
				for (const e of entries) {
					if (!e.isIntersecting) continue;
					const i = Number((e.target as HTMLElement).dataset.sec);
					const start = text.sections[i]?.start ?? 0;
					if (start > position) position = start;
				}
			},
			{ rootMargin: '0px 0px -30% 0px' }
		);
		const observe = () => col?.querySelectorAll('[data-sec]').forEach((el) => seen.observe(el));
		observe();
		placeFlag();
		const hide = () => document.visibilityState === 'hidden' && sendProgress(true);
		document.addEventListener('visibilitychange', hide);
		window.addEventListener('resize', placeFlag);
		return () => {
			clearInterval(timer);
			clearInterval(save);
			seen.disconnect();
			stopSpeaking();
			document.removeEventListener('visibilitychange', hide);
			window.removeEventListener('resize', placeFlag);
			sendProgress(true);
		};
	});

	$effect(() => {
		if (tab === 'text') {
			void all;
			placeFlag();
		}
	});

	function onkey(e: KeyboardEvent) {
		if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.metaKey || e.ctrlKey || e.altKey) return;
		if (e.key === '1') tab = 'text';
		else if (e.key === '2') tab = 'words';
		else if (e.key === '3') tab = 'grammar';
		else if (e.key === 't' || e.key === '译') all = !all;
		else if (e.key === 'Escape') ((selected = null), (section = null));
		else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
			if (tab !== 'text' || e.key === 'ArrowDown') return;
			section = Math.min(text.sections.length - 1, (section ?? -1) + 1);
		} else if (e.key === 'ArrowLeft') {
			if (tab !== 'text') return;
			section = Math.max(0, (section ?? 1) - 1);
		} else return;
		e.preventDefault();
	}

	// ---- Reading aloud: the selected sentence, or from it to the end ----
	let speaking = $state(false);
	let speechOk = $state(false);
	onMount(() => (speechOk = canSpeak()));

	function readAloud() {
		if (speaking) {
			stopSpeaking();
			speaking = false;
			return;
		}
		let i = section ?? 0;
		speaking = true;
		const next = () => {
			if (!speaking || i >= text.sections.length) return void (speaking = false);
			section = i;
			speak(sectionText(i).replace(/\n/g, ''), { onend: () => (i++, next()) });
		};
		next();
	}

	// ---- Finishing, saving, sharing ----
	// svelte-ignore state_referenced_locally
	let rating = $state<string | null>(text.reading?.rating ?? null);
	// svelte-ignore state_referenced_locally
	let saved = $state(text.reading?.saved ?? false);
	let note = $state('');

	async function rate(r: 'easy' | 'right' | 'hard') {
		sendProgress();
		try {
			const d = await api.post<{ targetCoverage: number }>(`/api/texts/${text.id}/finish`, { rating: r });
			rating = r;
			note = `Next texts aim for ${(d.targetCoverage * 100).toFixed(1)}% known words.`;
		} catch (e) {
			note = message(e);
		}
	}

	async function toggleSave() {
		saved = !saved;
		await api.post(`/api/texts/${text.id}/save`, { saved }).catch(() => (saved = !saved));
	}

	async function share(review: boolean) {
		try {
			const r = await api.post<{ status: string; review: boolean; automatic: boolean }>(`/api/texts/${text.id}/share`, { review });
			note =
				r.status === 'reviewing'
					? 'Shared: it joins the library once it passes review.'
					: r.review
						? 'On the unreviewed shelf now; it moves to the main library if it passes review.'
						: 'On the library’s unreviewed shelf now, without your name.';
			await invalidateAll();
		} catch (e) {
			note = message(e);
		}
	}

	async function askReview() {
		try {
			await api.post(`/api/texts/${text.id}/review`);
			note = 'Asked for a review. If it passes, it moves to the main library.';
			await invalidateAll();
		} catch (e) {
			note = message(e);
		}
	}

	async function report() {
		const reason = prompt('What’s wrong with this text? (unnatural Chinese, wrong translation, inappropriate…)');
		if (!reason) return;
		try {
			await api.post(`/api/texts/${text.id}/report`, { reason });
			note = 'Thanks. Reported.';
		} catch (e) {
			note = message(e);
		}
	}

	// ---- Grammar ----
	// svelte-ignore state_referenced_locally
	let grammar = $state<GrammarNote[] | null>(text.grammar);
	let grammarBusy = $state(false);
	let grammarError = $state('');

	async function explainGrammar() {
		grammarBusy = true;
		grammarError = '';
		try {
			const { caller, model } = callerForRole('explainer');
			const a = await caller({
				system: `You explain the grammar of a short Chinese text to a learner. Pick the patterns in this text a learner would most benefit from understanding (at most eight): constructions, particles, complements, set structures; not single vocabulary items. For each give the pattern (e.g. "越来越 + adj."), its meaning, the sentence from the text where it occurs (quoted exactly), and a short explanation of how it works there. Write the meaning and explanation in ${languageNameOf(text.language)}.`,
				messages: [{ role: 'user', content: text.body }],
				schema: GRAMMAR_SCHEMA,
				schemaName: 'grammar',
				maxTokens: 6000
			});
			const r = await api.post<{ notes: GrammarNote[] }>(`/api/texts/${text.id}/grammar`, { notes: a.output, model: a.model || model.model });
			grammar = r.notes;
		} catch (e) {
			grammarError = message(e);
		} finally {
			grammarBusy = false;
		}
	}

	/** Underlines a grammar note's pattern in its example where the characters match. */
	function highlight(example: string, pattern: string): { text: string; hit: boolean }[] {
		const keys: string[] = pattern.match(/\p{Script=Han}+/gu) ?? [];
		if (!keys.length) return [{ text: example, hit: false }];
		const re = new RegExp(`(${keys.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'g');
		return example.split(re).filter(Boolean).map((p) => ({ text: p, hit: (keys as string[]).includes(p) }));
	}

	// ---- Words tab ----
	let wordFilter = $state<'all' | 'new' | 'learning'>('all');
	const words = $derived(
		text.vocab
			.map((v) => ({ ...v, level: marks[v.word] ?? v.level }))
			.filter((v) => (wordFilter === 'new' ? v.level === 'unknown' : wordFilter === 'learning' ? v.level === 'learning' || v.level === 'seen' : true))
			.sort((a, b) => (a.level === 'unknown' ? 0 : 1) - (b.level === 'unknown' ? 0 : 1) || (a.hsk ?? 9) - (b.hsk ?? 9))
	);
	const LEVEL_ZH: Record<string, string> = { unknown: '生', learning: '学', seen: '见', known: '熟', solid: '熟' };
</script>

<svelte:window onkeydown={onkey} />
<svelte:head><title>{text.title} · 读物</title></svelte:head>

<div class="top">
	<a href="/library"><ArrowLeft size={15} /> 书架 Library</a>
	{#if genre}<span>·</span><span>{GENRE_ZH[genre] ?? ''} {genre}</span>{/if}
	{#if text.story}<span>·</span><span>第{text.story.chapter}章 chapter {text.story.chapter} of {text.story.of}</span>{/if}
	{#if text.status === 'public' && !text.reviewed}<span>·</span><span title="Nobody has checked this text yet">未审 unreviewed</span>{/if}
	<span class="spacer"></span>
	{#if speechOk}
		<button class="icon" onclick={readAloud} aria-pressed={speaking} aria-label={speaking ? 'Stop reading aloud' : 'Read aloud'} title={speaking ? 'Stop' : 'Read aloud from the selected sentence'}>
			{#if speaking}<Square size={17} />{:else}<Volume2 size={18} />{/if}
		</button>
	{/if}
	<button class="icon" onclick={toggleSave} aria-pressed={saved} aria-label={saved ? 'Saved' : 'Save for later'} title={saved ? 'Saved' : 'Save for later'}>
		{#if saved}<BookmarkCheck size={18} />{:else}<Bookmark size={18} />{/if}
	</button>
</div>

<div class="lesson">
	<span class="no">{lessonName(data.lesson)}</span>
	<h1>{text.title}</h1>
</div>

<div class="tabs" role="tablist">
	<button role="tab" class="tab" aria-selected={tab === 'text'} onclick={() => (tab = 'text')}><i>一</i>课文<small>Text</small><kbd>1</kbd></button>
	<button role="tab" class="tab" aria-selected={tab === 'words'} onclick={() => (tab = 'words')}><i>二</i>生词<small>Words</small><kbd>2</kbd></button>
	<button role="tab" class="tab" aria-selected={tab === 'grammar'} onclick={() => (tab = 'grammar')}><i>三</i>语法<small>Grammar</small><kbd>3</kbd></button>
	{#if tab === 'text'}
		<button class="tr" aria-pressed={all} onclick={() => (all = !all)} title="Translate all (T)">译<small>{all ? 'Translations on' : 'Translate all'}</small></button>
	{/if}
</div>

{#if tab === 'text'}
	{#if !all}
		<div class="strip" class:blank={section === null} aria-live="polite">
			<span class="lab">译文</span>
			{#if section !== null}
				<p>{text.sections[section].translation}</p>
				<button class="ask-it" onclick={() => section !== null && open({ kind: 'sentence', section })} aria-pressed={asking === section}><i>问</i> Ask about it</button>
			{:else}
				<p>Tap a word or a sentence; its translation appears here.</p>
			{/if}
		</div>
	{/if}

	<div class="body">
		<div class="col" bind:this={col}>
			{#if flagTop !== null && !all}
				<button class="flag" style:top="{flagTop}px" onclick={continueReading} title="Where you stopped" aria-label="Where you stopped"></button>
			{/if}
			{#if !all && newWords.length}
				<div class="shengzi" aria-label="New words">
					<span class="lab">生字</span>
					{#each newWords.slice(0, 8) as w (w.word)}
						<button class="box" onclick={() => open({ kind: 'word', word: w.word, section: section ?? 0 })}>
							<i>{w.pinyin}</i>
							<b>{#each [...w.word] as c, ci (ci)}<span>{c}</span>{/each}</b>
						</button>
					{/each}
				</div>
			{/if}

			{#if all}
				{#each text.sections as s, i (i)}
					<div class="ts" data-sec={i}>
						<p class="zh">
							{#each sectionTokens(i) as t (t.start)}{#if t.kind === 'word' || t.kind === 'name'}<span
										class="w {levelOf(t)}"
										class:nm={t.kind === 'name'}
										class:sel={selected?.word === t.text && selected.section === i}
										role="button"
										tabindex="-1"
										onclick={() => pick(t, i)}
										onkeydown={() => {}}>{t.text}</span
									>{:else}{t.text}{/if}{/each}
						</p>
						<p class="en">{s.translation}</p>
					</div>
				{/each}
			{:else}
				{#each paragraphs as para, pi (pi)}
					<p class="para">
						{#each para as piece, k (k)}<span
								class="sec"
								class:cur={section === piece.section}
								data-sec={piece.section}
								role="button"
								tabindex="0"
								aria-label="Sentence {piece.section + 1}"
								onclick={(e) => e.target === e.currentTarget && pickSection(piece.section)}
								onkeydown={(e) => e.key === 'Enter' && pickSection(piece.section)}
								>{#each piece.tokens as t (t.start)}{#if t.kind === 'word' || t.kind === 'name'}<span
											class="w {levelOf(t)}"
											class:nm={t.kind === 'name'}
											class:sel={selected?.word === t.text && selected.section === piece.section}
											role="button"
											tabindex="-1"
											onclick={() => pick(t, piece.section)}
											onkeydown={() => {}}>{t.text}</span
										>{:else}<span class="p" role="presentation" onclick={() => pickSection(piece.section)}>{t.text}</span>{/if}{/each}</span
							>{/each}
					</p>
				{/each}
			{/if}

			<div class="end">
				<h2>读完了？<small>Finished?</small></h2>
				<div class="rate" role="group" aria-label="How was it?">
					<button class="chip" aria-pressed={rating === 'easy'} onclick={() => rate('easy')}>轻松 easy</button>
					<button class="chip" aria-pressed={rating === 'right'} onclick={() => rate('right')}>合适 just right</button>
					<button class="chip" aria-pressed={rating === 'hard'} onclick={() => rate('hard')}>难 hard</button>
				</div>
				{#if text.mine}
					{#if text.status === 'private'}<p class="muted">
							Only you can see this text. <button class="link" onclick={() => share(false)}>Share it to the library</button> without your name, or
							<button class="link" onclick={() => share(true)}>share it and ask for a review</button> to get it onto the main shelves.
						</p>
					{:else if text.status === 'reviewing'}<p class="muted">Waiting for review before it joins the library.</p>
					{:else if text.status === 'public' && text.reviewed}<p class="muted">In the library, without your name.</p>
					{:else if text.status === 'public'}<p class="muted">
							On the library’s unreviewed shelf, without your name.
							{#if text.reviewRequested}Waiting for review.{:else}<button class="link" onclick={askReview}>Ask for a review</button> to get it onto the main shelves.{/if}
						</p>
					{:else if text.status === 'rejected'}<p class="muted">The review didn’t accept this one into the library; it stays yours.</p>{/if}
				{:else}
					<p class="muted"><button class="link" onclick={report}><Flag size={12} /> Report a problem</button></p>
				{/if}
				{#if note}<p class="note" role="status">{note}</p>{/if}
				{#if text.story}
					<p class="next">
						{#if text.story.next}<a class="btn small primary" href="/read/{text.story.next}">第{text.story.chapter + 1}章 Next chapter</a>
						{:else if text.story.canContinue}<a class="btn small primary" href="/write?series={text.story.seriesId}">Write chapter {text.story.chapter + 1} of {text.story.of}</a>{/if}
						{#if text.story.prev}<a class="btn small" href="/read/{text.story.prev}">第{text.story.chapter - 1}章 Previous</a>{/if}
					</p>
				{/if}
				<p class="next"><a class="btn small" href="/write">Write another</a> <a class="btn small" href="/library">Back to the library</a></p>
			</div>
		</div>

		<div class="side">
			{#if selected}
				<Slip
					word={selected.word}
					sentence={sectionText(selected.section)}
					translation={text.sections[selected.section]?.translation ?? ''}
					body={text.body}
					textId={text.id}
					language={text.language}
					ankiUrl={data.ankiUrl}
					name={selected.name ?? false}
					{threads}
					onback={history.length ? back : null}
					onclose={() => (selected = null)}
					onmark={mark}
				/>
			{:else if asking !== null}
				<aside class="idle sentence" aria-label="Questions about this sentence">
					{#if history.length}<button class="back" onclick={back} aria-label="Back"><ArrowLeft size={16} /></button>{/if}
					<button class="close" onclick={() => (asking = null)} aria-label="Close"><X size={16} /></button>
					<div class="lab">问 ASK</div>
					<p class="zh">{sectionText(asking).replace(/\n/g, '')}</p>
					<p class="tr-line">{text.sections[asking].translation}</p>
					{#key asking}
						<Ask
							sentence={sectionText(asking)}
							translation={text.sections[asking].translation}
							body={text.body}
							language={text.language}
							bind:thread={() => threads.get(`s${asking}`) ?? [], (t) => threads.set(`s${asking}`, t)}
						/>
					{/key}
				</aside>
			{:else}
				<aside class="idle">
					<div class="lab">生字 NEW HERE</div>
					{#each newWords.slice(0, 6) as w (w.word)}
						<button class="nw" onclick={() => open({ kind: 'word', word: w.word, section: 0 })}>
							<b>{w.word}</b> <span class="py">{w.pinyin}</span>
							<span class="gl">{w.gloss}</span>
						</button>
					{:else}
						<p class="muted">No new words for you here.</p>
					{/each}
					{#if section !== null}<p><button class="link" onclick={() => section !== null && open({ kind: 'sentence', section })}>Ask about the sentence you tapped</button></p>{/if}
					{#if history.length}<p><button class="link" onclick={back}>← Back to {viewName(history.at(-1)!)}</button></p>{/if}
					<p class="hint">Tap any word for its entry. 1 2 3 switch tabs, T translates all.</p>
				</aside>
			{/if}
		</div>
	</div>
{:else if tab === 'words'}
	<div class="filt" role="group" aria-label="Show">
		<button class="chip" aria-pressed={wordFilter === 'all'} onclick={() => (wordFilter = 'all')}>All {text.vocab.length}</button>
		<button class="chip" aria-pressed={wordFilter === 'new'} onclick={() => (wordFilter = 'new')}>New to you</button>
		<button class="chip" aria-pressed={wordFilter === 'learning'} onclick={() => (wordFilter = 'learning')}>Learning</button>
	</div>
	<table class="v">
		<thead><tr><th scope="col">词</th><th scope="col">拼音</th><th scope="col">Meaning</th><th scope="col">HSK</th><th scope="col">你</th></tr></thead>
		<tbody>
			{#each words as w (w.word)}
				<tr class:fresh={w.level === 'unknown'} onclick={() => ((selected = { word: w.word, section: text.sections.findIndex((s) => text.body.slice(s.start, s.end).includes(w.word)) }), (tab = 'text'))}>
					<td class="h">{w.word}</td>
					<td class="py">{w.pinyin}</td>
					<td>{w.gloss}</td>
					<td class="num">{w.hsk ? (w.hsk === 7 ? '7–9' : w.hsk) : ''}</td>
					<td class="s" title={w.level}>{LEVEL_ZH[w.level] ?? ''}</td>
				</tr>
			{/each}
		</tbody>
	</table>
{:else}
	{#if grammar?.length}
		<div class="grammar">
			{#each grammar as g, i (i)}
				<div class="g">
					<div>
						<div class="pat">{g.pattern}</div>
						<div class="mean">{g.meaning}</div>
					</div>
					<div>
						<p class="ex">{#each highlight(g.example, g.pattern) as part, k (k)}{#if part.hit}<span class="gr">{part.text}</span>{:else}{part.text}{/if}{/each}</p>
						<p class="why">{g.explanation}</p>
					</div>
				</div>
			{/each}
		</div>
	{:else if text.canWriteGrammar}
		<div class="empty">
			<p>No grammar notes yet. Your explanations model can find the patterns in this text; they’re written once and kept for everyone who reads it.</p>
			<button class="btn primary" onclick={explainGrammar} disabled={grammarBusy}><Sparkles size={16} /> {grammarBusy ? 'Finding the patterns…' : 'Explain the grammar'}</button>
			{#if grammarError}<p class="error">{grammarError}</p>{/if}
		</div>
	{:else}
		<p class="empty muted">Grammar notes for this text haven’t been written yet.</p>
	{/if}
{/if}

<style>
	.top {
		display: flex;
		align-items: center;
		gap: 10px;
		font-size: 13.5px;
		color: var(--muted);
	}
	.top a {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		text-decoration: none;
	}
	.spacer {
		flex: 1;
	}
	.icon {
		border: none;
		background: none;
		color: var(--red);
		cursor: pointer;
		padding: 4px;
		display: grid;
	}
	.lesson {
		display: flex;
		align-items: baseline;
		gap: 18px;
		margin-top: 14px;
	}
	.no {
		font-family: var(--serif);
		font-weight: 900;
		color: var(--red);
		font-size: 22px;
		letter-spacing: 0.2em;
		flex: none;
	}
	h1 {
		font-weight: 900;
		font-size: clamp(28px, 4vw, 40px);
		letter-spacing: 0.08em;
	}
	.tabs {
		display: flex;
		align-items: center;
		margin: 16px 0 20px;
		border-bottom: 2px solid var(--red);
		position: sticky;
		top: 0;
		background: var(--paper);
		z-index: 2;
	}
	.tab {
		display: flex;
		align-items: baseline;
		gap: 8px;
		padding: 8px 18px 8px 0;
		margin-right: 22px;
		font-family: var(--serif);
		font-weight: 600;
		font-size: 18px;
		color: var(--muted);
		position: relative;
		border: none;
		background: none;
		cursor: pointer;
	}
	.tab i {
		font-style: normal;
		font-weight: 900;
		color: var(--red);
	}
	.tab small {
		font-family: var(--latin);
		font-size: 12px;
		color: var(--faint);
		font-weight: 500;
	}
	.tab kbd {
		font: 500 10px var(--latin);
		border: 1px solid var(--rule);
		border-radius: 3px;
		padding: 0 4px;
		color: var(--faint);
	}
	.tab[aria-selected='true'] {
		color: var(--ink);
	}
	.tab[aria-selected='true']::after {
		content: '';
		position: absolute;
		left: 0;
		right: 0;
		bottom: -6px;
		height: 6px;
		background: var(--red);
	}
	.tr {
		margin-left: auto;
		display: flex;
		align-items: center;
		gap: 6px;
		font-family: var(--serif);
		font-weight: 900;
		font-size: 15px;
		color: var(--muted);
		border: 1.5px solid var(--red-soft);
		background: none;
		padding: 3px 10px;
		cursor: pointer;
	}
	.tr small {
		font-family: var(--latin);
		font-weight: 500;
		font-size: 12px;
	}
	.tr[aria-pressed='true'] {
		background: var(--red);
		color: var(--paper);
		border-color: var(--red);
	}
	.strip {
		display: flex;
		gap: 16px;
		align-items: flex-start;
		background: var(--slip);
		border: 1.5px solid var(--red);
		padding: 12px 16px;
		margin: -4px 0 18px;
		min-height: 64px;
		position: sticky;
		top: 52px;
		z-index: 1;
	}
	.strip .lab {
		font-family: var(--serif);
		font-weight: 900;
		color: var(--red);
		font-size: 15px;
		writing-mode: vertical-rl;
		letter-spacing: 0.2em;
		border-right: 1px solid var(--red-soft);
		padding-right: 10px;
	}
	.strip p {
		font-family: var(--latin);
		font-size: 16px;
		line-height: 1.5;
		flex: 1;
	}
	.strip.blank p {
		color: var(--faint);
		font-size: 14px;
	}
	.body {
		display: grid;
		grid-template-columns: minmax(0, 600px) 280px;
		gap: 48px;
		align-items: start;
	}
	.col {
		position: relative;
		font-family: var(--serif);
		font-size: var(--read-size, 22px);
		line-height: 2.05;
	}
	.flag {
		position: absolute;
		left: -46px;
		width: 26px;
		height: 16px;
		background: var(--flag);
		border: none;
		cursor: pointer;
		clip-path: polygon(0 0, 100% 0, 78% 50%, 100% 100%, 0 100%);
	}
	.shengzi {
		display: flex;
		gap: 14px;
		align-items: flex-end;
		flex-wrap: wrap;
		margin-bottom: 20px;
		font-size: 16px;
		line-height: 1.4;
	}
	.shengzi .lab {
		writing-mode: vertical-rl;
		font-weight: 900;
		color: var(--red);
		font-size: 15px;
		letter-spacing: 0.3em;
		border: 1.5px solid var(--red);
		padding: 6px 3px;
	}
	.box {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 3px;
		border: none;
		background: none;
		padding: 0;
		cursor: pointer;
	}
	.box i {
		font-style: normal;
		font-size: 12px;
		color: var(--red);
		font-family: var(--latin);
	}
	.box b {
		display: flex;
	}
	.box b span {
		width: 46px;
		height: 46px;
		border: 1.5px solid var(--red);
		display: grid;
		place-items: center;
		font-family: var(--serif);
		font-weight: 600;
		font-size: 30px;
		background:
			linear-gradient(#b2352a33, #b2352a33) center/1px 100% no-repeat,
			linear-gradient(#b2352a33, #b2352a33) center/100% 1px no-repeat;
	}
	.box b span + span {
		border-left: none;
	}
	.para {
		text-indent: 2em;
		margin-bottom: 6px;
	}
	.sec {
		cursor: text;
		border-radius: 2px;
		transition: background 0.2s var(--ease);
	}
	.sec.cur {
		background: var(--sel);
		box-shadow: 0 0 0 3px var(--sel);
	}
	.w {
		cursor: pointer;
	}
	.w:hover {
		background: var(--red-tint);
	}
	.w.unknown {
		border-bottom: 2.5px solid var(--red);
	}
	.w.learning {
		border-bottom: 1.5px dotted var(--red);
	}
	.w.seen {
		border-bottom: 1px dotted var(--red-soft);
	}
	.w.sel {
		background: #b2352a1f;
	}
	.ts {
		margin-bottom: 10px;
	}
	.ts .zh {
		font-size: 21px;
		line-height: 1.9;
	}
	.ts .en {
		font-family: var(--latin);
		font-size: 14.5px;
		line-height: 1.5;
		color: var(--muted);
		margin-bottom: 6px;
	}
	.end {
		margin-top: 40px;
		padding-top: 20px;
		border-top: 1.5px solid var(--red);
		font-family: var(--sans);
		font-size: 15px;
		line-height: 1.6;
		display: grid;
		gap: 12px;
	}
	.end h2 {
		font-size: 20px;
		font-weight: 900;
		letter-spacing: 0.1em;
	}
	.end h2 small {
		font-family: var(--latin);
		font-weight: 500;
		font-size: 13px;
		color: var(--faint);
		margin-left: 8px;
		letter-spacing: 0;
	}
	.rate {
		display: flex;
		gap: 8px;
		flex-wrap: wrap;
	}
	.muted {
		color: var(--muted);
		font-size: 14px;
	}
	.note {
		color: var(--ok);
		font-size: 14px;
	}
	.next {
		display: flex;
		gap: 8px;
	}
	.link {
		border: none;
		background: none;
		padding: 0;
		color: var(--red);
		text-decoration: underline;
		text-underline-offset: 3px;
		cursor: pointer;
		font-size: inherit;
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}
	.side {
		position: sticky;
		top: 140px;
	}
	.idle {
		background: var(--slip);
		border: 1.5px solid var(--red);
		padding: 16px 18px;
	}
	.sentence {
		position: relative;
		max-height: calc(100dvh - 120px);
		overflow-y: auto;
	}
	.sentence .back {
		position: absolute;
		top: 10px;
		right: 40px;
		border: none;
		background: none;
		color: var(--muted);
		cursor: pointer;
	}
	.w.nm {
		text-decoration: underline dotted var(--faint);
		text-underline-offset: 4px;
	}
	.sentence .close {
		position: absolute;
		top: 10px;
		right: 10px;
		border: none;
		background: none;
		color: var(--muted);
		cursor: pointer;
	}
	.sentence .zh {
		font-family: var(--serif);
		font-size: 20px;
		line-height: 1.7;
		margin-top: 8px;
	}
	.tr-line {
		color: var(--muted);
		font-size: 14px;
	}
	.ask-it {
		flex: none;
		margin-left: auto;
		display: inline-flex;
		align-items: baseline;
		gap: 4px;
		border: 1px solid var(--red-soft);
		background: transparent;
		color: var(--red);
		font-size: 13px;
		padding: 3px 8px;
		cursor: pointer;
		white-space: nowrap;
	}
	.ask-it i {
		font-style: normal;
		font-family: var(--serif);
		font-weight: 900;
	}
	.ask-it[aria-pressed='true'] {
		background: var(--red);
		color: var(--paper);
	}
	.idle .lab {
		font-family: var(--serif);
		font-weight: 900;
		font-size: 13px;
		color: var(--red);
		letter-spacing: 0.2em;
		margin-bottom: 8px;
	}
	.nw {
		display: block;
		width: 100%;
		text-align: left;
		border: none;
		border-bottom: 1px solid var(--red-line);
		background: none;
		padding: 7px 0;
		cursor: pointer;
	}
	.nw b {
		font-family: var(--serif);
		font-size: 20px;
	}
	.nw .py {
		color: var(--red);
		font-family: var(--latin);
		font-size: 14px;
	}
	.nw .gl {
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
		font-size: 13px;
		color: var(--muted);
	}
	.hint {
		font-size: 12px;
		color: var(--faint);
		margin-top: 10px;
	}
	.filt {
		display: flex;
		gap: 8px;
		margin-bottom: 12px;
	}
	table.v {
		width: 100%;
		border-collapse: collapse;
		font-size: 15px;
	}
	table.v th {
		font-family: var(--serif);
		font-weight: 900;
		color: var(--red);
		text-align: left;
		font-size: 13px;
		letter-spacing: 0.2em;
		padding: 6px 8px;
		border-bottom: 1.5px solid var(--red);
	}
	table.v td {
		padding: 9px 8px;
		border-bottom: 1px solid var(--red-line);
		vertical-align: middle;
	}
	table.v tbody tr {
		cursor: pointer;
	}
	table.v tbody tr:hover {
		background: var(--red-tint);
	}
	td.h {
		font-family: var(--serif);
		font-size: 22px;
		font-weight: 600;
		white-space: nowrap;
	}
	td.py {
		font-family: var(--latin);
		color: var(--red);
		white-space: nowrap;
	}
	td.s {
		font-family: var(--serif);
		font-weight: 900;
		color: var(--red);
		text-align: center;
	}
	tr.fresh td.h {
		text-decoration: underline 2.5px var(--red);
		text-underline-offset: 6px;
	}
	.g {
		display: grid;
		grid-template-columns: 240px 1fr;
		gap: 6px 30px;
		padding: 16px 0;
		border-bottom: 1px solid var(--red-line);
	}
	.pat {
		font-family: var(--serif);
		font-weight: 900;
		font-size: 22px;
	}
	.mean {
		font-size: 13.5px;
		color: var(--muted);
		margin-top: 4px;
	}
	.ex {
		font-family: var(--serif);
		font-size: 19px;
		line-height: 1.8;
	}
	.gr {
		background: #b2352a14;
		border-bottom: 2px solid var(--red);
	}
	.why {
		font-size: 14.5px;
		line-height: 1.7;
		color: var(--ink-2);
	}
	.empty {
		display: grid;
		gap: 14px;
		justify-items: start;
		max-width: 60ch;
		padding: 20px 0;
	}
	@media (max-width: 900px) {
		.body {
			grid-template-columns: minmax(0, 1fr);
		}
		.side {
			position: fixed;
			left: 0;
			right: 0;
			bottom: 0;
			top: auto;
			z-index: 5;
		}
		.side :global(.slip) {
			border: none;
			border-top: 2px solid var(--red);
			max-height: 60dvh;
			overflow: auto;
			padding-bottom: 28px;
		}
		.idle {
			display: none;
		}
		.flag {
			left: -18px;
			width: 14px;
		}
		.end {
			margin-bottom: 40dvh;
		}
	}
	@media (max-width: 640px) {
		.tab small,
		.tab kbd,
		.tr small {
			display: none;
		}
		.tab {
			font-size: 16px;
			margin-right: 14px;
			padding-right: 0;
		}
		.col {
			font-size: 19px;
			line-height: 1.95;
		}
		.strip {
			top: 46px;
		}
		.g {
			grid-template-columns: minmax(0, 1fr);
		}
		.lesson {
			flex-direction: column;
			gap: 2px;
		}
		.no {
			font-size: 13px;
		}
	}
</style>
