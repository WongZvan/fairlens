/** 分区顺序纯函数（#133）：按 id 移动，供树拖拽与单测共用；不修改入参 */
export function moveSection<T extends { id: string }>(sections: T[], fromId: string, toId: string): T[] {
  const from = sections.findIndex((s) => s.id === fromId);
  const to = sections.findIndex((s) => s.id === toId);
  if (from < 0 || to < 0 || from === to) return sections;
  const next = [...sections];
  const [moved] = next.splice(from, 1);
  if (!moved) return sections;
  next.splice(to, 0, moved);
  return next;
}
