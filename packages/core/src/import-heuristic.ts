/**
 * 启发式结构器（m1.7，无 LLM）：块 → 草稿。
 *
 * 关键约束（#130）：
 * - 每条原文块都有去向：分区 / 基本信息 / 待整理内容 / 文档标题；
 * - 显式「姓名」字段优先；首行「个人简历」只作文档标题；姓名主动为空时保持为空；
 * - 页头联系方式与基本信息「联系方式」不同→使用基本信息字段，页头那条进入待整理并标疑点；
 * - 未归类统一进 inbox（成品「待整理内容」），不静默丢失。
 */
import type {
  DraftEntry,
  DraftInboxBlock,
  DraftProfile,
  DraftSection,
  DraftSkillGroup,
  ImportBlock,
  ImportContext,
  ImportDraft,
  ImportIssue,
  ImportRawBlock,
  ImportStructurer,
} from './import.js';
import { splitMarkdownMarker } from './import-markers.js';

const SECTION_ALIASES: Record<string, { type: string; title: string }> = {
  基本信息: { type: 'basic', title: '基本信息' },
  个人基本信息: { type: 'basic', title: '基本信息' },
  教育经历: { type: 'education', title: '教育经历' },
  教育背景: { type: 'education', title: '教育背景' },
  实习经历: { type: 'experience', title: '实习经历' },
  工作经历: { type: 'experience', title: '工作经历' },
  项目经历: { type: 'project', title: '项目经历' },
  项目经验: { type: 'project', title: '项目经验' },
  技能: { type: 'skill', title: '技能' },
  专业技能: { type: 'skill', title: '专业技能' },
  技能特长: { type: 'skill', title: '技能特长' },
  个人简介: { type: 'summary', title: '个人简介' },
  个人优势: { type: 'summary', title: '个人优势' },
  自我介绍: { type: 'summary', title: '自我介绍' },
  自我评价: { type: 'summary', title: '自我评价' },
  荣誉奖项: { type: 'awards', title: '荣誉奖项' },
  获奖经历: { type: 'awards', title: '获奖经历' },
  证书: { type: 'certificates', title: '证书' },
  资格证书: { type: 'certificates', title: '资格证书' },
  语言能力: { type: 'languages', title: '语言能力' },
  校园经历: { type: 'campus', title: '校园经历' },
  培训经历: { type: 'training', title: '培训经历' },
  作品集: { type: 'portfolio', title: '作品集' },
  开源项目: { type: 'opensource', title: '开源项目' },
  intro: { type: 'summary', title: '个人简介' },
  summary: { type: 'summary', title: '个人简介' },
  skills: { type: 'skill', title: '技能' },
  experience: { type: 'experience', title: '工作经历' },
  'work experience': { type: 'experience', title: '工作经历' },
  'professional experience': { type: 'experience', title: '工作经历' },
  employment: { type: 'experience', title: '工作经历' },
  projects: { type: 'project', title: '项目经历' },
  'project experience': { type: 'project', title: '项目经历' },
  education: { type: 'education', title: '教育经历' },
  'technical skills': { type: 'skill', title: '技能' },
  certifications: { type: 'certificates', title: '证书' },
  awards: { type: 'awards', title: '荣誉奖项' },
};

/** 去尾部英文/括号噪声：「专业技能 Skills」→「专业技能」 */
function normalizeHeadingText(text: string): string {
  return norm(text)
    .replace(/\s*\([^)]*\)\s*$/g, '')
    .replace(/\s+[A-Za-z][A-Za-z0-9 &/+._-]*$/g, '')
    .trim();
}

const TITLE_LIKE = /^(个人简历|求职简历|简历|resume|cv)$/i;
const CONTACT_KEYWORD = /(电话|手机|邮箱|联系方式|微信|地址|现居|所在地)/;

/** 是否有可验证的联系方式（邮箱/7 位以上电话/联系方式关键词），而不是只有年份数字 */
function hasContactEvidence(text: string): boolean {
  const value = norm(text);
  if (EMAIL.test(value) || CONTACT_KEYWORD.test(value)) return true;
  return contactPartsOf(value).some((part) => part.kind !== 'other');
}
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EMAIL_IN_TEXT = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const EMAIL_SCAN = new RegExp(EMAIL_IN_TEXT.source, 'g');

interface ContactPart {
  kind: 'email' | 'phone' | 'other';
  key: string;
  display: string;
}

/** 从一行里拆出所有联系方式（同一行可同时有手机+邮箱），按类型+值去重。 */
function contactPartsOf(text: string): ContactPart[] {
  const value = norm(text);
  const out: ContactPart[] = [];
  const keys = new Set<string>();
  const emails = value.match(EMAIL_SCAN) ?? [];
  for (const email of emails) {
    const key = `email:${email.toLowerCase()}`;
    if (keys.has(key)) continue;
    keys.add(key);
    out.push({ kind: 'email', key: email.toLowerCase(), display: email });
  }
  const withoutEmails = value.replace(EMAIL_SCAN, ' ');
  const phones = withoutEmails.match(/[+\d][\d\s()-]{5,}/g) ?? [];
  for (const phone of phones) {
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 7) continue;
    const key = `phone:${digits}`;
    if (keys.has(key)) continue;
    keys.add(key);
    out.push({ kind: 'phone', key: digits, display: phone.trim() });
  }
  if (!out.length && value) out.push({ kind: 'other', key: value.toLowerCase(), display: value });
  return out;
}

