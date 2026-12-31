
<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import { startRegistration } from '@simplewebauthn/browser';
	import { KeyRound } from '@lucide/svelte';
	import { api, message } from '../../client/api';

	let {
		name,
		email,
		passkeys,
		codesLeft
	}: { name: string; email: string | null; passkeys: { id: string; createdAt: number }[]; codesLeft: number } = $props();

	let editing = $state(false);
	// svelte-ignore state_referenced_locally
	let newEmail = $state(email ?? '');
	let newPassword = $state('');
	let saved = $state('');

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

	const savePassword = (e: SubmitEvent) => {
		e.preventDefault();
		return run(async () => {
			await api.post('/api/auth/password', { email: newEmail, password: newPassword });
			newPassword = '';
			editing = false;
			saved = 'Saved. You’re signed out everywhere else.';
			await invalidateAll();
		});
	};

	const removePassword = () =>
		run(async () => {
			if (!confirm('Stop signing in with your email and password? Your passkeys keep working.')) return;
			await api.post('/api/auth/remove-password');
			saved = '';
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
			{#if !passkeys.length}<p class="muted">None yet.</p>{/if}
			<ul class="num">
				{#each passkeys as p (p.id)}<li>Passkey {p.id}… added {new Date(p.createdAt).toLocaleDateString()}</li>{/each}
			</ul>
			<button class="btn small" onclick={addPasskey} disabled={busy}><KeyRound size={14} /> Add a passkey on this device</button>
		</div>
		<div>
			<h3>Email and password</h3>
			{#if email && !editing}
				<p class="muted">Signs in as <b>{email}</b>.</p>
			{:else if !email && !editing}
				<p class="muted">Off. Add one to sign in where you have no passkey.</p>
			{/if}
			{#if editing}
				<form onsubmit={savePassword}>
					<label class="label" for="acct-email">Email</label>
					<input id="acct-email" class="field" type="email" bind:value={newEmail} autocomplete="username" required />
					<label class="label" for="acct-password">{email ? 'New password' : 'Password'}</label>
					<input id="acct-password" class="field" type="password" bind:value={newPassword} minlength="8" autocomplete="new-password" required />
					<div class="row">
						<button class="btn small primary" disabled={busy}>Save</button>
						<button type="button" class="btn small" onclick={() => (editing = false)}>Cancel</button>
					</div>
				</form>
			{:else}
				<div class="row">
					<button class="btn small" onclick={() => ((editing = true), (saved = ''), (newEmail = email ?? ''))} disabled={busy}>
						{email ? 'Change' : 'Add email and password'}
					</button>
					{#if email && passkeys.length}<button class="btn small" onclick={removePassword} disabled={busy}>Turn off</button>{/if}
				</div>
			{/if}
			{#if saved}<p class="muted">{saved}</p>{/if}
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
		grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
		gap: 24px;
	}
	form {
		display: grid;
		gap: 6px;
		max-width: 320px;
	}
	form .row {
		margin-top: 6px;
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
