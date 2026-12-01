/**
 * 草稿 → ResumeDoc（m1.7）：最后一道 zod 校验。
 * 未归类内容进入真实分区「待整理内容」；不删除、不隐藏。
 */
import type { DraftEntry, DraftSection, ImportDraft } from '@fairlens/core';
import { ResumeDoc, type Entry, type Section } from '@fairlens/shared';

export interface ConvertOptions {
  newId: () => string;
  templateId?: string;
}

const text = (value?: string) => (value ?? '').trim();

function entryOf(draft: DraftEntry, newId: () => string): Entry {
  return {
    id: newId(),
    ...(draft.plain ? { plain: true as const } : {}),
    ...(text(draft.org) ? { org: text(draft.org) } : {}),
    ...(text(draft.role) ? { role: text(draft.role) } : {}),
    ...(text(draft.start) ? { start: text(draft.start) } : {}),
    ...(text(draft.end) ? { end: text(draft.end) } : {}),
    ...(draft.ongoing ? { ongoing: true } : {}),
    bullets: draft.bullets
      .filter((b) => text(b.text))
      .map((b) => ({
        id: newId(),
        runs: [{ text: text(b.text) }],
        ...(b.depth && b.depth > 0 ? { depth: b.depth } : {}),
        ...(b.kind === 'paragraph' ? { kind: 'paragraph' as const } : {}),
      })),
  };
}

function sectionOf(draft: DraftSection, newId: () => string): Section {
  const section: Section = {
    id: newId(),
    type: text(draft.type) || 'custom',
    title: text(draft.title) || '未命名分区',
    entries: draft.entries.map((e) => entryOf(e, newId)),
  };
  if (draft.fields.length) {
    // 姓名/求职意向/联系方式归页头 profile（单一来源，避免画布重复渲染）
    const CORE_LABELS = new Set(['姓名', '求职意向', '联系方式']);
    const fields = draft.fields.filter((f) => text(f.label) && !(section.type === 'basic' && CORE_LABELS.has(text(f.label))));
    if (fields.length) {
      section.basicFields = fields.map((f) => ({ id: newId(), label: text(f.label), value: f.value }));
    }
  }
  if (draft.skills?.length) {
    section.skills = draft.skills
      .filter((g) => text(g.name))
      .map((g) => ({ id: newId(), name: text(g.name), items: g.items.map((x) => text(x)).filter(Boolean) }));
  }
  return section;
}

export function toResumeDoc(draft: ImportDraft, opts: ConvertOptions): ResumeDoc {
  const sections: Section[] = draft.sections.map((s) => sectionOf(s, opts.newId));
  if (draft.inbox.length) {
    sections.push({
      id: opts.newId(),
      type: 'inbox',
      title: '待整理内容',
      entries: draft.inbox
        .filter((b) => text(b.text))
        .map((b) => ({
          id: opts.newId(),
          // 待整理块没有机构/职位；给一个真实标签，避免纸面印出「机构名称」占位
          org: '待整理',
          bullets: [{
            id: opts.newId(),
            runs: [{ text: text(b.text) }],
            ...(b.kind === 'paragraph' ? { kind: 'paragraph' as const } : {}),
          }],
        })),
    });
  }
  if (!sections.length) {
    sections.push({ id: opts.newId(), type: 'basic', title: '基本信息', entries: [] });
  }
  const profile = {
    name: draft.profile.name ?? '',
    ...(text(draft.profile.headline) ? { headline: text(draft.profile.headline) } : {}),
    ...(text(draft.profile.contactLine) ? { contactLine: text(draft.profile.contactLine) } : {}),
  };
  return ResumeDoc.parse({
    templateId: opts.templateId ?? 'tpl-classic',
    profile,
    sections,
  });
}
