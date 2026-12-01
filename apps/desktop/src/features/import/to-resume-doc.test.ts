import { describe, expect, it } from 'vitest';
import { structureHeuristic, type ImportBlock } from '@fairlens/core';
import { ResumeDoc } from '@fairlens/shared';
import { toResumeDoc } from './to-resume-doc.js';

const block = (id: string, text: string, kind: ImportBlock['kind'] = 'paragraph'): ImportBlock => ({
  id, text, kind, source: { kind: 'paste', index: Number(id.slice(1)) || 1 },
});
let n = 0;
const newId = () => `id${String(++n).padStart(10, '0')}`;

describe('草稿 → ResumeDoc', () => {
  it('空姓名 + 标题保留；基本信息核心字段归页头，不重复渲染', () => {
    const draft = structureHeuristic([
      block('b1', '个人简历'), block('b2', '基本信息'), block('b3', '姓名：'),
      block('b4', '联系方式：175-0000-0000'),
    ], { sourcePages: 1, extractedPages: 1, noTextPages: [] });
    const doc = toResumeDoc(draft, { newId });
    expect(doc.profile?.name).toBe('');
    expect(doc.profile?.contactLine).toBe('175-0000-0000');
    const basic = doc.sections.find((s) => s.type === 'basic')!;
    expect(basic.basicFields ?? []).toEqual([]);
    expect(ResumeDoc.safeParse(doc).success).toBe(true);
  });

  it('段落正文保持段落（kind=paragraph），不静默变成要点', () => {
    const draft = structureHeuristic([
      block('b1', '张三'), block('b2', '教育经历'),
      block('b3', '华中科技大学 · 软件工程 · 本科'), block('b4', '2022.09 – 2026.06'),
      block('b5', '* GPA 3.6/4.0', 'bullet'), block('b6', '一段说明文字'),
    ], { sourcePages: 1, extractedPages: 1, noTextPages: [] });
    const doc = toResumeDoc(draft, { newId });
    const edu = doc.sections.find((s) => s.type === 'education')!;
    const para = edu.entries.flatMap((e) => e.bullets).find((b) => b.kind === 'paragraph');
    expect(para?.runs[0]?.text).toContain('一段说明文字');
    expect(edu.entries.some((e) => e.bullets.some((b) => b.kind === undefined))).toBe(true);
    expect(ResumeDoc.safeParse(doc).success).toBe(true);
  });

  it('未归类内容成为真实「待整理内容」分区（段落保持段落）', () => {
    const draft = structureHeuristic([
      block('b1', '张三'), block('b2', '教育经历'), block('b6', '无法归类的一段'),
    ], { sourcePages: 1, extractedPages: 1, noTextPages: [] });
    draft.inbox.push({ id: 'inbox-x', text: '孤立段落', kind: 'paragraph', blockIds: ['b9'] });
    const doc = toResumeDoc(draft, { newId });
    const inbox = doc.sections.find((s) => s.type === 'inbox');
    expect(inbox?.title).toBe('待整理内容');
    expect(inbox?.entries.every((e) => e.org === '待整理')).toBe(true);
    expect(inbox?.entries.some((e) => e.bullets.some((b) => b.kind === 'paragraph' && b.runs[0]?.text === '孤立段落'))).toBe(true);
    expect(ResumeDoc.safeParse(doc).success).toBe(true);
  });

  it('zod 拒绝时抛出（不吞错误）', () => {
    const draft = structureHeuristic([block('b1', '张三')], { sourcePages: 1, extractedPages: 1, noTextPages: [] });
    expect(() => toResumeDoc(draft, { newId: () => 'bad' })).toThrow();
  });
});