/** 一行联系方式的剩余文字（学校/英语/地址等），用于避免“只留手机/邮箱、其余丢失”。 */
function contactResidueOf(text: string): string {
  let value = norm(text)
    .replace(EMAIL_SCAN, ' ')
    .replace(/(电话|手机|邮箱|联系方式|微信|地址|现居|所在地)[：:]/g, ' ');
  value = value.replace(/[+\d][\d\s()-]{5,}/g, (match) => {
    const digits = match.replace(/\D/g, '');
    return digits.length >= 7 ? ' ' : match;
  });
  return value
    .replace(/\s+/g, ' ')
    .replace(/^[\s·,，、/|]+|[\s·,，、/|]+$/g, '')
    .trim();
}

const norm = (text: string) => text.replace(/\s+/g, ' ').trim();

/** 像机构名（用于区分“公司+日期”的条目头与“说明+年份”的普通段落） */
const looksLikeOrg = (text: string) =>
  /(公司|集团|大学|学院|学校|研究院|研究所|工作室|实验室|中心|银行|医院|科技|工厂|门店|Corporation|Corp|Company|Inc|Ltd|LLC|Group|Agency|Department|Office|University|College|Institute|Foundation|Association|Bank|Hospital|Center|Council|Bureau|Authority|Ministry)$/i.test(norm(text));
const CJK_EDGE = /[\u3000-\u303f\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/;

/** 多行 PDF 段落合并：CJK 之间不插空格，其余保留一个空格 */
function joinParagraphText(blocks: ImportBlock[]): string {
  let out = '';
  for (const block of blocks) {
    const text = norm(block.text);
    if (!text) continue;
    if (!out) {
      out = text;
      continue;
    }
    const left = out.slice(-1);
    const right = text.slice(0, 1);
    out += CJK_EDGE.test(left) && CJK_EDGE.test(right) ? text : ` ${text}`;
  }
  return out;
}

function isPdfParagraph(block: ImportBlock): boolean {
  return block.source.kind === 'pdf' && block.kind === 'paragraph' && !block.marker;
}

/** 同页、同 x、相近字号、行距≤1.9 倍行高 → 视为同一段落的续行 */
const VISUAL_BULLET = /^[•●○◦▪▫■□◆◇‣⁃]/;

function canMergeParagraph(prev: ImportBlock, next: ImportBlock): boolean {
  if (!isPdfParagraph(prev) || !isPdfParagraph(next)) return false;
  // 原文件的项目符号行（非 Markdown）是段落起点：不能把下一条吞进上一条；
  // 其后的续行仍可并入这一条，避免一个要点在 PDF 里被逐行截断。
  if (VISUAL_BULLET.test(norm(next.text))) return false;
  if (prev.source.page !== next.source.page) return false;
  // 段落已结束（句末标点）不再并下一行；冒号/项目符号后的下一行也不算续行
  if (/[。！？；：:!?;]$/.test(norm(prev.text))) return false;
  const a = prev.layout;
  const b = next.layout;
  if (!a || !b) return false;
  const size = Math.max(a.fontSize ?? 10, 1);
  // 首行缩进/悬挂缩进可差 1–2 个汉字宽；同一段落仍视为同 x
  if (Math.abs((a.x ?? 0) - (b.x ?? 0)) > 24) return false;
  if (Math.abs((a.fontSize ?? size) - (b.fontSize ?? size)) > Math.max(2, size * 0.2)) return false;
  return (b.gap ?? size * 2) <= size * 2.2;
}
const keyOf = (text: string) => {
  const clean = norm(text);
  // `• 业务流程梳理：…` 是原文件正文（#132 只认 Markdown 列表），不能当 key:value 字段，
  // 否则会在冒号处把一条段落截断成单行、续行另起。
  if (VISUAL_BULLET.test(clean)) return null;
  const m = clean.match(/^(.{1,10})[：:]\s*(.*)$/);
  return m ? { label: norm(m[1]!), value: norm(m[2]!) } : null;
};

/** 年月内部允许 `-`（2024-01），区间分隔符另含 en dash/波浪/至到 */
const YM = '(?:19|20)\\d{2}(?:[./年-](?:1[0-2]|0?[1-9])(?![0-9])月?(?:[./-](?:3[01]|[12]\\d|0?[1-9])(?![0-9]))?)?';
const EN_MONTH = '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';
const EN_DATE = `(?:${EN_MONTH}\\.?\\s+(?:19|20)\\d{2}|(?:19|20)\\d{2}\\s+${EN_MONTH}\\.?)`;
const DATE_TOKEN = `(?:${EN_DATE}|${YM})`;
const DATE_RANGE = new RegExp(`(${DATE_TOKEN})(?![0-9])\\s*(?:(?:[–—\\-~至到]|to)\\s*(${DATE_TOKEN}(?![0-9])|至今|现在|Present|Current|Now))?`, 'i');

export function parseDateRangeText(text: string): { start?: string; end?: string; ongoing?: boolean } | null {
  const m = norm(text).match(DATE_RANGE);
  if (!m) return null;
  const start = m[1] ?? undefined;
  const rawEnd = m[2] ?? undefined;
  const ongoing = !!rawEnd && /至今|现在|^Present$|^Current$|^Now$/i.test(rawEnd);
  return {
    ...(start ? { start } : {}),
    ...(rawEnd && !ongoing ? { end: rawEnd } : {}),
    ...(ongoing ? { ongoing: true } : {}),
  };
}

/** 检查页日期输入：只有整段文本都是日期（不含 Fall/(expected) 等残文）才规范化 */
export function parseDateInput(text: string): { start?: string; end?: string; ongoing?: boolean } | null {
  const parsed = parseDateRangeText(text);
  if (!parsed) return null;
  const value = norm(text);
  const remainder = value.replace(DATE_RANGE, '').trim();
  return remainder ? null : parsed;
}

const isDateOnly = (text: string) => {
  const r = parseDateRangeText(text);
  if (!r) return false;
  return norm(text).replace(DATE_RANGE, '').replace(/[（(].*?[）)]/g, '').trim() === '';
};
const isYearOnly = (text: string) => /^(?:19|20)\d{2}$/.test(norm(text));

/** 日期限定词（part-time / expected 等），自动导入随日期保留 */
interface DateNoteInfo { note: string; prefix: boolean }

function dateNoteInfo(text: string, match?: RegExpMatchArray | null, allowPrefix = false): DateNoteInfo {
  const value = norm(text);
  const dateMatch = match ?? value.match(DATE_RANGE);
  if (!dateMatch || dateMatch.index === undefined) return { note: '', prefix: false };
  const after = value.slice(dateMatch.index + dateMatch[0].length).trimStart();
  const close = after.startsWith('(') ? ')' : after.startsWith('（') ? '）' : '';
  if (close) {
    const end = after.indexOf(close);
    if (end >= 0) return { note: after.slice(0, end + 1), prefix: false };
  }
  if (allowPrefix) {
    const before = value.slice(0, dateMatch.index).trimEnd();
    const open = before.endsWith(')') ? '(' : before.endsWith('）') ? '（' : '';
    if (open) {
      const start = before.lastIndexOf(open);
      if (start >= 0) return { note: before.slice(start), prefix: true };
    }
  }
  return { note: '', prefix: false };
}

function appendDateNote(value: string | undefined, note: string): string | undefined {
  if (!note) return value;
  return value ? `${value} ${note}` : note;
}

function prependDateNote(value: string | undefined, note: string): string | undefined {
  if (!note) return value;
  return value ? `${note} ${value}` : note;
}

const ROLE_END = /(engineer|developer|manager|lead|intern|specialist|director|analyst|consultant|architect|designer|scientist|researcher|associate|officer|coordinator|representative|recruiter|ceo|cto|cfo|工程师|经理|开发|运营|实习|架构师|设计师|分析师|顾问|主管|总监|专员)\s*$/i;
const TECH_PRODUCT = /(tools|server|chrome|docker|oracle|redis|kafka|postgres|mysql|mongodb|kubernetes|linux|react|vue|angular|node|python|java|golang|typescript|javascript|terraform|ansible|jenkins|spark|hadoop|numpy|pandas|dbeaver|sql)/i;
// Oracle 等既是产品也是公司，只有明确的工具名才不能作为首段雇主
const TECH_TOOL = /(?:^|[^A-Za-z])(?:tools|server|chrome|docker|git|redis|kafka|postgres|mysql|mongodb|kubernetes|linux|react|vue|angular|node|python|java|golang|typescript|javascript|terraform|ansible|jenkins|spark|hadoop|numpy|pandas|dbeaver|sql)(?![A-Za-z])/i;

function rolePart(part: string): string {
  // Software Engineer II / Engineer (Platform) 的常见等级/括号后缀不改变职位语义
  return part
    .trim()
    .replace(/\s*\([^)]*\)\s*$/g, '')
    .replace(/\s+(?:I|II|III|IV|V)$/i, '')
    .trim();
}

