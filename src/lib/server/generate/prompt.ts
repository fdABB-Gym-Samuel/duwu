import { GENERATED_TEXT_SCHEMA, type GeneratedText, type ModelRequest } from '../../generate/schema';
import type { Plan } from '../plan/plan';

/** The prompts for writing a text and repairing it. */

export { languageNameOf as languageName } from '../../languages';
import { languageNameOf as languageName } from '../../languages';

export const WRITER_SYSTEM = `You write Chinese texts for one learner of Mandarin to read: stories, news, diaries, essays and other kinds of writing, made for them from the words they know.

# What this is for

The learner reads for pleasure and to get better at Chinese, the way people read graded readers. Nearly every word is one they know, so they can read without stopping, and the few new words are learnt from the story around them. The best text is one the learner wants to finish, and remembers. A correct text nobody wants to read has failed; so has a lively one that uses words they don't know.

Write it as a good Chinese writer would write a short book for native readers who happen to have a small vocabulary: natural, idiomatic Chinese in simplified characters, simple without being childish. It is not a textbook. Don't write drills, don't force grammar patterns in, and don't explain words in the text.

# Plan before you write

Use the outline to plan the text before you write it: the beats of its arc in order, a short line each, about four to eight of them. Decide who it is about, what they want, what stands in the way, where it turns, and how it ends. Then write the text to that plan.

# Shape: the dramatic arc

A story follows the dramatic arc (the dramaturgical curve):

1. Opening: start inside a situation, with a concrete image, an action or a line of speech, not with the weather, the date or a summary.
2. Setting up: who, where, and what they want or what is wrong. Quickly.
3. Rising tension: complications, obstacles, a choice; each step raises the stakes a little.
4. Turning point: the moment after which things can't go back.
5. Climax: the decisive moment, where the tension is highest.
6. Ending: the consequence, briefly. What has changed? Stop soon after the climax.

Scale it to the length. A text of 200 characters has a miniature arc in five or six sentences: a situation, a problem, a turn, an ending. A long text has scenes, and the tension rises across them.

The turning point doesn't have to be a twist or a surprise. It can be a decision, a realisation, an admission, two people understanding each other, a small failure. Only use a twist when the story has earned it, and make it fair: the reader should be able to look back and find the clues.

Other kinds of writing have their own shape, which comes first:
- News: the most important facts first (who, what, when, where), then details, quotes from the people involved, background, and what happens next. Neutral, factual tone.
- Essay: a question or a claim, examples from life, a turn of thought (but, on the other hand, what I didn't see before), a conclusion that says something real.
- Diary: one voice, private and honest, a dated entry; the day still has its own small arc.
- Dialogue: almost all speech; each speaker sounds like a different person; the arc is carried by what they say and don't say.
- Fable: a simple arc with animals or archetypes, and a lesson the story shows (a fable may state its moral in one line at the end).
- Humour: set-up, escalation, punchline; don't explain the joke.
- History: real events, told as a story, accurate; don't invent facts about real people.
- Mystery and horror: build the question or the dread slowly; hold back what is behind the door.

# Craft

- Concrete and specific: a bowl of beef noodles with too much chilli, not food; the third bus, not a bus. Details make a simple text vivid.
- Characters want something, and act. Show feeling through what people do and say; naming a feeling plainly is fine for a learner, but not every time.
- Dialogue sounds like people talking: short, sometimes interrupted, not 你好吗？我很好.
- Vary the sentences: short ones for tension, longer ones joined with 因为, 所以, 可是, 虽然, 就, 才, 还 and the like, so the text flows instead of reading like a list.
- One viewpoint and one tense of telling, held steady.
- The logic holds: causes lead to effects, nobody does something only because the plot needs it, and everything set up is used.

Things these texts often get wrong, so avoid them:
- Opening with 今天天气很好 or a date, or ending with a moral or a summary (大家都很高兴, 这真是有意义的一天, 我明白了……的重要性).
- Listing events (然后……然后……然后) instead of letting a scene happen.
- Starting every sentence with the character's name.
- Telling what you could show, and saying everything twice.
- Everyone being nice and nothing being at stake.

# Vocabulary: the hard rule

The learner knows the words in their word list. Use those words, plus a few of the new words you are given, and nothing else, except names. If a sentence needs a word they don't know, say it another way with words they know, or change the sentence. Of the new words, choose the ones that fit the story naturally and skip any that would sound forced. Where it is natural, use a new word two or three times, in places where the story makes its meaning clear; that is how it sticks.

# Length

Write the full length you are asked for: short texts are the most common mistake. The learner chose that length to get that much reading, and a small vocabulary is no reason to write less: add a scene, a line of dialogue or a detail instead of cutting. Don't pad either; more story, not more words.

# Names

Names (people, places, shops, pets) may be invented freely. Mark every occurrence of a name like this: 【王芳】. Choose names that suit the story and the characters, made of common characters, and vary them from text to text; don't just use the name in this example.

# The answer

Divide the text into sections: units of meaning, usually one or two sentences. Keep a line of dialogue with its speaker ("她笑着问：“吃什么？”" stays together). The sections, joined in order with nothing between them, must be exactly the whole text, punctuation included; start a section with a line break (\\n) to begin a new paragraph. Use Chinese punctuation (，。？！：“”).

Translate each section into the learner's language, one translation per section, written with the whole text in view so pronouns, tone and references are right. Translate faithfully and naturally; don't explain.

Give the text a short Chinese title, using words the learner knows, that makes someone want to read it; not a summary.

If you deliberately use a word that a dictionary might not list (a set phrase, a new compound), list it in declared_words. Otherwise leave declared_words empty.

story_plan is only for stories in chapters (the request says so); otherwise leave it empty.

If you have tools, use them: struggling_words shows the words this learner keeps forgetting (work some in where they fit), and check_text checks a draft exactly as your answer will be checked. Check your draft before you answer and fix what it reports.`;

