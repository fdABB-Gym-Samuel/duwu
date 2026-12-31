<script lang="ts">
	import { goto } from '$app/navigation';
	import { startAuthentication, startRegistration, browserSupportsWebAuthn } from '@simplewebauthn/browser';
	import { KeyRound } from '@lucide/svelte';
	import { api, message } from '../lib/client/api';

	let { data } = $props();

	type Mode = 'signin' | 'create' | 'recover' | 'codes';
	// svelte-ignore state_referenced_locally
	let mode = $state<Mode>(data.invite ? 'create' : 'signin');
	let name = $state('');
	// svelte-ignore state_referenced_locally
	let invite = $state(data.invite);
	let code = $state('');
	let email = $state('');
	let password = $state('');
	let busy = $state(false);
	let error = $state('');
	let codes = $state<string[]>([]);

	async function run(fn: () => Promise<void>) {
		busy = true;
		error = '';
		try {
			await fn();
		} catch (e) {
			const m = message(e);
			// The browser's own "cancelled" is not an error worth shouting about.
			error = /NotAllowed|abort|cancel/i.test(m) ? 'Cancelled. Try again when you’re ready.' : m;
		} finally {
			busy = false;
		}
	}

	const supported = typeof window === 'undefined' || browserSupportsWebAuthn();
	let method = $state<'passkey' | 'password'>(supported ? 'passkey' : 'password');

	const signIn = () =>
		run(async () => {
			const { challengeId, options } = await api.post<{ challengeId: string; options: never }>('/api/auth/login-options');
			const response = await startAuthentication({ optionsJSON: options });
			await api.post('/api/auth/login', { challengeId, response });
			await goto('/library', { invalidateAll: true });
		});

	const signInWithPassword = (e: SubmitEvent) => {
		e.preventDefault();
		return run(async () => {
			await api.post('/api/auth/password-login', { email, password });
			await goto('/library', { invalidateAll: true });
		});
	};

	const create = (e: SubmitEvent) => {
		e.preventDefault();
		return run(async () => {
			if (method === 'password') {
				codes = (await api.post<{ recoveryCodes: string[] }>('/api/auth/password-register', { name, email, password, invite })).recoveryCodes;
				password = '';
				mode = 'codes';
				return;
			}
			const { challengeId, options } = await api.post<{ challengeId: string; options: never }>('/api/auth/register-options', { name, invite });
			const response = await startRegistration({ optionsJSON: options });
			const r = await api.post<{ recoveryCodes: string[] }>('/api/auth/register', { challengeId, response });
			codes = r.recoveryCodes;
			mode = 'codes';
		});
	};

	const recover = (e: SubmitEvent) => {
		e.preventDefault();
		return run(async () => {
			await api.post('/api/auth/recover', { code });
			await goto('/settings#passkeys', { invalidateAll: true });
		});
	};

</script>

