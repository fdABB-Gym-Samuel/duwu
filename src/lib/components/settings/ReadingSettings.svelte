
<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { api, message } from '../../client/api';
	import { FLAGS, FLAG_NAMES } from '../../generate/genres';
	import { READ_SIZES, ZH_FONTS, type ReadSize, type ZhFont } from '../../fonts';

	let { language, settings }: { language: string; settings: Record<string, unknown> } = $props();

	const LANGS = [
		{ id: 'en', name: 'English' },
		{ id: 'sv', name: 'Svenska' },
		{ id: 'de', name: 'Deutsch' },
		{ id: 'fr', name: 'Français' },
		{ id: 'es', name: 'Español' }
	];

	// svelte-ignore state_referenced_locally
	let target = $state(typeof settings.targetCoverage === 'number' ? settings.targetCoverage : 0.96);
	// svelte-ignore state_referenced_locally
	let allowStrong = $state<string[]>(Array.isArray(settings.allowStrong) ? (settings.allowStrong as string[]) : []);
	// svelte-ignore state_referenced_locally
	let showUnreviewed = $state(settings.showUnreviewed !== false);
	// svelte-ignore state_referenced_locally
	let hide = $state<string[]>(Array.isArray(settings.hideFlags) ? (settings.hideFlags as string[]) : []);
	// svelte-ignore state_referenced_locally
	let zhFont = $state<ZhFont>((settings.zhFont as ZhFont) in ZH_FONTS ? (settings.zhFont as ZhFont) : 'serif');
	// svelte-ignore state_referenced_locally
	let readSize = $state<ReadSize>((settings.readSize as ReadSize) in READ_SIZES ? (settings.readSize as ReadSize) : 'medium');
	// svelte-ignore state_referenced_locally
	let readToLearn = $state(typeof settings.readToLearn === 'number' ? settings.readToLearn : 10);
	let error = $state('');
	let saved = $state(false);

	async function save(body: unknown) {
		error = '';
		saved = false;
		try {
			await api.patch('/api/me', body);
			saved = true;
			await invalidateAll();
		} catch (e) {
			error = message(e);
		}
	}

	function level(f: string): 'hide' | 'mild' | 'strong' {
		return hide.includes(f) ? 'hide' : allowStrong.includes(f) ? 'strong' : 'mild';
	}
	function setLevel(f: string, l: 'hide' | 'mild' | 'strong') {
		hide = hide.filter((x) => x !== f);
		allowStrong = allowStrong.filter((x) => x !== f);
		if (l === 'hide') hide.push(f);
		if (l === 'strong') allowStrong.push(f);
		save({ settings: { hideFlags: hide, allowStrong } });
	}

	const feel = $derived(target <= 0.955 ? 'more new words, more looking up' : target >= 0.975 ? 'easy reading, few new words' : 'a few new words per page');
</script>

