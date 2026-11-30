let active = false;

/** 导入向导进行中（close guard 的未完成状态来源；窗口关闭时走 unfinished 保护） */
export const importSession = {
  setActive(value: boolean): void {
    active = value;
  },
  isActive(): boolean {
    return active;
  },
};
