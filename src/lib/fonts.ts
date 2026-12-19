/** The reader's choice of Chinese font and text size (Settings → Reading). */

export const ZH_FONTS = {
	serif: { name: '宋体 Song (serif)', css: "'Noto Serif SC', 'Songti SC', serif" },
	sans: { name: '黑体 Hei (sans-serif)', css: "'Noto Sans SC', 'PingFang SC', 'Microsoft YaHei', sans-serif" },
	kai: { name: '楷体 Kai (brush)', css: "'LXGW WenKai', 'Kaiti SC', 'STKaiti', 'KaiTi', serif" },
	system: { name: 'Your system’s font', css: "'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', 'Source Han Sans SC', system-ui, sans-serif" }
} as const;

export type ZhFont = keyof typeof ZH_FONTS;

/** Size of the text being read, in pixels. */
export const READ_SIZES = { small: 19, medium: 22, large: 26, huge: 30 } as const;

export type ReadSize = keyof typeof READ_SIZES;

export function fontStyle(settings: Record<string, unknown>): string {
	const font = ZH_FONTS[settings.zhFont as ZhFont] ?? ZH_FONTS.serif;
	const size = READ_SIZES[settings.readSize as ReadSize] ?? READ_SIZES.medium;
	return `--serif: ${font.css}; --read-size: ${size}px;`;
}
