<script lang="ts">
	import { fit } from '../zh';
	import type { LibraryEntry } from '../server/texts/library';

	/** A text on the shelf: a slim lesson booklet. */
	let { t }: { t: LibraryEntry } = $props();
	const f = $derived(fit(t.coverage));
</script>

<a class="booklet" href="/read/{t.id}" class:read={t.read}>
	<h3>{#if t.chapter}<small class="ch">第{t.chapter}章</small>{/if}{t.title}</h3>
	<p class="meta num">
		<span>{t.length} 字 · {t.newWords} new</span>
		<span class="fit" class:hard={f.hard} title={f.en}>{f.zh}</span>
	</p>
</a>

<style>
	.booklet {
		flex: none;
		width: 150px;
		height: 150px;
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		padding: 12px;
		border: 1.5px solid var(--red);
		background: var(--slip);
		color: var(--ink);
		text-decoration: none;
		scroll-snap-align: start;
		transition: transform 0.2s var(--ease), box-shadow 0.2s var(--ease);
	}
	.booklet:hover {
		transform: translateY(-3px);
		box-shadow: 0 8px 16px -10px #2a262255;
	}
	.ch {
		display: block;
		font-size: 12px;
		font-weight: 400;
		color: var(--muted);
	}
	.read {
		opacity: 0.6;
	}
	h3 {
		font-weight: 900;
		font-size: 19px;
		line-height: 1.35;
		overflow: hidden;
		display: -webkit-box;
		-webkit-line-clamp: 3;
		line-clamp: 3;
		-webkit-box-orient: vertical;
	}
	.meta {
		display: flex;
		justify-content: space-between;
		align-items: end;
		gap: 6px;
		font-family: var(--latin);
		font-size: 12px;
		color: var(--muted);
		line-height: 1.3;
	}
	.fit {
		flex: none;
		font-family: var(--serif);
		font-weight: 900;
		font-size: 12px;
		color: var(--red);
		border: 1px solid var(--red);
		padding: 1px 5px;
	}
	.fit.hard {
		background: var(--red);
		color: var(--paper);
	}
</style>
