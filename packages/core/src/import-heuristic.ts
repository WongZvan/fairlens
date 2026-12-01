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
};

const TITLE_LIKE = /^(个人简历|求职简历|简历|resume|cv)$/i;
const CONTACT_LIKE = /(\d{2,}|@|电话|手机|邮箱|联系方式|微信|地址|现居|所在地)/;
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

const norm = (text: string) => text.replace(/\s+/g, ' ').trim();
const keyOf = (text: string) => {
  const m = norm(text).match(/^(.{1,10})[：:]\s*(.*)$/);
  return m ? { label: norm(m[1]!), value: norm(m[2]!) } : null;
};

/** 年月内部允许 `-`（2024-01），区间分隔符另含 en dash/波浪/至到 */
const YM = '(?:19|20)\\d{2}(?:[./年-](?:0?[1-9]|1[0-2])月?(?:[./-](?:0?[1-9]|[12]\\d|3[01]))?)?';
const DATE_RANGE = new RegExp(`(${YM})(?![0-9])\\s*(?:[–—\\-~至到]\\s*(${YM}(?![0-9])|至今|现在))?`);

export function parseDateRangeText(text: string): { start?: string; end?: string; ongoing?: boolean } | null {
  const m = norm(text).match(DATE_RANGE);
  if (!m) return null;
  const start = m[1] ?? undefined;
  const rawEnd = m[2] ?? undefined;
  const ongoing = !!rawEnd && /至今|现在/.test(rawEnd);
  return {
    ...(start ? { start } : {}),
    ...(rawEnd && !ongoing ? { end: rawEnd } : {}),
    ...(ongoing ? { ongoing: true } : {}),
  };
}

const isDateOnly = (text: string) => {
  const r = parseDateRangeText(text);
  if (!r) return false;
  return norm(text).replace(DATE_RANGE, '').replace(/[（(].*?[）)]/g, '').trim() === '';
};

function entryFromLine(text: string): DraftEntry | null {
  const clean = norm(text);
  if (!clean || clean.startsWith('•')) return null;
  const date = parseDateRangeText(clean);
  const hasSeparator = /[·|｜]/.test(clean);
  if (!date && !hasSeparator) return null;
  const parts = clean
    .replace(DATE_RANGE, '')
    .split(/[·|｜]/)
    .map((p) => norm(p))
    .filter(Boolean);
  if (!parts.length) return null;
  const org = parts[0];
  const role = parts.slice(1).join(' · ') || undefined;
  return {
    id: '',
    ...(org ? { org } : {}),
    ...(role ? { role } : {}),
    ...(date?.start ? { start: date.start } : {}),
    ...(date?.end ? { end: date.end } : {}),
    ...(date?.ongoing ? { ongoing: true } : {}),
    bullets: [],
  };
}

