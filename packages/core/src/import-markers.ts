/**
 * 导入项目符号单源（#132）：三个解析器与启发式共用。
 * 只认行首符号/编号；原文符号保留在 ImportBlock.marker/rawText，展示层可用。
 */
const SYMBOL = '[•●○◦▪▫■□◆◇‣⁃*+\\-–—·]';
const NUMBER = '(?:\\(?\\d{1,2}[.)、]|\\(\\d{1,2}\\))';
const IMPORT_MARKER_RE = new RegExp(`^(${SYMBOL}|${NUMBER})(?![0-9])\\s*`);

export interface ImportMarkerSplit {
  text: string;
  marker?: string;
}

/** 拆出行首 marker；text 已去掉 marker 与首尾空白 */
export function splitImportMarker(text: string): ImportMarkerSplit {
  const raw = text.trim();
  const match = raw.match(IMPORT_MARKER_RE);
  if (!match) return { text: raw };
  return { marker: match[1], text: raw.slice(match[0].length).trim() };
}

export function hasImportMarker(text: string): boolean {
  return IMPORT_MARKER_RE.test(text.trim());
}
