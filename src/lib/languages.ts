/** Languages translations and explanations can be written in. */
export const LANGUAGE_NAMES: Record<string, string> = { en: 'English', sv: 'Swedish', de: 'German', fr: 'French', es: 'Spanish' };

export const languageNameOf = (code: string) => LANGUAGE_NAMES[code] ?? code;
