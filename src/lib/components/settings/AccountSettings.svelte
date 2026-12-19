
<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import { startRegistration } from '@simplewebauthn/browser';
	import { KeyRound } from '@lucide/svelte';
	import { api, message } from '../../client/api';

	let { name, passkeys, codesLeft }: { name: string; passkeys: { id: string; createdAt: number }[]; codesLeft: number } = $props();

	let codes = $state<string[]>([]);
	let error = $state('');
	let busy = $state(false);

	async function run(fn: () => Promise<void>) {
		busy = true;
		error = '';
		try {
			await fn();
		} catch (e) {
			error = message(e);
		} finally {
			busy = false;
		}
	}

	const addPasskey = () =>
		run(async () => {
			const { challengeId, options } = await api.post<{ challengeId: string; options: never }>('/api/auth/passkey-options');
			const response = await startRegistration({ optionsJSON: options });
			await api.post('/api/auth/passkey', { challengeId, response });
			await invalidateAll();
		});

	const newCodes = () =>
		run(async () => {
			if (!confirm('New codes replace all your old ones. Continue?')) return;
			codes = (await api.post<{ recoveryCodes: string[] }>('/api/auth/recovery-codes')).recoveryCodes;
			await invalidateAll();
		});

	const signOut = () =>
		run(async () => {
			await api.post('/api/auth/logout');
			await goto('/', { invalidateAll: true });
		});

	const deleteAccount = () =>
		run(async () => {
			if (!confirm('Delete your account, your word data and your private texts? Texts you shared stay in the library, without your name. This can’t be undone.')) return;
			await api.post('/api/auth/delete-account');
			await goto('/', { invalidateAll: true });
		});
</script>

<section id="passkeys">
	<h2 class="head"><b>账户</b><small>account</small></h2>
	<p>Signed in as <b>{name}</b>.</p>
	<div class="grid">
		<div>
			<h3>Passkeys</h3>
			<ul class="num">
				{#each passkeys as p (p.id)}<li>Passkey {p.id}… added {new Date(p.createdAt).toLocaleDateString()}</li>{/each}
			</ul>
			<button class="btn small" onclick={addPasskey} disabled={busy}><KeyRound size={14} /> Add a passkey on this device</button>
		</div>
		<div>
			<h3>Recovery codes</h3>
			<p class="muted num">{codesLeft} of 10 left.</p>
			{#if codes.length}
				<ol class="codes num">{#each codes as c (c)}<li>{c}</li>{/each}</ol>
				<p class="muted">Save these now; they won’t be shown again.</p>
			{/if}
			<button class="btn small" onclick={newCodes} disabled={busy}>Make new codes</button>
		</div>
	</div>
	<div class="row">
		<button class="btn" onclick={signOut} disabled={busy}>Sign out</button>
		<button class="btn danger" onclick={deleteAccount} disabled={busy}>Delete my account</button>
	</div>
	{#if error}<p class="error" role="alert">{error}</p>{/if}
</section>

<style>
	section {
		display: grid;
		gap: 14px;
	}
	.grid {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 24px;
	}
	h3 {
		font-size: 18px;
		margin-bottom: 6px;
	}
	ul {
		padding-left: 18px;
		margin: 0 0 10px;
		font-size: 14px;
	}
	.muted {
		color: var(--muted);
		font-size: 14px;
		margin-bottom: 8px;
	}
	.codes {
		columns: 2;
		font-family: var(--latin);
		font-size: 14px;
	}
	.row {
		display: flex;
		gap: 10px;
	}
	.danger {
		border-color: var(--red);
		color: var(--red);
	}
	@media (max-width: 640px) {
		.grid {
			grid-template-columns: minmax(0, 1fr);
		}
	}
</style>
