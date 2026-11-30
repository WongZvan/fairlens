let active = false;
let writing = false;
const listeners = new Set<() => void>();

const emit = () => {
  for (const listener of listeners) listener();
};

/** 导入向导进行中（CloseGuard 未完成状态来源；写入期间额外阻止丢弃） */
export const importSession = {
  setActive(value: boolean): void {
    if (active === value) return;
    active = value;
    emit();
  },
  isActive(): boolean {
    return active;
  },
  /** 创建记录写入中：顶部返回/底部取消/关窗都必须等结果 */
  setWriting(value: boolean): void {
    if (writing === value) return;
    writing = value;
    emit();
  },
  isWriting(): boolean {
    return writing;
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
