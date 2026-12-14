/**
 * m1.7 导入向导（#130 / 预览文档 3bcaf40 定稿结构）：
 * 来源 → 有条件检查 → 导入并打开；没有独立完成页。
 * 解析全部本地；草稿只在内存，成功时一次性创建一份新简历。
 */
import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, Check, FileUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { heuristicStructurer, parseDateInput, type DraftEntry, type ImportDraft, type ImportIssue, type ImportParseResult } from '@fairlens/core';
import { ConfirmDialog } from '../../app/ConfirmDialog.js';
import { Overlay } from '../../app/Overlay.js';
import { toast } from '../../app/Toast.js';
import { useLibrary } from '../../stores/library.js';
import { importSession } from '../../stores/import-session.js';
import { nanoid } from '../../lib/nanoid.js';
import { countResumeEntries } from '../../lib/entry-count.js';
import { getBuiltinTemplate } from '../templates/builtin-registry.js';
import { toResumeDoc } from './to-resume-doc.js';
import { parsePasteText } from './parsers/paste.js';
import './import.css';

const MAX_BYTES = 20 * 1024 * 1024;
const isTauri = '__TAURI_INTERNALS__' in globalThis;

function dateDisplay(entry: DraftEntry): string {
  if (!entry.start) return '';
  return `${entry.start}${entry.end ? ` – ${entry.end}` : entry.ongoing ? ' – 至今' : ''}`;
}

/** 提交时解析日期文本；识不出年月则按自由文本保留（#122 日期为自由字符串） */
function applyDateInput(entry: DraftEntry, text: string): void {
  const parsed = parseDateInput(text);
  if (parsed) {
    entry.start = parsed.start;
    entry.end = parsed.end;
    entry.ongoing = parsed.ongoing;
    return;
  }
  entry.start = text.trim() || undefined;
  entry.end = undefined;
  entry.ongoing = false;
}

export interface ImportWizardProps {
  initialText?: string;
  onClose: () => void;
  /** 返回 true=已打开编辑器；false=记录已创建但打开失败（向导不得再次创建） */
  onImported: (id: string) => Promise<boolean> | boolean;
}