function looksLikeRoleParts(parts: string[]): boolean {
  return parts.slice(1).some((part) => ROLE_END.test(rolePart(part)));
}


/** 无分隔符的「公司/项目 + 日期」：日期前后要有条目头证据，正文年份/版本号不算 */
function hasEntryDateEvidence(clean: string, match: RegExpMatchArray | null, date: ReturnType<typeof parseDateRangeText>, note = ''): boolean {
  if (!match || match.index === undefined) return false;
  const before = clean.slice(0, match.index).trim();
  const after = clean.slice(match.index + match[0].length).trim();
  if (!before || before.length > 80 || /[，。；！？]/.test(before)) return false;
  if (after && after !== note && !/^[）)\s]*$/.test(after)) return false;
  // 完整「机构名 + 日期区间」优先：Automated Logic Corporation 不应被句首动词规则误杀
  if (looksLikeOrg(before) && (date?.end || date?.ongoing)) return true;
  if (/^(?:Led|Built|Managed|Developed|Responsible|Created|Designed|Implemented|Delivered|Trained|Supported|Owned|Improved|Reduced|Increased|Collaborated|Partnered|Oversaw|Coordinated|Migrated|Introduced|Launched|Established|Automated|Streamlined|Orchestrated|Architected|Facilitated|Mentored|Coached|Executed|Drove|Enabled|Scaled|Optimized|Refactored|Maintained|Operated|Reviewed|Analyzed|Presented|Published|Authored|Produced|Served|Acted|Worked|Joined|Started)\b/i.test(before)) return false;
  const lowerWords = (before.match(/\b[a-z][a-z]+\b/g) ?? []).length;
  if (lowerWords > 4) return false;
  const stopWords = (before.match(/\b(?:the|of|and|to|in|for|with|on|by|a|an|at)\b/gi) ?? []).length;
  if (stopWords > 2 && !date?.end && !date?.ongoing) return false;
  if (/^(?:v[0-9]|版本|version\b)/i.test(before)) return false;
  if (/[A-Za-z0-9._/]$/.test(clean.slice(0, match.index))) return false;
  return true;
}

