/** Chinese numerals for lesson numbers: 7 → 七, 13 → 十三, 120 → 一百二十. */
const D = '零一二三四五六七八九';

export function zhNumber(n: number): string {
	if (n < 10) return D[n];
	if (n < 20) return '十' + (n % 10 ? D[n % 10] : '');
	if (n < 100) return D[Math.floor(n / 10)] + '十' + (n % 10 ? D[n % 10] : '');
	if (n < 1000) {
		const rest = n % 100;
		return D[Math.floor(n / 100)] + '百' + (rest === 0 ? '' : rest < 10 ? '零' + D[rest] : rest < 20 ? '一' + zhNumber(rest) : zhNumber(rest));
	}
	return String(n);
}

export const lessonName = (n: number) => `第${zhNumber(n)}课`;

export const GENRE_ZH: Record<string, string> = {
	'slice of life': '生活',
	mystery: '悬疑',
	romance: '爱情',
	adventure: '冒险',
	fantasy: '奇幻',
	'science fiction': '科幻',
	humour: '幽默',
	history: '历史',
	fable: '寓言',
	horror: '恐怖',
	diary: '日记',
	dialogue: '对话',
	news: '新闻',
	essay: '散文'
};

/** How a text fits the reader, in words rather than numbers. */
export function fit(coverage: number): { zh: string; en: string; hard: boolean } {
	if (coverage >= 0.985) return { zh: '轻松', en: 'easy', hard: false };
	if (coverage >= 0.94) return { zh: '合适', en: 'just right', hard: false };
	return { zh: '有点难', en: 'a stretch', hard: true };
}
