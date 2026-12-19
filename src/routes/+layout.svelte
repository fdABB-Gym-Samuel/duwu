<script lang="ts">
	import '@fontsource/noto-serif-sc/400.css';
	import '@fontsource/noto-serif-sc/600.css';
	import '@fontsource/noto-serif-sc/900.css';
	import '@fontsource/noto-sans-sc/400.css';
	import '@fontsource/noto-sans-sc/500.css';
	import '@fontsource/noto-sans-sc/700.css';
	import '@fontsource/inter-tight/400.css';
	// Downloaded only by readers who choose it.
	import '@fontsource/lxgw-wenkai/500.css';
	import '@fontsource/inter-tight/500.css';
	import '@fontsource/inter-tight/600.css';
	import '../app.css';

	let { children } = $props();
</script>

<svelte:head>
	<title>读物 duwu</title>
	<meta name="description" content="Chinese texts written for the words you know, with a few new ones each time." />
	<meta name="theme-color" content="#f4ecdb" />
</svelte:head>

{@render children()}
