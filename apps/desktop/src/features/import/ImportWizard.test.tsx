// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ImportParseResult } from '@fairlens/core';
import '../../i18n/index.js';
import { importSession } from '../../stores/import-session.js';
import { CloseGuardDialog } from '../../app/CloseGuard.js';
import { ImportWizard } from './ImportWizard.js';

const mocks = vi.hoisted(() => ({
  createImported: vi.fn(),
  refresh: vi.fn(async () => undefined),
  parsePdf: vi.fn(),
}));

vi.mock('../../stores/library.js', () => ({
  useLibrary: {
    getState: () => ({ createImported: mocks.createImported, refresh: mocks.refresh }),
  },
}));
vi.mock('./parsers/pdf.js', () => ({ parsePdf: mocks.parsePdf }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SAMPLE = `个人简历
基本信息
姓名：李四
联系方式：175-0000-0000

教育经历
华中科技大学 · 软件工程 · 本科
2022.09 – 2026.06
* GPA 3.6/4.0`;

let container: HTMLDivElement;
let root: Root;

const button = (label: string): HTMLButtonElement | undefined =>
  [...document.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim().includes(label)) as
    | HTMLButtonElement
    | undefined;

beforeEach(() => {
  mocks.createImported.mockReset();
  mocks.refresh.mockClear();
  mocks.parsePdf.mockReset();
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

  it('写入挂起时锁定待整理丢弃：界面与提交文档都保留原文', async () => {
    let resolve!: (value: { id: string; outcome: string }) => void;
    const pending = new Promise<{ id: string; outcome: string }>((r) => { resolve = r; });
    mocks.createImported.mockReturnValue(pending);
    const onClose = vi.fn();
    const onImported = vi.fn(async () => true);
    const text = `张三
基本信息
姓名：张三
教育经历
华中科技大学 · 软件工程 · 本科
2020 - 2024
2025 - 2026`;

    await act(async () => {
      root.render(<ImportWizard initialText={text} onClose={onClose} onImported={onImported} />);
    });
    await act(async () => {
      button('解析这段文本')!.click();
      await new Promise((r) => setTimeout(r, 0));
    });
    await act(async () => {
      button('先检查内容')!.click();
    });
    await act(async () => {
      button('导入并打开')!.click();
      await Promise.resolve();
    });
    expect(importSession.isWriting()).toBe(true);
    expect(container.querySelector('.imp-body')?.getAttribute('aria-busy')).toBe('true');
    const inbox = container.querySelector('.imp-inbox');
    expect(inbox?.textContent).toContain('2025 - 2026');
    const discard = [...(inbox?.querySelectorAll('button') ?? [])].find((b) => (b.textContent ?? '').trim() === '显式丢弃') as HTMLButtonElement | undefined;
    expect(discard).toBeTruthy();
    await act(async () => {
      discard!.click();
    });
    expect(container.querySelector('.imp-inbox')?.textContent).toContain('2025 - 2026');

    await act(async () => {
      resolve({ id: 'R3', outcome: 'ok' });
      await new Promise((r) => setTimeout(r, 0));
    });
    const savedDoc = (mocks.createImported.mock.calls[0]![0] as { doc: { sections: Array<{ type: string; entries: Array<{ bullets: Array<{ runs: Array<{ text?: string }> }> }> }> } }).doc;
    expect(JSON.stringify(savedDoc)).toContain('2025 - 2026');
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

describe('解析请求乱序', () => {
  const result = (text: string): ImportParseResult => ({
    blocks: [{ id: `b-${text}`, text, kind: 'paragraph', source: { kind: 'pdf', page: 1, index: 1 } }],
    sourcePages: 1,
    extractedPages: 1,
    noTextPages: [],
    warnings: [],
  });

  it('先选的文件晚回来：过期结果不覆盖当前草稿与已编辑标题', async () => {
    let resolveFirst!: (v: ImportParseResult) => void;
    let resolveSecond!: (v: ImportParseResult) => void;
    const first = new Promise<ImportParseResult>((r) => { resolveFirst = r; });
    const second = new Promise<ImportParseResult>((r) => { resolveSecond = r; });
    mocks.parsePdf.mockImplementationOnce(() => first).mockImplementationOnce(() => second);

    await act(async () => {
      root.render(<ImportWizard onClose={() => undefined} onImported={async () => true} />);
    });
    const input = container.querySelector('input[type=file]') as HTMLInputElement;
    const choose = async (name: string) => {
      const file = new File(['x'], name, { type: 'application/pdf' });
      Object.defineProperty(file, 'arrayBuffer', { value: async () => new ArrayBuffer(1) });
      Object.defineProperty(input, 'files', { configurable: true, value: [file] });
      await act(async () => {
        input.dispatchEvent(new Event('change', { bubbles: true }));
        await Promise.resolve();
      });
    };

    await choose('first.pdf');
    await choose('second.pdf');

    await act(async () => {
      resolveSecond(result('SECOND'));
      await new Promise((r) => setTimeout(r, 0));
    });
    const title = container.querySelector('.imp-result-card input') as HTMLInputElement;
    expect(title.value).toBe('SECOND');

    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(title, 'EDITED');
      title.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(title.value).toBe('EDITED');

    await act(async () => {
      resolveFirst(result('FIRST'));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect((container.querySelector('.imp-result-card input') as HTMLInputElement).value).toBe('EDITED');
    expect(container.textContent).not.toContain('FIRST');
  });
});
