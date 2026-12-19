
<script lang="ts">
	import { onMount } from 'svelte';
	import { Check, Trash2 } from '@lucide/svelte';
	import { loadModels, saveModels, testModel, type ModelSettings, type SavedModel } from '../../client/models';
	import { ANTHROPIC_MODELS, DEFAULT_ANTHROPIC_MODEL, usesTools, type ProviderKind } from '../../generate/providers';
	import { message } from '../../client/api';

	let { origin }: { origin: string } = $props();

	let settings = $state<ModelSettings>({ models: [], writer: null, explainer: null });
	onMount(() => (settings = loadModels()));

	type Kind = 'local' | 'openai' | 'anthropic';
	let kind = $state<Kind>('local');
	let baseUrl = $state('http://localhost:11434/v1');
	let model = $state('');
	let apiKey = $state('');
	let anthropicModel = $state(DEFAULT_ANTHROPIC_MODEL);
	let busy = $state(false);
	let error = $state('');

	function persist() {
		saveModels(settings);
	}

	const add = async (e: SubmitEvent) => {
		e.preventDefault();
		busy = true;
		error = '';
		const provider: ProviderKind = kind === 'anthropic' ? 'anthropic' : 'openai-compatible';
		const m: SavedModel = {
			id: crypto.randomUUID(),
			kind: provider,
			label: kind === 'local' ? (baseUrl.includes(':11434') ? 'Ollama' : 'Local') : kind === 'openai' ? new URL(baseUrl).hostname : 'Anthropic',
			model: kind === 'anthropic' ? anthropicModel : model.trim(),
			apiKey: apiKey.trim() || undefined,
			baseUrl: kind === 'anthropic' ? undefined : baseUrl.trim()
		};
		try {
			if (!m.model) throw new Error('Enter the model’s name');
			await testModel(m);
			settings.models.push(m);
			settings.writer ??= m.id;
			settings.explainer ??= m.id;
			persist();
			model = '';
			apiKey = '';
		} catch (err) {
			error = `It didn’t answer: ${message(err)}`;
		} finally {
			busy = false;
		}
	};

	function remove(id: string) {
		settings.models = settings.models.filter((m) => m.id !== id);
		if (settings.writer === id) settings.writer = settings.models[0]?.id ?? null;
		if (settings.explainer === id) settings.explainer = settings.models[0]?.id ?? null;
		persist();
	}

	function setRole(role: 'writer' | 'explainer', id: string) {
		settings[role] = id;
		persist();
	}

	const name = (m: SavedModel) => (m.kind === 'anthropic' ? (ANTHROPIC_MODELS.find((a) => a.id === m.model)?.name ?? m.model) : `${m.label} · ${m.model}`);
</script>

