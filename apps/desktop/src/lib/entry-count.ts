/**
 * 分区「条目数」统一口径（#132 P2）：纯段落条目（Entry.plain）不算条目，
 * 导入提示、复制上限、导出前检查必须同口径，否则同一份简历会 8/8 与 9/8 打架。
 */
export function countResumeEntries(section: { entries: Array<{ plain?: true }> }): number {
  return section.entries.filter((entry) => entry.plain !== true).length;
}
