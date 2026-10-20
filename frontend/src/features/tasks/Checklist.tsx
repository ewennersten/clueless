'use client';

/**
 * The nested checklist in the task drawer, and its compact form on cards. Checking a
 * parent checks its descendants (SPEC); the boxes follow one after another, top to
 * bottom when checking and bottom to top when unchecking, 70 ms apart, unless reduced
 * motion is on. In the drawer new items are added at the bottom; Tab indents the new
 * item under the last one, Shift+Tab undoes.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Plus, Trash2 } from 'lucide-react';

import type { ChecklistItem } from '@/bindings/ChecklistItem';
import { useMutate } from '@/features/data';
import { Kbd } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';

const STAGGER_MS = 70;
const KEY_TAB = 'Tab';

function reducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Descendants in display order (depth first). */
function descendants(id: string, items: ChecklistItem[]): ChecklistItem[] {
  return items.filter((i) => i.parentId === id).flatMap((child) => [child, ...descendants(child.id, items)]);
}

/** Checking with the cascade, showing each box's state while it plays. */
function useChecklistToggle(items: ChecklistItem[]) {
  const mutate = useMutate();
  // Checked state shown while a cascade plays (and until the server agrees).
  const [overrides, setOverrides] = useState<Map<string, boolean>>(new Map());
  const timers = useRef<number[]>([]);

  useEffect(() => () => timers.current.forEach((id) => window.clearTimeout(id)), []);
  // Drop overrides the server has caught up with.
  useEffect(() => {
    setOverrides((current) => {
      const next = new Map([...current].filter(([id, done]) => items.find((i) => i.id === id)?.done !== done));
      return next.size === current.size ? current : next;
    });
  }, [items]);

  const isDone = (item: ChecklistItem) => overrides.get(item.id) ?? item.done;

  const toggle = (item: ChecklistItem) => {
    const done = !isDone(item);
    const chain = descendants(item.id, items);
    const order = done ? chain : [...chain].reverse();
    setOverrides((current) => new Map(current).set(item.id, done));
    if (!done) {
      // Unchecking a child also unchecks its ancestors (SPEC); show that at once.
      let p = item.parentId;
      const up = new Map<string, boolean>();
      while (p) {
        up.set(p, false);
        p = items.find((i) => i.id === p)?.parentId ?? null;
      }
      setOverrides((current) => new Map([...current, ...up]));
    }
    const stagger = reducedMotion() ? 0 : STAGGER_MS;
    order.forEach((child, index) => {
      const timer = window.setTimeout(() => setOverrides((current) => new Map(current).set(child.id, done)), stagger * (index + 1));
      timers.current.push(timer);
    });
    void mutate(() => clueless.checklist.toggle(item.id, done));
  };

  return { isDone, toggle };
}

function Box({ done, size, label, onToggle }: { done: boolean; size: number; label: string; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={label}
      onClick={onToggle}
      className={`flex shrink-0 items-center justify-center rounded-[4px] border-[1.5px] transition-colors duration-[120ms] ${
        done ? 'animate-[check-pop_160ms_var(--ease-pop)] border-brand bg-brand text-brand-fg' : 'border-line-strong text-transparent hover:border-line-hover'
      }`}
      style={{ width: size, height: size }}
    >
      <Check aria-hidden strokeWidth={3} style={{ width: size * 0.7, height: size * 0.7 }} />
    </button>
  );
}

function Row({
  item,
  depth,
  done,
  childCount,
  childDone,
  onToggle,
}: {
  item: ChecklistItem;
  depth: number;
  done: boolean;
  childCount: number;
  childDone: number;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(item.text);
  useEffect(() => setText(item.text), [item.text]);

  const save = () => {
    setEditing(false);
    if (text.trim() && text !== item.text) void mutate(() => clueless.checklist.updateText(item.id, text));
    else setText(item.text);
  };

  return (
    <div
      className={`group flex items-center gap-2 rounded-input pr-1.5 hover:bg-surface-2 ${depth === 0 ? 'h-7' : 'h-[26px]'}`}
      style={{ paddingLeft: 6 + depth * 26 }}
    >
      <Box done={done} size={depth === 0 ? 16 : 14} label={item.text} onToggle={onToggle} />
      {editing ? (
        <input
          autoFocus
          aria-label={t('checklist.itemText')}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === 'Enter') save();
            if (e.key === 'Escape') {
              setText(item.text);
              setEditing(false);
            }
          }}
          className="h-6 min-w-0 flex-1 rounded-input border border-focus bg-surface-1 px-1.5 text-fg"
        />
      ) : (
        <button
          type="button"
          onClick={() => setEditing(true)}
          className={`min-w-0 flex-1 truncate text-left ${depth > 0 ? 'text-[12.5px]' : ''} ${done ? 'text-fg-subtle line-through' : ''}`}
        >
          {item.text}
        </button>
      )}
      {childCount > 0 && (
        <span className="text-[11px] text-fg-subtle tabular-nums">
          {childDone}/{childCount}
        </span>
      )}
      <button
        type="button"
        aria-label={t('checklist.deleteNamed', { text: item.text })}
        title={t('common.delete')}
        onClick={() => mutate(() => clueless.checklist.delete(item.id))}
        className="flex h-6 w-6 items-center justify-center rounded-md text-fg-muted opacity-0 hover:bg-surface-3 hover:text-fg focus-visible:opacity-100 group-hover:opacity-100"
      >
        <Trash2 aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />
      </button>
    </div>
  );
}

