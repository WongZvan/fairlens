import { describe, expect, it } from 'vitest';
import { ResumeDoc } from '@fairlens/shared';
import { buildOutlineTree, outlineSectionLabel } from './outline-model.js';

const id = (n: number) => `Sec${String(n).padStart(9, '0')}`;

function doc(): ResumeDoc {
  return ResumeDoc.parse({
    templateId: 'tpl-classic',
    sections: [
      { id: id(1), type: 'basic', title: '基本信息', entries: [], basicFields: [{ id: 'Fld000000001', label: '所在地', value: '武汉' }] },
      {
        id: id(2),
        type: 'education',
        title: '  学习经历  ',
        entries: [
          { id: 'Ent000000001', org: '华中科技大学', bullets: [{ id: 'Bul000000001', runs: [{ text: 'GPA 3.6' }] }] },
          { id: 'Ent000000002', org: '空壳条目', bullets: [] },
        ],
      },
      { id: id(3), type: 'skill', title: '   ', entries: [], skills: [{ id: 'SkG000000001', name: '技能', items: ['Figma'] }] },
      { id: id(4), type: 'project', title: '项目经历', entries: [] },
      { id: id(5), type: 'summary', title: '个人简介', entries: [{ id: 'Ent000000003', plain: true, bullets: [{ id: 'Bul000000002', kind: 'paragraph', runs: [{ text: '段落' }] }] }] },
    ],
  });
}

describe('大纲分区模型（#133）', () => {
  it('所有分区都保留（含空 basic / 空 project），顺序不变', () => {
    const tree = buildOutlineTree(doc());
    expect(tree.map((s) => s.type)).toEqual(['basic', 'education', 'skill', 'project', 'summary']);
  });

  it('只暴露分区信息：没有条目/字段/技能叶节点', () => {
    const tree = buildOutlineTree(doc());
    for (const item of tree) {
      expect(Object.keys(item).sort()).toEqual(['entryCount', 'id', 'section', 'title', 'type']);
    }
  });

  it('标题取 section.title 并 trim；空标题回落 null（组件用类型 i18n）', () => {
    const tree = buildOutlineTree(doc());
    expect(tree[0]!.title).toBe('基本信息');
    expect(tree[1]!.title).toBe('学习经历');
    expect(tree[2]!.title).toBeNull();
  });

  it('entryCount 不计纯段落条目', () => {
    const tree = buildOutlineTree(doc());
    expect(tree[1]!.entryCount).toBe(2);
    expect(tree[4]!.entryCount).toBe(0);
  });

  it('空文档返回空树', () => {
    expect(buildOutlineTree({ templateId: 'tpl-classic', sections: [] } as unknown as ResumeDoc)).toEqual([]);
  });

  const t = (key: string) => `i18n:${key}`;
  const builtinKeys = { basic: 'paper.basic', education: 'paper.edu', experience: 'paper.exp', project: 'paper.proj', skill: 'paper.skills' };

  it('#121 分区显示名：有标题用标题', () => {
    const s = { id: id(1), type: 'custom', title: '自我评价', entries: [] };
    expect(outlineSectionLabel(s, t, builtinKeys)).toBe('自我评价');
  });

  it('#121 分区显示名：内置类型空标题走 i18n', () => {
    const s = { id: id(1), type: 'experience', title: '   ', entries: [] };
    expect(outlineSectionLabel(s, t, builtinKeys)).toBe('i18n:paper.exp');
  });

  it('#121 分区显示名：自定义类型空标题回落 type 原文（不是「基本信息」）', () => {
    const s = { id: id(1), type: 'self-eval', title: '', entries: [] };
    expect(outlineSectionLabel(s, t, builtinKeys)).toBe('self-eval');
  });
});