function entryFromLine(text: string, next?: ImportBlock): DraftEntry | null {
  const clean = norm(text);
  if (!clean || VISUAL_BULLET.test(clean)) return null;
  const date = parseDateRangeText(clean);
  const dateMatch = clean.match(DATE_RANGE);
  const noteData = dateNoteInfo(clean, dateMatch);
  const dateNote = noteData.note;
  const hasSeparator = /[·|｜]/.test(clean);
  const pipeCount = (clean.match(/[|｜]/g) ?? []).length;
  const parts = clean
    .replace(DATE_RANGE, '')
    .replace(dateNote, '')
    .split(/[·|｜]/)
    .map((p) => norm(p))
    .filter(Boolean);
  if (!date && !hasSeparator) return null;
  // 首段是工具名（Docker/Git/Apache Kafka）时，无论单/多竖线都不能当雇主
  if (hasSeparator && TECH_TOOL.test(parts[0] ?? '')) return null;
  // 技术栈/字段清单常有多个竖线；只有后半段像职位（多词或职位词）才当公司|职位标题
  if (!date && pipeCount > 1) {
    if (!looksLikeRoleParts(parts)) return null;
    // 带技术名的真实职位（React Developer / Node.js Platform）需要相邻日期作为边界证据
    const techParts = parts.slice(1).filter((part) => TECH_PRODUCT.test(part)).length;
    if (techParts > 1) {
      // 技术名职位需要相邻的“普通日期行”，Markdown 要点日期不能反向提供条目头证据
      if (!(next && next.kind === 'paragraph' && isDateOnly(next.text))) return null;
      // 首段是工具名的行（Docker/Git/Apache Kafka）不是雇主
      if (TECH_TOOL.test(parts[0] ?? '')) return null;
    }
  }
  // 正文里的年份/版本号（2024年负责…、v2024.11、Fall 2024 (expected)）没有条目头证据
  if (date && !hasSeparator && !hasEntryDateEvidence(clean, dateMatch, date, dateNote)) return null;
  if (!parts.length) return null;
  if (!parts.length) return null;
  const org = parts[0];
  const role = parts.slice(1).join(' · ') || undefined;
  return {
    id: '',
    ...(org ? { org } : {}),
    ...(role ? { role } : {}),
    ...(date?.start ? { start: date.ongoing || !date.end ? appendDateNote(date.start, dateNote) : date.start } : {}),
    ...(date?.end ? { end: appendDateNote(date.end, dateNote) } : {}),
    ...(date?.ongoing ? { ongoing: true } : {}),
    bullets: [],
  };
}

function sectionAliasFor(text: string): { type: string; title: string } | null {
  const normalized = normalizeHeadingText(text);
  // 英文标题大小写不敏感：Experience / Skills / Projects
  return SECTION_ALIASES[text]
    ?? SECTION_ALIASES[text.toLowerCase()]
    ?? SECTION_ALIASES[normalized]
    ?? SECTION_ALIASES[normalized.toLowerCase()]
    ?? null;
}

function sectionHeadingFor(block: ImportBlock, index: number, blocks: ImportBlock[]): { type: string; title: string } | null {
  const text = norm(block.text);
  if (!text) return null;
  // 来源已确定是 Markdown 要点时，英文别名（Education/Experience）只是正文内容，
  // 不得把当前要点及其后续成果提升为新区。
  if (block.kind === 'bullet' || block.marker) return null;
  const alias = sectionAliasFor(text);
  if (alias) return alias;
  // 原文件项目符号行是正文（#133），不能因为“短行 + 下一要点”被提成自定义分区
  if (VISUAL_BULLET.test(text)) return null;
  if (TITLE_LIKE.test(text)) return null;
  if (block.kind === 'heading') return { type: 'custom', title: normalizeHeadingText(text) || text };

  // PDF 没有标题语义：只认别名/样式；不用“短行+下一块”猜测，避免姓名/技能子标题
  // 被误判为顶级分区。粘贴/纯文本仍保留轻量短行启发，但页头前 3 块不参与。
  if (block.source.kind === 'pdf') return null;
  if (index < 3) return null;
  if (text.length <= 20 && !/[：:，。；]|的|了|是|在|有/.test(text) && !parseDateRangeText(text) && !/[·|｜]/.test(text)) {
    const next = blocks[index + 1];
    if (next?.kind === 'bullet') return { type: 'custom', title: text };
  }
  return null;
}

function makeRaw(blocks: ImportBlock[]): ImportRawBlock[] {
  return blocks.map((b) => ({ ...b, dest: '待整理内容' }));
}

const idOf = (prefix: string, block: ImportBlock) => `${prefix}-${block.id}`;

class Builder {
  raw: ImportRawBlock[];
  issues: ImportIssue[] = [];
  sections: DraftSection[] = [];
  inbox: DraftInboxBlock[] = [];
  dest = new Map<string, string>();

  constructor(blocks: ImportBlock[], private ctx: ImportContext) {
    this.raw = makeRaw(blocks);
    this.issues = [...(ctx.warnings ?? [])];
    for (const page of ctx.noTextPages) {
      this.issues.push({
        id: `no-text-${page}`,
        kind: 'no-text-page',
        message: `原文件第 ${page} 页没有可提取文字（可能是扫描页）`,
        page,
      });
    }
  }

  /** 设置原文块去向（raw 与 dest 同步） */
  setDest(blockIds: string[], dest: string): void {
    for (const id of blockIds) {
      this.dest.set(id, dest);
      const raw = this.raw.find((r) => r.id === id);
      if (raw) raw.dest = dest;
    }
  }

  addInbox(block: ImportBlock, issue?: string): void {
    this.inbox.push({
      id: idOf('inbox', block),
      text: norm(block.text),
      kind: block.kind === 'paragraph' || block.kind === 'table-row' ? 'paragraph' : 'bullet',
      blockIds: [block.id],
    });
    this.setDest([block.id], '待整理内容');
    if (issue) {
      this.issues.push({
        id: `unclassified-${block.id}`,
        kind: 'unclassified',
        message: issue,
        blockIds: [block.id],
      });
    }
  }