function sectionHeadingFor(block: ImportBlock, index: number, blocks: ImportBlock[]): { type: string; title: string } | null {
  const text = norm(block.text);
  if (!text) return null;
  const alias = SECTION_ALIASES[text];
  if (alias) return alias;
  if (TITLE_LIKE.test(text)) return null;
  if (block.kind === 'heading') return { type: 'custom', title: text };
  // 粘贴文本没有样式：只把“后面紧跟要点或条目行”的短行当自定义分区标题，
  // 避免把姓名/求职意向等页头行误判成分区。
  if (block.kind !== 'bullet' && text.length <= 12 && !/[：:，。；]|的|了|是|在|有/.test(text) && !parseDateRangeText(text) && !/[·|｜]/.test(text)) {
    const next = blocks[index + 1];
    if (next && (next.kind === 'bullet' || entryFromLine(next.text))) return { type: 'custom', title: text };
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
    this.inbox.push({ id: idOf('inbox', block), text: norm(block.text), blockIds: [block.id] });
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

  addBullet(entry: DraftEntry, block: ImportBlock): void {
    entry.bullets.push({ id: idOf('bullet', block), text: norm(block.text), depth: block.depth, blockIds: [block.id] });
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
    if (block.kind === 'bullet' || /^[•\-·◆]\s*/.test(text)) {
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

function splitItems(value: string): string[] {
  return value
    .split(/[、,，/]/)
    .map((x) => norm(x))
    .filter(Boolean);
}

function parseEntries(builder: Builder, section: DraftSection, blocks: ImportBlock[]): void {
  let current: DraftEntry | null = null;
  for (const block of blocks) {
    const text = norm(block.text);
    if (!text) continue;
    const kv = keyOf(text);
    if (kv && section.type === 'basic') {
      builder.addField(section, block, kv.label, kv.value);
      continue;
    }
    if (block.kind === 'bullet' || /^[•\-·◆]\s*/.test(text)) {
      const content = text.replace(/^[•\-·◆]\s*/, '');
      if (!current) {
        current = { id: idOf('entry', block), bullets: [] };
        section.entries.push(current);
      }
      builder.addBullet(current, { ...block, text: content, kind: 'bullet' });
      builder.setDest([block.id], section.title);
      continue;
    }
    if (isDateOnly(text)) {
      if (current) {
        const d = parseDateRangeText(text);
        if (d?.start) current.start = d.start;
        if (d?.end) current.end = d.end;
        if (d?.ongoing) current.ongoing = true;
        builder.setDest([block.id], section.title);
      } else {
        builder.addInbox(block, '只有日期但找不到对应条目');
      }
      continue;
    }
    const entry = entryFromLine(text);
    if (entry) {
      entry.id = idOf('entry', block);
      section.entries.push(entry);
      current = entry;
      builder.setDest([block.id], section.title);
      continue;
    }
    if (current) {
      builder.addBullet(current, block);
      builder.setDest([block.id], section.title);
    } else {
      builder.addInbox(block, `「${section.title}」里无法确定条目归属的行`);
    }
  }
}

export function structureHeuristic(blocks: ImportBlock[], ctx: ImportContext): ImportDraft {
  const builder = new Builder(blocks, ctx);
  const firstHeading = blocks.findIndex((b) => sectionHeadingFor(b, blocks.indexOf(b), blocks));
  const preamble = firstHeading < 0 ? blocks.slice() : blocks.slice(0, firstHeading);

  // 1) 分区
  let i = firstHeading < 0 ? blocks.length : firstHeading;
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
    const section: DraftSection = {
      id: `section-${blocks[i]!.id}`,
      type: heading.type,
      title: heading.title,
      fields: [],
      entries: [],
    };
    builder.setDest([blocks[i]!.id], heading.title);
    if (heading.type === 'basic') parseBasic(builder, section, content);
    else if (heading.type === 'skill') parseSkills(builder, section, content);
    else parseEntries(builder, section, content);
    builder.sections.push(section);
    i = j;
  }

  // 2) 页头/标题/姓名（显式「姓名」字段优先；空值也算显式）
  const headerContacts = mergeProfile(builder, preamble);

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
    ...(headlineValue ? { headline: headlineValue } : {}),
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
function mergeProfile(builder: Builder, preamble: ImportBlock[]): string[] {
  if (!preamble.length) return [];
  let basic = builder.sections.find((s) => s.type === 'basic');
  if (!basic) {
    basic = { id: 'section-basic', type: 'basic', title: '基本信息', fields: [], entries: [] };
    builder.sections.unshift(basic);
  }
  const lines = preamble.map((b) => ({ block: b, text: norm(b.text) })).filter((x) => x.text);
  if (!lines.length) return [];

  const used = new Set<string>();
  const titleLine = lines.find((x) => TITLE_LIKE.test(x.text) && !CONTACT_LIKE.test(x.text));
  if (titleLine) {
    builder.setDest([titleLine.block.id], '文档标题');
    used.add(titleLine.block.id);
  }
  const nonTitle = lines.filter((x) => !TITLE_LIKE.test(x.text));
  const contacts = nonTitle.filter((x) => CONTACT_LIKE.test(x.text) || EMAIL.test(x.text));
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
    builder.setDest([c.block.id], basic.title);
  }

  // 4) 其余页头行：key:value 已落；裸行仍进「附加信息」，不丢
  for (const x of lines) {
    if (used.has(x.block.id)) continue;
    const kv = keyOf(x.text);
    if (kv) builder.addField(basic, x.block, kv.label, kv.value);
    else builder.addField(basic, x.block, '附加信息', x.text);
  }
  return headerContacts;
}

export const heuristicStructurer: ImportStructurer = {
  structure: async (blocks, ctx) => structureHeuristic(blocks, ctx),
};
