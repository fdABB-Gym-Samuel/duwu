<script lang="ts">
	import Frame from '../../lib/components/Frame.svelte';
	import Nav from '../../lib/components/Nav.svelte';
	import { page } from '$app/state';
	import { fontStyle } from '../../lib/fonts';

	let { data, children } = $props();
	// The reader has its own head.
	const reading = $derived(page.url.pathname.startsWith('/read/'));
</script>

<div class="fonts" style={fontStyle(data.user.settings)}>
	<Frame>
		{#if !reading}<Nav known={data.known} />{/if}
		{@render children()}
	</Frame>
</div>

<style>
	.fonts {
		display: contents;
	}
</style>