  addField(section: DraftSection, block: ImportBlock, label: string, value: string): void {
    section.fields.push({ id: idOf('field', block), label, value, blockIds: [block.id] });
    this.setDest([block.id], section.title);
  }

  addBullet(entry: DraftEntry, block: ImportBlock, kind?: 'bullet' | 'paragraph', blocks?: ImportBlock[]): void {
    const ids = blocks?.map((b) => b.id) ?? [block.id];
    entry.bullets.push({
      id: idOf(block.kind === 'paragraph' ? 'para' : 'bullet', block),
      text: joinParagraphText(blocks ?? [block]),
      ...(block.depth ? { depth: block.depth } : {}),
      ...(kind ? { kind } : {}),
      blockIds: ids,
    });
  }

  addParagraph(entry: DraftEntry, blocks: ImportBlock[]): void {
    if (!blocks.length) return;
    this.addBullet(entry, blocks[0]!, 'paragraph', blocks);
  }
}

function parseBasic(builder: Builder, section: DraftSection, blocks: ImportBlock[]): void {
  for (const block of blocks) {
    const kv = keyOf(block.text);
    if (kv) builder.addField(section, block, kv.label, kv.value);
    else if (block.text.trim()) builder.addInbox(block, '基本信息里无法归类的行');
  }
}

function parseSkills(builder: Builder, section: DraftSection, blocks: ImportBlock[]): void {
  section.skills = section.skills ?? [];
  let last: DraftSkillGroup | null = null;
  for (const block of blocks) {
    const kv = keyOf(block.text);
    if (kv && !block.kind.startsWith('bullet')) {
      last = { id: idOf('skill', block), name: kv.label, items: splitItems(kv.value), blockIds: [block.id] };
      section.skills.push(last);
      builder.setDest([block.id], section.title);
      continue;
    }
    const text = norm(block.text);
    if (!text) continue;
    if (block.kind === 'bullet') {
      if (last) {
        last.items.push(...splitItems(text.replace(/^[•\-·◆]\s*/, '')));
        last.blockIds.push(block.id);
        builder.setDest([block.id], section.title);
      } else {
        builder.addInbox(block, '技能里无法归类的要点');
      }
    } else {
      builder.addInbox(block, '技能里无法归类的行');
    }
  }
}

/** 技能区若为“子标题+要点/长句”而非键值组，降级为普通条目分区（纸面保留子标题/要点） */
function skillNeedsEntryFallback(content: ImportBlock[]): boolean {
  const hasKey = content.some((b) => b.kind !== 'bullet' && !!keyOf(b.text));
  const hasSubheading = content.some((b) => b.kind === 'paragraph' && !b.marker && !keyOf(b.text) && !isDateOnly(b.text));
  // 原文件的项目符号（非 Markdown）现在也是段落；技能区仍需降级为普通分区，
  // 否则「子标题 + • 长句」会被当成无法归类的行塞进待整理。
  const hasBullets = content.some((b) => b.kind === 'bullet' || !!b.marker || VISUAL_BULLET.test(norm(b.text)));
  return hasBullets && (hasSubheading || !hasKey);
}

function splitItems(value: string): string[] {
  return value
    .split(/[、,，/]/)
    .map((x) => norm(x))
    .filter(Boolean);
}

