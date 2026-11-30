/**
 * m1.7 导入契约（#130）：解析块 → 有条件结构化的草稿。
 *
 * 设计要点：
 * - 原文块不可变（`raw` 保留 source 位置与当前去向），确认界面只改草稿；
 * - 来源解析（paste/DOCX/PDF）与结构化分离：解析器只产出 `ImportBlock[]`；
 * - `ImportStructurer` 是接口，m1.7 只有 `structureHeuristic`；m3.5 可加 LLM 实现；
 * - 未归类内容不丢：进入 `inbox`（成品里的「待整理内容」分区）。
 */
export type ImportSourceKind = 'paste' | 'docx' | 'pdf';

export interface ImportSource {
  kind: ImportSourceKind;
  /** PDF 页码（1-based）；paste/docx 为 undefined */
  page?: number;
  /** 行/段序号（1-based，页内） */
  index: number;
}

export type ImportBlockKind = 'heading' | 'paragraph' | 'bullet' | 'table-row';

export interface ImportBlock {
  /** 解析器分配的稳定 id（草稿块引用它） */
  id: string;
  text: string;
  kind: ImportBlockKind;
  depth?: 0 | 1 | 2;
  source: ImportSource;
}

export interface ImportRawBlock extends ImportBlock {
  /** 当前去向：分区标题 / 待整理内容 / 文档标题 / 已丢弃 */
  dest: string;
}

export type ImportIssueKind =
  | 'unclassified'
  | 'no-text-page'
  | 'low-confidence'
  | 'duplicate-contact'
  | 'empty-name';

export interface ImportIssue {
  id: string;
  kind: ImportIssueKind;
  message: string;
  /** 关联原文块（可追溯；无文字页除外） */
  blockIds?: string[];
  page?: number;
}

export interface DraftField {
  id: string;
  label: string;
  value: string;
  /** 来源原文块（用于「查看提取原文」） */
  blockIds: string[];
}

export interface DraftBullet {
  id: string;
  text: string;
  depth?: 0 | 1 | 2;
  blockIds: string[];
}

export interface DraftEntry {
  id: string;
  org?: string;
  role?: string;
  start?: string;
  end?: string;
  ongoing?: boolean;
  bullets: DraftBullet[];
}

export interface DraftSkillGroup {
  id: string;
  name: string;
  items: string[];
  blockIds: string[];
}

export interface DraftSection {
  id: string;
  type: string;
  title: string;
  fields: DraftField[];
  entries: DraftEntry[];
  skills?: DraftSkillGroup[];
}

export interface DraftInboxBlock {
  id: string;
  text: string;
  blockIds: string[];
}

export interface DraftProfile {
  name: string;
  headline?: string;
  contactLine?: string;
}

export interface ImportDraft {
  title: string;
  profile: DraftProfile;
  sections: DraftSection[];
  inbox: DraftInboxBlock[];
  raw: ImportRawBlock[];
  issues: ImportIssue[];
  sourcePages: number;
  extractedPages: number;
}

export interface ImportParseResult {
  blocks: ImportBlock[];
  sourcePages: number;
  extractedPages: number;
  /** 无文本层/不可提取的页码（1-based） */
  noTextPages: number[];
  /** 解析阶段的警告（扫描页、图片文字等） */
  warnings: ImportIssue[];
}

export interface ImportContext {
  sourcePages: number;
  extractedPages: number;
  noTextPages: number[];
  warnings?: ImportIssue[];
}

/** 结构化接口（m1.7 唯一实现=heuristic；m3.5 可加 LLM） */
export interface ImportStructurer {
  structure(blocks: ImportBlock[], ctx: ImportContext): ImportDraft;
}

export interface ImportConvertOptions {
  /** 生成 12 位 id（桌面端用 nanoid；core 测试可注入） */
  newId: () => string;
  /** 默认模板 */
  templateId?: string;
}
