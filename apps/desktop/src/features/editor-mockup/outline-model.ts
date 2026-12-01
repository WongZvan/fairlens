/**
 * 大纲分区模型（#133 用户 2026-12-01 修订）：树只显示分区，不显示条目/字段/技能叶节点。
 * 规则：
 * - 分区标题=section.title（空则回落类型 i18n）；所有分区都显示（含空基本信息）；
 * - 分区行可拖拽调整顺序（原始 Section 供父层按 doc.sections 写回）；
 * - entryCount 只计可见条目（纯段落条目不计入条目数）。
 */
import type { ResumeDoc, Section } from '@fairlens/shared';

export interface OutlineSection {
  /** 原始 section（拖拽排序需要原始 id/顺序） */
  section: Section;
  id: string;
  type: Section['type'];
  /** null = 组件回落类型 i18n */
  title: string | null;
  /** 可见条目数（不含 plain 段落条目） */
  entryCount: number;
}

export function buildOutlineTree(doc: ResumeDoc): OutlineSection[] {
  return doc.sections.map((section) => ({
    section,
    id: section.id,
    type: section.type,
    title: section.title.trim() || null,
    entryCount: section.entries.filter((entry) => entry.plain !== true).length,
  }));
}

/**
 * 分区在树里的显示名（#121 后 type 可为任意字符串）：
 * 有标题用标题；无标题时内置类型走 i18n，自定义类型回落 type 原文
 * （不能一律回落 `paper.basic`——那会把「自我评价」显示成「基本信息」）。
 */
export function outlineSectionLabel(
  section: Section,
  t: (key: string) => string,
  builtinKeys: Record<string, string>,
): string {
  const title = section.title.trim();
  if (title) return title;
  const key = builtinKeys[section.type];
  return key ? t(key) : section.type;
}