<section>
	<h2 class="head"><b>阅读</b><small>reading</small></h2>

	<div class="row">
		<label for="lang"><b>Translations in</b></label>
		<select id="lang" class="field" value={language} onchange={(e) => save({ language: e.currentTarget.value })}>
			{#each LANGS as l (l.id)}<option value={l.id}>{l.name}</option>{/each}
		</select>
	</div>

	<div class="row">
		<label for="target"><b>Difficulty</b></label>
		<div class="slider">
			<input id="target" type="range" min="0.95" max="0.98" step="0.0025" bind:value={target} onchange={() => save({ settings: { targetCoverage: target } })} />
			<p class="num"><b>{(target * 100).toFixed(1)}%</b> of words known: {feel}. It moves a little each time you rate a text.</p>
		</div>
	</div>

	<div class="row">
		<label for="read-to-learn"><b>Learn by reading</b></label>
		<div class="slider">
			<input
				id="read-to-learn"
				class="field num-in"
				type="number"
				min="0"
				max="50"
				bind:value={readToLearn}
				onchange={() => save({ settings: { readToLearn: Math.max(0, Math.min(50, Math.round(readToLearn || 0))) } })}
			/>
			<p>
				{#if readToLearn > 0}
					A word you meet while reading counts as learning. Read it in <b>{readToLearn}</b> text{readToLearn === 1 ? '' : 's'} without looking it up and
					it counts as known, whatever Anki says. 0 turns this off.
				{:else}
					Off: only Anki and your own marks say which words you know.
				{/if}
			</p>
		</div>
	</div>

	<div class="row top">
		<b>Chinese font</b>
		<div class="fonts" role="radiogroup" aria-label="Chinese font">
			{#each Object.entries(ZH_FONTS) as [id, f] (id)}
				<label class="font" class:on={zhFont === id}>
					<input type="radio" name="zh-font" value={id} bind:group={zhFont} onchange={() => save({ settings: { zhFont } })} />
					<span class="sample" style="font-family: {f.css}">我们一起去吃饭吧。</span>
					<small>{f.name}</small>
				</label>
			{/each}
		</div>
	</div>

	<div class="row">
		<b>Text size</b>
		<div class="sizes" role="radiogroup" aria-label="Text size">
			{#each Object.entries(READ_SIZES) as [id, px] (id)}
				<label class="chip" class:on={readSize === id}>
					<input type="radio" name="read-size" value={id} bind:group={readSize} onchange={() => save({ settings: { readSize } })} />
					<span style="font-size: {px}px; font-family: var(--serif)">读</span> {id}
				</label>
			{/each}
		</div>
	</div>

	<div class="row top">
		<b>Content</b>
		<table>
			<thead><tr><th></th><th>Hide</th><th>Mild only</th><th>Show all</th></tr></thead>
			<tbody>
				{#each FLAGS as f (f)}
					<tr>
						<th scope="row">{FLAG_NAMES[f]}</th>
						{#each ['hide', 'mild', 'strong'] as const as l (l)}
							<td><input type="radio" name="flag-{f}" checked={level(f) === l} onchange={() => setLevel(f, l)} aria-label="{FLAG_NAMES[f]}: {l}" /></td>
						{/each}
					</tr>
				{/each}
			</tbody>
		</table>
	</div>

	<div class="row top">
		<b>Unreviewed</b>
		<label class="check">
			<input type="checkbox" bind:checked={showUnreviewed} onchange={() => save({ settings: { showUnreviewed } })} />
			Show the unreviewed shelf: texts readers shared that nobody has checked yet, so the content settings above can’t apply to them.
		</label>
	</div>
	{#if error}<p class="error" role="alert">{error}</p>{:else if saved}<p class="saved" role="status">Saved</p>{/if}
</section>

<style>
	section {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 16px;
	}
	.row {
		display: grid;
		grid-template-columns: 160px minmax(0, 1fr);
		gap: 16px;
		align-items: center;
	}
	.row.top {
		align-items: start;
	}
	.row b {
		font-family: var(--serif);
	}
	.num-in {
		width: 90px;
	}
	select.field {
		max-width: 240px;
	}
	.slider {
		display: grid;
		gap: 4px;
		max-width: 520px;
	}
	.slider p {
		font-size: 14px;
		color: var(--ink-2);
	}
	.slider p b {
		color: var(--red);
	}
	input[type='range'] {
		width: 100%;
	}
	table {
		border-collapse: collapse;
		font-size: 14px;
	}
	th,
	td {
		padding: 6px 14px 6px 0;
		text-align: center;
		border-bottom: 1px solid var(--red-line);
	}
	thead th {
		font-weight: 500;
		color: var(--muted);
		font-size: 12.5px;
	}
	tbody th {
		text-align: left;
		font-weight: 400;
	}
	.fonts {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(190px, 100%), 1fr));
		gap: 10px;
		max-width: 640px;
	}
	.font {
		position: relative;
		display: grid;
		gap: 2px;
		padding: 10px 12px;
		border: 1.5px solid var(--red-soft);
		cursor: pointer;
	}
	.font.on,
	.sizes .on {
		border-color: var(--red);
		background: var(--red-tint);
	}
	.font input,
	.sizes input {
		position: absolute;
		opacity: 0;
		pointer-events: none;
	}
	.font:has(input:focus-visible),
	.sizes label:has(input:focus-visible) {
		outline: 2px solid var(--red);
		outline-offset: 2px;
	}
	.sample {
		font-size: 20px;
		color: var(--ink);
	}
	.font small {
		color: var(--muted);
		font-size: 13px;
	}
	.sizes {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		align-items: center;
	}
	.sizes label {
		display: inline-flex;
		align-items: baseline;
		gap: 6px;
		cursor: pointer;
		position: relative;
	}
	.check {
		display: flex;
		gap: 8px;
		align-items: start;
		max-width: 60ch;
		color: var(--muted);
	}
	.saved {
		color: var(--ok);
		font-size: 13px;
	}
	@media (max-width: 640px) {
		.row {
			grid-template-columns: minmax(0, 1fr);
			gap: 6px;
		}
		th,
		td {
			padding-right: 8px;
		}
	}
</style>