function parseEntries(builder: Builder, section: DraftSection, blocks: ImportBlock[], subheadingsAsParagraph = false): void {
  let current: DraftEntry | null = null;
  let plainEntry: DraftEntry | null = null;
  let pendingHeader: ImportBlock[] = [];

  const ensurePlain = (block: ImportBlock): DraftEntry => {
    if (plainEntry) return plainEntry;
    plainEntry = { id: idOf('entry', block), plain: true, bullets: [] };
    section.entries.push(plainEntry);
    builder.setDest([block.id], section.title);
    return plainEntry;
  };

  const flushPendingEntry = (date?: ImportBlock): void => {
    if (!pendingHeader.length) {
      if (date) builder.addInbox(date, '只有日期但找不到对应条目');
      return;
    }
    const first = pendingHeader[0]!;
    const entry: DraftEntry = {
      id: idOf('entry', first),
      ...(norm(first.text) ? { org: norm(first.text) } : {}),
      ...(pendingHeader.length > 1 ? { role: pendingHeader.slice(1).map((b) => norm(b.text)).join(' · ') } : {}),
      bullets: [],
    };
    const d = date ? parseDateRangeText(date.text) : null;
    const noteInfo = date ? dateNoteInfo(date.text, undefined, true) : { note: '', prefix: false };
    const note = noteInfo.note;
    if (d?.start) entry.start = noteInfo.prefix ? prependDateNote(d.start, note) : (d.ongoing || !d.end ? appendDateNote(d.start, note) : d.start);
    if (d?.end) entry.end = noteInfo.prefix ? d.end : appendDateNote(d.end, note);
    if (d?.ongoing) entry.ongoing = true;
    section.entries.push(entry);
    current = entry;
    builder.setDest(pendingHeader.map((b) => b.id), section.title);
    if (date) builder.setDest([date.id], section.title);
    pendingHeader = [];
  };

  const flushPendingParagraph = (): void => {
    if (!pendingHeader.length) return;
    const target = current ?? ensurePlain(pendingHeader[0]!);
    builder.addParagraph(target, pendingHeader);
    builder.setDest(pendingHeader.map((b) => b.id), section.title);
    pendingHeader = [];
  };

  const addParagraph = (run: ImportBlock[]): void => {
    if (!current) current = ensurePlain(run[0]!);
    builder.addParagraph(current, run);
    builder.setDest(run.map((b) => b.id), section.title);
  };

  const isShortHeader = (block: ImportBlock): boolean => {
    if (block.kind !== 'paragraph') return false;
    const text = norm(block.text);
    return !!text
      && text.length <= 30
      && !keyOf(text)
      && !isDateOnly(text)
      && !parseDateRangeText(text)
      && !/[：:，。；,;]/.test(text)
      && !/[·|｜]/.test(text)
      && block.kind === 'paragraph'
      && !block.marker
      && !/^[•●○◦▪▫■□◆◇‣⁃]/.test(text);
  };

  /** 下一块是 Markdown 要点或原文件项目符号正文（可承接上一行的职位名） */
  const nextIsBulletContent = (index: number): boolean => {
    const next = blocks[index + 1];
    return !!next && (next.kind === 'bullet' || VISUAL_BULLET.test(norm(next.text)));
  };

  /** 公司/职位分行：当前行后面 1–2 块内出现日期或要点，才把它当条目头缓冲 */
  const nextLooksLikeEntryContent = (index: number): boolean => {
    const next = blocks[index + 1];
    if (!next) return false;
    if (next.kind === 'bullet' || VISUAL_BULLET.test(norm(next.text)) || isDateOnly(next.text)) return true;
    const after = blocks[index + 2];
    return isShortHeader(next) && !!after
      && (after.kind === 'bullet' || VISUAL_BULLET.test(norm(after.text)) || isDateOnly(after.text));
  };

  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i]!;
    const markerSplit = block.kind === 'bullet' && !block.marker
      ? splitMarkdownMarker(block.text)
      : { text: block.text, marker: block.marker };
    const text = norm(markerSplit.text);
    if (!text) continue;

    if (block.kind === 'bullet') {
      // 只有“短行 + 要点”而没有日期：按子标题/段落保留，不猜成条目头
      // （「项目职责」「个人职责」等标签不应变成空条目）
      if (pendingHeader.length) flushPendingParagraph();
      if (!current) {
        current = ensurePlain(block);
      }
      const contentBlock = { ...block, text, kind: 'bullet' as const, ...(markerSplit.marker ? { marker: markerSplit.marker } : {}) };
      builder.addBullet(current, contentBlock);
      builder.setDest([block.id], section.title);
      continue;
    }

    if (isDateOnly(text)) {
      if (pendingHeader.length) flushPendingEntry(block);
      else if (current?.plain) {
        // 纯段落条目没有可见条目头：日期必须作为正文保留（获奖年份等）
        builder.addParagraph(current, [block]);
        builder.setDest([block.id], section.title);
      } else if (current) {
        if (current.start || current.end || current.ongoing) {
          // 已经有完整日期：再来一条无条目头的日期行，归属不明，保留原文并提示核对
          builder.addInbox(block);
          builder.issues.push({
            id: `ambiguous-date-${block.id}`,
            kind: 'ambiguous-date',
            message: '日期行找不到独立条目头，已保留原文，请核对所属经历',
            blockIds: [block.id],
          });
          continue;
        }
        const d = parseDateRangeText(text);
        const noteInfo = dateNoteInfo(text, undefined, true);
        const note = noteInfo.note;
        if (d?.start) current.start = noteInfo.prefix ? prependDateNote(d.start, note) : (d.ongoing || !d.end ? appendDateNote(d.start, note) : d.start);
        if (d?.end) current.end = noteInfo.prefix ? d.end : appendDateNote(d.end, note);
        if (d?.ongoing) current.ongoing = true;
        builder.setDest([block.id], section.title);
      } else {
        builder.addInbox(block, '只有日期但找不到对应条目');
      }
      continue;
    }

    if (block.kind === 'table-row') {
      flushPendingParagraph();
      addParagraph([block]);
      continue;
    }

    // 条目「公司 + 职位」分两行：上一行已生成条目（org 有、role 空、尚无要点）时，
    // 紧跟的短行是 role，而不是新条目
    if (
      !subheadingsAsParagraph
      && isShortHeader(block)
      && current
      && !current.plain
      && current.org
      && !current.role
      && current.bullets.length === 0
      // 职位行必须紧接要点；若下一行也是短标题，可能是下一份工作，不能串成职位
      && nextIsBulletContent(i)
    ) {
      current.role = norm(text);
      builder.setDest([block.id], section.title);
      continue;
    }

    if (isShortHeader(block) && nextLooksLikeEntryContent(i)) {
      const next = blocks[i + 1];
      // 「说明 + 独立年份」不是条目头：年份应作为可见正文，而不是隐藏/错位到条目头
      if (pendingHeader.length === 0 && next && isYearOnly(next.text) && !looksLikeOrg(text)) {
        addParagraph([block]);
        continue;
      }
      pendingHeader.push(block);
      continue;
    }

    // 标签行（项目背景：/技术栈：…）和无符号正文：先结束 pending 条目头，再落段落
    if (pendingHeader.length) flushPendingParagraph();

    const label = keyOf(text);
    if (label) {
      addParagraph([block]);
      continue;
    }

    const entry = entryFromLine(text, blocks[i + 1]);
    if (entry) {
      entry.id = idOf('entry', block);
      section.entries.push(entry);
      current = entry;
      builder.setDest([block.id], section.title);
      continue;
    }

    // 同页 PDF 段落续行合并；blockIds 保留逐行原文，raw 仍可逐行追溯
    const run = [block];
    const startsWithVisualBullet = VISUAL_BULLET.test(norm(block.text));
    while (i + 1 < blocks.length) {
      const next = blocks[i + 1]!;
      if (!canMergeParagraph(blocks[i]!, next)) break;
      // 段落续行不能吞掉下一个条目头/日期行。
      if (isDateOnly(next.text)) break;
      const nextEntry = entryFromLine(next.text, blocks[i + 2]);
      // 任意可识别条目行（公司+日期/公司 | 职位）都不能被正文续行吞掉；长标题同样算条目头
      if (nextEntry) break;
      const after = blocks[i + 2];
      const after2 = blocks[i + 3];
      // 视觉项目符号段落内：短续行可并入当前段落；但“短行 + 日期”仍是下一份工作头
      if (isShortHeader(next) && after && isDateOnly(after.text)) break;
      // 下一份工作可能由“公司 + 职位 + 日期”三行组成，第二行也是短标题
      if (isShortHeader(next) && after && after2 && isShortHeader(after) && isDateOnly(after2.text)) break;
      if (!startsWithVisualBullet && isShortHeader(next) && nextLooksLikeEntryContent(i + 1)) break;
      i += 1;
      run.push(blocks[i]!);
    }
    addParagraph(run);
  }

  flushPendingParagraph();
}