export function ImportWizard({ initialText, onClose, onImported }: ImportWizardProps) {
  const { t } = useTranslation();
  const [step, setStep] = useState<'source' | 'result' | 'review'>('source');
  const [paste, setPaste] = useState(initialText ?? '');
  const [draft, setDraft] = useState<ImportDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [rawOpen, setRawOpen] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [activeNav, setActiveNav] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  /** 日期输入中的原始文本：输入过程不解析，失焦/导入时再提交，避免把 2024-01 改成 2024 */
  const [dateDrafts, setDateDrafts] = useState<Record<string, string>>({});
  /** 待核对日期：用户选择的条目与可编辑原文 */
  const [dateFixEntries, setDateFixEntries] = useState<Record<string, string>>({});
  const [dateFixTexts, setDateFixTexts] = useState<Record<string, string>>({});
  const [dateFixErrors, setDateFixErrors] = useState<Record<string, string>>({});
  const [rawFocusPage, setRawFocusPage] = useState<number | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  /** 已创建记录 id：即使打开失败也不允许再次点击导入造成第二份 */
  const [createdId, setCreatedId] = useState<string | null>(null);
  const createdRef = useRef<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  /** 解析请求序号：文件/拖入/粘贴共用；只有最新请求有权写入草稿 */
  const parseSeq = useRef(0);

  useEffect(() => {
    // 来源页有内容也算未完成：顶部返回/底部取消/关窗都要先确认
    importSession.setActive((step !== 'source' && !!draft) || (step === 'source' && !!paste.trim()));
  }, [step, draft, paste]);
  useEffect(() => () => {
    parseSeq.current += 1;
    importSession.setActive(false);
    importSession.setWriting(false);
  }, []);
  useEffect(() => {
    if (bodyRef.current) bodyRef.current.inert = busy;
  }, [busy]);
  useEffect(() => {
    if (!rawOpen || rawFocusPage == null) return;
    const block = document.querySelector<HTMLElement>(`.imp-raw-win .imp-raw-block[data-raw-page="${rawFocusPage}"]`);
    const el = block ?? document.querySelector<HTMLElement>(`.imp-raw-win [data-raw-page="${rawFocusPage}"]`);
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.focus({ preventScroll: true });
  }, [rawOpen, rawFocusPage]);

  const acceptResult = async (result: ImportParseResult, requestId: number) => {
    if (requestId !== parseSeq.current) return;
    if (!result.blocks.length) {
      setError(t('import.noText'));
      return;
    }
    // 通过接口调用：m1.7 是启发式实现，m3.5 可直接换异步 LLM 实现
    const d = await heuristicStructurer.structure(result.blocks, {
      sourcePages: result.sourcePages,
      extractedPages: result.extractedPages,
      noTextPages: result.noTextPages,
      warnings: result.warnings,
    });
    if (requestId !== parseSeq.current) return; // 过期解析结果无权覆盖当前草稿
    setDraft(d);
    setDateDrafts({});
    // 有疑点时正常分区默认收起，只展开基本信息与问题区；用户可按导航展开
    setCollapsed(new Set(d.issues.length ? d.sections.filter((s) => s.type !== 'basic').map((s) => s.id) : []));
    setActiveNav(null);
    setStep('result');
    setError(null);
    setImportError(null);
  };

  const parseBuffer = async (name: string, buf: ArrayBuffer, requestId: number) => {
    const lower = name.toLowerCase();
    // 解析器按需加载：mammoth/pdfjs 只在实际导入文件时进入内存（不拖慢启动）
    const result = lower.endsWith('.docx')
      ? await (await import('./parsers/docx.js')).parseDocx(buf)
      : lower.endsWith('.pdf')
        ? await (await import('./parsers/pdf.js')).parsePdf(buf)
        : null;
    if (!result) throw new Error(t('import.unsupported'));
    await acceptResult(result, requestId);
  };

  const parseFile = async (file: File) => {
    const requestId = ++parseSeq.current;
    setError(null);
    setBusy(true);
    try {
      if (file.size > MAX_BYTES) throw new Error(t('import.tooLarge'));
      await parseBuffer(file.name, await file.arrayBuffer(), requestId);
    } catch (err) {
      if (requestId === parseSeq.current) setError(t('import.parseFailed', { reason: String(err instanceof Error ? err.message : err) }));
    } finally {
      if (requestId === parseSeq.current) setBusy(false);
    }
  };

  // Tauri 拖入：OS 文件路径 → 受限读取命令 → 同一解析管线（浏览器模式不显示假拖入）
  useEffect(() => {
    if (!isTauri || step !== 'source') return;
    let unlisten: (() => void) | undefined;
    let disposed = false;
    void (async () => {
      const [{ getCurrentWebview }, { invoke }] = await Promise.all([
        import('@tauri-apps/api/webview'),
        import('@tauri-apps/api/core'),
      ]);
      const stop = await getCurrentWebview().onDragDropEvent((event) => {
        if (event.payload.type === 'enter' || event.payload.type === 'over') {
          setDragOver(true);
          return;
        }
        if (event.payload.type === 'leave') {
          setDragOver(false);
          return;
        }
        if (event.payload.type !== 'drop') return;
        setDragOver(false);
        const path = event.payload.paths?.[0];
        if (!path) return;
        const requestId = ++parseSeq.current;
        setError(null);
        setBusy(true);
        void (async () => {
          try {
            const bytes = await invoke<number[]>('read_import_file', { path, maxBytes: MAX_BYTES });
            const buf = new Uint8Array(bytes).buffer;
            await parseBuffer(path, buf, requestId);
          } catch (err) {
            if (requestId === parseSeq.current) setError(t('import.parseFailed', { reason: String(err instanceof Error ? err.message : err) }));
          } finally {
            if (requestId === parseSeq.current) setBusy(false);
          }
        })();
      });
      if (disposed) stop();
      else unlisten = stop;
    })();
    return () => {
      disposed = true;
      unlisten?.();
      setDragOver(false);
    };
  }, [step]);

  const parsePaste = () => {
    if (!paste.trim()) {
      setError(t('import.pasteEmpty'));
      return;
    }
    const requestId = ++parseSeq.current;
    setError(null);
    setBusy(true);
    void (async () => {
      try {
        await acceptResult(parsePasteText(paste), requestId);
      } catch (err) {
        if (requestId === parseSeq.current) setError(t('import.parseFailed', { reason: String(err instanceof Error ? err.message : err) }));
      } finally {
        if (requestId === parseSeq.current) setBusy(false);
      }
    })();
  };

  const update = (fn: (d: ImportDraft) => void) => {
    if (busy) return; // 写入中锁定草稿编辑/丢弃，失败后仍保留点击时的草稿
    setDraft((prev) => {
      if (!prev) return prev;
      const next = structuredClone(prev);
      fn(next);
      return next;
    });
  };

  const updateProfile = (key: 'name' | 'headline' | 'contactLine', value: string) => {
    update((d) => {
      d.profile[key] = value;
      if (key === 'name') {
        const basic = d.sections.find((s) => s.type === 'basic');
        const f = basic?.fields.find((x) => x.label === '姓名');
        if (f) f.value = value;
      }
    });
  };

  type JumpMode = 'process' | 'raw';
  interface IssueRow {
    key: string;
    title: string;
    hint?: string;
    target: string;
    mode?: JumpMode;
    rawPage?: number;
    blockId?: string;
  }

  const enterReview = () => {
    setStep('review');
    setActiveNav(null);
  };

  const reviewIssues = () => {
    const first = issueRows.find((row) => row.mode === 'process');
    if (first) jumpTo(first.target, 'process', undefined, first.blockId);
    else enterReview();
  };

  const jumpTo = (target: string, mode: JumpMode, rawPage?: number, blockId?: string) => {
    if (mode === 'raw') {
      setRawFocusPage(rawPage ?? null);
      setRawOpen(true);
      return;
    }
    setStep('review');
    setActiveNav(target);
    if (target !== 'inbox') {
      setCollapsed((prev) => {
        const next = new Set(prev);
        next.delete(target);
        return next;
      });
    }
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const el = blockId
          ? document.querySelector<HTMLElement>(`[data-block-id="${blockId}"]`)
          : target === 'inbox' ? document.getElementById('imp-inbox') : document.getElementById(`imp-sec-${target}`);
        el?.scrollIntoView({ block: 'start', behavior: 'smooth' });
        if (blockId && el) {
          el.focus({ preventScroll: true });
          el.classList.add('is-focus');
          setTimeout(() => el.classList.remove('is-focus'), 900);
        }
      });
    });
  };

  const issueTarget = (issue: ImportIssue): { target: string; mode?: JumpMode } => {
    if (!draft) return { target: 'raw', mode: 'raw' };
    if (issue.kind === 'no-text-page') return { target: 'raw', mode: 'raw' };
    if (issue.kind === 'unclassified' || issue.kind === 'duplicate-contact' || issue.kind === 'ambiguous-date') return { target: 'inbox', mode: 'process' };
    const dest = (issue.blockIds ?? [])
      .map((id) => draft.raw.find((r) => r.id === id)?.dest)
      .find(Boolean);
    const section = dest ? draft.sections.find((s) => s.title === dest) : undefined;
    return section ? { target: section.id, mode: 'process' } : { target: 'raw', mode: 'raw' };
  };

  const issueRows: IssueRow[] = (() => {
    if (!draft) return [];
    const rows: IssueRow[] = [];
    const unclassified = draft.issues.filter((i) => i.kind === 'unclassified');
    if (unclassified.length) {
      const details = [...new Set(unclassified.map((i) => i.message).filter(Boolean))];
      rows.push({
        key: 'unclassified',
        title: unclassified.length === 1
          ? (details[0] ?? t('import.issueUnclassified', { count: 1 }))
          : t('import.issueUnclassified', { count: unclassified.length }),
        hint: `${t('import.issueUnclassifiedHint')}${details.length > 1 ? ` ${details.join('；')}` : ''}`,
        target: 'inbox',
        mode: 'process',
      });
    }
    for (const issue of draft.issues) {
      if (issue.kind === 'unclassified') continue;
      if (issue.kind === 'ambiguous-date') {
        rows.push({
          key: issue.id,
          title: t('import.issueAmbiguousDate'),
          hint: t('import.issueAmbiguousDateHint'),
          target: 'inbox',
          mode: 'process',
          blockId: issue.blockIds?.[0],
        });
        continue;
      }
      if (issue.kind === 'duplicate-contact') {
        rows.push({ key: issue.id, title: issue.message, target: 'inbox', mode: 'process' });
        continue;
      }
      if (issue.kind === 'no-text-page') {
        rows.push({ key: issue.id, title: issue.message, hint: t('import.noTextPageHint'), target: 'raw', mode: 'raw', rawPage: issue.page });
        continue;
      }
      const target = issueTarget(issue);
      rows.push({ key: issue.id, title: issue.message, target: target.target, mode: target.mode, rawPage: issue.page });
    }
    if (draft.inbox.length && !rows.some((r) => r.target === 'inbox')) {
      rows.push({
        key: 'inbox-fallback',
        title: t('import.issueUnclassified', { count: draft.inbox.length }),
        hint: t('import.issueUnclassifiedHint'),
        target: 'inbox',
        mode: 'process',
      });
    }
    return rows;
  })();

  const overSections = draft
    ? draft.sections.filter((s) => {
        const rule = getBuiltinTemplate('tpl-classic')?.manifest.sections.find((r) => r.type === s.type);
        return !!rule && countResumeEntries(s) > rule.maxEntries;
      })
    : [];
  const overText = overSections
    .map((s) => {
      const rule = getBuiltinTemplate('tpl-classic')?.manifest.sections.find((r) => r.type === s.type);
      return `${s.title} ${countResumeEntries(s)} 条（建议 ${rule?.maxEntries ?? ''}）`;
    })
    .join('；');
  const totals = draft
    ? {
        sections: draft.sections.length,
        entries: draft.sections.reduce((n, s) => n + s.entries.filter((e) => !e.plain).length, 0),
        bullets: draft.sections.reduce((n, s) => n + s.entries.reduce((m, e) => m + e.bullets.length, 0), 0),
      }
    : { sections: 0, entries: 0, bullets: 0 };
  const dateFixOptions = draft
    ? draft.sections.flatMap((section) =>
        section.entries
          .filter((entry) => !entry.plain)
          .map((entry) => ({
            id: entry.id,
            label: `${entry.org || t('import.untitledEntry')}${entry.role ? ' · ' + entry.role : ''}${dateDisplay(entry) ? ' · ' + dateDisplay(entry) : ''}`,
          })),
      )
    : [];

  const cleanResult = issueRows.length === 0;
  const noTextCount = draft ? draft.issues.filter((i) => i.kind === 'no-text-page').length : 0;

  const assignInbox = (blockId: string, targetId: string | 'discard') => {
    if (busy) return;
    update((d) => {
      const block = d.inbox.find((b) => b.id === blockId);
      if (!block) return;
      if (targetId === 'discard') {
        d.inbox = d.inbox.filter((b) => b.id !== blockId);
        const ids = new Set(block.blockIds);
        d.issues = d.issues.filter((i) => !i.blockIds?.some((id) => ids.has(id)));
        for (const id of block.blockIds) {
          const raw = d.raw.find((r) => r.id === id);
          if (raw) raw.dest = '已丢弃';
        }
        return;
      }
      const target = d.sections.find((s) => s.id === targetId);
      if (!target) return;
      if (target.type === 'basic') {
        target.fields.push({ id: `field-${nanoid()}`, label: '待整理', value: block.text, blockIds: block.blockIds });
      } else if (target.type === 'skill') {
        target.skills = target.skills ?? [];
        const last = target.skills[target.skills.length - 1];
        if (last) {
          last.items.push(block.text);
          last.blockIds.push(...block.blockIds);
        } else {
          target.skills.push({ id: `skill-${nanoid()}`, name: '待整理', items: [block.text], blockIds: block.blockIds });
        }
      } else {
        const lastEntry = target.entries[target.entries.length - 1];
        if (lastEntry && !lastEntry.plain) {
          // 指派进已有条目：保持原文形态（段落仍是段落）
          lastEntry.bullets.push({
            id: `${block.kind === 'paragraph' ? 'para' : 'bullet'}-${nanoid()}`,
            text: block.text,
            ...(block.kind === 'paragraph' ? { kind: 'paragraph' as const } : {}),
            blockIds: block.blockIds,
          });
        } else {
          target.entries.push({
            id: `entry-${nanoid()}`,
            bullets: [{
              id: `${block.kind === 'paragraph' ? 'para' : 'bullet'}-${nanoid()}`,
              text: block.text,
              ...(block.kind === 'paragraph' ? { kind: 'paragraph' as const } : {}),
              blockIds: block.blockIds,
            }],
          });
        }
      }
      d.inbox = d.inbox.filter((b) => b.id !== blockId);
      const ids = new Set(block.blockIds);
      d.issues = d.issues.filter((i) => !i.blockIds?.some((id) => ids.has(id)));
      for (const id of block.blockIds) {
        const raw = d.raw.find((r) => r.id === id);
        if (raw) raw.dest = target.title;
      }
    });
  };

  const monthValue = (value: string): number | null => {
    const m = value.match(/^(\d{4})[.\-/](\d{1,2})$/);
    return m ? Number(m[1]) * 12 + Number(m[2]) : null;
  };

  /** 日期疑点：用户明确选择经历后，把日期写回条目字段，而不是追加正文 */
  const fixAmbiguousDate = (blockId: string, entryId: string) => {
    if (busy) return;
    update((d) => {
      const block = d.inbox.find((b) => b.id === blockId);
      if (!block) return;
      const targetSection = d.sections.find((s) => s.entries.some((e) => e.id === entryId));
      const entry = targetSection?.entries.find((e) => e.id === entryId);
      if (!targetSection || !entry) return;
      const text = (dateFixTexts[blockId] ?? block.text).trim();
      if (!text) return;
      const parsed = parseDateInput(text);
      if (parsed?.start && parsed.end) {
        const start = monthValue(parsed.start);
        const end = monthValue(parsed.end);
        if (start !== null && end !== null && end < start) {
          setDateFixErrors((prev) => ({ ...prev, [blockId]: t('import.dateOrderInvalid') }));
          return;
        }
      }
      setDateFixErrors((prev) => {
        const next = { ...prev };
        delete next[blockId];
        return next;
      });
      applyDateInput(entry, text);
      d.inbox = d.inbox.filter((b) => b.id !== blockId);
      const ids = new Set(block.blockIds);
      d.issues = d.issues.filter((i) => !i.blockIds?.some((id) => ids.has(id)));
      for (const id of block.blockIds) {
        const raw = d.raw.find((r) => r.id === id);
        if (raw) raw.dest = targetSection.title;
      }
    });
    // 普通日期输入框的旧草稿必须清掉，否则导入时会覆盖刚应用的日期
    setDateDrafts((prev) => {
      const next = { ...prev };
      delete next[entryId];
      return next;
    });
  };

  const draftWithDateEdits = (source: ImportDraft): ImportDraft => {
    if (!Object.keys(dateDrafts).length) return source;
    const next = structuredClone(source);
    for (const section of next.sections) {
      for (const entry of section.entries) {
        const text = dateDrafts[entry.id];
        if (text !== undefined) applyDateInput(entry, text);
      }
    }
    return next;
  };

  const doImport = async () => {
    if (!draft || busy || createdRef.current) return;
    setImportError(null);
    setBusy(true);
    importSession.setWriting(true);
    try {
      const doc = toResumeDoc(draftWithDateEdits(draft), { newId: nanoid });
      const title = draft.title.trim() || draft.profile.name.trim() || t('import.untitled');
      const { id, outcome } = await useLibrary.getState().createImported({ title, doc });
      if (!id || outcome === 'write-failed') {
        setImportError(t('import.importFailed'));
        return;
      }
      createdRef.current = id;
      setCreatedId(id);
      if (outcome === 'refresh-failed') toast(t('import.refreshFailed'));
      const opened = await Promise.resolve(onImported(id)).catch(() => false);
      if (!opened) {
        // 记录已经创建：禁止再次点击「导入」造成第二份；回库重新打开
        importSession.setActive(false);
        toast(t('import.createdOpenFailed'));
        onClose();
        void useLibrary.getState().refresh().catch(() => undefined);
        return;
      }
      importSession.setActive(false);
    } catch (err) {
      setImportError(t('import.importFailedDetail', { reason: String(err instanceof Error ? err.message : err) }));
    } finally {
      importSession.setWriting(false);
      setBusy(false);
    }
  };

  const requestClose = () => {
    if (busy || importSession.isWriting()) return; // 解析/创建写入中：等结果，不接返回/取消
    if (draft || (step === 'source' && !!paste.trim())) setDiscardOpen(true);
    else onClose();
  };

  const nameMissing = !!draft && !draft.profile.name.trim();
  const issueList = (
    <div className="imp-issues">
      {issueRows.map((row) => (
        <div className="imp-issue-row" key={row.key}>
          <span className="imp-issue-ico" aria-hidden="true"><AlertTriangle size={14} /></span>
          <div className="imp-issue-text">
            <b>{row.title}</b>
            {row.hint && <span>{row.hint}</span>}
          </div>
          {row.mode && (
            <button
              type="button"
              className="imp-btn"
              onClick={() => jumpTo(row.target, row.mode!, row.rawPage, row.blockId)}
            >
              {row.mode === 'raw' ? t('import.compareRaw') : t('import.viewProcess')}
            </button>
          )}
        </div>
      ))}
    </div>
  );

  return (
    <main className="imp-view">
      <header className="imp-head">
        <button type="button" className="imp-back" onClick={requestClose} disabled={busy}>
          <ArrowLeft size={15} aria-hidden="true" />
          {t('import.backLibrary')}
        </button>
        <div className="imp-title">
          <h1>{t('import.title')}</h1>
          <p>{t('import.subtitle')}</p>
        </div>
        <ol className="imp-steps">
          <li className={step === 'source' ? 'on' : 'done'}><span>1</span>{t('import.stepSource')}</li>
          <li className={step !== 'source' ? 'on' : ''}><span>2</span>{t('import.stepReview')}</li>
        </ol>
      </header>

      <div className={`imp-body${step === 'review' ? ' flush' : ''}`} ref={bodyRef} aria-busy={busy}>
      {step === 'source' ? (
        <section className="imp-source">
          <button
            type="button"
            className={`imp-drop${dragOver ? ' is-over' : ''}`}
            disabled={busy}
            onClick={() => { if (!busy) inputRef.current?.click(); }}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const file = e.dataTransfer.files[0];
              if (file) void parseFile(file);
            }}
          >
            <span className="imp-drop-icon" aria-hidden="true"><FileUp size={18} /></span>
            <b>{t('import.dropTitle')}</b>
            <span>{t('import.dropHint')}</span>
            <span className="imp-formats"><i>.docx</i><i>.pdf</i><i>≤ 20MB</i></span>
          </button>
          <input
            ref={inputRef}
            type="file"
            accept=".docx,.pdf"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void parseFile(file);
              e.target.value = '';
            }}
          />
          <div className="imp-or">{t('import.orPaste')}</div>
          <div className="imp-paste">
            <label htmlFor="imp-paste-text">{t('import.pasteLabel')}</label>
            <div className="imp-paste-grow">
              <textarea
                id="imp-paste-text"
                disabled={busy}
                value={paste}
                placeholder={t('import.pastePlaceholder')}
                onChange={(e) => { setPaste(e.target.value); setError(null); }}
              />
            </div>
            <div className="imp-paste-row">
              <span>{t('import.pasteHint')}</span>
              <button type="button" className="imp-btn primary" disabled={busy || !paste.trim()} onClick={parsePaste}>
                {busy ? t('import.parsing') : t('import.pasteAction')}
              </button>
            </div>
            {!paste.trim() && <p className="imp-hint">{t('import.pasteEmpty')}</p>}
          </div>
          {error && <p className="imp-error">{error}</p>}
          {busy && <p className="imp-hint">{t('import.parsing')}</p>}
        </section>
      ) : step === 'result' && draft ? (
        <section className={`imp-result ${cleanResult ? 'clean' : 'issues'}`}>
          <div className="imp-result-head">
            <span className="imp-result-mark" aria-hidden="true">
              {cleanResult ? <Check size={16} /> : <AlertTriangle size={16} />}
            </span>
            <div>
              <h2>
                {cleanResult
                  ? t('import.cleanTitle', { extracted: draft.extractedPages, pages: draft.sourcePages })
                  : t('import.issuesTitle', { count: issueRows.length })}
              </h2>
              <p>{cleanResult ? t('import.cleanHint') : t('import.issuesSub')}</p>
            </div>
          </div>
          {!cleanResult && noTextCount > 0 && (
            <p className="imp-page-report">
              {t('import.pageReport', { pages: draft.sourcePages, extracted: draft.extractedPages, missing: noTextCount })}
            </p>
          )}
          {!cleanResult && issueList}
          <div className="imp-card imp-result-card">
            <label>
              {t('import.titleLabel')}
              <input value={draft.title} onChange={(e) => update((d) => { d.title = e.target.value; })} />
            </label>
            {cleanResult && (
              <div className="imp-result-meta">
                <span>{t('import.resultTemplate')}</span><b>{t('import.tplClassicInline')}</b>
                <span>{t('import.resultSections')}</span><b>{t('import.unitSections', { count: totals.sections })}</b>
                <span>{t('import.resultEntries')}</span><b>{t('import.unitEntries', { count: totals.entries })}</b>
                <span>{t('import.resultBullets')}</span><b>{t('import.unitBullets', { count: totals.bullets })}</b>
              </div>
            )}
            <p className="imp-result-dest">
              {draft.inbox.length
                ? t('import.resultPending', { count: draft.inbox.length })
                : t('import.resultNoInbox')}
              {overText ? ` ${t('import.resultOver', { sections: overText })}` : ''}
            </p>
            {nameMissing && <p className="imp-warn">{t('import.emptyName')}</p>}
            {importError && <p className="imp-error">{importError}</p>}
          </div>
          {cleanResult && (
            <div className="imp-result-actions">
              <button type="button" className="imp-btn primary" onClick={() => void doImport()} disabled={busy || !!createdId}>
                {busy ? t('import.parsing') : t('import.importAction')}
              </button>
              <button type="button" className="imp-btn" onClick={enterReview} disabled={busy}>
                {t('import.reviewAction')}
              </button>
            </div>
          )}
        </section>
      ) : draft ? (
        <section className="imp-review">
          <aside className="imp-side">
            {draft.inbox.length > 0 && (
              <button type="button" className={`imp-nav warn${activeNav === 'inbox' ? ' active' : ''}`} onClick={() => { setActiveNav('inbox'); document.getElementById('imp-inbox')?.scrollIntoView({ block: 'start' }); }}>
                {t('import.inbox')}
                <span>{draft.inbox.length}</span>
              </button>
            )}
            <div className="imp-cap">{t('import.sections')}</div>
            {draft.sections.map((s) => (
              <button
                key={s.id}
                type="button"
                className={`imp-nav${activeNav === s.id ? ' active' : ''}`}
                onClick={() => {
                  setActiveNav(s.id);
                  setCollapsed((prev) => { const next = new Set(prev); next.delete(s.id); return next; });
                  document.getElementById(`imp-sec-${s.id}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
                }}
              >
                {s.title}
                <span>{s.entries.length || s.fields.length || (s.skills?.length ?? 0)}</span>
              </button>
            ))}
          </aside>

          <div className="imp-main">
            <div className="imp-summary">
              <span>{t('import.sourceInfo', { pages: draft.sourcePages, extracted: draft.extractedPages })}</span>
              {issueRows.length > 0 ? (
                <b className="imp-issue-chip">{t('import.issueCount', { count: issueRows.length })}</b>
              ) : (
                <span>{t('import.noIssues')}</span>
              )}
              <span style={{ flex: 1 }} />
              <button type="button" className="imp-btn" onClick={() => { setRawFocusPage(null); setRawOpen(true); }}>{t('import.raw')}</button>
            </div>

            {nameMissing && <p className="imp-warn">{t('import.emptyName')}</p>}
            {importError && <p className="imp-error">{importError}</p>}

            {issueRows.length > 0 && issueList}

            <div className="imp-card">
              <h2>{t('import.profile')}</h2>
              <div className="imp-profile">
                <label>{t('import.titleLabel')}<input value={draft.title} onChange={(e) => update((d) => { d.title = e.target.value; })} /></label>
                <label>{t('import.name')}<input value={draft.profile.name} onChange={(e) => updateProfile('name', e.target.value)} /></label>
                <label>{t('import.headline')}<input value={draft.profile.headline ?? ''} onChange={(e) => updateProfile('headline', e.target.value)} /></label>
                <label>{t('import.contact')}<input value={draft.profile.contactLine ?? ''} onChange={(e) => updateProfile('contactLine', e.target.value)} /></label>
              </div>
            </div>

            {draft.sections.map((s) => {
              const CORE_LABELS = new Set(['姓名', '求职意向', '联系方式']);
              const visibleFields = s.type === 'basic' ? s.fields.filter((f) => !CORE_LABELS.has(f.label)) : s.fields;
              const rule = getBuiltinTemplate('tpl-classic')?.manifest.sections.find((r) => r.type === s.type);
              const over = !!rule && countResumeEntries(s) > rule.maxEntries;
              return (
                <div className={`imp-card${collapsed.has(s.id) ? ' collapsed' : ''}`} id={`imp-sec-${s.id}`} key={s.id}>
                  <div className="imp-card-head">
                    <input
                      className="imp-section-title"
                      value={s.title}
                      onChange={(e) => update((d) => {
                        const target = d.sections.find((x) => x.id === s.id);
                        if (!target) return;
                        const previous = target.title;
                        target.title = e.target.value;
                        for (const raw of d.raw) if (raw.dest === previous) raw.dest = e.target.value;
                      })}
                    />
                    {over && <span className="imp-over">{t('import.overLimit', { max: rule!.maxEntries, count: countResumeEntries(s) })}</span>}
                    <span style={{ flex: 1 }} />
                    <button
                      type="button"
                      className="imp-btn"
                      onClick={() => setCollapsed((prev) => {
                        const next = new Set(prev);
                        if (next.has(s.id)) next.delete(s.id); else next.add(s.id);
                        return next;
                      })}
                    >
                      {collapsed.has(s.id) ? t('import.expand') : t('import.collapse')}
                    </button>
                  </div>
                  <div className="imp-card-body">
                  {visibleFields.map((f) => (
                    <div className="imp-field" key={f.id}>
                      <span>{f.label}</span>
                      <input
                        value={f.value}
                        onChange={(e) => update((d) => {
                          const target = d.sections.find((x) => x.id === s.id)?.fields.find((x) => x.id === f.id);
                          if (target) target.value = e.target.value;
                        })}
                      />
                    </div>
                  ))}
                  {(s.skills ?? []).map((g) => (
                    <div className="imp-field" key={g.id}>
                      <span>{g.name}</span>
                      <input
                        value={g.items.join('、')}
                        onChange={(e) => update((d) => {
                          const target = d.sections.find((x) => x.id === s.id)?.skills?.find((x) => x.id === g.id);
                          if (target) target.items = e.target.value.split(/[、,，/]/).map((x) => x.trim()).filter(Boolean);
                        })}
                      />
                    </div>
                  ))}
                  {s.entries.map((entry) => (
                    <div className="imp-entry" key={entry.id}>
                      {!entry.plain && <div className="imp-entry-head">
                        <input
                          placeholder={t('import.org')}
                          value={entry.org ?? ''}
                          onChange={(e) => update((d) => {
                            const target = d.sections.find((x) => x.id === s.id)?.entries.find((x) => x.id === entry.id);
                            if (target) target.org = e.target.value;
                          })}
                        />
                        <input
                          placeholder={t('import.role')}
                          value={entry.role ?? ''}
                          onChange={(e) => update((d) => {
                            const target = d.sections.find((x) => x.id === s.id)?.entries.find((x) => x.id === entry.id);
                            if (target) target.role = e.target.value;
                          })}
                        />
                        <input
                          placeholder={t('import.date')}
                          value={dateDrafts[entry.id] ?? dateDisplay(entry)}
                          onChange={(e) => {
                            const text = e.target.value;
                            setDateDrafts((prev) => ({ ...prev, [entry.id]: text }));
                          }}
                          onBlur={(e) => {
                            const text = e.target.value;
                            setDateDrafts((prev) => ({ ...prev, [entry.id]: text }));
                            update((d) => {
                              const target = d.sections.find((x) => x.id === s.id)?.entries.find((x) => x.id === entry.id);
                              if (target) applyDateInput(target, text);
                            });
                          }}
                        />
                      </div>}
                      {entry.bullets.map((b) => (
                        <div className="imp-block" key={b.id}>
                          <div className="imp-block-kap">
                            {b.kind === 'paragraph' ? t('import.blockParagraph') : t('import.blockBullet')}
                          </div>
                          <textarea
                            className={b.kind === 'paragraph' ? 'is-paragraph' : 'is-bullet'}
                            rows={b.kind === 'paragraph' ? 3 : 2}
                            value={b.text}
                            onChange={(e) => update((d) => {
                              const target = d.sections.find((x) => x.id === s.id)?.entries.find((x) => x.id === entry.id)?.bullets.find((x) => x.id === b.id);
                              if (target) target.text = e.target.value;
                            })}
                          />
                        </div>
                      ))}
                    </div>
                  ))}
                  </div>
                </div>
              );
            })}

            {draft.inbox.length > 0 && (
              <div className="imp-card imp-inbox" id="imp-inbox">
                <div className="imp-card-head"><h2>{t('import.inbox')}</h2><span>{t('import.inboxHint')}</span></div>
                {draft.inbox.map((b) => {
                  const ambiguous = draft.issues.some(
                    (i) => i.kind === 'ambiguous-date' && i.blockIds?.some((id) => b.blockIds.includes(id)),
                  );
                  return (
                    <div
                      className="imp-inbox-row"
                      key={b.id}
                      data-block-id={b.blockIds[0]}
                      tabIndex={-1}
                    >
                      <span>{b.text}</span>
                      {ambiguous ? (
                        <div className="imp-date-fix">
                          <select
                            aria-label={t('import.dateFixEntry')}
                            value={dateFixEntries[b.id] ?? ''}
                            onChange={(e) => setDateFixEntries((prev) => ({ ...prev, [b.id]: e.target.value }))}
                          >
                            <option value="" disabled>{t('import.dateFixChoose')}</option>
                            {dateFixOptions.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
                          </select>
                          <input
                            aria-label={t('import.date')}
                            value={dateFixTexts[b.id] ?? b.text}
                            onChange={(e) => setDateFixTexts((prev) => ({ ...prev, [b.id]: e.target.value }))}
                          />
                          <button type="button" className="imp-btn" disabled={!dateFixEntries[b.id] || !(dateFixTexts[b.id] ?? b.text).trim()} onClick={() => fixAmbiguousDate(b.id, dateFixEntries[b.id]!)}>
                            {t('import.applyDate')}
                          </button>
                          <button type="button" className="imp-btn ghost" onClick={() => assignInbox(b.id, 'discard')}>
                            {t('import.discard')}
                          </button>
                          {dateFixErrors[b.id] && <span className="imp-date-error">{dateFixErrors[b.id]}</span>}
                        </div>
                      ) : (
                        <select aria-label={t('import.assign')} defaultValue="" onChange={(e) => { if (e.target.value) assignInbox(b.id, e.target.value); }}>
                          <option value="" disabled>{t('import.assign')}</option>
                          {draft.sections.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
                          <option value="discard">{t('import.discard')}</option>
                        </select>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      ) : null}
      </div>

      <footer className="imp-foot">
        <span className="imp-note">
          {step === 'review' ? t('import.inboxNote') : t('import.localNote')}
        </span>
        <span className="imp-spacer" />
        <div className="imp-foot-actions">
          {step !== 'source' && (
            <button type="button" className="imp-btn ghost" onClick={requestClose} disabled={busy}>{t('common.cancel')}</button>
          )}
          {step === 'result' && !cleanResult && (
            <>
              <button type="button" className="imp-btn" onClick={() => void doImport()} disabled={busy || !!createdId}>
                {busy ? t('import.parsing') : t('import.directImport')}
              </button>
              <button type="button" className="imp-btn primary" onClick={reviewIssues} disabled={busy}>
                {t('import.reviewAction')}
              </button>
            </>
          )}
          {step === 'review' && (
            <button type="button" className="imp-btn primary" onClick={() => void doImport()} disabled={busy || !!createdId}>
              {busy ? t('import.parsing') : t('import.importAction')}
            </button>
          )}
        </div>
      </footer>

      <Overlay open={rawOpen} onClose={() => { setRawOpen(false); setRawFocusPage(null); }} label={t('import.rawTitle')} overlayClassName="imp-raw-overlay" boxClassName="imp-raw-win">
        <div className="imp-raw-head">
          <h3>{t('import.rawTitle')}</h3>
          <button type="button" className="imp-btn" onClick={() => { setRawOpen(false); setRawFocusPage(null); }}>{t('common.close')}</button>
        </div>
        <div className="imp-raw-list">
          {draft?.issues.filter((i) => i.kind === 'low-confidence').map((issue) => (
            <div
              className={`imp-raw-row imp-raw-warn${rawFocusPage === issue.page ? ' is-focus' : ''}`}
              key={issue.id}
              data-raw-page={issue.page}
              tabIndex={-1}
            >
              <div className="imp-raw-pos">{t('import.rawTip')}</div>
              <div>{issue.message}</div>
            </div>
          ))}
          {draft?.issues.filter((i) => i.kind === 'no-text-page').map((issue) => (
            <div
              className={`imp-raw-row imp-raw-warn${rawFocusPage === issue.page ? ' is-focus' : ''}`}
              key={issue.id}
              data-raw-page={issue.page}
              tabIndex={-1}
            >
              <div className="imp-raw-pos">{t('import.pageLabel', { page: issue.page })}</div>
              <div>{t('import.noTextPageInRaw')}</div>
              <div className="imp-raw-dest">→ {t('import.noTextDest')}</div>
            </div>
          ))}
          {draft?.raw.map((b) => (
            <div
              className={`imp-raw-row imp-raw-block${rawFocusPage === b.source.page ? ' is-focus' : ''}`}
              key={b.id}
              data-raw-page={b.source.kind === 'pdf' ? b.source.page : undefined}
              tabIndex={-1}
            >
              <div className="imp-raw-pos">
                {b.source.kind === 'pdf' ? `${t('import.pageLabel', { page: b.source.page })} · ` : ''}
                {t('import.indexLabel', { index: b.source.index })}
              </div>
              <div>{b.rawText ?? b.text}</div>
              <div className="imp-raw-dest">→ {b.dest}</div>
            </div>
          ))}
        </div>
      </Overlay>

      <ConfirmDialog
        open={discardOpen}
        title={t('import.discardTitle')}
        body={draft ? t('import.discardBody') : t('import.discardSourceBody')}
        confirmLabel={t('import.discardAction')}
        onConfirm={() => { importSession.setActive(false); setDiscardOpen(false); onClose(); }}
        onClose={() => setDiscardOpen(false)}
      />
    </main>
  );
}
