/**
 * PDF 文本层解析（m1.7 / #132）：pdfjs `getTextContent`，逐页报告有无文本。
 * 保留行号/字号/x/y/行距与原符号，供结构器合并段落、识别标题/条目头；
 * 扫描件/图片页没有文本层 → noTextPages；分栏/表格只提示，不还原版式。
 */
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { ImportBlock, ImportIssue, ImportParseResult } from '@fairlens/core';
import { splitMarkdownMarker } from '@fairlens/core';

GlobalWorkerOptions.workerSrc = workerUrl;

const CJK = /[\u3400-\u9fff\uf900-\ufaff]/;
const MONTH = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\\.?';
const EN_DATE = `(?:${MONTH}\\s+)?(?:19|20)\\d{2}(?:\\s+${MONTH})?`;
const EN_RANGE = `${EN_DATE}\\s*(?:[–—\\-~]|to)\\s*(?:${EN_DATE}|Present|Current|Now)`;
const DATE_ONLY = new RegExp(
  `^(?:(?:19|20)\\d{2}(?:[./年-]\\d{1,2}月?)?(?:\\s*[–—\\-~至到]\\s*(?:(?:19|20)\\d{2}(?:[./年-]\\d{1,2}月?)?|至今|现在))?|${EN_DATE}|${EN_RANGE})(?:\\s*(?:\\([^)]*\\)|（[^）]*）))?$`,
  'i',
);

