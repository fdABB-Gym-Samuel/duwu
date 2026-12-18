
<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { api, message } from '../../client/api';
	import { GENRES } from '../../generate/genres';

	let {
		admin,
		origin
	}: {
		admin: {
			invites: { code: string; created_at: number; used_at: number | null }[];
			queue: { id: string; title: string; body: string; review_json: string | null; reports: number }[];
			automatic: boolean;
		};
		origin: string;
	} = $props();

	let error = $state('');
	let genre = $state<Record<string, string>>({});

	async function run(fn: () => Promise<void>) {
		error = '';
		try {
			await fn();
			await invalidateAll();
		} catch (e) {
			error = message(e);
		}
	}

	const invite = () => run(async () => void (await api.post('/api/auth/invite')));
	const decide = (textId: string, decision: 'public' | 'rejected' | 'removed') =>
		run(async () => void (await api.post('/api/admin/decide', { textId, decision, tags: genre[textId] ? { genre: genre[textId] } : undefined })));
	const reviewNow = () => run(async () => void (await api.post('/api/admin/review')));

	const link = (code: string) => `${origin}/?invite=${code}`;
</script>

<section>
	<h2 class="head"><b>管理</b><small>admin</small></h2>
	<div>
		<h3>Invites</h3>
		<button class="btn small" onclick={invite}>New invite link</button>
		<ul class="num">
			{#each admin.invites.slice(0, 12) as i (i.code)}
				<li class:used={i.used_at}>
					{#if i.used_at}<s>{i.code}</s> used {new Date(i.used_at).toLocaleDateString()}{:else}
						<code>{link(i.code)}</code>
						<button class="btn small" onclick={() => navigator.clipboard.writeText(link(i.code))}>Copy</button>
					{/if}
				</li>
			{/each}
		</ul>
	</div>
	<div>
		<h3>Waiting for review</h3>
		<p class="muted">
			{admin.automatic ? 'The review model checks shared texts automatically; reported ones come back here.' : 'No review model is set (ANTHROPIC_API_KEY), so you decide which shared texts go in.'}
			{#if admin.automatic}<button class="btn small" onclick={reviewNow}>Review waiting texts now</button>{/if}
		</p>
		{#each admin.queue as t (t.id)}
			<article>
				<h4>{t.title} {#if t.reports}<span class="reports">{t.reports} reports</span>{/if}</h4>
				<p class="body">{t.body}</p>
				<div class="row">
					<select class="field" bind:value={genre[t.id]} aria-label="Genre">
						<option value={undefined}>Genre…</option>
						{#each GENRES as g (g)}<option value={g}>{g}</option>{/each}
					</select>
					<button class="btn small primary" onclick={() => decide(t.id, 'public')}>Put in the library</button>
					<button class="btn small" onclick={() => decide(t.id, 'rejected')}>Reject</button>
					{#if t.reports}<button class="btn small" onclick={() => decide(t.id, 'removed')}>Remove</button>{/if}
				</div>
			</article>
		{:else}
			<p class="muted">Nothing waiting.</p>
		{/each}
	</div>
	{#if error}<p class="error" role="alert">{error}</p>{/if}
</section>

<style>
	section {
		display: grid;
		gap: 18px;
	}
	h3 {
		font-size: 18px;
		margin-bottom: 8px;
	}
	ul {
		list-style: none;
		padding: 0;
		margin: 10px 0 0;
		display: grid;
		gap: 6px;
		font-size: 13px;
	}
	li {
		display: flex;
		gap: 8px;
		align-items: center;
	}
	.used {
		color: var(--faint);
	}
	.muted {
		color: var(--muted);
		font-size: 14px;
		margin-bottom: 10px;
	}
	article {
		border: 1.5px solid var(--red-soft);
		background: var(--slip);
		padding: 14px 16px;
		margin-bottom: 10px;
		display: grid;
		gap: 8px;
	}
	h4 {
		font-family: var(--serif);
		font-size: 18px;
	}
	.reports {
		font-family: var(--sans);
		font-size: 12px;
		color: var(--red);
		border: 1px solid var(--red);
		padding: 0 6px;
		margin-left: 8px;
	}
	.body {
		font-family: var(--serif);
		font-size: 16px;
		line-height: 1.9;
		max-height: 12em;
		overflow: auto;
	}
	.row {
		display: flex;
		gap: 8px;
		align-items: center;
		flex-wrap: wrap;
	}
	.row .field {
		width: auto;
	}
</style>
