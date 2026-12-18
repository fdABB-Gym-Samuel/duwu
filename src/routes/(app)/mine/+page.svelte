<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { Trash2 } from '@lucide/svelte';
	import { api, message } from '../../../lib/client/api';
	import { GENRE_ZH } from '../../../lib/zh';

	let { data } = $props();

	let view = $state<'all' | 'mine' | 'saved' | 'unfinished'>('all');
	const texts = $derived(
		data.texts.filter((t) => (view === 'mine' ? t.mine : view === 'saved' ? t.saved : view === 'unfinished' ? !t.finished : true))
	);
	const STATUS: Record<string, string> = { private: 'only you', reviewing: 'in review', public: 'in the library', rejected: 'only you' };

	let name = $state('');
	let words = $state('');
	let error = $state('');
	let made = $state('');

	async function addList(e: SubmitEvent) {
		e.preventDefault();
		error = '';
		made = '';
		try {
			const r = await api.post<{ size: number }>('/api/lists', { name, text: words });
			made = `“${name}” added with ${r.size} words. Choose it when you write.`;
			name = '';
			words = '';
			await invalidateAll();
		} catch (err) {
			error = message(err);
		}
	}

	async function load(file: File | undefined) {
		if (file) words = await file.text();
	}

	async function remove(id: string, n: string) {
		if (!confirm(`Delete the list “${n}”?`)) return;
		await api.del(`/api/lists/${id}`).catch((e) => (error = message(e)));
		await invalidateAll();
	}
</script>

<svelte:head><title>我的 Mine · 读物</title></svelte:head>

<section>
	<h2 class="head"><b>我的课文</b><small>your texts and saved ones</small></h2>
	<div class="filt" role="group" aria-label="Show">
		<button class="chip" aria-pressed={view === 'all'} onclick={() => (view = 'all')}>All</button>
		<button class="chip" aria-pressed={view === 'unfinished'} onclick={() => (view = 'unfinished')}>Not finished</button>
		<button class="chip" aria-pressed={view === 'mine'} onclick={() => (view = 'mine')}>Written for me</button>
		<button class="chip" aria-pressed={view === 'saved'} onclick={() => (view = 'saved')}>Saved</button>
	</div>
	{#if texts.length}
		<ol class="contents">
			{#each texts as t (t.id)}
				<li>
					<a href="/read/{t.id}">
						<span class="title">{t.title}</span>
						<span class="leader"></span>
						<span class="meta num">
							{#if t.genre}{GENRE_ZH[t.genre]} · {/if}{t.length} 字
							{#if t.mine} · {STATUS[t.status] ?? t.status}{/if}
							{#if t.finished} · 读完{:else if t.position} · 读到一半{/if}
						</span>
					</a>
				</li>
			{/each}
		</ol>
	{:else}
		<p class="muted">Nothing here yet. <a href="/write">Write a text</a> or open one from the <a href="/library">library</a>.</p>
	{/if}
</section>

<section>
	<h2 class="head"><b>生词表</b><small>your own learn-next lists</small></h2>
	<p class="muted">Built-in lists (HSK 2.0, HSK 3.0, most frequent words) are always there. Add your own: one word per line, or CSV with pinyin and meaning, in learning order.</p>
	{#if data.lists.length}
		<ul class="lists">
			{#each data.lists as l (l.id)}
				<li><b>{l.name}</b> <span class="num">{l.size} words</span>
					<button class="btn small" onclick={() => remove(l.id, l.name)} aria-label="Delete {l.name}"><Trash2 size={14} /></button></li>
			{/each}
		</ul>
	{/if}
	<form onsubmit={addList}>
		<input class="field" bind:value={name} placeholder="List name, e.g. Textbook chapter 5" maxlength="60" required />
		<textarea class="field" bind:value={words} rows="6" placeholder={'排队\n打折,dǎ zhé,discount\n新鲜'} required></textarea>
		<div class="row">
			<input type="file" accept=".txt,.csv,.tsv" onchange={(e) => load(e.currentTarget.files?.[0])} aria-label="Load from a file" />
			<button class="btn primary">Add the list</button>
		</div>
		{#if error}<p class="error" role="alert">{error}</p>{/if}
		{#if made}<p class="ok" role="status">{made}</p>{/if}
	</form>
</section>

<style>
	section {
		margin-bottom: 44px;
		display: grid;
		gap: 12px;
	}
	.filt {
		display: flex;
		gap: 8px;
		flex-wrap: wrap;
	}
	.contents {
		list-style: none;
		padding: 0;
		margin: 0;
	}
	.contents a {
		display: flex;
		align-items: baseline;
		gap: 8px;
		padding: 10px 0;
		color: var(--ink);
		text-decoration: none;
		border-bottom: 1px solid var(--red-line);
	}
	.contents a:hover .title {
		color: var(--red);
	}
	.title {
		font-family: var(--serif);
		font-weight: 600;
		font-size: 19px;
	}
	.leader {
		flex: 1;
		border-bottom: 1.5px dotted var(--rule);
		transform: translateY(-5px);
	}
	.meta {
		font-size: 13px;
		color: var(--muted);
		white-space: nowrap;
	}
	.muted {
		color: var(--muted);
		font-size: 14.5px;
	}
	.lists {
		list-style: none;
		padding: 0;
		margin: 0;
		display: grid;
		gap: 6px;
	}
	.lists li {
		display: flex;
		gap: 10px;
		align-items: center;
	}
	.lists b {
		font-family: var(--serif);
	}
	.lists span {
		color: var(--muted);
		font-size: 13px;
	}
	form {
		display: grid;
		gap: 10px;
		max-width: 560px;
	}
	textarea {
		font-family: var(--serif);
		font-size: 17px;
		resize: vertical;
	}
	.row {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 10px;
		flex-wrap: wrap;
		font-size: 13px;
	}
	@media (max-width: 640px) {
		.leader {
			display: none;
		}
		.contents a {
			flex-direction: column;
			gap: 0;
		}
	}
</style>
