// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../i18n/index.js';
import { importSession } from '../../stores/import-session.js';
import { CloseGuardDialog } from '../../app/CloseGuard.js';
import { ImportWizard } from './ImportWizard.js';

const mocks = vi.hoisted(() => ({
  createImported: vi.fn(),
  refresh: vi.fn(async () => undefined),
}));

vi.mock('../../stores/library.js', () => ({
  useLibrary: {
    getState: () => ({ createImported: mocks.createImported, refresh: mocks.refresh }),
  },
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SAMPLE = `个人简历
基本信息
姓名：李四
联系方式：175-0000-0000

教育经历
华中科技大学 · 软件工程 · 本科
2022.09 – 2026.06
• GPA 3.6/4.0`;

let container: HTMLDivElement;
let root: Root;

const button = (label: string): HTMLButtonElement | undefined =>
  [...document.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim().includes(label)) as
    | HTMLButtonElement
    | undefined;

beforeEach(() => {
  mocks.createImported.mockReset();
  mocks.refresh.mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = '';
  importSession.setActive(false);
  importSession.setWriting(false);
});

describe('导入提交退出保护', () => {
  it('写入挂起时返回/取消不生效，写入完成后只创建一份', async () => {
    let resolve!: (value: { id: string; outcome: string }) => void;
    const pending = new Promise<{ id: string; outcome: string }>((r) => { resolve = r; });
    mocks.createImported.mockReturnValue(pending);
    const onClose = vi.fn();
    const onImported = vi.fn(async () => true);

    await act(async () => {
      root.render(<ImportWizard initialText={SAMPLE} onClose={onClose} onImported={onImported} />);
    });
    await act(async () => {
      button('解析这段文本')!.click();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(button('导入并打开')).toBeTruthy();

    await act(async () => {
      button('导入并打开')!.click();
      await Promise.resolve();
    });
    expect(importSession.isWriting()).toBe(true);
    expect(button('取消')!.disabled).toBe(true);
    expect(button('返回简历库')!.disabled).toBe(true);
    await act(async () => {
      button('取消')!.click();
      button('返回简历库')!.click();
    });
    expect(container.querySelector('.guard-box')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      resolve({ id: 'R1', outcome: 'ok' });
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(onImported).toHaveBeenCalledTimes(1);
    expect(onImported).toHaveBeenCalledWith('R1');
    expect(mocks.createImported).toHaveBeenCalledTimes(1);
  });

  it('创建成功但打开失败：回库并禁止再次创建', async () => {
    mocks.createImported.mockResolvedValue({ id: 'R2', outcome: 'ok' });
    const onClose = vi.fn();
    const onImported = vi.fn(async () => false);

    await act(async () => {
      root.render(<ImportWizard initialText={SAMPLE} onClose={onClose} onImported={onImported} />);
    });
    await act(async () => {
      button('解析这段文本')!.click();
      await new Promise((r) => setTimeout(r, 0));
    });
    await act(async () => {
      button('导入并打开')!.click();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    expect(button('导入并打开')!.disabled).toBe(true);
    button('导入并打开')!.click();
    expect(mocks.createImported).toHaveBeenCalledTimes(1);
  });
});

describe('导入写入中的关窗保护', () => {
  it('写入期间关闭保护禁用丢弃并显示等待说明', async () => {
    importSession.setActive(true);
    importSession.setWriting(true);
    await act(async () => {
      root.render(
        <CloseGuardDialog
          open
          mode="unfinished"
          issues={['导入未完成']}
          intent="window-close"
          onSaveClose={() => undefined}
          onDiscardClose={() => undefined}
          onCancel={() => undefined}
        />,
      );
    });
    expect(document.body.textContent).toContain('导入正在写入');
    expect(button('丢弃并关闭')!.disabled).toBe(true);
    expect(button('继续编辑')!.disabled).toBe(false);
  });
});