export function structureHeuristic(blocks: ImportBlock[], ctx: ImportContext): ImportDraft {
  const builder = new Builder(blocks, ctx);
  const firstHeading = blocks.findIndex((b) => sectionHeadingFor(b, blocks.indexOf(b), blocks));
  const preamble = firstHeading < 0 ? blocks.slice() : blocks.slice(0, firstHeading);

  // 1) 分区
  let i = firstHeading < 0 ? blocks.length : firstHeading;
  let lastHeading: { type: string; title: string } | null = null;
  let lastHeadingPage: number | undefined;
  while (i < blocks.length && i >= 0) {
    const heading = sectionHeadingFor(blocks[i]!, i, blocks);
    if (!heading) {
      i += 1;
      continue;
    }
    const content: ImportBlock[] = [];
    let j = i + 1;
    while (j < blocks.length && !sectionHeadingFor(blocks[j]!, j, blocks)) {
      content.push(blocks[j]!);
      j += 1;
    }
    // PDF 分页会重复分区标题（如每页「项目经历 Projects」）；同标题同类型视为续页，不新建分区
    const continuation = !!lastHeading
      && lastHeading.type === heading.type
      && lastHeading.title === heading.title
      && blocks[i]!.source.kind === 'pdf'
      && lastHeadingPage !== blocks[i]!.source.page;
    let section: DraftSection;
    if (continuation) {
      section = builder.sections[builder.sections.length - 1]!;
    } else {
      section = {
        id: `section-${blocks[i]!.id}`,
        type: heading.type,
        title: heading.title,
        fields: [],
        entries: [],
      };
    }
    builder.setDest([blocks[i]!.id], heading.title);
    if (heading.type === 'basic') parseBasic(builder, section, content);
    else if (heading.type === 'skill' && !skillNeedsEntryFallback(content)) parseSkills(builder, section, content);
    else if (heading.type === 'skill') { section.type = 'custom'; parseEntries(builder, section, content, true); }
    else parseEntries(builder, section, content);
    if (!continuation) builder.sections.push(section);
    lastHeading = heading;
    lastHeadingPage = blocks[i]!.source.page;
    i = j;
  }

  // 2) 页头/标题/姓名（显式「姓名」字段优先；空值也算显式）
  const profileMerge = mergeProfile(builder, preamble);
  const headerContacts = profileMerge.contacts;

  // 3) 基础字段兜底：确保 basic 分区与「姓名」字段存在
  let basic = builder.sections.find((s) => s.type === 'basic');
  if (!basic) {
    basic = { id: 'section-basic', type: 'basic', title: '基本信息', fields: [], entries: [] };
    builder.sections.unshift(basic);
  }
  if (!basic.fields.some((f) => f.label === '姓名')) {
    basic.fields.unshift({ id: 'field-name-empty', label: '姓名', value: '', blockIds: [] });
  }

  const nameFieldValue = basic.fields.find((f) => f.label === '姓名')?.value ?? '';
  const headlineValue = basic.fields.find((f) => f.label === '求职意向')?.value;
  const basicContact = basic.fields.find((f) => f.label === '联系方式')?.value;
  const contactParts = [basicContact, ...headerContacts].filter((x): x is string => !!x).map(norm);
  const finalProfile: DraftProfile = {
    name: nameFieldValue,
    ...(headlineValue || profileMerge.headline ? { headline: headlineValue || profileMerge.headline } : {}),
    // 基本信息联系方式优先；页头兼容项（如邮箱）合并保留，真正冲突项已在 inbox
    ...(contactParts.length ? { contactLine: contactParts.join(' · ') } : {}),
  };

  // 标题：页头首行若为「个人简历」等只作文档标题，不参与姓名
  const title = preambleTitle(preamble, finalProfile.name);
  const draft: ImportDraft = {
    title,
    profile: finalProfile,
    sections: builder.sections,
    inbox: builder.inbox,
    raw: builder.raw,
    issues: builder.issues,
    sourcePages: ctx.sourcePages,
    extractedPages: ctx.extractedPages,
  };
  if (builder.inbox.length) {
    // 每个未归类块已有 issue；这里不再重复汇总
  }
  return draft;
}

function preambleTitle(preamble: ImportBlock[], name: string): string {
  const first = preamble.map((b) => norm(b.text)).find(Boolean) ?? '';
  if (TITLE_LIKE.test(first)) return first;
  return name || '导入的简历';
}

/**
 * 页头合并：姓名/意向/联系方式 → basic 字段或 profile；
 * 双联系方式：basic 已有联系方式时，页头那条进待整理并标 duplicate-contact。
 */
