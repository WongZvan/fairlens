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
  /** 原始行文字（含项目符号/未归一化空白）；原文抽屉优先显示 */
  rawText?: string;
  /** 原文行首 Markdown 列表符（如 *、1.）；原文件排版符号（• 等）保留在 rawText */
  marker?: string;
  /** PDF 等几何排版来源：用于段落续行合并（同 x/字号/行距） */
  layout?: { fontSize?: number; x?: number; y?: number; gap?: number };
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
  | 'ambiguous-date'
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

export type DraftBulletKind = 'bullet' | 'paragraph';

export interface DraftBullet {
  id: string;
  text: string;
  depth?: 0 | 1 | 2;
  /** #132 段落：纸面无项目符号；缺省=要点 */
  kind?: DraftBulletKind;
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
  /** #132 分区级纯段落：不渲染条目头 */
  plain?: true;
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
  /** 原始形态；指派进分区时保持段落/要点身份 */
  kind?: DraftBulletKind;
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

/**
 * 结构化接口（m1.7 唯一实现=heuristic；m3.5 可加 LLM）。
 * 返回 Promise 以容纳未来的异步 LLM 实现；启发式实现内部同步完成。
 */
export interface ImportStructurer {
  structure(blocks: ImportBlock[], ctx: ImportContext): Promise<ImportDraft>;
}