<div class="desk">
	<section class="card">
		<p class="motto">国语读本 · 为你而编</p>
		<h1>读物</h1>

		{#if mode === 'signin'}
			<p class="lede">Chinese texts written for the words you know, with a few new ones each time.</p>
			{#if supported}
				<button class="btn primary big" onclick={signIn} disabled={busy}>
					<KeyRound size={18} strokeWidth={1.75} /> Sign in with a passkey
				</button>
				<p class="or">or</p>
			{/if}
			<form onsubmit={signInWithPassword}>
				<label class="label" for="email">Email</label>
				<input id="email" class="field" type="email" bind:value={email} autocomplete="username" required />
				<label class="label" for="password">Password</label>
				<input id="password" class="field" type="password" bind:value={password} autocomplete="current-password" required />
				<button class="btn big" class:primary={!supported} disabled={busy}>Sign in with email</button>
			</form>
			<p class="links">
				New here? <button class="link" onclick={() => (mode = 'create')}>Create an account</button>
				· Locked out? <button class="link" onclick={() => (mode = 'recover')}>Use a recovery code</button>
			</p>
		{:else if mode === 'create'}
			<form onsubmit={create}>
				<p class="lede">
					{method === 'passkey' ? 'Your account is a passkey on this device: no password, no email.' : 'Sign in with your email and a password. We never send you mail.'}
				</p>
				<label class="label" for="name">What should we call you?</label>
				<input id="name" class="field" bind:value={name} maxlength="40" autocomplete="nickname" required />
				{#if data.needsInvite}
					<label class="label" for="invite">Invite code</label>
					<input id="invite" class="field" bind:value={invite} autocomplete="off" required />
				{/if}
				{#if supported}
					<div class="method" role="radiogroup" aria-label="How you’ll sign in">
						<label><input type="radio" bind:group={method} value="passkey" /> Passkey</label>
						<label><input type="radio" bind:group={method} value="password" /> Email and password</label>
					</div>
				{/if}
				{#if method === 'password'}
					<label class="label" for="new-email">Email</label>
					<input id="new-email" class="field" type="email" bind:value={email} autocomplete="username" required />
					<label class="label" for="new-password">Password</label>
					<input id="new-password" class="field" type="password" bind:value={password} minlength="8" autocomplete="new-password" required />
					<p class="hint">At least 8 characters. Forgot it later? A recovery code lets you set a new one.</p>
					<button class="btn primary big" disabled={busy}>Create my account</button>
				{:else}
					<button class="btn primary big" disabled={busy}>Create my passkey</button>
				{/if}
				<p class="links"><button type="button" class="link" onclick={() => (mode = 'signin')}>I already have an account</button></p>
			</form>
		{:else if mode === 'recover'}
			<form onsubmit={recover}>
				<p class="lede">Enter one of the recovery codes you saved. It signs you in once, so you can add a passkey or set a new password.</p>
				<label class="label" for="code">Recovery code</label>
				<input id="code" class="field num" bind:value={code} placeholder="xxxx-xxxx-xxxx-xxxx" autocomplete="one-time-code" required />
				<button class="btn primary big" disabled={busy}>Sign in with the code</button>
				<p class="links"><button type="button" class="link" onclick={() => (mode = 'signin')}>Back</button></p>
			</form>
		{:else}
			<p class="lede">Your account is ready. Save these recovery codes somewhere safe: each signs you in once if you lose your passkey or forget your password. They won’t be shown again.</p>
			<ol class="codes num">
				{#each codes as c (c)}<li>{c}</li>{/each}
			</ol>
			<div class="row">
				<button class="btn small" onclick={() => navigator.clipboard.writeText(codes.join('\n'))}>Copy codes</button>
				<button class="btn primary" onclick={() => goto('/settings', { invalidateAll: true })}>I’ve saved them: connect Anki</button>
			</div>
		{/if}

		{#if !supported && mode !== 'codes'}<p class="note">This browser doesn’t support passkeys; use your email and password.</p>{/if}
		{#if error}<p class="error" role="alert">{error}</p>{/if}
	</section>
	{#if mode === 'signin' && data.needsInvite}<p class="note">Invite-only for now.</p>{/if}
</div>

<style>
	.desk {
		min-height: 100dvh;
		display: grid;
		place-content: center;
		justify-items: center;
		gap: 22px;
		padding: 24px;
	}
	.card {
		width: min(100%, 600px);
		background: var(--slip);
		border: 2px solid var(--red);
		outline: 1px solid var(--red);
		outline-offset: 6px;
		padding: 48px 56px 40px;
		text-align: center;
		display: grid;
		gap: 18px;
		justify-items: center;
	}
	.motto {
		font-family: var(--serif);
		font-weight: 900;
		color: var(--red);
		font-size: 14px;
		letter-spacing: 0.5em;
		margin-right: -0.5em;
	}
	h1 {
		font-weight: 900;
		font-size: clamp(76px, 16vw, 112px);
		line-height: 1;
		letter-spacing: 0.12em;
		margin-right: -0.12em;
	}
	.lede {
		color: var(--ink-2);
		max-width: 40ch;
		line-height: 1.65;
	}
	form {
		display: grid;
		gap: 10px;
		width: min(100%, 360px);
		text-align: left;
	}
	form .lede {
		text-align: center;
		margin-bottom: 8px;
	}
	form .btn {
		margin-top: 10px;
	}
	.or {
		font-size: 13px;
		color: var(--faint);
		margin: -6px 0 -10px;
	}
	.hint {
		font-size: 13px;
		color: var(--muted);
		line-height: 1.5;
	}
	.method {
		display: flex;
		gap: 18px;
		flex-wrap: wrap;
		margin-top: 6px;
		font-size: 15px;
	}
	.method label {
		display: flex;
		align-items: center;
		gap: 6px;
		cursor: pointer;
	}
	.method input {
		accent-color: var(--red);
	}
	.big {
		min-height: 46px;
		padding: 10px 22px;
		font-size: 16px;
	}
	.links {
		font-size: 14px;
		color: var(--muted);
		text-align: center;
	}
	.link {
		border: none;
		background: none;
		padding: 0;
		color: var(--red);
		text-decoration: underline;
		text-decoration-thickness: 1px;
		text-underline-offset: 3px;
		cursor: pointer;
	}
	.codes {
		columns: 2;
		gap: 28px;
		text-align: left;
		font-family: var(--latin);
		font-size: 15px;
		padding-left: 24px;
		margin: 0;
	}
	.row {
		display: flex;
		gap: 10px;
		flex-wrap: wrap;
		justify-content: center;
	}
	.note {
		font-size: 13px;
		color: var(--faint);
	}
	@media (max-width: 640px) {
		.card {
			padding: 36px 22px 28px;
			outline: none;
			border: none;
			background: transparent;
		}
		.codes {
			columns: 1;
		}
	}
</style>