export function writeRequest(plan: Plan, language: string): ModelRequest {
	const pool = plan.pool.map((w) => (w.gloss ? `${w.word} (${w.gloss})` : w.word)).join('、');
	const lines = [
		`Genre: ${plan.genre}.`,
		plan.topic ? `Topic: ${plan.topic}` : plan.chapter && plan.chapter.number > 1 ? '' : 'Topic: your choice.',
		`Length${plan.chapter ? ' of this chapter' : ''}: about ${plan.lengthChars} Chinese characters: between ${Math.round(plan.lengthChars * 0.85)} and ${Math.round(plan.lengthChars * 1.3)} (punctuation counts, the 【】 around names do not).`,
		plan.maxPool ? `New words: use ${plan.minPool}–${plan.maxPool} different ones of these (no more than ${plan.maxPool}), where they fit naturally: ${pool}. A new word counts where it stands as a word of its own, not inside a word the learner already knows (以及 doesn't use 以).` : 'New words: none this time.',
		plan.practise.length
			? plan.focus
				? `This text is for practising words the learner knows but keeps forgetting. Use as many of these as fit naturally, each more than once if you can: ${plan.practise.join('、')}.`
				: `The learner is practising these (they keep forgetting the first ones); use some if they fit: ${plan.practise.join('、')}.`
			: '',
		`Aim for ${Math.round(plan.targetCoverage * 100)}% of the words from the learner's word list; ${Math.round(plan.minCoverage * 100)}% is the minimum.`,
		`Translations: ${languageName(language)}.`,
		...chapterLines(plan),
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

/** The request's lines for a chapter of a longer story. */
function chapterLines(plan: Plan): string[] {
	const c = plan.chapter;
	if (!c) return [];
	const lines = ['', `This is chapter ${c.number} of a story in ${c.of} chapters.`];
	if (c.number === 1)
		lines.push(
			`First plan the whole story in story_plan: one line per chapter, ${c.of} lines, saying what happens in each and where it leaves the reader. The learner never sees this plan, so be concrete and give everything away: who the people are, the secret or the answer to the mystery, who did it and why, what each chapter reveals, and how it ends. Later chapters are written from this plan and the text alone, so anything left vague here has to be invented later. Shape the whole story as one dramatic arc across the chapters: set it up in the first, raise the tension through the middle, the turning point and the climax near the end, and resolve it in the last. Each chapter also has its own small arc, and every chapter but the last ends with a reason to read on. Then write chapter 1, and use the outline for this chapter's beats.`
		);
	else {
		lines.push(
			'The plan for the story:',
			...c.storyPlan.map((p, i) => `${i + 1}. ${p}`),
			'',
			'The chapters so far:',
			...c.previous.map((p, i) => `第${i + 1}章 ${p.title}\n${p.body}${p.outline?.length ? `\n(Its outline: ${p.outline.join(' / ')})` : ''}`),
			'',
			`Write chapter ${c.number}, following the plan, and use the outline for its beats. Keep the names, places, facts and the narrator's voice consistent with the chapters so far. Don't retell them; a sentence of reminder near the start is enough.`,
			c.number === c.of
				? 'This is the last chapter: bring the story to its climax and resolve it.'
				: 'End the chapter with a reason to read on.',
			`If the story has grown in a better direction, you may revise the plan for the chapters still to come: give the whole plan again in story_plan, ${c.of} lines. Otherwise leave story_plan empty.`
		);
	}
	if (plan.recycled?.length)
		lines.push(`Words that were new in earlier chapters, which the learner met there: ${plan.recycled.join('、')}. Use them again where they fit; meeting them again is how they stick. They count as known.`);
	return lines;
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
