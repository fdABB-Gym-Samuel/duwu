import { stripNameMarks } from './segment';

/**
 * A generated text arrives as sections (units of meaning chosen by the model)
 * with one translation each. Names are marked inline as 【小林】.
 */
export interface Generated {
	sections: string[];
	translations: string[];
}

export interface CheckedText {
	/** The full text, marks removed: the sections joined. */
	plain: string;
	/** The full text with name marks kept, for the splitter. */
	marked: string;
	/** Each section's span in the plain text. */
	sections: { start: number; end: number }[];
	translations: string[];
	/** Problems that make the text unusable. */
	errors: string[];
	/** Things worth a look that don't reject the text. */
	warnings: string[];
}

/** A section longer than this (characters, marks removed) is flagged. */
export const LONG_SECTION = 120;

/** Checks the model's sections and translations fit together; joins them into one text. */
export function checkGenerated(g: Generated): CheckedText {
	const errors: string[] = [];
	const warnings: string[] = [];
	if (g.sections.length === 0) errors.push('no sections');
	if (g.translations.length !== g.sections.length)
		errors.push(`${g.sections.length} sections but ${g.translations.length} translations`);

	const spans: CheckedText['sections'] = [];
	let plain = '';
	g.sections.forEach((section, i) => {
		const s = stripNameMarks(section);
		for (const e of s.errors) errors.push(`section ${i + 1}: ${e}`);
		if (s.plain.trim() === '') errors.push(`section ${i + 1} is empty`);
		if (s.plain.length > LONG_SECTION) warnings.push(`section ${i + 1} is ${s.plain.length} characters long`);
		spans.push({ start: plain.length, end: plain.length + s.plain.length });
		plain += s.plain;
	});
	g.translations.forEach((t, i) => {
		if (t.trim() === '') errors.push(`translation ${i + 1} is empty`);
	});

	return { plain, marked: g.sections.join(''), sections: spans, translations: g.translations, errors, warnings };
}

/** True when the model's text, marks removed, is exactly the given text. */
export function sameText(marked: string, expected: string): boolean {
	return stripNameMarks(marked).plain === expected;
}
