
<script lang="ts">
	import type { Mapping } from '../../anki/ankiconnect';
	import { guessReadingField, guessWordField } from '../../client/anki';

	/** Choosing the decks with Chinese words and the field holding the word. */
	let {
		decks,
		fields,
		mapping = $bindable()
	}: { decks: { name: string; cards?: number }[]; fields: string[]; mapping: Mapping } = $props();

	// Top-level decks only when there are many subdecks; a parent includes its children.
	const shown = $derived(decks.filter((d) => !decks.some((p) => p.name !== d.name && d.name.startsWith(p.name + '::')) || decks.length < 12));

	$effect(() => {
		if (!mapping.wordField || !fields.includes(mapping.wordField)) mapping.wordField = guessWordField(fields) ?? '';
		if (mapping.readingField === undefined) mapping.readingField = guessReadingField(fields);
	});

	function toggle(name: string) {
		mapping.decks = mapping.decks.includes(name) ? mapping.decks.filter((d) => d !== name) : [...mapping.decks, name];
	}
</script>

<div class="picker">
	<p class="hint">Which decks hold the Chinese words you study?</p>
	<div class="decks">
		{#each shown as d (d.name)}
			<button type="button" class="chip" aria-pressed={mapping.decks.includes(d.name)} onclick={() => toggle(d.name)}>
				{d.name.replaceAll('::', ' › ')}{#if d.cards !== undefined}<small class="num">{d.cards}</small>{/if}
			</button>
		{/each}
	</div>
	{#if fields.length}
		<div class="fields">
			<label>
				<span class="label">Field with the word</span>
				<select class="field" bind:value={mapping.wordField}>
					{#each fields as f (f)}<option value={f}>{f}</option>{/each}
				</select>
			</label>
			<label>
				<span class="label">Field with the pinyin (optional)</span>
				<select class="field" bind:value={mapping.readingField}>
					<option value={undefined}>None</option>
					{#each fields as f (f)}<option value={f}>{f}</option>{/each}
				</select>
			</label>
		</div>
	{/if}
</div>

<style>
	.picker {
		display: grid;
		gap: 10px;
	}
	.hint {
		color: var(--ink-2);
	}
	.decks {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.decks small {
		font-family: var(--latin);
		font-size: 11px;
		opacity: 0.75;
	}
	.fields {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
		gap: 12px;
		max-width: 520px;
	}
</style>
