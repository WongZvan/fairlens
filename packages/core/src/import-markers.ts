/**
 * 导入列表单源（#133，用户 2026-12-01 修订）：只有 Markdown 列表算要点。
 *
 * 行首 `* ` / `- ` / `+ ` / `1. `（符号后必须有空白）→ 要点；
 * 原文件的 `• ● ◆` 等排版符号不算要点，保留在正文/rawText，避免导入后整篇被自动拆成要点。
 */
const MARKDOWN_MARKER_RE = /^(?:[*+-]|\d{1,2}[.)])\s+/;

export interface ImportMarkerSplit {
  text: string;
  marker?: string;
}

/** 拆出行首 Markdown marker；text 去掉 marker 与首尾空白 */
export function splitMarkdownMarker(text: string): ImportMarkerSplit {
  const raw = text.trim();
  const match = raw.match(MARKDOWN_MARKER_RE);
  if (!match) return { text: raw };
  return { marker: match[0].trim(), text: raw.slice(match[0].length).trim() };
}

export function isMarkdownListLine(text: string): boolean {
  return MARKDOWN_MARKER_RE.test(text.trim());
}
