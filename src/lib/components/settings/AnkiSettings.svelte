
<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { Check, RefreshCw, Trash2, TriangleAlert } from '@lucide/svelte';
	import { api, message } from '../../client/api';
	import { ANKICONNECT_CODE, decksAndFields, probe, syncLocal } from '../../client/anki';
	import type { Mapping } from '../../anki/ankiconnect';
	import type { Source } from '../../server/learner/sources';
	import DeckPicker from './DeckPicker.svelte';

	let { sources, lists, origin }: { sources: Source[]; lists: { id: string; name: string; size: number }[]; origin: string } = $props();

	type Method = 'local' | 'remote' | 'sync' | 'upload' | 'none';
	const METHODS: { id: Method; zh: string; en: string; note: string }[] = [
		{ id: 'local', zh: '本机', en: 'Anki on this computer', note: 'Anki desktop with AnkiConnect, open while you sync.' },
		{ id: 'sync', zh: '同步服务器', en: 'Your own sync server', note: 'Works from any device, even with Anki closed.' },
		{ id: 'remote', zh: '远程', en: 'AnkiConnect at an address', note: 'An AnkiConnect you expose yourself, e.g. on a home server.' },
		{ id: 'upload', zh: '上传', en: 'Upload an export', note: 'A .apkg or .colpkg file; upload again to update.' },
		{ id: 'none', zh: '不用', en: 'No Anki', note: 'Tell us which lists you know instead.' }
	];

	let method = $state<Method>('local');
	let busy = $state(false);
	let error = $state('');
	let done = $state('');

	async function run(fn: () => Promise<void>) {
		busy = true;
		error = '';
		done = '';
		try {
			await fn();
		} catch (e) {
			error = message(e);
		} finally {
			busy = false;
		}
	}

	const fmtTime = (t: number | null) => (t ? new Date(t).toLocaleString() : 'never');
	const KIND: Record<string, string> = {
		'ankiconnect-local': 'Anki on this computer',
		'ankiconnect-remote': 'AnkiConnect',
		syncserver: 'Sync server',
		upload: 'Uploaded export'
	};

	// ---- Anki on this computer ----
	const localSource = $derived(sources.find((s) => s.kind === 'ankiconnect-local'));
	// svelte-ignore state_referenced_locally
	let localUrl = $state(localSource?.config.url ?? 'http://localhost:8765');
	let localStatus = $state<'unknown' | 'ok' | 'blocked' | 'unreachable'>('unknown');
	let ankiVersion = $state(0);
	let localDecks = $state<{ name: string }[]>([]);
	let localFields = $state<string[]>([]);
	// svelte-ignore state_referenced_locally
	let localMapping = $state<Mapping>(localSource?.config.mapping ?? { decks: [], wordField: '' });
	let progress = $state('');

	async function checkLocal() {
		const r = await probe(localUrl);
		if (r.ok) {
			localStatus = 'ok';
			ankiVersion = r.version;
			const d = await decksAndFields(localUrl, localMapping.decks);
			localDecks = d.decks.map((name) => ({ name }));
			localFields = d.fields;
		} else localStatus = r.reason === 'blocked' ? 'blocked' : 'unreachable';
	}

	$effect(() => {
		if (method === 'local' && localStatus === 'unknown') checkLocal().catch(() => (localStatus = 'unreachable'));
	});

	const syncLocalNow = () =>
		run(async () => {
			if (!localMapping.decks.length || !localMapping.wordField) throw new Error('Choose your decks and the word field first');
			let id = localSource?.id;
			if (!id) id = (await api.post<{ source: Source }>('/api/sources', { kind: 'ankiconnect-local', url: localUrl, mapping: localMapping })).source.id;
			else await api.post(`/api/sources/${id}/mapping`, localMapping);
			const r = await syncLocal(id, localUrl, localMapping, (d, t) => (progress = `${d} of ${t} cards`));
			progress = '';
			done = `${r.source.words.toLocaleString('en')} words synced.`;
			await invalidateAll();
		});

	// ---- Server-read sources (remote AnkiConnect, sync server) ----
	let url = $state('');
	let key = $state('');
	let username = $state('');
	let password = $state('');
	let ankiWebOk = $state(false);
	const isAnkiWeb = $derived(/(^|\.)ankiweb\.net$/i.test((() => { try { return new URL(url).hostname; } catch { return ''; } })()));
	let pending = $state<{ id: string; decks: { name: string; cards?: number }[]; fields: string[] } | null>(null);
	let pendingMapping = $state<Mapping>({ decks: [], wordField: '' });

	const connect = (e: SubmitEvent) => {
		e.preventDefault();
		return run(async () => {
			if (method === 'sync' && isAnkiWeb && !ankiWebOk) throw new Error('Read the AnkiWeb warning and tick the box to continue');
			const body = method === 'sync' ? { kind: 'syncserver', url, username, password } : { kind: 'ankiconnect-remote', url, key };
			const { source } = await api.post<{ source: Source }>('/api/sources', body);
			password = '';
			const info = await api.post<{ decks: { name: string; cards?: number }[]; fields: string[] }>(`/api/sources/${source.id}/inspect`);
			pending = { id: source.id, ...info };
			pendingMapping = { decks: [], wordField: '' };
			await invalidateAll();
		});
	};

	const finishPending = () =>
		run(async () => {
			if (!pending) return;
			await api.post(`/api/sources/${pending.id}/mapping`, pendingMapping);
			const r = await api.post<{ source: Source }>(`/api/sources/${pending.id}/refresh`);
			done = `${r.source.words.toLocaleString('en')} words synced.`;
			pending = null;
			await invalidateAll();
		});

	// ---- Upload ----
	let file = $state<File | null>(null);
	let uploadInfo = $state<{ decks: { name: string; cards?: number }[]; fields: string[] } | null>(null);
	let uploadMapping = $state<Mapping>({ decks: [], wordField: '' });

	const inspectFile = () =>
		run(async () => {
			if (!file) return;
			const form = new FormData();
			form.set('file', file);
			uploadInfo = await api.post('/api/sources/upload', form);
		});

	const uploadFile = () =>
		run(async () => {
			if (!file) return;
			const form = new FormData();
			form.set('file', file);
			form.set('mapping', JSON.stringify(uploadMapping));
			const r = await api.post<{ source: Source }>('/api/sources/upload', form);
			done = `${r.source.words.toLocaleString('en')} words read from ${file.name}.`;
			uploadInfo = null;
			file = null;
			await invalidateAll();
		});

	// ---- No Anki ----
	let knownList = $state('hsk2-1');
	const markList = () =>
		run(async () => {
			const r = await api.post<{ marked: number }>('/api/words/know-list', { listId: knownList });
			done = `${r.marked.toLocaleString('en')} words marked as known.`;
			await invalidateAll();
		});

	// ---- Existing sources ----
	const refresh = (s: Source) =>
		run(async () => {
			if (s.kind === 'ankiconnect-local') {
				if (!s.config.mapping) throw new Error('Choose decks first');
				const r = await syncLocal(s.id, s.config.url!, s.config.mapping);
				done = `${r.source.words.toLocaleString('en')} words synced.`;
			} else await api.post(`/api/sources/${s.id}/refresh`);
			await invalidateAll();
		});

	const remove = (s: Source) =>
		run(async () => {
			if (!confirm(`Remove “${KIND[s.kind]}” and the words it brought?`)) return;
			await api.post(`/api/sources/${s.id}/remove`);
			await invalidateAll();
		});
