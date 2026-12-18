/** Reading aloud with the browser's own Mandarin voice (no server, no cost). */

let voice: SpeechSynthesisVoice | null | undefined;

function pickVoice(): SpeechSynthesisVoice | null {
	if (voice !== undefined) return voice;
	const voices = speechSynthesis.getVoices();
	if (!voices.length) return null;
	voice =
		voices.find((v) => v.lang === 'zh-CN' && /natural|online|neural/i.test(v.name)) ??
		voices.find((v) => v.lang === 'zh-CN') ??
		voices.find((v) => v.lang.startsWith('zh')) ??
		null;
	return voice;
}

export function canSpeak(): boolean {
	return typeof speechSynthesis !== 'undefined';
}

export function speak(text: string, opts: { rate?: number; onend?: () => void } = {}): void {
	if (!canSpeak()) return;
	speechSynthesis.cancel();
	const u = new SpeechSynthesisUtterance(text);
	u.lang = 'zh-CN';
	const v = pickVoice();
	if (v) u.voice = v;
	u.rate = opts.rate ?? 0.9;
	if (opts.onend) u.onend = opts.onend;
	speechSynthesis.speak(u);
}

export function stopSpeaking(): void {
	if (canSpeak()) speechSynthesis.cancel();
}
