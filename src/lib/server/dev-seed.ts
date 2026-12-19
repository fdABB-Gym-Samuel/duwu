import type { App } from './app';
import { createSession } from './auth';
import { markKnown } from './learner/knowledge';
import { listWords } from './lists';
import { checkGenerated } from './text/sections';
import { saveText, vocabulary } from './texts/store';
import { setTags } from './texts/library';
import { acceptWord, segment } from './text/segment';
// Texts written by Haiku, Sonnet, Opus and Fable in the model evaluation (scripts/eval).
import EVALUATED from './dev-samples.json';

/**
 * Dev only: a signed-in admin who knows HSK 3.0 levels 1–4 and keeps forgetting a few words, and some sample texts, so
 * every page can be seen without a passkey or a model. Never in builds.
 */

export const DEV_SESSION = 'dev-session-token';

const SAMPLES = [
	{
		title: '雨天的面馆',
		genre: 'slice of life',
		topics: ['food', 'weather'],
		sections: [
			'下雨了。',
			'【小林】没有带伞，就跑进了路边的一家小面馆。',
			'面馆不大，只有五张桌子，可是很暖和。',
			'老板是一个五十多岁的女人，她笑着问：“吃什么？”',
			'【小林】看了看墙上的菜单，说：“一碗牛肉面，少放辣椒。”',
			'等面的时候，他听见窗外的雨声越来越大。',
			'旁边的老人一边喝茶，一边看报纸，好像一点也不着急。',
			'\n面来了，汤很热，牛肉也很多。',
			'【小林】突然觉得，今天没带伞，也不是一件坏事。'
		],
		translations: [
			'It started to rain.',
			'Xiao Lin hadn’t brought an umbrella, so he ran into a small noodle shop by the road.',
			'The shop wasn’t big, just five tables, but it was warm.',
			'The owner was a woman in her fifties. Smiling, she asked: “What will you have?”',
			'Xiao Lin glanced at the menu on the wall: “A bowl of beef noodles, easy on the chili.”',
			'While he waited for his noodles, he heard the rain outside getting louder and louder.',
			'Beside him an old man drank tea and read the paper, in no hurry at all.',
			'The noodles came; the soup was hot, with plenty of beef.',
			'Xiao Lin suddenly felt that forgetting his umbrella today wasn’t such a bad thing after all.'
		]
	},
	{
		title: '地铁上的猫',
		genre: 'humour',
		topics: ['city', 'animals'],
		sections: [
			'早上八点，地铁里人很多。',
			'大家都在看手机，没有人说话。',
			'突然，一只白色的小猫从一个包里跳了出来。',
			'它走到车门旁边，坐下来，看着窗外。',
			'一个小女孩笑了，她的妈妈也笑了。',
			'\n很快，整个车厢的人都在看这只猫。',
			'猫的主人是一个年轻的男人，他红着脸说：“对不起，它想去上班。”',
			'大家都笑了。',
			'那天早上，地铁里第一次有了笑声。'
		],
		translations: [
			'Eight in the morning, and the subway was crowded.',
			'Everyone was looking at their phones; nobody spoke.',
			'Suddenly a little white cat jumped out of someone’s bag.',
			'It walked to the door, sat down and looked out of the window.',
			'A little girl laughed, and so did her mother.',
			'Soon the whole carriage was watching the cat.',
			'Its owner, a young man, said with a red face: “Sorry, it wanted to go to work.”',
			'Everyone laughed.',
			'That morning, for the first time, there was laughter on the subway.'
		]
	}
];

export function devSeed(app: App): void {
	const { db } = app;
	if (db.prepare("SELECT 1 FROM users WHERE id = 'dev'").get()) return;
	db.prepare("INSERT INTO users (id, name, created_at, is_admin) VALUES ('dev', 'Dev', 0, 1)").run();
	db.prepare("INSERT INTO users (id, name, created_at) VALUES ('writer', 'Writer', 0)").run();
	for (const list of ['hsk3-1', 'hsk3-2', 'hsk3-3', 'hsk3-4']) {
		const words = listWords(db, 'dev', list)!.map((w) => w.word);
		markKnown(db, 'dev', words, 0);
		markKnown(db, 'writer', words, 0);
	}
	// A few words the dev user keeps failing in "Anki" (for the struggling-words tools).
	const now = Date.now();
	const fail = db.prepare(
		"INSERT INTO word_states (user_id, source_id, word, level, interval_days, lapses, recent_fails, updated_at) VALUES ('dev', 'dev-anki', ?, 'known', 3, ?, ?, ?)"
	);
	for (const [w, n] of [['着急', 4], ['辣椒', 3], ['危险', 3], ['醒', 2], ['矛盾', 2], ['危机', 2]] as const) fail.run(w, n, n, now);
	const all = [...SAMPLES.map((s) => ({ ...s, model: 'sample', declared_words: [] as string[] })), ...EVALUATED];
	for (const s of all) {
		for (const w of s.declared_words) if (app.dict.has(w)) acceptWord(w);
		const checked = checkGenerated({ sections: s.sections, translations: s.translations });
		const seg = segment(checked.marked);
		const id = saveText(
			db,
			{ title: s.title, plain: checked.plain, sections: checked.sections, translations: checked.translations, language: 'en', tokens: seg.tokens, model: s.model, genre: s.genre },
			vocabulary(seg.tokens, app.dict, app.hsk)
		);
		const out = { textId: id };
		// Haiku's texts go on the unreviewed shelf (a review would catch their slips), the rest are reviewed.
		const reviewed = s.model.startsWith('haiku') ? 0 : 1;
		db.prepare("UPDATE texts SET status = 'public', reviewed = ?, shared_at = ? WHERE id = ?").run(reviewed, now, out.textId);
		setTags(db, out.textId, s.genre, s.topics, {});
	}
}

function createDevSession(app: App) {
	const token = createSession(app.db, 'dev');
	// Remember it so /dev/login can hand it out.
	devToken = token;
}

export let devToken: string | null = null;

export function ensureDevSession(app: App): string {
	if (!devToken) createDevSession(app);
	return devToken!;
}