</script>

<section>
	<h2 class="head"><b>连接 Anki</b><small>where your words come from</small></h2>

	{#if sources.length}
		<ul class="sources">
			{#each sources as s (s.id)}
				<li>
					<div>
						<b>{KIND[s.kind]}</b>
						{#if s.config.url}<span class="muted">{s.config.url}</span>{/if}
						{#if s.config.filename}<span class="muted">{s.config.filename}</span>{/if}
						<p class="meta num">
							<span class="count">{s.words.toLocaleString('en')} words</span> · last synced {fmtTime(s.lastSyncedAt)}
							{#if s.config.mapping}· {s.config.mapping.decks.join(', ')}{/if}
						</p>
						{#if s.lastError}<p class="error">{s.lastError}</p>{/if}
					</div>
					<div class="acts">
						{#if s.kind !== 'upload'}
							<button class="btn small" onclick={() => refresh(s)} disabled={busy}><RefreshCw size={14} /> Sync now</button>
						{/if}
						<button class="btn small" onclick={() => remove(s)} disabled={busy} aria-label="Remove"><Trash2 size={14} /></button>
					</div>
				</li>
			{/each}
		</ul>
	{/if}

	<div class="methods" role="tablist" aria-label="How to connect">
		{#each METHODS as m (m.id)}
			<button role="tab" class="method" aria-selected={method === m.id} onclick={() => ((method = m.id), (error = ''), (done = ''))}>
				<b>{m.zh}</b><span>{m.en}</span>
			</button>
		{/each}
	</div>
	<p class="note">{METHODS.find((m) => m.id === method)?.note}</p>

	{#if method === 'local'}
		<ol class="steps">
			<li>
				<span class="no">第一步</span>
				<div>
					<h3>Install AnkiConnect</h3>
					<p>In Anki: Tools → Add-ons → Get Add-ons, code <code>{ANKICONNECT_CODE}</code>, then restart Anki.</p>
					{#if localStatus === 'ok'}<p class="ok"><Check size={15} strokeWidth={2.5} /> Found Anki with AnkiConnect (API {ankiVersion})</p>
					{:else if localStatus === 'unreachable'}<p class="error">Can’t find Anki at {localUrl}. Is Anki open with AnkiConnect installed?</p>{/if}
				</div>
			</li>
			<li>
				<span class="no">第二步</span>
				<div>
					<h3>Let this site talk to Anki</h3>
					<p>
						In AnkiConnect’s config (Tools → Add-ons → AnkiConnect → Config), add this site to <code>webCorsOriginList</code>:
						<code>"{origin}"</code>, then restart Anki.
					</p>
					{#if localStatus === 'ok'}<p class="ok"><Check size={15} strokeWidth={2.5} /> Allowed</p>
					{:else if localStatus === 'blocked'}<p class="error">Anki is running but doesn’t allow this site yet.</p>{/if}
					<div class="row">
						<button class="btn small" onclick={() => run(checkLocal)} disabled={busy}>Check again</button>
						<details>
							<summary>Anki on another port?</summary>
							<input class="field" bind:value={localUrl} aria-label="AnkiConnect address" />
						</details>
					</div>
				</div>
			</li>
			<li>
				<span class="no">第三步</span>
				<div>
					<h3>Choose your decks</h3>
					{#if localStatus === 'ok'}
						<DeckPicker decks={localDecks} fields={localFields} bind:mapping={localMapping} />
					{:else}<p class="muted">Once Anki is connected, its decks appear here.</p>{/if}
				</div>
			</li>
			<li>
				<span class="no">第四步</span>
				<div>
					<h3>Sync</h3>
					<p>We read your cards’ states (not your review history) and keep a copy, so planning works while Anki is closed. Sync again whenever you like.</p>
					<button class="btn primary" onclick={syncLocalNow} disabled={busy || localStatus !== 'ok'}>Sync my words</button>
					{#if progress}<p class="muted num">{progress}</p>{/if}
				</div>
			</li>
		</ol>
	{:else if method === 'sync' || method === 'remote'}
		{#if pending}
			<div class="panel">
				<h3>Choose your decks</h3>
				<DeckPicker decks={pending.decks} fields={pending.fields} bind:mapping={pendingMapping} />
				<button class="btn primary" onclick={finishPending} disabled={busy || !pendingMapping.decks.length}>Sync my words</button>
			</div>
		{:else}
			<form class="panel" onsubmit={connect}>
				{#if method === 'sync'}
					<p>
						Point duwu at your own Anki sync server (for example <code>anki --syncserver</code>, or <code>services.anki-sync-server</code> on NixOS)
						behind HTTPS. duwu keeps a read-only copy: it downloads, and never uploads or changes your collection. Your password is used once to
						sign in and isn’t stored.
					</p>
				{:else}
					<p>The address of an AnkiConnect you’ve exposed (behind HTTPS, with its <code>apiKey</code> set). duwu’s server reads it when you sync.</p>
				{/if}
				<label><span class="label">{method === 'sync' ? 'Sync server address' : 'AnkiConnect address'}</span>
					<input class="field" type="url" bind:value={url} placeholder={method === 'sync' ? 'https://anki.example.org/' : 'https://anki.example.org:8765'} required /></label>
				{#if method === 'sync'}
					<div class="two">
						<label><span class="label">Username</span><input class="field" bind:value={username} autocomplete="username" required /></label>
						<label><span class="label">Password</span><input class="field" type="password" bind:value={password} autocomplete="current-password" required /></label>
					</div>
					{#if isAnkiWeb}
						<div class="warn" role="alert">
							<TriangleAlert size={20} strokeWidth={1.75} />
							<div>
								<p><b>AnkiWeb doesn’t allow this.</b> AnkiWeb’s terms only allow the official Anki apps; other clients like duwu aren’t permitted, and AnkiWeb could limit or close your account. AnkiWeb suggests AnkiConnect instead, and your own sync server works too.</p>
								<label class="tick"><input type="checkbox" bind:checked={ankiWebOk} /> I understand and want to use AnkiWeb anyway</label>
							</div>
						</div>
					{/if}
				{:else}
					<label><span class="label">API key</span><input class="field" type="password" bind:value={key} autocomplete="off" /></label>
				{/if}
				<button class="btn primary" disabled={busy}>Connect</button>
			</form>
		{/if}
	{:else if method === 'upload'}
		<div class="panel">
			<p>In Anki: File → Export, choose “Anki Deck Package” (or “Collection Package”), and upload it here. Scheduling information must be included.</p>
			<input class="field" type="file" accept=".apkg,.colpkg" onchange={(e) => ((file = e.currentTarget.files?.[0] ?? null), (uploadInfo = null))} />
			{#if uploadInfo}
				<DeckPicker decks={uploadInfo.decks} fields={uploadInfo.fields} bind:mapping={uploadMapping} />
				<button class="btn primary" onclick={uploadFile} disabled={busy || !uploadMapping.decks.length}>Read my words</button>
			{:else}
				<button class="btn" onclick={inspectFile} disabled={busy || !file}>Open the file</button>
			{/if}
		</div>
	{:else}
		<div class="panel">
			<p>Without Anki, tell duwu what you know: mark a whole list as known, then mark words as you read.</p>
			<div class="row">
				<select class="field" bind:value={knownList} aria-label="List">
					{#each lists as l (l.id)}<option value={l.id}>{l.name} ({l.size} words)</option>{/each}
				</select>
				<button class="btn primary" onclick={markList} disabled={busy}>I know these</button>
			</div>
		</div>
	{/if}

	{#if error}<p class="error" role="alert">{error}</p>{/if}
	{#if done}<p class="ok" role="status">{done}</p>{/if}
</section>

<style>
	section {
		display: grid;
		gap: 16px;
	}
	.sources {
		list-style: none;
		padding: 0;
		margin: 0;
		display: grid;
		gap: 10px;
	}
	.sources li {
		display: flex;
		gap: 16px;
		justify-content: space-between;
		align-items: flex-start;
		border: 1.5px solid var(--red-soft);
		background: var(--slip);
		padding: 12px 16px;
	}
	.sources b {
		font-family: var(--serif);
		margin-right: 8px;
	}
	.count {
		color: var(--red);
		font-weight: 600;
	}
	.meta {
		font-size: 13px;
		color: var(--muted);
	}
	.muted {
		color: var(--muted);
		font-size: 14px;
	}
	.acts {
		display: flex;
		gap: 6px;
		flex: none;
	}
	.methods {
		display: grid;
		grid-template-columns: repeat(5, 1fr);
		border: 1.5px solid var(--red);
	}
	.method {
		border: none;
		border-right: 1px solid var(--red-soft);
		background: transparent;
		padding: 10px 8px;
		display: grid;
		gap: 2px;
		cursor: pointer;
		text-align: center;
	}
	.method:last-child {
		border-right: none;
	}
	.method b {
		font-family: var(--serif);
		font-weight: 900;
		color: var(--red);
		letter-spacing: 0.1em;
	}
	.method span {
		font-size: 12.5px;
		color: var(--muted);
		line-height: 1.3;
	}
	.method[aria-selected='true'] {
		background: var(--red);
	}
	.method[aria-selected='true'] b,
	.method[aria-selected='true'] span {
		color: var(--paper);
	}
	.note {
		color: var(--muted);
		font-size: 14px;
	}
	.steps {
		list-style: none;
		padding: 0;
		margin: 0;
	}
	.steps li {
		display: grid;
		grid-template-columns: 120px 1fr;
		gap: 16px;
		padding: 16px 0;
		border-bottom: 1px solid var(--red-line);
	}
	.no {
		font-family: var(--serif);
		font-weight: 900;
		color: var(--red);
		letter-spacing: 0.2em;
	}
	.steps h3 {
		font-size: 20px;
		margin-bottom: 4px;
	}
	.steps p {
		color: var(--ink-2);
		margin-bottom: 8px;
	}
	.row {
		display: flex;
		gap: 10px;
		align-items: center;
		flex-wrap: wrap;
	}
	details summary {
		font-size: 13px;
		color: var(--muted);
		cursor: pointer;
	}
	details .field {
		margin-top: 6px;
		width: 260px;
	}
	.panel {
		display: grid;
		gap: 12px;
		border: 1.5px dashed var(--red);
		background: var(--slip);
		padding: 20px 22px;
		max-width: 720px;
	}
	.panel p {
		color: var(--ink-2);
	}
	.two {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 12px;
	}
	.panel .btn {
		justify-self: start;
	}
	.warn {
		display: flex;
		gap: 12px;
		border: 1.5px solid var(--flag);
		background: #d98c2b14;
		padding: 12px 14px;
		color: #8a5413;
	}
	.warn p {
		color: var(--ink);
	}
	.tick {
		display: flex;
		gap: 8px;
		align-items: center;
		margin-top: 8px;
		font-size: 14px;
	}
	@media (max-width: 640px) {
		.methods {
			grid-template-columns: 1fr 1fr;
		}
		.method {
			border-bottom: 1px solid var(--red-soft);
		}
		/* An odd one out takes the whole row instead of leaving a hole. */
		.method:last-child:nth-child(odd) {
			grid-column: 1 / -1;
		}
		.method:nth-child(even) {
			border-right: none;
		}
		.sources li {
			flex-direction: column;
			gap: 10px;
		}
		.steps li {
			grid-template-columns: minmax(0, 1fr);
			gap: 4px;
		}
		.two {
			grid-template-columns: minmax(0, 1fr);
		}
	}
</style>
