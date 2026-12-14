import { describe, expect, it } from 'vitest';
import type { ImportBlock, ImportContext } from './import.js';
import { heuristicStructurer, parseDateInput, parseDateRangeText, structureHeuristic } from './import-heuristic.js';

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
      b('b9', '* GPA 3.6/4.0', 'bullet'),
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
    expect(parseDateRangeText('2024')).toEqual({ start: '2024' });
    expect(parseDateRangeText('2024.11')).toEqual({ start: '2024.11' });
    expect(parseDateRangeText('2024-11')).toEqual({ start: '2024-11' });
    expect(parseDateRangeText('2024-11 – 2025-01')).toEqual({ start: '2024-11', end: '2025-01' });
    expect(parseDateRangeText('Jan 2022 – Present')).toEqual({ start: 'Jan 2022', ongoing: true });
    expect(parseDateRangeText('2022 Jan - Present')).toEqual({ start: '2022 Jan', ongoing: true });
    expect(parseDateInput('2022 Jan - Present')).toEqual({ start: '2022 Jan', ongoing: true });
    expect(parseDateInput('Fall 2024 (expected)')).toBeNull();
    expect(parseDateRangeText('2019 – 2022')).toEqual({ start: '2019', end: '2022' });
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
      blocks.push(b(`x${i}`, `* 成果${i}`, 'bullet'));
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
    b('b8', '* GPA 3.6/4.0', 'bullet'),
    b('b9', '* 校级奖学金两次', 'bullet'),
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

