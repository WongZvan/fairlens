/**
 * 结构树（m1.5；#133 用户 2026-12-01 拍板）：树只显示分区（个人信息/工作经历/项目经历/技能…），
 * 不显示条目、字段、技能组与要点；分区行可拖拽调整顺序（写回 doc.sections）。
 */
import { useEffect, useRef } from 'react';
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical, PanelLeftClose } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ResumeDoc } from '@fairlens/shared';
import { useMockup } from '../../stores/mockup.js';
import { buildOutlineTree, outlineSectionLabel } from './outline-model.js';

interface TreeProps {
  doc: ResumeDoc;
  /** 分区拖拽排序：from/to 均为分区 id（父层按 doc.sections 顺序写回） */
  onReorderSection: (fromId: string, toId: string) => void;
}

const SECTION_TYPE_KEY: Record<string, string> = {
  basic: 'paper.basic', education: 'paper.edu', experience: 'paper.exp',
  project: 'paper.proj', skill: 'paper.skills',
};

export function OutlineTreeLive({ doc, onReorderSection }: TreeProps) {
  const { t } = useTranslation();
  const toggleLeft = useMockup((s) => s.toggleLeft);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const sections = buildOutlineTree(doc);

  /** 键盘等价：分区把手聚焦时 ↑/↓ 直接换一位（不进入 drag 态） */
  const moveSectionBy = (id: string, delta: -1 | 1) => {
    const index = sections.findIndex((s) => s.section.id === id);
    const target = sections[index + delta];
    if (target) onReorderSection(id, target.section.id);
  };

  const scrollTo = (blockId: string) => {
    const el = document.querySelector(`[data-block-id="${blockId}"]`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el?.classList.add('flash-jump');
    setTimeout(() => el?.classList.remove('flash-jump'), 900);
  };

  return (
    <div className="outline-body">
      <button className="m-btn" onClick={toggleLeft} style={{ margin: '0 4px 10px', padding: '4px 10px' }} aria-label={t('editor.hideOutline')}>
        <PanelLeftClose size={14} />{t('editor.collapse')}
      </button>
      <h2 style={{ fontSize: 11, fontWeight: 600, letterSpacing: '.12em', color: 'var(--ade-muted)', margin: '2px 4px 8px' }}>{t('editor.outline')}</h2>
      {sections.length === 0 ? (
        <p className="outline-empty">{t('editor.outlineEmpty')}</p>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={(e) => {
            const { active, over } = e;
            if (!over || active.id === over.id) return;
            onReorderSection(String(active.id), String(over.id));
          }}
        >
          <SortableContext items={sections.map((s) => s.section.id)} strategy={verticalListSortingStrategy}>
            {sections.map((item) => (
              <SortableSection
                key={item.section.id}
                id={item.section.id}
                label={outlineSectionLabel(item.section, t, SECTION_TYPE_KEY)}
                count={item.entryCount}
                countLabel={t('editor.sectionEntryCount', { count: item.entryCount })}
                dragLabel={t('editor.reorderSection')}
                onClick={() => scrollTo(item.section.id)}
                onMove={(delta) => moveSectionBy(item.section.id, delta)}
              />
            ))}
          </SortableContext>
        </DndContext>
      )}
    </div>
  );
}

function SortableSection({ id, label, count, countLabel, dragLabel, onClick, onMove }: {
  id: string; label: string; count: number; countLabel: string; dragLabel: string; onClick: () => void;
  onMove: (delta: -1 | 1) => void;
}) {
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  const labelRef = useRef<HTMLButtonElement>(null);

  // 原生按钮的 Enter/Space 在当前树容器里会被其他全局键盘监听截断；
  // 直接在按钮节点上挂键盘激活，保留“标题按钮可键盘定位”的原生语义。
  useEffect(() => {
    const el = labelRef.current;
    if (!el) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      onClick();
    };
    el.addEventListener('keydown', onKey);
    return () => el.removeEventListener('keydown', onKey);
  }, [onClick]);
  return (
    <div
      className="tree-item section-row"
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.6 : 1 }}
    >
      <button
        type="button"
        className="tree-drag"
        {...listeners}
        aria-label={dragLabel}
        title={dragLabel}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
          e.preventDefault();
          e.stopPropagation();
          onMove(e.key === 'ArrowUp' ? -1 : 1);
        }}
      >
        <GripVertical size={12} style={{ cursor: 'grab', touchAction: 'none' }} />
      </button>
      <button
        type="button"
        className="tree-label"
        ref={labelRef}
        onClick={onClick}
      >
        {label}
      </button>
      <span className="tree-count" title={countLabel}>{count}</span>
    </div>
  );
}
