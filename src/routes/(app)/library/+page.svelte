<script lang="ts">
	import Booklet from '../../../lib/components/Booklet.svelte';
	import { GENRES } from '../../../lib/generate/genres';
	import { GENRE_ZH } from '../../../lib/zh';

	let { data } = $props();

	let forMe = $state(true);
	let genre = $state('');
	let length = $state('');
	let topic = $state('');

	const LENGTHS: Record<string, [number, number]> = { short: [0, 300], medium: [300, 600], long: [600, 1e9] };
	const topics = $derived([...new Set(data.texts.flatMap((t) => t.topics))].sort());

	const shown = $derived(
		data.texts.filter(
			(t) =>
				(!genre || t.genre === genre) &&
				(!topic || t.topics.includes(topic)) &&
				(!length || (t.length >= LENGTHS[length][0] && t.length < LENGTHS[length][1]))
		)
	);
	const order = (list: typeof shown) => (forMe ? list : [...list].sort((a, b) => b.createdDay.localeCompare(a.createdDay)));
	const reviewed = $derived(shown.filter((t) => t.reviewed));
	const unreviewed = $derived(order(shown.filter((t) => !t.reviewed)));
	const picked = $derived(reviewed.filter((t) => !t.read && t.coverage >= 0.9).slice(0, 10));
	const shelves = $derived(GENRES.map((g) => ({ genre: g, texts: order(reviewed.filter((t) => t.genre === g)) })).filter((s) => s.texts.length));
</script>

<svelte:head><title>书架 Library · 读物</title></svelte:head>

<div class="filters">
	<button class="chip" aria-pressed={forMe} onclick={() => (forMe = !forMe)}>For me</button>
	<select class="sel" bind:value={genre} aria-label="Genre">
		<option value="">All genres</option>
		{#each GENRES as g (g)}<option value={g}>{GENRE_ZH[g]} {g}</option>{/each}
	</select>
	<select class="sel" bind:value={length} aria-label="Length">
		<option value="">Any length</option>
		<option value="short">短 Short</option>
		<option value="medium">中 Medium</option>
		<option value="long">长 Long</option>
	</select>
	{#if topics.length}
		<select class="sel" bind:value={topic} aria-label="Topic">
			<option value="">Topics</option>
			{#each topics as t (t)}<option value={t}>{t}</option>{/each}
		</select>
	{/if}
	<a class="sel" href="/settings#reading">Content settings</a>
</div>

{#if !data.hasSources}
	<div class="callout">
		<p><b>Start by telling duwu which words you know.</b> Connect Anki, or mark a word list as known, and the library sorts itself for you.</p>
		<a class="btn primary" href="/settings">Connect Anki</a>
	</div>
{/if}

{#if data.texts.length === 0}
	<div class="empty">
		<h2>书架还是空的</h2>
		<p>The library is empty so far. Write the first text; when you share it, others can read it too.</p>
		<a class="btn primary" href="/write">Write a text</a>
	</div>
{:else}
	{#if forMe && picked.length}
		<section>
			<h2 class="head"><b>为你推荐</b><small>picked for your words</small></h2>
			<div class="shelf">{#each picked as t (t.id)}<Booklet {t} />{/each}</div>
		</section>
	{/if}
	{#each shelves as s (s.genre)}
		<section>
			<h2 class="head"><b>{GENRE_ZH[s.genre]}</b><small>{s.genre}</small></h2>
			<div class="shelf">{#each s.texts as t (t.id)}<Booklet {t} />{/each}</div>
		</section>
	{/each}
	{#if unreviewed.length}
		<section>
			<h2 class="head"><b>未审</b><small>unreviewed · shared by readers, not checked by anyone yet</small></h2>
			<div class="shelf">{#each unreviewed as t (t.id)}<Booklet {t} />{/each}</div>
		</section>
	{/if}
	{#if shown.length === 0}<p class="muted">Nothing matches these filters.</p>{/if}
{/if}

<style>
	.filters {
		display: flex;
		gap: 8px;
		flex-wrap: wrap;
		margin-bottom: 26px;
	}
	.sel {
		border: 1.5px solid var(--red-soft);
		background: transparent;
		color: var(--muted);
		font-size: 14px;
		padding: 5px 10px;
		text-decoration: none;
	}
	section {
		margin-bottom: 26px;
	}
	.shelf {
		display: flex;
		gap: 14px;
		overflow-x: auto;
		scroll-snap-type: x proximity;
		padding: 4px 2px 18px;
		border-bottom: 8px solid #e7d7b4;
	}
	.callout {
		display: flex;
		gap: 16px;
		align-items: center;
		justify-content: space-between;
		border: 1.5px solid var(--red);
		background: var(--slip);
		padding: 14px 18px;
		margin-bottom: 26px;
	}
	.empty {
		display: grid;
		gap: 12px;
		justify-items: start;
		padding: 40px 0;
		max-width: 56ch;
	}
	.empty h2 {
		font-weight: 900;
		font-size: 28px;
		letter-spacing: 0.1em;
	}
	.empty p,
	.muted {
		color: var(--muted);
	}
	@media (max-width: 640px) {
		.callout {
			flex-direction: column;
			align-items: start;
		}
	}
</style>
