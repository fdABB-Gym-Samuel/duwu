<script lang="ts">
	import type { Snippet } from 'svelte';

	/** The book's page: paper inside a double cinnabar rule. */
	let { children, wide = false }: { children: Snippet; wide?: boolean } = $props();
</script>

<main class="page" class:wide>
	{@render children()}
</main>

<style>
	.page {
		width: min(100% - 48px, 1040px);
		margin: 24px auto;
		min-height: calc(100dvh - 48px);
		background: var(--paper);
		border: 2px solid var(--red);
		outline: 1px solid var(--red);
		outline-offset: -8px;
		padding: 34px 48px 56px;
	}
	.page.wide {
		width: min(100% - 48px, 1240px);
	}
	@media (max-width: 640px) {
		.page,
		.page.wide {
			width: 100%;
			margin: 0;
			min-height: 100dvh;
			border: none;
			outline: none;
			padding: 20px 20px 72px;
		}
	}
</style>