function normalizeLine(text: string): string {
  return text
    .replace(/([\u3400-\u9fff\uf900-\ufaff])\s+(?=[\u3400-\u9fff\uf900-\ufaff])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

interface TextItemLike {
  str?: string;
  transform?: number[];
  hasEOL?: boolean;
  height?: number;
  width?: number;
  fontName?: string;
}

interface GroupItem {
  x: number;
  width: number;
  text: string;
  eol: boolean;
  height: number;
}

interface TextGroup {
  y: number;
  items: GroupItem[];
}

/** 页内视觉行（未做段落合并；rawText 保留原符号，layout 供启发式合并） */
interface PdfLine {
  text: string;
  rawText: string;
  marker?: string;
  fontSize: number;
  x: number;
  y: number;
  gap?: number;
  /** 同一视觉行内相邻文字的横向空白带（分栏/表格单元格） */
  maxGap?: number;
  /** 行内右缘是否有可辨认文字（≥50% 页宽，非日期/页码） */
  rightText?: boolean;
}

function groupItems(items: TextItemLike[]): TextGroup[] {
  const groups: TextGroup[] = [];
  for (const item of items) {
    const text = item.str ?? '';
    if (!text.trim()) continue;
    const tr = item.transform ?? [];
    const x = Number(tr[4] ?? 0);
    const y = Number(tr[5] ?? 0);
    let group = groups.find((g) => Math.abs(g.y - y) <= 3.2);
    if (!group) {
      group = { y, items: [] };
      groups.push(group);
    }
    group.items.push({ x, width: Number(item.width ?? 0), text, eol: !!item.hasEOL, height: Number(item.height ?? 10) });
  }
  return groups.sort((a, b) => b.y - a.y);
}

function pageLines(items: TextItemLike[], pageWidth: number): PdfLine[] {
  const groups = groupItems(items);
  const out: PdfLine[] = [];
  let previousY: number | null = null;
  for (const group of groups) {
    const ordered = group.items.sort((a, b) => a.x - b.x);
    const parts: string[] = [];
    let current = '';
    for (const item of ordered) {
      current += (current && !current.endsWith(' ') && !item.text.startsWith(' ') ? ' ' : '') + item.text;
      if (item.eol) {
        parts.push(normalizeLine(current));
        current = '';
      }
    }
    if (current) parts.push(normalizeLine(current));
    let maxGap = 0;
    for (let i = 1; i < ordered.length; i += 1) {
      const prev = ordered[i - 1]!;
      const gap = ordered[i]!.x - (prev.x + prev.width);
      if (gap > maxGap) maxGap = gap;
    }
    const lastItem = ordered[ordered.length - 1];
    const lastText = lastItem ? normalizeLine(lastItem.text) : '';
    // 行尾是否有可辨认的右侧文字（中文或英文）；纯日期/页码不算；按页宽比例，窄双栏也覆盖
    const rightText = !!lastItem && lastItem.x >= pageWidth * 0.45
      && lastText.length >= 2
      && !DATE_ONLY.test(lastText);
    for (const rawText of parts.filter(Boolean)) {
      const split = splitMarkdownMarker(rawText);
      out.push({
        // 非 Markdown 行保留原符号（`• 负责 A` 作为普通段落）；只有 Markdown 列表才剥符号
        text: split.marker ? split.text : rawText,
        rawText,
        ...(split.marker ? { marker: split.marker } : {}),
        fontSize: Math.max(...ordered.map((i) => i.height), 10),
        x: Math.min(...ordered.map((i) => i.x)),
        y: group.y,
        ...(previousY === null ? {} : { gap: Math.max(0, previousY - group.y) }),
        maxGap,
        rightText,
      });
    }
    previousY = group.y;
  }
  return out;
}

/**
 * 分栏/表格低置信（#132）：同一视觉行里出现明显横向空白带（≥40pt）且右侧是中文，
 * 或页面由短行主导（表格/分栏）。普通单栏正文的换行不会产生横向空白带；
 * 右对齐日期只有 1–2 行，不构成 3 行以上的并排结构。
 */
function likelyWideLayout(lines: PdfLine[], pageWidth: number): boolean {
  const content = lines.filter((line) => normalizeLine(line.text) && !DATE_ONLY.test(normalizeLine(line.text)));
  if (content.length < 6) return false;
  const multiColumnRows = content.filter((line) => (line.maxGap ?? 0) >= 40 && line.rightText).length;
  if (multiColumnRows >= 3) return true;
  // 同一视觉行里出现多个「标签：值」（左右栏/单元格被合并成一行，且中间无空格）
  const multiCellRows = content.filter((line) => (normalizeLine(line.text).match(/[：:]/g) ?? []).length >= 2).length;
  if (multiCellRows >= 3) return true;
  // 独立成行的右侧文字（左右栏错位时两栏各自成行）
  const width = pageWidth > 0 ? pageWidth : 595;
  const rightLines = content.filter((line) => {
    const text = normalizeLine(line.text);
    return line.x >= width * 0.45 && text.length >= 3 && !DATE_ONLY.test(text);
  });
  return rightLines.length >= 3;
}

export async function parsePdf(arrayBuffer: ArrayBuffer): Promise<ImportParseResult> {
  const task = getDocument({
    data: new Uint8Array(arrayBuffer),
    // 中文 CID 字体需要 pdfjs 的 cMap 表；随应用本地分发，不联网
    cMapUrl: `${import.meta.env.BASE_URL}pdfjs-cmaps/`,
    cMapPacked: true,
  });
  const doc = await task.promise;
  try {
    const blocks: ImportBlock[] = [];
    const noTextPages: number[] = [];
    const warnings: ImportIssue[] = [];
    let extractedPages = 0;
    let order = 0;
    for (let pageNo = 1; pageNo <= doc.numPages; pageNo += 1) {
      const page = await doc.getPage(pageNo);
      const content = await page.getTextContent();
      const items = content.items as TextItemLike[];
      const viewport = page.getViewport({ scale: 1 });
      const lines = pageLines(items, viewport.width);
      if (!lines.length) {
        noTextPages.push(pageNo);
        continue;
      }
      extractedPages += 1;
      if (likelyWideLayout(lines, viewport.width)) {
        warnings.push({
          id: `pdf-layout-${pageNo}`,
          kind: 'low-confidence',
          page: pageNo,
          message: `原文件第 ${pageNo} 页可能是分栏或表格，文字顺序需对照原文`,
        });
      }
      for (const line of lines) {
        order += 1;
        blocks.push({
          id: `pdf-${pageNo}-${order}`,
          text: line.text,
          kind: line.marker ? 'bullet' : 'paragraph',
          ...(line.marker ? { marker: line.marker } : {}),
          rawText: line.rawText,
          layout: {
            fontSize: line.fontSize,
            x: line.x,
            y: line.y,
            ...(line.gap === undefined ? {} : { gap: line.gap }),
          },
          source: { kind: 'pdf', page: pageNo, index: blocks.filter((b) => b.source.page === pageNo).length + 1 },
        });
      }
      page.cleanup();
    }
    return {
      blocks,
      sourcePages: doc.numPages,
      extractedPages,
      noTextPages,
      warnings,
    };
  } finally {
    await task.destroy();
  }
}

export { CJK };
