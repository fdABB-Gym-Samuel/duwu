<script lang="ts" module>
	export interface Turn {
		q: string;
		a: string;
	}
</script>

<script lang="ts">
	import { Sparkles, SendHorizontal } from '@lucide/svelte';
	import { message } from '../../client/api';
	import { callerForRole } from '../../client/models';
	import { languageNameOf } from '../../languages';

	/**
	 * A short conversation with the reader's explanations model about one
	 * sentence (and a word in it): the first answer explains, then the reader
	 * can ask whatever they wonder about, e.g. why 了 makes 下雨了 "it started
	 * to rain". Nothing is stored; it ends when the slip closes.
	 */
	let {
		sentence,
		translation,
		body,
		language,
		word = null,
		name = false,
		thread = $bindable([]),
		onexplained
	}: {
		name?: boolean;
		/** The conversation so far (the reader page keeps it while the text is open). */
		thread?: Turn[];
		sentence: string;
		translation: string;
		/** The whole text, so answers can use what comes before and after. */
		body: string;
		language: string;
		word?: string | null;
		onexplained?: () => void;
	} = $props();

	let question = $state('');
	let busy = $state(false);
	let error = $state('');
	let input = $state<HTMLTextAreaElement>();

	const firstQuestion = $derived(
		name && word
			? `${word} is a name in this text. How is it read, and does it mean anything (what kind of name is it, is 小 or 老 a nickname, and so on)?`
			: word ? `What does ${word} mean here, and why is it used in this sentence?` : 'Explain this sentence: how it is built, and anything a learner might find tricky in it.'
	);

	const system = $derived(
		`You are a patient Chinese tutor helping one learner read a text. Answer in ${languageNameOf(language)}.\n\n` +
			'Be concrete and brief: a few sentences, unless they ask for more. Use the sentence itself, and when it helps, compare it with small variations (下雨了 vs 下雨 vs 下了雨) and say how the meaning or feel changes. ' +
			'Give pinyin for Chinese words the learner may not know. If a question is about something else in the text, answer it too. If you are not sure, say so.'
	);

	function context(): string {
		return [
			'The text:',
			body,
			'',
			`The sentence: ${sentence.replace(/\n/g, '')}`,
			`Its translation: ${translation}`,
			word ? `The word they tapped: ${word}` : ''
		]
			.filter((l) => l !== '')
			.join('\n');
	}

	async function ask(q: string) {
		q = q.trim();
		if (!q || busy) return;
		busy = true;
		error = '';
		try {
			const { caller } = callerForRole('explainer');
			const messages: { role: 'user' | 'assistant'; content: string }[] = [];
			thread.forEach((t, i) => {
				messages.push({ role: 'user', content: i === 0 ? `${context()}\n\n${t.q}` : t.q }, { role: 'assistant', content: t.a });
			});
			messages.push({ role: 'user', content: thread.length ? q : `${context()}\n\n${q}` });
			const a = await caller({ system, messages, maxTokens: 1500 });
			thread = [...thread, { q, a: a.text.trim() }];
			question = '';
			if (thread.length === 1) onexplained?.();
		} catch (e) {
			error = message(e);
		} finally {
			busy = false;
			input?.focus();
		}
	}

	function onkey(e: KeyboardEvent) {
		if (e.key === 'Enter' && !e.shiftKey) {
			e.preventDefault();
			ask(question);
		}
	}
</script>

<div class="ask">
	{#each thread as t, i (i)}
		{#if i > 0}<p class="q">{t.q}</p>{/if}
		<p class="a">{t.a}</p>
	{/each}
	{#if busy}<p class="muted" role="status">{thread.length ? 'Thinking…' : 'Explaining…'}</p>{/if}

	{#if thread.length === 0 && !busy}
		<button class="btn primary" onclick={() => ask(firstQuestion)}
			><Sparkles size={16} strokeWidth={1.75} /> {name ? 'Explain this name' : word ? 'Explain in this sentence' : 'Explain this sentence'}</button
		>
	{/if}

	<form
		class="box"
		onsubmit={(e) => {
			e.preventDefault();
			ask(question);
		}}
	>
		<textarea
			bind:this={input}
			bind:value={question}
			onkeydown={onkey}
			rows="2"
			maxlength="1000"
			placeholder={thread.length ? 'Ask a follow-up…' : 'Or ask your own question, e.g. why 了 here?'}
			aria-label="Ask about this sentence"
			disabled={busy}
		></textarea>
		<button class="send" type="submit" disabled={busy || !question.trim()} aria-label="Ask"><SendHorizontal size={16} /></button>
	</form>
	{#if error}<p class="error" role="alert">{error}</p>{/if}
</div>

<style>
	.ask {
		display: grid;
		gap: 8px;
		margin-top: 12px;
	}
	.a {
		font-size: 14.5px;
		line-height: 1.65;
		white-space: pre-line;
		padding-top: 8px;
		border-top: 1px solid var(--red-line);
	}
	.q {
		font-size: 14px;
		font-weight: 500;
		color: var(--red);
		margin-top: 4px;
	}
	.q::before {
		content: '问 ';
		font-family: var(--serif);
	}
	.muted {
		color: var(--muted);
		font-size: 14px;
	}
	.ask > .btn {
		justify-content: flex-start;
		font-size: 14px;
	}
	.box {
		display: flex;
		align-items: flex-end;
		gap: 6px;
		border: 1.5px solid var(--red-soft);
		background: var(--paper);
		padding: 6px 6px 6px 10px;
	}
	.box:focus-within {
		border-color: var(--red);
	}
	textarea {
		flex: 1;
		min-width: 0;
		border: none;
		background: transparent;
		resize: vertical;
		font: inherit;
		font-size: 14px;
		line-height: 1.5;
		color: var(--ink);
		outline: none;
	}
	.send {
		flex: none;
		display: grid;
		place-items: center;
		width: 32px;
		height: 32px;
		border: none;
		background: var(--red);
		color: var(--paper);
		cursor: pointer;
	}
	.send:disabled {
		opacity: 0.4;
		cursor: default;
	}
	.error {
		color: var(--red);
		font-size: 14px;
	}
</style>
