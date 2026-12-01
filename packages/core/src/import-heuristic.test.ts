import { describe, expect, it } from 'vitest';
import type { ImportBlock, ImportContext } from './import.js';
import { heuristicStructurer, parseDateRangeText, structureHeuristic } from './import-heuristic.js';

const ctx = (over: Partial<ImportContext> = {}): ImportContext => ({
  sourcePages: 1,
  extractedPages: 1,
  noTextPages: [],
  ...over,
});

const b = (id: string, text: string, kind: ImportBlock['kind'] = 'paragraph'): ImportBlock => ({
  id,
  text,
  kind,
  source: { kind: 'paste', index: Number(id.replace(/\D/g, '')) || 1 },
});

describe('启发式结构器：姓名/标题', () => {
  it('首行「个人简历」+ 显式空姓名：标题保留、姓名保持为空', () => {
    const blocks = [b('b1', '个人简历'), b('b2', '基本信息'), b('b3', '姓名：'), b('b4', '联系方式：175-0000-0000')];
    const draft = structureHeuristic(blocks, ctx());
    expect(draft.title).toBe('个人简历');
    expect(draft.profile.name).toBe('');
    const basic = draft.sections.find((s) => s.type === 'basic')!;
    expect(basic.fields.find((f) => f.label === '姓名')).toMatchObject({ value: '' });
    expect(draft.raw.find((r) => r.id === 'b1')!.dest).toBe('文档标题');
    expect(draft.raw.find((r) => r.id === 'b3')!.dest).toBe('基本信息');
  });

  it('首行「个人简历」+ 显式姓名张三：显式字段优先，只有一个 basic/姓名', () => {
    const blocks = [b('b1', '个人简历'), b('b2', '基本信息'), b('b3', '姓名：张三'), b('b4', '联系方式：175-0000-0000')];
    const draft = structureHeuristic(blocks, ctx());
    expect(draft.title).toBe('个人简历');
    expect(draft.profile.name).toBe('张三');
    const basics = draft.sections.filter((s) => s.type === 'basic');
    expect(basics).toHaveLength(1);
    expect(basics[0]!.fields.filter((f) => f.label === '姓名')).toHaveLength(1);
  });

  it('无分区标题的简单粘贴：首行作为姓名，正文进待整理而不是丢', () => {
    const blocks = [b('b1', '周测试'), b('b2', '后端工程师'), b('b3', '175-0000-0000'), b('b4', '一段没有分区的内容')];
    const draft = structureHeuristic(blocks, ctx());
    expect(draft.profile.name).toBe('周测试');
    expect(draft.title).toBe('周测试');
    const retained =
      draft.inbox.some((x) => x.text.includes('没有分区')) ||
      draft.sections.some((sec) => sec.fields.some((f) => f.value.includes('没有分区')));
    expect(retained).toBe(true);
  });

  it('页头联系方式与基本信息联系方式不同：基本信息被采用，页头那条进待整理并标疑点', () => {
    const blocks = [
      b('b1', '张三'),
      b('b2', '电话：138-0000-0000'),
      b('b3', '基本信息'),
      b('b4', '姓名：张三'),
      b('b5', '联系方式：139-0000-0000'),
      b('b6', '教育经历'),
      b('b7', '华中科技大学 · 软件工程 · 本科'),
      b('b8', '2022.09 – 2026.06'),
      b('b9', '• GPA 3.6/4.0'),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const basic = draft.sections.find((s) => s.type === 'basic')!;
    expect(basic.fields.find((f) => f.label === '联系方式')!.value).toBe('139-0000-0000');
    expect(draft.inbox.some((x) => x.text.includes('138-0000-0000'))).toBe(true);
    expect(draft.raw.find((r) => r.id === 'b2')!.dest).toBe('待整理内容');
    expect(draft.issues.filter((i) => i.kind === 'duplicate-contact')).toHaveLength(1);
    expect(draft.issues.filter((i) => i.kind === 'unclassified' && i.blockIds?.includes('b2'))).toHaveLength(0);
  });

  it('页头姓名/求职意向与显式字段不同：显式字段优先，页头那条进待整理不静默丢', () => {
    const blocks = [
      b('b1', '个人简历'),
      b('b2', '张三'),
      b('b3', '前端工程师'),
      b('b4', '基本信息'),
      b('b5', '姓名：李四'),
      b('b6', '求职意向：后端工程师'),
    ];
    const draft = structureHeuristic(blocks, ctx());
    expect(draft.title).toBe('个人简历');
    expect(draft.profile.name).toBe('李四');
    expect(draft.profile.headline).toBe('后端工程师');
    expect(draft.inbox.map((x) => x.text)).toEqual(expect.arrayContaining(['张三', '前端工程师']));
    expect(draft.raw.find((r) => r.id === 'b2')!.dest).toBe('待整理内容');
    expect(draft.raw.find((r) => r.id === 'b3')!.dest).toBe('待整理内容');
  });

  it('页头手机+邮箱且无基本信息标题：两条都进 profile.contactLine，不静默丢', () => {
    const blocks = [
      b('b1', '张三'),
      b('b2', '电话：138-0000-0000'),
      b('b3', '邮箱：zhang@example.com'),
      b('b4', '教育经历'),
      b('b5', '华中科技大学 · 软件工程 · 本科'),
      b('b6', '2022.09 – 2026.06'),
    ];
    const draft = structureHeuristic(blocks, ctx());
    expect(draft.profile.name).toBe('张三');
    expect(draft.profile.contactLine).toContain('138-0000-0000');
    expect(draft.profile.contactLine).toContain('zhang@example.com');
    expect(draft.inbox).toHaveLength(0);
    expect(draft.issues).toHaveLength(0);
    expect(draft.raw.find((r) => r.id === 'b2')!.dest).toBe('基本信息');
    expect(draft.raw.find((r) => r.id === 'b3')!.dest).toBe('基本信息');
  });

  it('重复邮箱 + 手机号同一行：手机号不被去重逻辑带走', () => {
    const blocks = [
      b('b1', '张三'),
      b('b2', '邮箱：zhang@example.com'),
      b('b3', '手机：138-0000-0000 / zhang@example.com'),
      b('b4', '教育经历'),
      b('b5', '华中科技大学 · 软件工程 · 本科'),
    ];
    const draft = structureHeuristic(blocks, ctx());
    expect(draft.profile.contactLine).toContain('zhang@example.com');
    expect(draft.profile.contactLine).toContain('138-0000-0000');
    expect(draft.inbox).toHaveLength(0);
    expect(draft.issues).toHaveLength(0);
    expect(draft.raw.find((r) => r.id === 'b3')!.dest).toBe('基本信息');
  });

  it('无基本信息标题时显式姓名/意向优先，裸页头姓名冲突进待整理', () => {
    const blocks = [
      b('b1', '张三'),
      b('b2', '姓名：李四'),
      b('b3', '求职意向：后端工程师'),
      b('b4', '教育经历'),
      b('b5', '华中科技大学 · 软件工程 · 本科'),
    ];
    const draft = structureHeuristic(blocks, ctx());
    expect(draft.profile.name).toBe('李四');
    expect(draft.profile.headline).toBe('后端工程师');
    expect(draft.inbox.some((x) => x.text === '张三')).toBe(true);
  });

  it('日期解析支持年月内部连字符与区间分隔符', () => {
    expect(parseDateRangeText('2024-01 – 2024-06')).toEqual({ start: '2024-01', end: '2024-06' });
    expect(parseDateRangeText('2024-01 - 2024-06')).toEqual({ start: '2024-01', end: '2024-06' });
    expect(parseDateRangeText('2024.01 – 至今')).toEqual({ start: '2024.01', ongoing: true });
    expect(parseDateRangeText('2024-2026')).toEqual({ start: '2024', end: '2026' });
    expect(parseDateRangeText('2024-10 – 2024-12')).toEqual({ start: '2024-10', end: '2024-12' });
    expect(parseDateRangeText('2024.01 – 2024.12')).toEqual({ start: '2024.01', end: '2024.12' });
  });

  it('条目行含 2024-01 – 2024-06：日期整体剥离，剩余片段不拼进职位', () => {
    const blocks = [
      b('b1', '教育经历'),
      b('b2', '华中科技大学 · 软件工程 2024-01 – 2024-06'),
      b('b3', '• GPA 3.6/4.0', 'bullet'),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const entry = draft.sections.find((s) => s.type === 'education')!.entries[0]!;
    expect(entry.org).toBe('华中科技大学');
    expect(entry.role).toBe('软件工程');
    expect(entry.start).toBe('2024-01');
    expect(entry.end).toBe('2024-06');
  });

  it('9 条经历日期 2024.01 – 2024.12 完整解析：不产生第 10 条、日期与成果归属正确', () => {
    const blocks: ImportBlock[] = [b('b1', '张三'), b('b2', '实习经历')];
    for (let i = 1; i <= 9; i += 1) {
      blocks.push(b(`o${i}`, `公司${i} · 前端开发`));
      blocks.push(b(`d${i}`, '2024.01 – 2024.12'));
      blocks.push(b(`x${i}`, `• 成果${i}`, 'bullet'));
    }
    const draft = structureHeuristic(blocks, ctx());
    const section = draft.sections.find((s) => s.type === 'experience')!;
    expect(section.entries).toHaveLength(9);
    for (let i = 0; i < 9; i += 1) {
      const entry = section.entries[i]!;
      expect(entry.start).toBe('2024.01');
      expect(entry.end).toBe('2024.12');
      expect(entry.bullets).toHaveLength(1);
      expect(entry.bullets[0]!.text).toBe(`成果${i + 1}`);
    }
  });

  it('只有页头联系方式：进入 profile.contactLine，不重复造 basic 字段', () => {
    const blocks = [b('b1', '张三'), b('b2', '175-0000-0000')];
    const draft = structureHeuristic(blocks, ctx());
    expect(draft.profile.name).toBe('张三');
    expect(draft.profile.contactLine).toBe('175-0000-0000');
    const basic = draft.sections.find((s) => s.type === 'basic')!;
    expect(basic.fields.some((f) => f.label === '联系方式')).toBe(false);
  });
});

describe('启发式结构器：分区/条目/技能/原文去向', () => {
  const blocks = [
    b('b1', '张三'),
    b('b2', '基本信息'),
    b('b3', '姓名：张三'),
    b('b4', '求职意向：前端工程师'),
    b('b5', '教育经历'),
    b('b6', '华中科技大学 · 软件工程 · 本科'),
    b('b7', '2022.09 – 2026.06'),
    b('b8', '• GPA 3.6/4.0'),
    b('b9', '• 校级奖学金两次'),
    b('b10', '技能'),
    b('b11', '语言：TypeScript、JavaScript、SQL'),
    b('b12', '框架：React、Vite'),
    b('b13', '无法归类的一段话'),
  ];
  const draft = structureHeuristic(blocks, ctx());

  it('分区/条目/日期/要点正确', () => {
    const edu = draft.sections.find((s) => s.type === 'education')!;
    expect(edu.entries).toHaveLength(1);
    expect(edu.entries[0]).toMatchObject({ org: '华中科技大学', role: '软件工程 · 本科', start: '2022.09', end: '2026.06' });
    expect(edu.entries[0]!.bullets.map((x) => x.text)).toEqual(['GPA 3.6/4.0', '校级奖学金两次']);
  });

  it('技能按 key:value 分组', () => {
    const skill = draft.sections.find((s) => s.type === 'skill')!;
    expect(skill.skills!.map((g) => g.name)).toEqual(['语言', '框架']);
    expect(skill.skills![0]!.items).toEqual(['TypeScript', 'JavaScript', 'SQL']);
  });

  it('每个原文块都有去向；未归类进 inbox 并标疑点', () => {
    for (const raw of draft.raw) expect(raw.dest).toBeTruthy();
    expect(draft.inbox.some((x) => x.text.includes('无法归类'))).toBe(true);
    expect(draft.issues.some((i) => i.kind === 'unclassified')).toBe(true);
    expect(draft.raw.find((r) => r.id === 'b13')!.dest).toBe('待整理内容');
  });

  it('无文字页进入 issues 并保留来源页数', () => {
    const d = structureHeuristic([b('b1', '张三')], ctx({ sourcePages: 3, extractedPages: 2, noTextPages: [2] }));
    expect(d.sourcePages).toBe(3);
    expect(d.extractedPages).toBe(2);
    expect(d.issues.some((i) => i.kind === 'no-text-page' && i.page === 2)).toBe(true);
  });
});

describe('ImportStructurer 接口留槽', () => {
  it('heuristicStructurer 通过 Promise 接口返回同一草稿，m3.5 可替换为异步 LLM', async () => {
    const blocks = [b('b1', '张三'), b('b2', '教育经历'), b('b3', '华中科技大学')];
    const draft = await heuristicStructurer.structure(blocks, ctx());
    expect(draft.profile.name).toBe('张三');
    expect(draft.sections.some((s) => s.title === '教育经历')).toBe(true);
  });
});
