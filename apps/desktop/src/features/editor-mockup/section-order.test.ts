import { describe, expect, it } from 'vitest';
import { moveSection } from './section-order.js';

const s = (id: string) => ({ id });
const ids = (list: { id: string }[]) => list.map((x) => x.id);

describe('moveSection（#133 分区树拖拽）', () => {
  it('首项移到末尾 / 末项移到开头', () => {
    const list = [s('a'), s('b'), s('c')];
    expect(ids(moveSection(list, 'a', 'c'))).toEqual(['b', 'c', 'a']);
    expect(ids(moveSection(list, 'c', 'a'))).toEqual(['c', 'a', 'b']);
  });

  it('中间移动保持其他元素相对顺序', () => {
    expect(ids(moveSection([s('a'), s('b'), s('c'), s('d')], 'b', 'd'))).toEqual(['a', 'c', 'd', 'b']);
  });

  it('同位/未知 id 返回原数组引用；不修改入参', () => {
    const list = [s('a'), s('b')];
    expect(moveSection(list, 'a', 'a')).toBe(list);
    expect(moveSection(list, 'x', 'a')).toBe(list);
    moveSection(list, 'a', 'b');
    expect(ids(list)).toEqual(['a', 'b']);
  });
});
