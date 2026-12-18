<script lang="ts">
	import { page } from '$app/state';

	/** The book's running head: the title and its four parts. */
	let { known = null }: { known?: number | null } = $props();

	const parts = [
		{ href: '/library', zh: '书架', en: 'Library' },
		{ href: '/write', zh: '写一篇', en: 'Write' },
		{ href: '/mine', zh: '我的', en: 'Mine' },
		{ href: '/settings', zh: '设置', en: 'Settings' }
	];
</script>

<header>
	<a class="title" href="/library">读物</a>
	<nav aria-label="Main">
		{#each parts as p (p.href)}
			<a href={p.href} aria-current={page.url.pathname.startsWith(p.href) ? 'page' : undefined}>
				{p.zh}<small>{p.en}</small>
			</a>
		{/each}
	</nav>
	{#if known !== null}<span class="known num">{known.toLocaleString('en')} words</span>{/if}
</header>

<style>
	header {
		display: flex;
		align-items: center;
		gap: 36px;
		border-bottom: 2px solid var(--red);
		padding-bottom: 10px;
		margin-bottom: 26px;
	}
	.title {
		font-family: var(--serif);
		font-weight: 900;
		font-size: 26px;
		color: var(--red);
		text-decoration: none;
		letter-spacing: 0.06em;
	}
	nav {
		display: flex;
		gap: 26px;
	}
	nav a {
		position: relative;
		font-family: var(--serif);
		font-weight: 600;
		font-size: 17px;
		color: var(--muted);
		text-decoration: none;
		padding: 6px 0;
	}
	nav a small {
		font-family: var(--latin);
		font-weight: 500;
		font-size: 12px;
		margin-left: 5px;
		color: var(--faint);
	}
	nav a:hover {
		color: var(--ink);
	}
	nav a[aria-current='page'] {
		color: var(--ink);
	}
	nav a[aria-current='page']::after {
		content: '';
		position: absolute;
		left: 0;
		right: 0;
		bottom: -13px;
		height: 5px;
		background: var(--red);
	}
	.known {
		margin-left: auto;
		font-family: var(--latin);
		font-size: 13px;
		color: var(--muted);
	}
	@media (max-width: 640px) {
		header {
			gap: 18px;
		}
		nav {
			gap: 14px;
		}
		nav a {
			font-size: 15px;
		}
		nav a small,
		.known {
			display: none;
		}
	}
</style>
