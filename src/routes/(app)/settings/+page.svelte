<script lang="ts">
	import AnkiSettings from '../../../lib/components/settings/AnkiSettings.svelte';
	import ModelSettings from '../../../lib/components/settings/ModelSettings.svelte';
	import ReadingSettings from '../../../lib/components/settings/ReadingSettings.svelte';
	import AccountSettings from '../../../lib/components/settings/AccountSettings.svelte';
	import AdminPanel from '../../../lib/components/settings/AdminPanel.svelte';

	let { data } = $props();
</script>

<svelte:head><title>设置 Settings · 读物</title></svelte:head>

<div class="sections">
	<AnkiSettings sources={data.sources} lists={data.lists} origin={data.origin} />
	<ModelSettings origin={data.origin} />
	<div id="reading"></div>
	<ReadingSettings language={data.user.language} settings={data.user.settings} />
	<AccountSettings name={data.user.name} email={data.user.email} passkeys={data.passkeys} codesLeft={data.codesLeft} />
	{#if data.admin}<AdminPanel admin={data.admin} origin={data.origin} />{/if}
</div>

<style>
	.sections {
		display: grid;
		/* Never wider than the screen, whatever is inside. */
		grid-template-columns: minmax(0, 1fr);
		gap: 48px;
	}
</style>
