import type { App } from './app';
import { checkGenerated } from './text/sections';
import { saveText, vocabulary } from './texts/store';
import { setTags } from './texts/library';
import { acceptWord, segment } from './text/segment';
// Texts written by Haiku, Sonnet, Opus and Fable in the model evaluation (scripts/eval).
import EVALUATED from './starter-texts.json';

/**
 * A new library's first texts, so it isn't empty: two written by hand and the
 * ones the models wrote in the evaluation. Added once (deleting them later
 * sticks); a host can turn this off (DUWU_STARTER_TEXTS=0). Haiku's texts are
 * left out, except on the dev server, where they show the unreviewed shelf.
 */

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

export function seedStarterTexts(app: App, opts: { withUnreviewed?: boolean } = {}): number {
	const { db } = app;
	if (db.prepare("SELECT 1 FROM app_meta WHERE key = 'starter_texts'").get()) return 0;
	const now = Date.now();
	const all = [...SAMPLES.map((s) => ({ ...s, model: 'sample', declared_words: [] as string[] })), ...EVALUATED];
	let n = 0;
	db.exec('BEGIN');
	try {
		for (const s of all) {
			const reviewed = !s.model.startsWith('haiku');
			if (!reviewed && !opts.withUnreviewed) continue;
			for (const w of s.declared_words) if (app.dict.has(w)) acceptWord(w);
			const checked = checkGenerated({ sections: s.sections, translations: s.translations });
			const seg = segment(checked.marked);
			const id = saveText(
				db,
				{ title: s.title, plain: checked.plain, sections: checked.sections, translations: checked.translations, language: 'en', tokens: seg.tokens, model: s.model, genre: s.genre },
				vocabulary(seg.tokens, app.dict, app.hsk),
				now,
				false
			);
			db.prepare("UPDATE texts SET status = 'public', reviewed = ?, shared_at = ? WHERE id = ?").run(reviewed ? 1 : 0, now, id);
			setTags(db, id, s.genre, s.topics, {});
			n++;
		}
		db.prepare("INSERT INTO app_meta (key, value) VALUES ('starter_texts', ?)").run(String(now));
		db.exec('COMMIT');
	} catch (e) {
		db.exec('ROLLBACK');
		throw e;
	}
	return n;
}
