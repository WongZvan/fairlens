/**
 * m1.7 导入向导（#130 / 预览文档 3bcaf40 定稿结构）：
 * 来源 → 有条件检查 → 导入并打开；没有独立完成页。
 * 解析全部本地；草稿只在内存，成功时一次性创建一份新简历。
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { structureHeuristic, type ImportDraft, type ImportParseResult } from '@fairlens/core';
import { ConfirmDialog } from '../../app/ConfirmDialog.js';
import { Overlay } from '../../app/Overlay.js';
import { toast } from '../../app/Toast.js';
import { useLibrary } from '../../stores/library.js';
import { importSession } from '../../stores/import-session.js';
import { nanoid } from '../../lib/nanoid.js';
import { getBuiltinTemplate } from '../templates/builtin-registry.js';
import { toResumeDoc } from './to-resume-doc.js';
import { parsePasteText } from './parsers/paste.js';
import './import.css';

const MAX_BYTES = 20 * 1024 * 1024;
const isTauri = '__TAURI_INTERNALS__' in globalThis;

export interface ImportWizardProps {
  initialText?: string;
  onClose: () => void;
  onImported: (id: string) => void;
}

export function ImportWizard({ initialText, onClose, onImported }: ImportWizardProps) {
  const { t } = useTranslation();
  const [step, setStep] = useState<'source' | 'review'>('source');
  const [paste, setPaste] = useState(initialText ?? '');
  const [draft, setDraft] = useState<ImportDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [rawOpen, setRawOpen] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    importSession.setActive(step === 'review' && !!draft);
    return () => importSession.setActive(false);
  }, [step, draft]);

  const acceptResult = (result: ImportParseResult) => {
    if (!result.blocks.length) {
      setError(t('import.noText'));
      return;
    }
    const d = structureHeuristic(result.blocks, {
      sourcePages: result.sourcePages,
      extractedPages: result.extractedPages,
      noTextPages: result.noTextPages,
      warnings: result.warnings,
    });
    setDraft(d);
    // 有疑点时正常分区默认收起，只展开基本信息与问题区；用户可按导航展开
    setCollapsed(new Set(d.issues.length ? d.sections.filter((s) => s.type !== 'basic').map((s) => s.id) : []));
    setStep('review');
    setError(null);
    setImportError(null);
  };

  const parseBuffer = async (name: string, buf: ArrayBuffer) => {
    const lower = name.toLowerCase();
    // 解析器按需加载：mammoth/pdfjs 只在实际导入文件时进入内存（不拖慢启动）
    const result = lower.endsWith('.docx')
      ? await (await import('./parsers/docx.js')).parseDocx(buf)
      : lower.endsWith('.pdf')
        ? await (await import('./parsers/pdf.js')).parsePdf(buf)
        : null;
    if (!result) throw new Error(t('import.unsupported'));
    acceptResult(result);
  };

  const parseFile = async (file: File) => {
    setError(null);
    setBusy(true);
    try {
      if (file.size > MAX_BYTES) throw new Error(t('import.tooLarge'));
      await parseBuffer(file.name, await file.arrayBuffer());
    } catch (err) {
      setError(t('import.parseFailed', { reason: String(err instanceof Error ? err.message : err) }));
    } finally {
      setBusy(false);
    }
  };

  // Tauri 拖入：OS 文件路径 → 受限读取命令 → 同一解析管线（浏览器模式不显示假拖入）
  useEffect(() => {
    if (!isTauri || step !== 'source') return;
    let unlisten: (() => void) | undefined;
    void (async () => {
      const [{ getCurrentWebview }, { invoke }] = await Promise.all([
        import('@tauri-apps/api/webview'),
        import('@tauri-apps/api/core'),
      ]);
      unlisten = await getCurrentWebview().onDragDropEvent((event) => {
        if (event.payload.type !== 'drop') return;
        const path = event.payload.paths?.[0];
        if (!path) return;
        setError(null);
        setBusy(true);
        void (async () => {
          try {
            const bytes = await invoke<number[]>('read_import_file', { path, maxBytes: MAX_BYTES });
            const buf = new Uint8Array(bytes).buffer;
            await parseBuffer(path, buf);
          } catch (err) {
            setError(t('import.parseFailed', { reason: String(err instanceof Error ? err.message : err) }));
          } finally {
            setBusy(false);
          }
        })();
      });
    })();
    return () => unlisten?.();
  }, [step]);

  const parsePaste = () => {
    if (!paste.trim()) {
      setError(t('import.pasteEmpty'));
      return;
    }
    acceptResult(parsePasteText(paste));
  };

  const update = (fn: (d: ImportDraft) => void) => {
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

  const assignInbox = (blockId: string, targetId: string | 'discard') => {
    update((d) => {
      const block = d.inbox.find((b) => b.id === blockId);
      if (!block) return;
      if (targetId === 'discard') {
        d.inbox = d.inbox.filter((b) => b.id !== blockId);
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
        target.entries.push({
          id: `entry-${nanoid()}`,
          bullets: [{ id: `bullet-${nanoid()}`, text: block.text, blockIds: block.blockIds }],
        });
      }
      d.inbox = d.inbox.filter((b) => b.id !== blockId);
      for (const id of block.blockIds) {
        const raw = d.raw.find((r) => r.id === id);
        if (raw) raw.dest = target.title;
      }
    });
  };

  const doImport = async () => {
    if (!draft || busy) return;
    setImportError(null);
    setBusy(true);
    try {
      const doc = toResumeDoc(draft, { newId: nanoid });
      const title = draft.title.trim() || draft.profile.name.trim() || t('import.untitled');
      const { id, outcome } = await useLibrary.getState().createImported({ title, doc });
      if (!id || outcome === 'write-failed') {
        setImportError(t('import.importFailed'));
        return;
      }
      if (outcome === 'refresh-failed') toast(t('import.refreshFailed'));
      importSession.setActive(false);
      onImported(id);
    } catch (err) {
      setImportError(t('import.importFailedDetail', { reason: String(err instanceof Error ? err.message : err) }));
    } finally {
      setBusy(false);
    }
  };

  const requestClose = () => {
    if (draft) setDiscardOpen(true);
    else onClose();
  };

  const issueCount = draft ? draft.issues.length + (draft.inbox.length && !draft.issues.some((i) => i.kind === 'unclassified') ? 1 : 0) : 0;
  const nameMissing = !!draft && !draft.profile.name.trim();

  return (
    <main className="imp-view">
      <header className="imp-head">
        <button type="button" className="imp-back" onClick={requestClose}>‹ {t('import.backLibrary')}</button>
        <div className="imp-title">
          <h1>{t('import.title')}</h1>
          <p>{t('import.subtitle')}</p>
        </div>
        <ol className="imp-steps">
          <li className={step === 'source' ? 'on' : 'done'}><span>1</span>{t('import.stepSource')}</li>
          <li className={step === 'review' ? 'on' : ''}><span>2</span>{t('import.stepReview')}</li>
        </ol>
      </header>

      {step === 'source' ? (
        <section className="imp-source">
          <button
            type="button"
            className="imp-drop"
            onClick={() => inputRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const file = e.dataTransfer.files[0];
              if (file) void parseFile(file);
            }}
          >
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
            <textarea
              id="imp-paste-text"
              value={paste}
              placeholder={t('import.pastePlaceholder')}
              onChange={(e) => { setPaste(e.target.value); setError(null); }}
            />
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
      ) : draft ? (
        <section className="imp-review">
          <aside className="imp-side">
            <div className="imp-cap">{t('import.sections')}</div>
            {draft.sections.map((s) => (
              <button
                key={s.id}
                type="button"
                className="imp-nav"
                onClick={() => {
                  setCollapsed((prev) => { const next = new Set(prev); next.delete(s.id); return next; });
                  document.getElementById(`imp-sec-${s.id}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
                }}
              >
                {s.title}
                <span>{s.entries.length || s.fields.length || (s.skills?.length ?? 0)}</span>
              </button>
            ))}
            {draft.inbox.length > 0 && (
              <button type="button" className="imp-nav warn" onClick={() => document.getElementById('imp-inbox')?.scrollIntoView({ block: 'start' })}>
                {t('import.inbox')}
                <span>{draft.inbox.length}</span>
              </button>
            )}
          </aside>

          <div className="imp-main">
            <div className="imp-summary">
              <span>{t('import.sourceInfo', { pages: draft.sourcePages, extracted: draft.extractedPages })}</span>
              {issueCount > 0 ? (
                <b className="imp-issue-chip">{t('import.issueCount', { count: issueCount })}</b>
              ) : (
                <span>{t('import.noIssues')}</span>
              )}
              <span style={{ flex: 1 }} />
              <button type="button" className="imp-btn" onClick={() => setRawOpen(true)}>{t('import.raw')}</button>
            </div>

            {nameMissing && <p className="imp-warn">{t('import.emptyName')}</p>}
            {importError && <p className="imp-error">{importError}</p>}

            {draft.issues.length > 0 && (
              <div className="imp-issues">
                {draft.issues.map((issue) => (
                  <p key={issue.id}>! {issue.message}</p>
                ))}
              </div>
            )}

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
              const over = !!rule && s.entries.length > rule.maxEntries;
              return (
                <div className={`imp-card${collapsed.has(s.id) ? ' collapsed' : ''}`} id={`imp-sec-${s.id}`} key={s.id}>
                  <div className="imp-card-head">
                    <input
                      className="imp-section-title"
                      value={s.title}
                      onChange={(e) => update((d) => { const target = d.sections.find((x) => x.id === s.id); if (target) target.title = e.target.value; })}
                    />
                    {over && <span className="imp-over">{t('import.overLimit', { max: rule!.maxEntries, count: s.entries.length })}</span>}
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
                      <div className="imp-entry-head">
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
                          value={entry.start ? `${entry.start}${entry.end ? ` – ${entry.end}` : entry.ongoing ? ' – 至今' : ''}` : ''}
                          onChange={(e) => update((d) => {
                            const target = d.sections.find((x) => x.id === s.id)?.entries.find((x) => x.id === entry.id);
                            if (!target) return;
                            const parts = e.target.value.split(/[–—~-]/).map((x) => x.trim()).filter(Boolean);
                            target.start = parts[0];
                            target.end = parts[1]?.replace(/至今|现在/g, '') || undefined;
                            target.ongoing = /至今|现在/.test(e.target.value);
                          })}
                        />
                      </div>
                      {entry.bullets.map((b) => (
                        <textarea
                          key={b.id}
                          rows={2}
                          value={b.text}
                          onChange={(e) => update((d) => {
                            const target = d.sections.find((x) => x.id === s.id)?.entries.find((x) => x.id === entry.id)?.bullets.find((x) => x.id === b.id);
                            if (target) target.text = e.target.value;
                          })}
                        />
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
                {draft.inbox.map((b) => (
                  <div className="imp-inbox-row" key={b.id}>
                    <span>{b.text}</span>
                    <select aria-label={t('import.assign')} defaultValue="" onChange={(e) => { if (e.target.value) assignInbox(b.id, e.target.value); }}>
                      <option value="" disabled>{t('import.assign')}</option>
                      {draft.sections.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
                      <option value="discard">{t('import.discard')}</option>
                    </select>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      ) : null}

      <footer className="imp-foot">
        <span className="imp-note">{step === 'source' ? t('import.localNote') : t('import.inboxNote')}</span>
        <span style={{ flex: 1 }} />
        <button type="button" className="imp-btn" onClick={requestClose} disabled={busy}>{t('common.cancel')}</button>
        {step === 'review' && (
          <button type="button" className="imp-btn primary" onClick={() => void doImport()} disabled={busy}>
            {busy ? t('import.parsing') : t('import.importAction')}
          </button>
        )}
      </footer>

      <Overlay open={rawOpen} onClose={() => setRawOpen(false)} label={t('import.rawTitle')} overlayClassName="imp-raw-overlay" boxClassName="imp-raw-win">
        <div className="imp-raw-head">
          <h3>{t('import.rawTitle')}</h3>
          <button type="button" className="imp-btn" onClick={() => setRawOpen(false)}>{t('common.close')}</button>
        </div>
        <div className="imp-raw-list">
          {draft?.raw.map((b) => (
            <div className="imp-raw-row" key={b.id}>
              <div className="imp-raw-pos">
                {b.source.kind === 'pdf' ? `${t('import.page')} ${b.source.page} · ` : ''}
                {b.source.index}
              </div>
              <div>{b.text}</div>
              <div className="imp-raw-dest">→ {b.dest}</div>
            </div>
          ))}
        </div>
      </Overlay>

      <ConfirmDialog
        open={discardOpen}
        title={t('import.discardTitle')}
        body={t('import.discardBody')}
        confirmLabel={t('import.discardAction')}
        onConfirm={() => { importSession.setActive(false); setDiscardOpen(false); onClose(); }}
        onClose={() => setDiscardOpen(false)}
      />
    </main>
  );
}