<section>
	<h2 class="head"><b>模型</b><small>who writes and explains</small></h2>
	<p class="intro">duwu doesn’t run a model for you: bring your own key, or a model on your own computer. Keys stay in this browser and are sent only to the model’s own server.</p>

	{#if settings.models.length}
		<div class="cards">
			{#each settings.models as m (m.id)}
				<article>
					<header>
						<h3>{name(m)}</h3>
						<span class="where">{m.kind === 'anthropic' ? 'your Anthropic key' : m.baseUrl}</span>
					</header>
					{#if m.apiKey}<p class="muted">Key ending …{m.apiKey.slice(-4)} · stored only in this browser</p>{/if}
					<div class="roles">
						<button class="tag" aria-pressed={settings.writer === m.id} onclick={() => setRole('writer', m.id)}>
							{#if settings.writer === m.id}<Check size={12} />{/if} Writing
						</button>
						<button class="tag" aria-pressed={settings.explainer === m.id} onclick={() => setRole('explainer', m.id)}>
							{#if settings.explainer === m.id}<Check size={12} />{/if} Explanations
						</button>
						<button
							class="tag"
							aria-pressed={usesTools(m)}
							onclick={() => ((m.tools = !usesTools(m)), persist())}
							title="While writing, the model may ask duwu which words you keep forgetting and check its draft against your words. Turn off if a local model stumbles over tool calls."
						>
							{#if usesTools(m)}<Check size={12} />{/if} Looks up your words
						</button>
						<button class="btn small remove" onclick={() => remove(m.id)} aria-label="Remove {name(m)}"><Trash2 size={14} /></button>
					</div>
				</article>
			{/each}
		</div>
	{/if}

	<form class="add" onsubmit={add}>
		<h3>Add a model</h3>
		<div class="kinds" role="radiogroup" aria-label="Kind">
			<button type="button" class="chip" aria-pressed={kind === 'local'} onclick={() => ((kind = 'local'), (baseUrl = 'http://localhost:11434/v1'))}>On this computer (Ollama, llama.cpp)</button>
			<button type="button" class="chip" aria-pressed={kind === 'openai'} onclick={() => ((kind = 'openai'), (baseUrl = 'https://'))}>OpenAI-compatible API</button>
			<button type="button" class="chip" aria-pressed={kind === 'anthropic'} onclick={() => (kind = 'anthropic')}>Anthropic</button>
		</div>
		{#if kind === 'anthropic'}
			<div class="two">
				<label><span class="label">Model</span>
					<select class="field" bind:value={anthropicModel}>
						{#each ANTHROPIC_MODELS as a (a.id)}<option value={a.id}>{a.name}: {a.note}</option>{/each}
					</select></label>
				<label><span class="label">API key</span><input class="field" type="password" bind:value={apiKey} placeholder="sk-ant-…" autocomplete="off" required /></label>
			</div>
			<p class="muted">Get a key at console.anthropic.com. A short text costs a few cents with Opus, a fraction of a cent with Haiku.</p>
		{:else}
			<div class="two">
				<label><span class="label">Address</span><input class="field" bind:value={baseUrl} required /></label>
				<label><span class="label">Model name</span><input class="field" bind:value={model} placeholder={kind === 'local' ? 'qwen3:14b' : 'model id'} required /></label>
			</div>
			{#if kind === 'openai'}
				<label><span class="label">API key (if it needs one)</span><input class="field" type="password" bind:value={apiKey} autocomplete="off" /></label>
			{:else}
				<p class="muted">Local models must allow this site: for Ollama, start it with <code>OLLAMA_ORIGINS={origin}</code>; for llama.cpp’s server, CORS is on by default. Chinese-strong models (Qwen, DeepSeek, GLM) write best.</p>
			{/if}
		{/if}
		<button class="btn" disabled={busy}>{busy ? 'Testing…' : 'Test and add'}</button>
		{#if error}<p class="error" role="alert">{error}</p>{/if}
	</form>
</section>

<style>
	section {
		display: grid;
		gap: 14px;
	}
	.intro {
		color: var(--ink-2);
		max-width: 70ch;
	}
	.cards {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
		gap: 14px;
	}
	article {
		border: 1.5px solid var(--red);
		background: var(--slip);
		padding: 16px 18px;
		display: grid;
		gap: 8px;
		min-width: 0;
	}
	article header {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 2px 10px;
		align-items: baseline;
		min-width: 0;
	}
	article h3 {
		font-size: 19px;
	}
	.where {
		font-family: var(--latin);
		font-size: 12px;
		color: var(--muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		max-width: 100%;
	}
	.muted {
		font-size: 14px;
		color: var(--muted);
	}
	.roles {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		align-items: center;
	}
	.tag {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		flex: none;
		white-space: nowrap;
		font-size: 12px;
		padding: 2px 8px;
		border: 1px solid var(--red);
		color: var(--red);
		background: transparent;
		cursor: pointer;
	}
	.tag[aria-pressed='true'] {
		background: var(--red);
		color: var(--paper);
	}
	.remove {
		margin-left: auto;
		border-color: transparent;
	}
	.add {
		display: grid;
		gap: 12px;
		border: 1.5px dashed var(--red);
		padding: 18px 20px;
		background: var(--slip);
	}
	.add h3 {
		font-size: 20px;
	}
	.kinds {
		display: flex;
		gap: 8px;
		flex-wrap: wrap;
	}
	.two {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 12px;
	}
	.add .btn {
		justify-self: start;
	}
	@media (max-width: 640px) {
		.two {
			grid-template-columns: minmax(0, 1fr);
		}
	}
</style>