export function Checklist({ taskId, items, headerAction }: { taskId: string; items: ChecklistItem[]; headerAction?: ReactNode }) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const { isDone, toggle } = useChecklistToggle(items);
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const [parent, setParent] = useState<string | null>(null);

  const roots = items.filter((i) => i.parentId === null);
  const total = items.filter((i) => !items.some((c) => c.parentId === i.id)).length;
  const doneCount = items.filter((i) => !items.some((c) => c.parentId === i.id) && isDone(i)).length;
  const lastRoot = roots[roots.length - 1];

  const render = (item: ChecklistItem, depth: number): React.ReactNode => {
    const kids = items.filter((i) => i.parentId === item.id);
    return (
      <div key={item.id} className="flex flex-col gap-0.5">
        <Row
          item={item}
          depth={depth}
          done={isDone(item)}
          childCount={kids.length}
          childDone={kids.filter(isDone).length}
          onToggle={() => toggle(item)}
        />
        {kids.map((kid) => render(kid, depth + 1))}
      </div>
    );
  };

  const add = async () => {
    if (!text.trim()) return;
    const created = await mutate(() => clueless.checklist.add(taskId, text, parent));
    if (created) setText('');
  };

  return (
    <section aria-labelledby="checklist-heading" className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <h3 id="checklist-heading" className="text-[13px] font-[650] text-fg-muted">
          {t('checklist.title')}
        </h3>
        {total > 0 && (
          <>
            <span className="type-count text-fg-muted">
              {doneCount}/{total}
            </span>
            <span className="flex h-1 flex-1 rounded-sm bg-surface-4">
              <span className="h-1 rounded-sm bg-success transition-[width] duration-200 ease-out" style={{ width: `${(100 * doneCount) / total}%` }} />
            </span>
          </>
        )}
        {headerAction && <span className={total > 0 ? '' : 'ml-auto'}>{headerAction}</span>}
      </div>
      {roots.map((item) => render(item, 0))}
      {adding ? (
        <div className="flex items-center gap-2" style={{ paddingLeft: 6 + (parent ? 26 : 0) }}>
          <span aria-hidden className="h-4 w-4 shrink-0 rounded-[4px] border-[1.5px] border-dashed border-line-strong" />
          <input
            autoFocus
            aria-label={t('checklist.newItem')}
            placeholder={t('checklist.newItem')}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onBlur={() => !text.trim() && setAdding(false)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void add();
              } else if (e.key === 'Escape') {
                setText('');
                setAdding(false);
              } else if (e.key === 'Tab') {
                e.preventDefault();
                setParent(e.shiftKey || !lastRoot ? null : lastRoot.id);
              }
            }}
            className="h-7 min-w-0 flex-1 rounded-input border border-line-strong bg-surface-2 px-2 text-fg placeholder:text-fg-subtle focus:border-focus focus-visible:outline-1 focus-visible:outline-offset-0"
          />
        </div>
      ) : (
        <button
          type="button"
          onClick={() => {
            setParent(null);
            setAdding(true);
          }}
          className="flex h-7 w-max items-center gap-2 rounded-input px-1.5 font-semibold text-fg-subtle hover:bg-surface-2 hover:text-fg"
        >
          <Plus aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />
          {t('checklist.addItem')}
          <Kbd>{KEY_TAB}</Kbd>
          <span className="font-normal">{t('checklist.indents')}</span>
        </button>
      )}
    </section>
  );
}

/**
 * The checklist on a card: every item, checked from the card with the same cascade.
 * It sits above the card's stretched title button, so presses check, not open or drag.
 */
export function CardChecklist({ items }: { items: ChecklistItem[] }) {
  const { isDone, toggle } = useChecklistToggle(items);
  const render = (item: ChecklistItem, depth: number): ReactNode => (
    <li key={item.id} className="flex flex-col gap-0.5">
      <span className="flex items-start gap-1.5" style={{ paddingLeft: depth * 16 }}>
        <span className="mt-px">
          <Box done={isDone(item)} size={13} label={item.text} onToggle={() => toggle(item)} />
        </span>
        <span className={`min-w-0 break-words text-[12px] leading-[15px] ${isDone(item) ? 'text-fg-subtle line-through' : 'text-fg-muted'}`}>
          {item.text}
        </span>
      </span>
      {items.some((i) => i.parentId === item.id) && (
        <ul className="flex flex-col gap-0.5">{items.filter((i) => i.parentId === item.id).map((kid) => render(kid, depth + 1))}</ul>
      )}
    </li>
  );
  return (
    <ul
      className="relative z-10 ml-[21px] flex flex-col gap-0.5"
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      {items.filter((i) => i.parentId === null).map((item) => render(item, 0))}
    </ul>
  );
}