describe('启发式结构器：原文件内容结构（#132）', () => {
  const pdf = (id: string, text: string, over: Partial<ImportBlock> = {}): ImportBlock => ({
    id,
    text,
    kind: 'paragraph',
    source: { kind: 'pdf', page: over.source?.page ?? 1, index: Number(id.replace(/\D/g, '')) || 1 },
    rawText: over.marker ? `${over.marker} ${text}` : text,
    ...over,
  });

  it('标题去尾部英文归一：个人简介 Intro / 专业技能 Skills / 工作经历 Experience', () => {
    const blocks = [
      pdf('b1', '张三'),
      pdf('b2', '个人简介 Intro'),
      pdf('b3', '一段介绍正文。'),
      pdf('b4', '专业技能 Skills'),
      pdf('b5', '语言：TypeScript'),
      pdf('b6', '工作经历 Experience'),
      pdf('b7', '某某公司 · 前端开发'),
      pdf('b8', '2024.01 – 2024.12'),
      pdf('b9', '负责端到端交付', { kind: 'bullet', marker: '•' }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    expect(draft.sections.map((s) => s.title).filter((t) => t !== '基本信息')).toEqual(['个人简介', '专业技能', '工作经历']);
    const summary = draft.sections.find((x) => x.title === '个人简介')!;
    expect(summary.entries[0]?.plain).toBe(true);
    expect(summary.entries[0]?.bullets[0]).toMatchObject({ kind: 'paragraph', text: '一段介绍正文。' });
  });

  it('公司/职位/日期分三行：缓冲成一个条目（不把公司/职位丢进待整理）', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', 'XXXX科技有限公司'),
      pdf('b3', '人工智能应用开发工程师'),
      pdf('b4', '2024-10 – 2026-09'),
      pdf('b5', '交付大模型项目', { kind: 'bullet', marker: '•' }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries).toHaveLength(1);
    expect(exp.entries[0]).toMatchObject({
      org: 'XXXX科技有限公司',
      role: '人工智能应用开发工程师',
      start: '2024-10',
      end: '2026-09',
    });
    expect(exp.entries[0]!.bullets[0]!.text).toBe('交付大模型项目');
    expect(draft.inbox).toHaveLength(0);
  });

  it('PDF 页头混合行：手机/邮箱之外的学校/英语保留在页头副标题或附加信息', () => {
    const blocks = [
      pdf('b1', '张三'),
      pdf('b2', 'ABCDEFG@icloud.com'),
      pdf('b3', '15600002991 英语 CET-6 516 西南大学 · 211院校 · 人工智能专业 3/121'),
      pdf('b4', '个人简介'),
      pdf('b5', '正文。'),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const allText = JSON.stringify(draft);
    expect(draft.profile.contactLine).toContain('15600002991');
    expect(allText).toContain('西南大学');
    expect(allText).toContain('英语 CET-6');
  });

  it('跨页重复同标题按续页合并，不生成多个「项目经历」', () => {
    const blocks = [
      pdf('b1', '项目经历', { source: { kind: 'pdf', page: 1, index: 1 } }),
      pdf('b2', '项目 A · 前端', { source: { kind: 'pdf', page: 1, index: 2 } }),
      pdf('b3', '2024.01 – 2024.06', { source: { kind: 'pdf', page: 1, index: 3 } }),
      pdf('b4', '成果 A', { kind: 'bullet', marker: '•', source: { kind: 'pdf', page: 1, index: 4 } }),
      pdf('b5', '项目经历', { source: { kind: 'pdf', page: 2, index: 1 } }),
      pdf('b6', '项目 B · 后端', { source: { kind: 'pdf', page: 2, index: 2 } }),
      pdf('b7', '2024.07 – 2024.12', { source: { kind: 'pdf', page: 2, index: 3 } }),
      pdf('b8', '成果 B', { kind: 'bullet', marker: '•', source: { kind: 'pdf', page: 2, index: 4 } }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const projects = draft.sections.filter((s) => s.title === '项目经历');
    expect(projects).toHaveLength(1);
    expect(projects[0]!.entries).toHaveLength(2);
  });

  it('PDF 段落按同 x/字号/行距合并为一条段落，blockIds 保留逐行原文', () => {
    const blocks = [
      pdf('b1', '个人简介'),
      pdf('b2', '第一行介绍，', { layout: { fontSize: 11, x: 50, y: 700, gap: 0 } }),
      pdf('b3', '第二行继续。', { layout: { fontSize: 11, x: 50, y: 686, gap: 14 } }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const plain = draft.sections.find((x) => x.title === '个人简介')!.entries[0]!;
    const paragraph = plain.bullets.find((b) => b.kind === 'paragraph')!;
    expect(paragraph.text).toBe('第一行介绍，第二行继续。');
    expect(paragraph.blockIds).toEqual(['b2', 'b3']);
  });

  it('PDF 原文件项目符号行不截断：带冒号的要点与续行合并成一条段落，下一条要点另起', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', 'XXXX科技有限公司 2024-10 – 2026-09', { layout: { fontSize: 10, x: 15, y: 801, gap: 16 } }),
      pdf('b3', '人工智能应用开发工程师', { layout: { fontSize: 10, x: 15, y: 783, gap: 18 } }),
      pdf('b4', '• 业务流程梳理：面向第三方商单业务，梳理需求到结案的全链路，', { layout: { fontSize: 10, x: 20, y: 662, gap: 18 } }),
      pdf('b5', '把原先分散在表格、聊天记录与邮件里的前置工作收敛到一次对话，', { layout: { fontSize: 10, x: 26.3, y: 647, gap: 15 } }),
      pdf('b6', '并用多智能体循环编排完成后续跟进。', { layout: { fontSize: 10, x: 26.3, y: 632, gap: 15 } }),
      pdf('b7', '• 多智能体架构：按业务职责边界划分角色', { layout: { fontSize: 10, x: 20, y: 611, gap: 21 } }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    const entry = exp.entries[0]!;
    expect(entry).toMatchObject({ org: 'XXXX科技有限公司', role: '人工智能应用开发工程师' });
    const paragraphs = entry.bullets.filter((b) => b.kind === 'paragraph');
    expect(paragraphs).toHaveLength(2);
    expect(paragraphs[0]!.text).toMatch(/^• 业务流程梳理：/);
    expect(paragraphs[0]!.text).toContain('并用多智能体循环编排完成后续跟进。');
    expect(paragraphs[0]!.blockIds).toEqual(['b4', 'b5', 'b6']);
    expect(paragraphs[1]!.text).toMatch(/^• 多智能体架构：/);
    expect(draft.inbox).toHaveLength(0);
  });

  it('原文件项目符号 + 子标题：技能区降级为普通分区，符号与长句都保留', () => {
    const blocks = [
      pdf('b1', '专业技能'),
      pdf('b2', 'Agent 与编排'),
      pdf('b3', '• 能独立实现 ReAct、Plan-and-Execute 等范式'),
      pdf('b4', '• 按角色拆分多智能体协作流程'),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const skill = draft.sections.find((x) => x.title === '专业技能')!;
    expect(skill.type).toBe('custom');
    const plain = skill.entries[0]!;
    expect(plain.plain).toBe(true);
    expect(plain.bullets.map((b) => b.kind)).toEqual(['paragraph', 'paragraph', 'paragraph']);
    expect(plain.bullets.map((b) => b.text)).toEqual([
      'Agent 与编排',
      '• 能独立实现 ReAct、Plan-and-Execute 等范式',
      '• 按角色拆分多智能体协作流程',
    ]);
    expect(draft.inbox).toHaveLength(0);
  });

  it('专业技能为「子标题+要点」时降级为普通分区，保留子标题与长要点', () => {
    const blocks = [
      pdf('b1', '专业技能'),
      pdf('b2', 'Agent 与编排'),
      pdf('b3', '能独立实现 ReAct、Plan-and-Execute 等范式', { kind: 'bullet', marker: '•' }),
      pdf('b4', '按角色拆分多智能体协作', { kind: 'bullet', marker: '•' }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const skill = draft.sections.find((x) => x.title === '专业技能')!;
    expect(skill.title).toBe('专业技能');
    expect(skill.type).toBe('custom');
    expect(skill.entries[0]).toMatchObject({ plain: true });
    expect(skill.entries[0]!.bullets.some((b) => b.kind === 'paragraph' && b.text.includes('Agent 与编排'))).toBe(true);
    expect(skill.entries[0]!.bullets.filter((b) => b.kind !== 'paragraph')).toHaveLength(2);
  });
});

describe('启发式结构器：#132 复核回归', () => {
  const pdf = (id: string, text: string, over: Partial<ImportBlock> = {}): ImportBlock => ({
    id,
    text,
    kind: 'paragraph',
    source: { kind: 'pdf', page: 1, index: 1 },
    layout: { fontSize: 10, x: 50, y: 800 - Number(id.replace(/\D/g, '')) * 16, gap: 16 },
    ...over,
  });

  it('两份工作同字号同距：正文续行不能吞掉第二份工作的条目头', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', '甲公司'),
      pdf('b3', '前端开发工程师'),
      pdf('b4', '2024-01 – 2024-06'),
      pdf('b5', '负责甲项目交付与维护'),
      pdf('b6', '乙科技有限公司'),
      pdf('b7', '后端开发工程师'),
      pdf('b8', '2024-07 – 2024-12'),
      pdf('b9', '负责乙项目架构与上线'),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries).toHaveLength(2);
    expect(exp.entries.map((e) => [e.org, e.role, e.start, e.end])).toEqual([
      ['甲公司', '前端开发工程师', '2024-01', '2024-06'],
      ['乙科技有限公司', '后端开发工程师', '2024-07', '2024-12'],
    ]);
    const texts = exp.entries.map((e) => e.bullets.map((b) => b.text));
    expect(texts[0]!.some((t) => t.includes('甲项目'))).toBe(true);
    expect(texts[0]!.some((t) => t.includes('乙项目'))).toBe(false);
    expect(texts[1]!.some((t) => t.includes('乙项目'))).toBe(true);
  });

  it('获奖年份：纯段落条目的日期必须作为可见正文，不能进隐藏条目头', () => {
    const blocks = [
      { id: 'p1', text: '获奖经历', kind: 'paragraph', source: { kind: 'paste', index: 1 } },
      { id: 'p2', text: '年度杰出员工', kind: 'bullet', marker: '•', source: { kind: 'paste', index: 2 } },
      { id: 'p3', text: '2024', kind: 'paragraph', source: { kind: 'paste', index: 3 } },
    ] as ImportBlock[];
    const draft = structureHeuristic(blocks, ctx());
    const awards = draft.sections.find((s) => s.title === '获奖经历')!;
    expect(awards.entries[0]!.plain).toBe(true);
    expect(awards.entries[0]!.start).toBeUndefined();
    expect(awards.entries[0]!.bullets.some((b) => b.kind === 'paragraph' && b.text === '2024')).toBe(true);
  });
});

describe('启发式结构器：#132 第六轮归属回归', () => {
  const pdf = (id: string, text: string, over: Partial<ImportBlock> = {}): ImportBlock => ({
    id,
    text,
    kind: 'paragraph',
    source: { kind: 'pdf', page: 1, index: 1 },
    layout: { fontSize: 10, x: 50, y: 800 - Number(id.replace(/\D/g, '')) * 16, gap: 16 },
    ...over,
  });

  it('前一份只有公司+日期、后一份公司/职位/日期三行：不串岗', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', '甲公司'),
      pdf('b3', '2024-01 – 2024-06'),
      pdf('b4', '乙科技有限公司'),
      pdf('b5', '后端开发工程师'),
      pdf('b6', '2024-07 – 2024-12'),
      pdf('b7', '负责乙项目上线', { kind: 'bullet', marker: '•' }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries.map((e) => [e.org, e.role, e.start, e.end])).toEqual([
      ['甲公司', undefined, '2024-01', '2024-06'],
      ['乙科技有限公司', '后端开发工程师', '2024-07', '2024-12'],
    ]);
    expect(exp.entries[0]!.bullets).toHaveLength(0);
    expect(exp.entries[1]!.bullets[0]!.text).toContain('乙项目');
  });

  it('普通短续行不被条目头保护误截断', () => {
    const blocks = [
      pdf('b1', '个人简介'),
      pdf('b2', '本人具备多年应用开发经验，专注于多 Agent 编排，', { layout: { fontSize: 10, x: 50, y: 700, gap: 0 } }),
      pdf('b3', '更远。', { layout: { fontSize: 10, x: 50, y: 684, gap: 16 } }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const plain = draft.sections.find((s) => s.title === '个人简介')!.entries[0]!;
    const paragraphs = plain.bullets.filter((b) => b.kind === 'paragraph');
    expect(paragraphs).toHaveLength(1);
    expect(paragraphs[0]!.text).toContain('更远。');
  });

  it.each([
    ['有项目符号', true],
    ['无项目符号', false],
  ])('获奖说明 + 独立年份（%s）：年份保持可见正文', (_label, withBullet) => {
    const blocks: ImportBlock[] = [
      { id: 'p1', text: '获奖经历', kind: 'paragraph', source: { kind: 'paste', index: 1 } },
      withBullet
        ? { id: 'p2', text: '年度杰出员工', kind: 'bullet', marker: '•', source: { kind: 'paste', index: 2 } }
        : { id: 'p2', text: '获得年度杰出员工称号', kind: 'paragraph', source: { kind: 'paste', index: 2 } },
      { id: 'p3', text: '2024', kind: 'paragraph', source: { kind: 'paste', index: 3 } },
    ];
    const draft = structureHeuristic(blocks, ctx());
    const awards = draft.sections.find((s) => s.title === '获奖经历')!;
    const entry = awards.entries[0]!;
    expect(entry.plain).toBe(true);
    expect(entry.start).toBeUndefined();
    expect(entry.bullets.some((b) => b.kind === 'paragraph' && b.text === '2024')).toBe(true);
  });
});

describe('启发式结构器：codex #133 复核回归', () => {
  const pdf = (id: string, text: string, over: Partial<ImportBlock> = {}): ImportBlock => ({
    id,
    text,
    kind: 'paragraph',
    source: { kind: 'pdf', page: 1, index: Number(id.replace(/\D/g, '')) || 1 },
    layout: { fontSize: 10, x: 50, y: 800 - Number(id.replace(/\D/g, '')) * 16, gap: 16 },
    ...over,
  });
  const bullet = (id: string, text: string, over: Partial<ImportBlock> = {}) =>
    pdf(id, text, { kind: 'bullet', ...over });

  it('无后缀公司名 + 日期区间：Microsoft/GitHub 各成条目，不被当成“说明+年份”正文', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', 'Microsoft'),
      pdf('b3', '2020-01 – 2022-01'),
      bullet('b4', '负责平台交付', { marker: '*' }),
      pdf('b5', 'GitHub'),
      pdf('b6', '2022-02 – 2024-02'),
      bullet('b7', '负责开发者体验', { marker: '*' }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries.map((e) => [e.org, e.start, e.end])).toEqual([
      ['Microsoft', '2020-01', '2022-01'],
      ['GitHub', '2022-02', '2024-02'],
    ]);
    expect(exp.entries[0]!.bullets[0]!.id).toContain('b4');
    expect(exp.entries[1]!.bullets[0]!.id).toContain('b7');
  });

  it('项目行末尾单年份：进入 start，不残留在机构/职位', () => {
    const blocks = [
      pdf('b1', '项目经历'),
      pdf('b2', '多智能体代码审查系统 个人项目 2026'),
      bullet('b3', '负责审查编排', { marker: '*' }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const project = draft.sections.find((s) => s.type === 'project')!;
    expect(project.entries[0]).toMatchObject({ org: '多智能体代码审查系统 个人项目', start: '2026' });
    expect(project.entries[0]!.role).toBeUndefined();
  });

  it('公司括号不丢：Microsoft (China) | Software Engineer（同行日期限定词只进日期）', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', 'Microsoft (China) | Software Engineer'),
      bullet('b3', '负责平台交付', { marker: '*' }),
      pdf('b4', 'Microsoft (China) | Software Engineer | 2022 – Present (part-time)'),
      bullet('b5', '负责支付网络', { marker: '*' }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries).toHaveLength(2);
    expect(exp.entries[0]).toMatchObject({ org: 'Microsoft (China)', role: 'Software Engineer' });
    expect(exp.entries[1]).toMatchObject({ org: 'Microsoft (China)', role: 'Software Engineer', start: '2022 (part-time)', ongoing: true });
    expect(exp.entries[1]!.role).not.toContain('part-time');
  });

  it('GitHub 技术公司 + React Developer 标题不被 git 子串误杀', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', 'Orbit'),
      pdf('b3', '2018 - 2020'),
      bullet('b4', '负责 Orbit 交付', { marker: '*' }),
      pdf('b5', 'GitHub | React Developer | Node.js Platform'),
      pdf('b6', '2021 - 2023'),
      bullet('b7', '负责 GitHub 平台', { marker: '*' }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries.map((e) => [e.org, e.role])).toEqual([
      ['Orbit', undefined],
      ['GitHub', 'React Developer · Node.js Platform'],
    ]);
    expect(exp.entries[0]!.bullets.some((b) => b.text.includes('GitHub 平台'))).toBe(false);
    expect(exp.entries[1]!.bullets[0]!.text).toBe('负责 GitHub 平台');
  });

  it('含技术名的真实职位：Acme | React Developer | Node.js Platform + 日期成条', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', 'Orbit'),
      pdf('b3', '2018 - 2020'),
      bullet('b4', '负责 Orbit 交付', { marker: '*' }),
      pdf('b5', 'Acme | React Developer | Node.js Platform'),
      pdf('b6', '2021 - 2023'),
      bullet('b7', '负责 React 平台', { marker: '*' }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries.map((e) => [e.org, e.role, e.start, e.end])).toEqual([
      ['Orbit', undefined, '2018', '2020'],
      ['Acme', 'React Developer · Node.js Platform', '2021', '2023'],
    ]);
    expect(exp.entries[1]!.bullets[0]!.text).toBe('负责 React 平台');
    expect(exp.entries[0]!.bullets.some((b) => b.text.includes('负责 React 平台'))).toBe(false);
  });

  it('Git | Oracle SQL Developer | DBeaver 工具清单不造经历', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', 'Orbit'),
      pdf('b3', '2018 - 2020'),
      pdf('b4', '负责交付', { layout: { fontSize: 10, x: 50, y: 700, gap: 0 } }),
      pdf('b5', 'Git | Oracle SQL Developer | DBeaver', { layout: { fontSize: 10, x: 50, y: 684, gap: 16 } }),
      bullet('b6', '负责监控告警', { marker: '*' }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries).toHaveLength(1);
    expect(exp.entries[0]!.org).toBe('Orbit');
    expect(exp.entries[0]!.bullets.some((b) => b.kind === 'paragraph' && b.text.includes('Git | Oracle SQL Developer | DBeaver'))).toBe(true);
  });

  it('Coordinated … from 2020 to 2023 区间正文不造经历', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', 'Orbit'),
      pdf('b3', '2018 - 2020'),
      bullet('b4', '负责 Orbit 交付', { marker: '*' }),
      pdf('b5', 'Coordinated the regional rollouts from 2020 to 2023'),
      bullet('b6', '负责监控告警', { marker: '*' }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries).toHaveLength(1);
    expect(exp.entries[0]!.org).toBe('Orbit');
    expect(exp.entries[0]!.bullets.some((b) => b.kind === 'paragraph' && b.text.includes('Coordinated the regional rollouts'))).toBe(true);
  });

  it('职位等级/括号后缀：Acme | Software Engineer II | London 仍另起条目', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', 'Orbit'),
      pdf('b3', '2018 - 2020'),
      bullet('b4', '负责 Orbit 交付', { marker: '*' }),
      pdf('b5', 'Acme | Software Engineer II | London'),
      pdf('b6', '2021 - 2023'),
      bullet('b7', '负责平台迁移', { marker: '*' }),
      pdf('b8', 'Stripe | Software Engineer (Platform) | London'),
      pdf('b9', '2024 - 2025'),
      bullet('b10', '负责支付 API', { marker: '*' }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries.map((e) => [e.org, e.role, e.start, e.end])).toEqual([
      ['Orbit', undefined, '2018', '2020'],
      ['Acme', 'Software Engineer II · London', '2021', '2023'],
      ['Stripe', 'Software Engineer (Platform) · London', '2024', '2025'],
    ]);
    expect(exp.entries[0]!.bullets.some((b) => b.text.includes('Orbit'))).toBe(true);
    expect(exp.entries[1]!.bullets[0]!.text).toBe('负责平台迁移');
    expect(exp.entries[2]!.bullets[0]!.text).toBe('负责支付 API');
  });

  it('技术栈后的普通日期行进入待整理，不覆盖 Orbit 日期', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', 'Orbit'),
      pdf('b3', '2018 - 2020'),
      bullet('b4', '负责 Orbit 交付', { marker: '*' }),
      pdf('b5', 'Docker | Oracle SQL Developer | Redis'),
      pdf('b6', '2021 - 2023'),
      bullet('b7', '负责监控告警', { marker: '*' }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries).toHaveLength(1);
    expect(exp.entries[0]).toMatchObject({ org: 'Orbit', start: '2018', end: '2020' });
    expect(draft.inbox.some((b) => b.text === '2021 - 2023')).toBe(true);
    expect(draft.issues.some((i) => i.kind === 'ambiguous-date')).toBe(true);
  });

  it('技术栈后的 Markdown 日期要点/普通日期行都不造 Docker 经历', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', 'Orbit'),
      pdf('b3', '2018 - 2020'),
      bullet('b4', '负责 Orbit 交付', { marker: '*' }),
      pdf('b5', 'Docker | Oracle SQL Developer | Redis'),
      bullet('b6', '2021 - 2023', { marker: '*' }),
      bullet('b7', '负责监控告警', { marker: '*' }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries).toHaveLength(1);
    expect(exp.entries[0]!.org).toBe('Orbit');
    expect(exp.entries[0]!.bullets.some((b) => b.kind === 'paragraph' && b.text.includes('Docker | Oracle SQL Developer | Redis'))).toBe(true);
  });

  it('单竖线工具清单 Docker | Oracle SQL Developer 不造经历', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', 'Orbit'),
      pdf('b3', '2018 - 2020'),
      pdf('b4', '负责交付', { layout: { fontSize: 10, x: 50, y: 700, gap: 0 } }),
      pdf('b5', 'Docker | Oracle SQL Developer', { layout: { fontSize: 10, x: 50, y: 684, gap: 16 } }),
      bullet('b6', '负责监控告警', { marker: '*' }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries).toHaveLength(1);
    expect(exp.entries[0]!.org).toBe('Orbit');
    expect(exp.entries[0]!.bullets.some((b) => b.kind === 'paragraph' && b.text.includes('Docker | Oracle SQL Developer'))).toBe(true);
  });

  it('Docker | Oracle SQL Developer | Redis 仍为技术栈，不造经历', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', 'Orbit'),
      pdf('b3', '2018 - 2020'),
      pdf('b4', '负责交付', { layout: { fontSize: 10, x: 50, y: 700, gap: 0 } }),
      pdf('b5', 'Docker | Oracle SQL Developer | Redis', { layout: { fontSize: 10, x: 50, y: 684, gap: 16 } }),
      bullet('b6', '负责监控告警', { marker: '*' }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries).toHaveLength(1);
    expect(exp.entries[0]!.org).toBe('Orbit');
    expect(exp.entries[0]!.bullets.some((b) => b.kind === 'paragraph' && b.text.includes('Docker | Oracle SQL Developer | Redis'))).toBe(true);
  });

  it('Automated Logic Corporation + 日期区间成机构，不与 Coordinated 正文混淆', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', 'Orbit'),
      pdf('b3', '2018 - 2020'),
      bullet('b4', '负责 Orbit 交付', { marker: '*' }),
      pdf('b5', 'Automated Logic Corporation 2021 - 2023'),
      bullet('b6', '负责自动化项目', { marker: '*' }),
      pdf('b7', 'Coordinated the regional rollouts from 2020 to 2023'),
      bullet('b8', '负责监控告警', { marker: '*' }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries.map((e) => [e.org, e.start, e.end])).toEqual([
      ['Orbit', '2018', '2020'],
      ['Automated Logic Corporation', '2021', '2023'],
    ]);
    expect(exp.entries).toHaveLength(2);
    const allParagraphs = exp.entries.flatMap((e) => e.bullets.filter((b) => b.kind === 'paragraph'));
    expect(allParagraphs.some((b) => b.text.includes('Coordinated'))).toBe(true);
    expect(exp.entries[1]!.bullets.some((b) => b.text === '负责自动化项目')).toBe(true);
  });

  it('Office of the Comptroller of the Currency 带日期区间仍成机构', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', 'Orbit'),
      pdf('b3', '2018 - 2020'),
      bullet('b4', '负责 Orbit 交付', { marker: '*' }),
      pdf('b5', 'Office of the Comptroller of the Currency 2021 - 2023'),
      bullet('b6', '负责监管项目', { marker: '*' }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries.map((e) => [e.org, e.start, e.end])).toEqual([
      ['Orbit', '2018', '2020'],
      ['Office of the Comptroller of the Currency', '2021', '2023'],
    ]);
    expect(exp.entries[1]!.bullets[0]!.text).toBe('负责监管项目');
    expect(exp.entries[0]!.bullets.some((b) => b.text.includes('负责监管项目'))).toBe(false);
  });

  it('已有完整日期的条目遇到孤立日期行：不覆盖日期并标记疑点', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', 'Orbit'),
      pdf('b3', '2018 - 2020'),
      bullet('b4', '负责 Orbit 交付', { marker: '*' }),
      pdf('b5', '2021 - 2023'),
      bullet('b6', '负责未归属成果', { marker: '*' }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries[0]).toMatchObject({ org: 'Orbit', start: '2018', end: '2020' });
    expect(draft.inbox.some((b) => b.text === '2021 - 2023')).toBe(true);
    expect(draft.issues.some((i) => i.kind === 'ambiguous-date' && i.blockIds?.includes('b5'))).toBe(true);
  });

  it('技术职位标题另起经历：Acme | Database Engineer | London（不覆盖 Orbit 日期）', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', 'Orbit'),
      pdf('b3', '2018 - 2020'),
      bullet('b4', '负责 Orbit 交付', { marker: '*' }),
      pdf('b5', 'Acme | Database Engineer | London'),
      pdf('b6', '2021 - 2023'),
      bullet('b7', '负责数据库迁移', { marker: '*' }),
      pdf('b8', 'Stripe | API Engineer | London'),
      pdf('b9', '2024 - 2025'),
      bullet('b10', '负责支付 API', { marker: '*' }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries.map((e) => [e.org, e.role, e.start, e.end])).toEqual([
      ['Orbit', undefined, '2018', '2020'],
      ['Acme', 'Database Engineer · London', '2021', '2023'],
      ['Stripe', 'API Engineer · London', '2024', '2025'],
    ]);
    expect(exp.entries[0]!.bullets.some((b) => b.text.includes('Orbit'))).toBe(true);
    expect(exp.entries[1]!.bullets[0]!.text).toBe('负责数据库迁移');
    expect(exp.entries[2]!.bullets[0]!.text).toBe('负责支付 API');
  });

  it('带完整日期区间的正文不造经历：Oversaw … from 2020 to 2023', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', 'Acme'),
      pdf('b3', '2018 - 2020'),
      bullet('b4', '负责 Acme 交付', { marker: '*' }),
      pdf('b5', 'Oversaw the migration of three services to the cloud from 2020 to 2023'),
      bullet('b6', '负责监控告警', { marker: '*' }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries).toHaveLength(1);
    expect(exp.entries[0]!.org).toBe('Acme');
    expect(exp.entries[0]!.bullets.some((b) => b.kind === 'paragraph' && b.text.includes('Oversaw the migration'))).toBe(true);
    expect(exp.entries[0]!.bullets.some((b) => b.kind !== 'paragraph' && b.text === '负责监控告警')).toBe(true);
  });

  it('常见职位标题另起经历：Etsy | Frontend Developer | London', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', 'Acme'),
      pdf('b3', '2024-01 – 2024-12'),
      bullet('b4', '负责 Acme 交付', { marker: '*' }),
      pdf('b5', 'Etsy | Frontend Developer | London'),
      bullet('b6', 'Rebuilt checkout', { marker: '*' }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries).toHaveLength(2);
    expect(exp.entries[1]).toMatchObject({ org: 'Etsy', role: 'Frontend Developer · London' });
    expect(exp.entries[1]!.bullets[0]!.text).toBe('Rebuilt checkout');
    expect(exp.entries[0]!.bullets.some((b) => b.text.includes('Rebuilt checkout'))).toBe(false);
  });

  it('句末年份正文不造经历：Led rollout … in 2024', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', 'Acme'),
      pdf('b3', '2024-01 – 2024-12'),
      bullet('b4', '负责 Acme 交付', { marker: '*' }),
      pdf('b5', 'Led rollout of the cloud migration and trained three support teams in 2024'),
      bullet('b6', '负责监控告警', { marker: '*' }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries).toHaveLength(1);
    expect(exp.entries[0]!.org).toBe('Acme');
    expect(exp.entries[0]!.bullets.some((b) => b.kind === 'paragraph' && b.text.includes('Led rollout'))).toBe(true);
    expect(exp.entries[0]!.bullets.some((b) => b.kind !== 'paragraph' && b.text === '负责监控告警')).toBe(true);
  });

  it('带 the/of/and 的完整机构名 + 日期区间：仍成经历，不与句末年份正文混淆', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', 'Acme'),
      pdf('b3', '2024-01 – 2024-12'),
      bullet('b4', '负责 Acme 交付', { marker: '*' }),
      pdf('b5', 'The Department of Health and Social Care 2020 – 2023'),
      bullet('b6', '负责公共健康项目', { marker: '*' }),
      pdf('b7', 'Led rollout of the cloud migration and trained three support teams in 2024'),
      bullet('b8', '负责监控告警', { marker: '*' }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries.map((e) => e.org)).toEqual(['Acme', 'The Department of Health and Social Care']);
    expect(exp.entries[1]!.bullets[0]!.text).toBe('负责公共健康项目');
    expect(exp.entries).toHaveLength(2);
    const allParagraphs = exp.entries.flatMap((e) => e.bullets.filter((b) => b.kind === 'paragraph'));
    expect(allParagraphs.some((b) => b.text.includes('Led rollout'))).toBe(true);
  });

  it('Developer 出现在技术名里：Docker | Chrome Developer Tools | Redis 仍留正文', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', 'Acme'),
      pdf('b3', '2024-01 – 2024-12'),
      pdf('b4', '负责交付', { layout: { fontSize: 10, x: 50, y: 700, gap: 0 } }),
      pdf('b5', 'Docker | Chrome Developer Tools | Redis', { layout: { fontSize: 10, x: 50, y: 684, gap: 16 } }),
      bullet('b6', '负责监控告警', { marker: '*' }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries).toHaveLength(1);
    expect(exp.entries[0]!.org).toBe('Acme');
    expect(exp.entries[0]!.bullets.some((b) => b.kind === 'paragraph' && b.text.includes('Docker | Chrome Developer Tools | Redis'))).toBe(true);
  });

  it('Visa / International Business Machines：正常公司名仍各自成条目', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', 'Microsoft 2020-01 – 2022-01'),
      bullet('b3', '负责平台交付', { marker: '*' }),
      pdf('b4', 'Visa 2022 - Present'),
      bullet('b5', '负责支付网络', { marker: '*' }),
      pdf('b6', 'International Business Machines 2020 - 2022'),
      bullet('b7', '负责企业服务', { marker: '*' }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries.map((e) => [e.org, e.start, e.end, e.ongoing])).toEqual([
      ['Microsoft', '2020-01', '2022-01', undefined],
      ['Visa', '2022', undefined, true],
      ['International Business Machines', '2020', '2022', undefined],
    ]);
    expect(exp.entries[1]!.bullets[0]!.text).toBe('负责支付网络');
    expect(exp.entries[2]!.bullets[0]!.text).toBe('负责企业服务');
  });

  it('机构名同行日期限定词：Acme Corporation 2021 - 2023 (part-time) 成条', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', '上一家'),
      pdf('b3', '2018 - 2020'),
      bullet('b4', '负责上一家交付', { marker: '*' }),
      pdf('b5', 'Acme Corporation 2021 - 2023 (part-time)'),
      bullet('b6', '负责 Acme 交付', { marker: '*' }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries.map((e) => [e.org, e.start, e.end])).toEqual([
      ['上一家', '2018', '2020'],
      ['Acme Corporation', '2021', '2023 (part-time)'],
    ]);
    expect(exp.entries[0]!.bullets.some((b) => b.text.includes('负责 Acme 交付'))).toBe(false);
    expect(exp.entries[1]!.bullets[0]!.text).toBe('负责 Acme 交付');
  });

  it('日期限定词随自动导入保留：前缀/后缀/2024 (expected)', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', 'GitHub'),
      pdf('b3', '2022 Jan – Present (part-time)'),
      bullet('b4', '负责开发者体验', { marker: '*' }),
      pdf('b5', '甲公司'),
      pdf('b6', '2024 (expected)'),
      bullet('b7', '负责平台交付', { marker: '*' }),
      pdf('b8', 'Etsy'),
      pdf('b9', '(part-time) 2020 - 2022'),
      bullet('b10', '负责 checkout', { marker: '*' }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries[0]).toMatchObject({ org: 'GitHub', start: '2022 Jan (part-time)', ongoing: true });
    expect(exp.entries[1]).toMatchObject({ org: '甲公司', start: '2024 (expected)' });
    expect(exp.entries[2]).toMatchObject({ org: 'Etsy', start: '(part-time) 2020', end: '2022' });
    expect(exp.entries[0]!.bullets[0]!.text).toBe('负责开发者体验');
    expect(exp.entries[1]!.bullets[0]!.text).toBe('负责平台交付');
  });

  it('正文里的年份不是假经历：2024年负责… 留在甲公司正文，成果归属不变', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', '甲公司'),
      pdf('b3', '2024-01 – 2024-12'),
      pdf('b4', '2024年负责支付系统迁移并完成零停机发布', { layout: { fontSize: 10, x: 50, y: 700, gap: 0 } }),
      bullet('b5', '负责监控告警', { marker: '*' }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries).toHaveLength(1);
    expect(exp.entries[0]!.org).toBe('甲公司');
    expect(exp.entries[0]!.bullets.some((b) => b.kind === 'paragraph' && b.text.includes('2024年负责'))).toBe(true);
    expect(exp.entries[0]!.bullets.some((b) => b.kind !== 'paragraph' && b.text === '负责监控告警')).toBe(true);
  });

  it('技术版本号不造经历：v2024.11 / 2024.11.0 留在正文', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', '甲公司'),
      pdf('b3', '2024-01 – 2024-12'),
      pdf('b4', '框架 v2024.11 与 2024.11.0 版本', { layout: { fontSize: 10, x: 50, y: 700, gap: 0 } }),
      bullet('b5', '负责发布', { marker: '*' }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries).toHaveLength(1);
    expect(exp.entries[0]!.bullets.some((b) => b.kind === 'paragraph' && b.text.includes('2024.11'))).toBe(true);
  });

  it('Markdown 英文别名要点不提升为分区：Education/Built/Impact 留在当前经历', () => {
    const blocks: ImportBlock[] = [
      { id: 'b1', text: '工作经历', kind: 'paragraph', source: { kind: 'paste', index: 1 } },
      { id: 'b2', text: 'Microsoft', kind: 'paragraph', source: { kind: 'paste', index: 2 } },
      { id: 'b3', text: '2024-01 – 2024-12', kind: 'paragraph', source: { kind: 'paste', index: 3 } },
      { id: 'b4', text: 'Education', kind: 'bullet', marker: '*', source: { kind: 'paste', index: 4 } },
      { id: 'b5', text: 'Built learning tools', kind: 'bullet', marker: '-', source: { kind: 'paste', index: 5 } },
      { id: 'b6', text: 'Impact', kind: 'bullet', marker: '*', source: { kind: 'paste', index: 6 } },
    ];
    const draft = structureHeuristic(blocks, ctx());
    expect(draft.sections.map((s) => s.title)).not.toContain('教育经历');
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries).toHaveLength(1);
    expect(exp.entries[0]!.org).toBe('Microsoft');
    expect(exp.entries[0]!.bullets.map((b) => b.text)).toEqual(['Education', 'Built learning tools', 'Impact']);
  });

  it('Apache Kafka | SQL Server | Redis：多词技术栈仍是正文', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', '甲公司'),
      pdf('b3', '2024-01 – 2024-12'),
      pdf('b4', '负责交易链路稳定性，', { layout: { fontSize: 10, x: 50, y: 700, gap: 0 } }),
      pdf('b5', 'Apache Kafka | SQL Server | Redis', { layout: { fontSize: 10, x: 50, y: 684, gap: 16 } }),
      bullet('b6', '负责监控告警', { marker: '*' }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries).toHaveLength(1);
    expect(exp.entries[0]!.org).toBe('甲公司');
    expect(exp.entries[0]!.bullets.some((b) => b.kind === 'paragraph' && b.text.includes('Apache Kafka | SQL Server | Redis'))).toBe(true);
  });

  it('多竖线真实标题另起经历：GitHub | Software Engineer | Remote', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', '甲公司'),
      pdf('b3', '2024-01 – 2024-12'),
      pdf('b4', '上一段正文', { layout: { fontSize: 10, x: 50, y: 700, gap: 0 } }),
      pdf('b5', 'GitHub | Software Engineer | Remote', { layout: { fontSize: 10, x: 50, y: 684, gap: 16 } }),
      bullet('b6', '负责开发者体验', { marker: '*' }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries).toHaveLength(2);
    expect(exp.entries[0]!.org).toBe('甲公司');
    expect(exp.entries[0]!.bullets.some((b) => b.text.includes('上一段正文'))).toBe(true);
    expect(exp.entries[1]).toMatchObject({ org: 'GitHub', role: 'Software Engineer · Remote' });
    expect(exp.entries[1]!.bullets[0]!.text).toBe('负责开发者体验');
  });

  it('PDF 正文里的多竖线技术栈不造假经历', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', '甲公司'),
      pdf('b3', '2024-01 – 2024-12'),
      pdf('b4', '负责交易链路稳定性，', { layout: { fontSize: 10, x: 50, y: 700, gap: 0 } }),
      pdf('b5', 'Kafka | PostgreSQL | Redis | Milvus | Elasticsearch', { layout: { fontSize: 10, x: 50, y: 684, gap: 16 } }),
      bullet('b6', '负责监控告警', { marker: '*' }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries).toHaveLength(1);
    expect(exp.entries[0]!.org).toBe('甲公司');
    const paragraph = exp.entries[0]!.bullets.find((b) => b.kind === 'paragraph')!;
    expect(paragraph.text).toContain('Kafka | PostgreSQL | Redis');
    expect(paragraph.blockIds).toEqual(['b4', 'b5']);
    expect(exp.entries[0]!.bullets.filter((b) => b.kind !== 'paragraph')).toHaveLength(1);
  });

  it('视觉项目符号正文后紧接“公司/职位/日期”三行：不把公司吞进上一条正文', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', '甲公司'),
      pdf('b3', '前端开发工程师'),
      pdf('b4', '2024-01 – 2024-06'),
      pdf('b5', '• 负责甲项目交付与维护'),
      pdf('b6', '乙科技有限公司'),
      pdf('b7', '后端开发工程师'),
      pdf('b8', '2024-07 – 2024-12'),
      pdf('b9', '• 负责乙项目架构与上线'),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries.map((e) => [e.org, e.role, e.start, e.end])).toEqual([
      ['甲公司', '前端开发工程师', '2024-01', '2024-06'],
      ['乙科技有限公司', '后端开发工程师', '2024-07', '2024-12'],
    ]);
    expect(exp.entries[0]!.bullets.some((b) => b.text.includes('甲项目'))).toBe(true);
    expect(exp.entries[0]!.bullets.some((b) => b.text.includes('乙项目'))).toBe(false);
    expect(exp.entries[1]!.bullets.some((b) => b.text.includes('乙项目'))).toBe(true);
  });

  it('第一家日期在行内、第二家公司下一行：第二家不被填成第一家的职位', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', 'Microsoft 2020-01 – 2022-01'),
      bullet('b3', '负责平台交付', { marker: '*' }),
      pdf('b4', 'GitHub'),
      pdf('b5', '2022-02 – 2024-02'),
      bullet('b6', '负责开发者体验', { marker: '*' }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries.map((e) => [e.org, e.role, e.start, e.end])).toEqual([
      ['Microsoft', undefined, '2020-01', '2022-01'],
      ['GitHub', undefined, '2022-02', '2024-02'],
    ]);
    expect(exp.entries[0]!.bullets.some((b) => b.text.includes('平台交付'))).toBe(true);
    expect(exp.entries[1]!.bullets.some((b) => b.text.includes('开发者体验'))).toBe(true);
  });

  it('长 公司 | 职位 标题不被上一段正文吞掉', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', 'Microsoft'),
      pdf('b3', '2020-01 – 2022-01'),
      bullet('b4', '负责平台交付', { marker: '*' }),
      pdf('b5', '一段普通正文，', { layout: { fontSize: 10, x: 50, y: 700, gap: 0 } }),
      pdf('b6', 'GitHub | Senior Software Engineer and Platform Lead', { layout: { fontSize: 10, x: 50, y: 684, gap: 16 } }),
      bullet('b7', '负责开发者体验', { marker: '*' }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries).toHaveLength(2);
    expect(exp.entries[0]!.bullets.some((b) => b.kind === 'paragraph' && b.text.includes('普通正文'))).toBe(true);
    expect(exp.entries[1]).toMatchObject({ org: 'GitHub', role: 'Senior Software Engineer and Platform Lead' });
    expect(exp.entries[1]!.bullets[0]!.text).toBe('负责开发者体验');
  });

  it('原符号短行不是分区：● 阶段一 留在工作经历，后续 Markdown 成果不被移走', () => {
    const blocks: ImportBlock[] = [
      { id: 'b1', text: '工作经历', kind: 'paragraph', source: { kind: 'paste', index: 1 } },
      { id: 'b2', text: 'Microsoft', kind: 'paragraph', source: { kind: 'paste', index: 2 } },
      { id: 'b3', text: '2020-01 – 2022-01', kind: 'paragraph', source: { kind: 'paste', index: 3 } },
      { id: 'b4', text: '● 阶段一', kind: 'paragraph', source: { kind: 'paste', index: 4 } },
      { id: 'b5', text: 'Markdown 成果', kind: 'bullet', marker: '-', source: { kind: 'paste', index: 5 } },
    ];
    const draft = structureHeuristic(blocks, ctx());
    const titles = draft.sections.map((s) => s.title);
    expect(titles).not.toContain('● 阶段一');
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries).toHaveLength(1);
    const entry = exp.entries[0]!;
    expect(entry.bullets.some((b) => b.kind === 'paragraph' && b.text === '● 阶段一')).toBe(true);
    expect(entry.bullets.some((b) => b.kind !== 'paragraph' && b.text === 'Markdown 成果')).toBe(true);
    expect(draft.sections.filter((s) => s.type === 'custom')).toHaveLength(0);
  });

  it('PDF 原符号段落内的短续行仍合并（不被当条目头拆开）', () => {
    const blocks = [
      pdf('b1', '工作经历'),
      pdf('b2', 'Microsoft 2020-01 – 2022-01', { layout: { fontSize: 10, x: 15, y: 800, gap: 16 } }),
      pdf('b3', '● 阶段一', { layout: { fontSize: 10, x: 20, y: 700, gap: 0 } }),
      pdf('b4', '上线。', { layout: { fontSize: 10, x: 26, y: 684, gap: 16 } }),
      bullet('b5', 'Markdown 成果', { marker: '*', layout: { fontSize: 10, x: 20, y: 660, gap: 18 } }),
    ];
    const draft = structureHeuristic(blocks, ctx());
    const entry = draft.sections.find((s) => s.type === 'experience')!.entries[0]!;
    const paragraph = entry.bullets.find((b) => b.kind === 'paragraph')!;
    expect(paragraph.text).toBe('● 阶段一上线。');
    expect(paragraph.blockIds).toEqual(['b3', 'b4']);
    expect(entry.bullets.filter((b) => b.kind !== 'paragraph')).toHaveLength(1);
  });

  it('英文页头/分区：right-dates-en 八条公司不进入联系方式，Experience 识别为工作经历', () => {
    const blocks: ImportBlock[] = [pdf('b1', 'Resume'), pdf('b2', 'Experience')];
    for (let i = 1; i <= 8; i += 1) {
      blocks.push(pdf(`c${i}`, `Company ${i} Jan 2022 – Present`));
    }
    const draft = structureHeuristic(blocks, ctx());
    expect(draft.title).toBe('Resume');
    expect(draft.profile.name).toBe('');
    expect(draft.profile.contactLine).toBeUndefined();
    expect(draft.sections.map((s) => s.title)).toContain('工作经历');
    const exp = draft.sections.find((s) => s.type === 'experience')!;
    expect(exp.entries).toHaveLength(8);
    expect(exp.entries.map((e) => e.org)).toEqual(Array.from({ length: 8 }, (_, i) => `Company ${i + 1}`));
    expect(draft.inbox).toHaveLength(0);
  });
});