/**
 * 页头合并：先落显式 key:value 字段，再推断裸姓名/意向；联系方式按类型合并，
 * 同类型不同值才进待整理并标 duplicate-contact。返回已合并进 profile 的页头联系方式。
 */
interface ProfileMergeResult {
  contacts: string[];
  headline?: string;
}

function mergeProfile(builder: Builder, preamble: ImportBlock[]): ProfileMergeResult {
  if (!preamble.length) return { contacts: [] };
  let basic = builder.sections.find((s) => s.type === 'basic');
  if (!basic) {
    basic = { id: 'section-basic', type: 'basic', title: '基本信息', fields: [], entries: [] };
    builder.sections.unshift(basic);
  }
  const lines = preamble.map((b) => ({ block: b, text: norm(b.text) })).filter((x) => x.text);
  if (!lines.length) return { contacts: [] };

  const used = new Set<string>();
  const titleLine = lines.find((x) => TITLE_LIKE.test(x.text) && !hasContactEvidence(x.text));
  if (titleLine) {
    builder.setDest([titleLine.block.id], '文档标题');
    used.add(titleLine.block.id);
  }
  const nonTitle = lines.filter((x) => !TITLE_LIKE.test(x.text));
  const contacts = nonTitle.filter((x) => hasContactEvidence(x.text));
  const keyLines = nonTitle.filter((x) => !contacts.includes(x) && keyOf(x.text));
  const nameLine = nonTitle.find((x) => !contacts.includes(x) && !keyOf(x.text));
  const headlineLine = nonTitle.find((x) => x !== nameLine && !contacts.includes(x) && !keyOf(x.text));

  // 1) 显式 key:value 先落位（包括无「基本信息」标题时的「姓名：张三」）
  for (const line of keyLines) {
    const kv = keyOf(line.text)!;
    used.add(line.block.id);
    const existing = basic.fields.find((f) => f.label === kv.label);
    if (!existing) {
      builder.addField(basic, line.block, kv.label, kv.value);
    } else if (norm(existing.value) === norm(kv.value)) {
      builder.setDest([line.block.id], basic.title);
    } else {
      builder.addInbox(line.block, `页头「${kv.label}」与基本信息里的${kv.label}不同，未采用页头这条（原文保留）`);
    }
  }

  // 2) 显式字段优先，再考虑裸姓名/意向；冲突项进待整理
  if (nameLine) {
    used.add(nameLine.block.id);
    const basicName = basic.fields.find((f) => f.label === '姓名');
    if (!basicName) {
      builder.addField(basic, nameLine.block, '姓名', nameLine.text);
    } else if (norm(basicName.value) === norm(nameLine.text)) {
      builder.setDest([nameLine.block.id], basic.title);
    } else {
      builder.addInbox(nameLine.block, '页头姓名与基本信息里的姓名不同，未采用页头这条（原文保留）');
    }
  }
  if (headlineLine) {
    used.add(headlineLine.block.id);
    const basicHeadline = basic.fields.find((f) => f.label === '求职意向');
    if (!basicHeadline) {
      builder.addField(basic, headlineLine.block, '求职意向', headlineLine.text);
    } else if (norm(basicHeadline.value) === norm(headlineLine.text)) {
      builder.setDest([headlineLine.block.id], basic.title);
    } else {
      builder.addInbox(headlineLine.block, '页头求职意向与基本信息里的求职意向不同，未采用页头这条（原文保留）');
    }
  }

  // 3) 联系方式：同类型同值=已表示；不同类型（手机+邮箱）合并；同类型不同值=冲突进待整理
  const headerContacts: string[] = [];
  let headerHeadline: string | undefined;
  const baseContact = basic.fields.find((f) => f.label === '联系方式');
  const seen = new Set<string>();
  if (baseContact && norm(baseContact.value)) {
    for (const part of contactPartsOf(baseContact.value)) seen.add(`${part.kind}:${part.key}`);
  }
  for (const c of contacts) {
    used.add(c.block.id);
    const parts = contactPartsOf(c.text);
    const fresh = parts.filter((p) => !seen.has(`${p.kind}:${p.key}`));
    const conflicts = fresh.some((p) => p.kind !== 'other' && [...seen].some((k) => k.startsWith(`${p.kind}:`)));
    if (conflicts) {
      builder.addInbox(c.block);
      builder.issues.push({
        id: `duplicate-contact-${c.block.id}`,
        kind: 'duplicate-contact',
        message: '页头联系方式与基本信息里的联系方式不同，已保留在待整理内容',
        blockIds: [c.block.id],
      });
      builder.setDest([c.block.id], '待整理内容');
      continue;
    }
    for (const part of fresh) {
      seen.add(`${part.kind}:${part.key}`);
      headerContacts.push(part.display);
    }
    // 同一行联系方式之外的文字（学校/英语/地址等）不能丢：优先进页头副标题，否则进附加信息
    const residue = contactResidueOf(c.text);
    if (residue) {
      if (!headerHeadline && !basic.fields.some((f) => f.label === '求职意向')) headerHeadline = residue;
      else builder.addField(basic, c.block, '附加信息', residue);
    }
    builder.setDest([c.block.id], basic.title);
  }

  // 4) 其余页头行：key:value 已落；裸行仍进「附加信息」，不丢
  for (const x of lines) {
    if (used.has(x.block.id)) continue;
    const kv = keyOf(x.text);
    if (kv) builder.addField(basic, x.block, kv.label, kv.value);
    else builder.addField(basic, x.block, '附加信息', x.text);
  }
  return { contacts: headerContacts, ...(headerHeadline ? { headline: headerHeadline } : {}) };
}

export const heuristicStructurer: ImportStructurer = {
  structure: async (blocks, ctx) => structureHeuristic(blocks, ctx),
};
