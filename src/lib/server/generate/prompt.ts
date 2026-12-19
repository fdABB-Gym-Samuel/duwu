import { GENERATED_TEXT_SCHEMA, type GeneratedText, type ModelRequest } from '../../generate/schema';
import type { Plan } from '../plan/plan';

/** The prompts for writing a text and repairing it. */

export { languageNameOf as languageName } from '../../languages';
import { languageNameOf as languageName } from '../../languages';

export const WRITER_SYSTEM = `You write short Chinese texts for one learner of Mandarin to read.

Write the way a Chinese writer naturally would for this kind of text: natural, idiomatic, simplified characters. Do not write textbook drills, and do not force grammar patterns in; let the story decide the language.

Make it worth reading. Give it a concrete situation and specific details: what people see, say, eat and do, and where they are. Let someone want something, and let something change or surprise by the end. Follow the genre: a mystery plants clues and pays them off; a news report puts who, what, when and where first, then quotes and background; a story uses dialogue and scenes rather than summary.

Write the full length asked for. Short texts are the most common mistake. The learner chose that length to get that much reading, and a small vocabulary is no reason to write less: add a scene, a line of dialogue or a detail instead of cutting.

Vocabulary is the hard rule. The learner knows the words in their word list. Use those words, plus a few of the new words you are given, and nothing else, except names. If a sentence needs a word they don't know, say it differently with words they do know. Of the new words, use the ones that fit the story naturally and skip any that would sound forced.

Names (people, places, shops, pets) may be invented freely. Mark every occurrence of a name like this: 【小林】. Use plain names made of common characters.

Divide the text into sections: units of meaning, usually one or two sentences. Keep a line of dialogue with its speaker ("她笑着问：“吃什么？”" stays together). The sections, joined in order with nothing between them, must be exactly the whole text, punctuation included; start a section with a line break (\n) to begin a new paragraph.

Translate each section into the learner's language, one translation per section, written with the whole text in view so pronouns, tone and references are right.

Give the text a short Chinese title using words the learner knows.

If you deliberately use a word that a dictionary might not list (a set phrase, a new compound), list it in declared_words. Otherwise leave declared_words empty.

If you have tools, use them: struggling_words shows the words this learner keeps forgetting (work some in where they fit), and check_text checks a draft exactly as your answer will be checked. Check your draft before you answer and fix what it reports.`;

export function writeRequest(plan: Plan, language: string): ModelRequest {
	const pool = plan.pool.map((w) => (w.gloss ? `${w.word} (${w.gloss})` : w.word)).join('、');
	const lines = [
		`Genre: ${plan.genre}.`,
		plan.topic ? `Topic: ${plan.topic}` : 'Topic: your choice.',
		`Length: about ${plan.lengthChars} Chinese characters, at least ${Math.round(plan.lengthChars * 0.85)} (punctuation counts, the 【】 around names do not).`,
		`New words: use about ${plan.minPool}–${plan.maxPool} of these, where they fit naturally: ${pool || '(none)'}.`,
		plan.practise.length
			? plan.focus
				? `This text is for practising words the learner knows but keeps forgetting. Use as many of these as fit naturally, each more than once if you can: ${plan.practise.join('、')}.`
				: `The learner is practising these (they keep forgetting the first ones); use some if they fit: ${plan.practise.join('、')}.`
			: '',
		`Aim for ${Math.round(plan.targetCoverage * 100)}% of the words from the learner's word list; ${Math.round(plan.minCoverage * 100)}% is the minimum.`,
		`Translations: ${languageName(language)}.`,
		'',
		`The learner's word list (${plan.allowed.length} words):`,
		plan.allowed.join('、')
	];
	return {
		system: WRITER_SYSTEM,
		messages: [{ role: 'user', content: lines.filter((l) => l !== '').join('\n') }],
		schema: GENERATED_TEXT_SCHEMA,
		schemaName: 'chinese_text',
		maxTokens: 16000
	};
}

export interface Problems {
	/** Unknown words outside the pool, with the sections they appear in (1-based). */
	unknown: { word: string; sections: number[] }[];
	poolUsed: number;
	/** The new words counted as used. */
	poolWords?: string[];
	minPool: number;
	maxPool: number;
	coveragePercent: number;
	minCoveragePercent: number;
	structure: string[];
	lengthChars: number;
	wantedChars: number;
}

/** A follow-up asking the model to fix exactly what failed, and answer in full again. */
export function repairRequest(original: ModelRequest, previous: GeneratedText, p: Problems): ModelRequest {
	const issues: string[] = [];
	for (const s of p.structure) issues.push(`- ${s}`);
	if (p.unknown.length)
		issues.push(
			`- Coverage is ${p.coveragePercent}%, it must be at least ${p.minCoveragePercent}%. These words are not in the learner's list and are not new words you were given. Rewrite the sections they are in without them:\n` +
				p.unknown.map((u) => `  ${u.word} (section ${u.sections.join(', ')})`).join('\n')
		);
	if (p.poolUsed < p.minPool) issues.push(
			`- Only ${p.poolUsed} of the new words are used${p.poolWords?.length ? ` (counted: ${p.poolWords.join('、')})` : ''}; use at least ${p.minPool}. A new word counts only where it stands as a word of its own, not inside a longer word.`
		);
	if (p.poolUsed > p.maxPool) issues.push(`- ${p.poolUsed} of the new words are used; use at most ${p.maxPool}.`);
	if (p.lengthChars < p.wantedChars * 0.6 || p.lengthChars > p.wantedChars * 1.5)
		issues.push(`- The text is ${p.lengthChars} characters; aim for about ${p.wantedChars}.`);
	return {
		...original,
		messages: [
			...original.messages,
			{ role: 'assistant', content: JSON.stringify(previous) },
			{
				role: 'user',
				content: `Almost there. Fix these, keep everything else as it is, and give the complete answer again:\n${issues.join('\n')}`
			}
		]
	};
}
