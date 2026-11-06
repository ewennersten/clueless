'use client';

import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronRight } from 'lucide-react';

import type { Board } from '@/bindings/Board';
import type { BoardView } from '@/bindings/BoardView';
import type { ListSettings } from '@/bindings/ListSettings';
import type { Person } from '@/bindings/Person';
import type { TaskSummary } from '@/bindings/TaskSummary';
import { useMutate } from '@/features/data';
import { DeleteSelectionBar } from '@/features/tasks/SelectionBar';
import { CompleteCheck, StrikeText } from '@/features/tasks/TaskCard';
import { useSelection } from '@/features/tasks/useSelection';
import { useSetCompleted } from '@/features/tasks/useSetCompleted';
import { Button, Checkbox, Empty, personName } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';

import { Cell } from './ListCells';
import { fieldsOf, filterCards, groupCards, sortCards, type Field, type Group } from './listFields';
import { ListToolbar } from './ListToolbar';

/** Column widths per kind of field, after the 24 px select and 36 px check columns. */
function widthOf(field: Field): string {
  switch (field.kind) {
    case 'title':
      return 'minmax(220px, 2.4fr)';
    case 'column':
      return '140px';
    case 'select':
      return '104px';
    case 'multi_select':
      return '150px';
    case 'number':
    case 'slider':
      return '108px';
    case 'date':
    case 'due':
      return '104px';
    case 'person':
    case 'assignee':
      return '150px';
    case 'checkbox':
    case 'completed':
      return '72px';
    case 'boards':
      return '72px';
    default:
      return 'minmax(120px, 1fr)';
  }
}

function TitleCell({ card, onOpen }: { card: TaskSummary; onOpen: (id: string) => void }) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(card.task.title);
  const done = card.task.completedAt !== null;
  if (editing) {
    const commit = () => {
      setEditing(false);
      if (draft.trim() && draft.trim() !== card.task.title) void mutate(() => clueless.tasks.update(card.task.id, { title: draft }));
    };
    return (
      <input
        autoFocus
        aria-label={t('task.title')}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') setEditing(false);
        }}
        className="h-7 w-full min-w-0 rounded-input border border-focus bg-surface-1 px-1.5 font-medium text-fg outline outline-1 outline-focus"
      />
    );
  }
  return (
    <button
      type="button"
      onClick={() => onOpen(card.task.id)}
      onDoubleClick={() => {
        setDraft(card.task.title);
        setEditing(true);
      }}
      onKeyDown={(e) => {
        if (e.key === 'F2') {
          e.preventDefault();
          setDraft(card.task.title);
          setEditing(true);
        }
      }}
      title={t('list.renameHint')}
      className={`block max-w-full truncate text-left font-medium ${done ? 'text-fg-subtle' : 'text-fg'}`}
    >
      <StrikeText taskId={card.task.id} done={done}>
        {card.task.title}
      </StrikeText>
    </button>
  );
}

/**
 * The list/table view: the board's properties as columns, inline editing for every
 * field, and sort, filter and grouping saved per board.
 */
export function ListView({
  view,
  boards,
  people,
  openTaskId,
  onOpen,
}: {
  view: BoardView;
  boards: Board[];
  people: Person[];
  openTaskId: string | null;
  onOpen: (id: string) => void;
}) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const [settings, setSettings] = useState<ListSettings>(view.listSettings);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const setCompleted = useSetCompleted();

  // Follow saved settings (another board, or a save that came back).
  useEffect(() => setSettings(view.listSettings), [view.board.id, view.listSettings]);

  const fields = useMemo(() => fieldsOf(view), [view]);
  const labelOf = (field: Field) => {
    if (field.property) return field.property.name;
    return t(`list.field.${field.key}`);
  };
  const ctx = { view, boards, people };
  const visible = fields.filter((f) => !settings.hidden.includes(f.key) || f.key === 'title');
  const filtered = filterCards(view.cards, settings, fields, ctx);
  const sorted = sortCards(filtered, settings, fields, ctx);
  const groupField = settings.groupBy ? fields.find((f) => f.key === settings.groupBy) : undefined;
  const groups = groupCards(sorted, groupField, ctx);
  const grid = { gridTemplateColumns: ['24px', '36px', ...visible.map(widthOf)].join(' ') };
  // Only rows on screen can be selected: a filter or a collapsed group takes them out.
  const shownIds = groups.flatMap((group) => (collapsed.has(group.key) ? [] : group.cards.map((c) => c.task.id)));
  const selection = useSelection(shownIds, `${view.board.id}:list`);

  const save = (next: ListSettings) => {
    setSettings(next);
    void mutate(() => clueless.boards.setListSettings(view.board.id, next));
  };

  const groupLabel = (group: Group): { label: string; swatch?: string; colorKey?: string | null } => {
    if (!groupField) return { label: '' };
    if (group.value === null) return { label: t('list.groupNone', { field: labelOf(groupField) }) };
    switch (groupField.kind) {
      case 'column': {
        const column = view.columns.find((c) => c.id === group.value);
        return {
          label: column?.name ?? '',
          colorKey: column?.colorKey,
          swatch: column?.colorKey ? 'bg-board' : column?.marksComplete ? 'bg-success' : 'bg-line-strong',
        };
      }
      case 'select': {
        const option = groupField.property?.options.find((o) => o.id === group.value);
        return { label: option?.label ?? '', colorKey: option?.colorKey, swatch: 'bg-board' };
      }
      case 'completed':
      case 'checkbox':
        return { label: group.value ? t('list.checked') : t('list.notChecked') };
      default:
        return { label: personName(people.find((p) => p.id === group.value), t('people.me')) };
    }
  };

  if (view.cards.length === 0) return <Empty>{t('board.empty')}</Empty>;

  const width = 'min-w-[1080px]';
  const row = `grid items-center gap-x-2.5 px-3 ${width}`;

  return (
    <div className="flex h-full flex-col gap-2">
      <ListToolbar
        settings={settings}
        fields={fields}
        view={view}
        people={people}
        labelOf={labelOf}
        shown={filtered.length}
        total={view.cards.length}
        onChange={save}
      />
      <div role="table" aria-label={t('list.table')} aria-rowcount={filtered.length + 1} className="min-h-0 flex-1 overflow-auto rounded-t-[14px] bg-surface-1">
        <div role="rowgroup" className="sticky top-0 z-[2]">
          <div role="row" className={`${row} h-8 border-b border-line bg-surface-1 text-[12px] font-semibold text-fg-muted`} style={grid}>
            <span role="columnheader" className="flex items-center">
              <Checkbox aria-label={t('selection.selectAll')} checked={selection.allSelected} onCheckedChange={selection.setAll} />
            </span>
            <span role="columnheader" aria-label={t('task.completed')} />
            {visible.map((field) => {
              const sort = settings.sort.find((s) => s.field === field.key);
              return (
                <span key={field.key} role="columnheader" aria-sort={sort ? (sort.descending ? 'descending' : 'ascending') : undefined} className={`truncate ${sort ? 'text-fg' : ''}`}>
                  {labelOf(field)}
                  {sort && (sort.descending ? ' ↓' : ' ↑')}
                </span>
              );
            })}
          </div>
        </div>
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-10 text-fg-muted">
            {t('list.noMatch')}
            <Button size="sm" onClick={() => save({ ...settings, filters: [] })}>
              {t('list.clearFilters')}
            </Button>
          </div>
        ) : (
          groups.map((group) => {
            const isCollapsed = collapsed.has(group.key);
            const head = groupLabel(group);
            return (
              <div key={group.key} role="rowgroup">
                {groupField && (
                  <div role="row" className={`sticky left-0 flex h-[34px] items-center gap-2 border-b border-line bg-canvas px-3 ${width}`}>
                    <button
                      type="button"
                      aria-expanded={!isCollapsed}
                      aria-label={t(isCollapsed ? 'list.expand' : 'list.collapse', { group: head.label })}
                      onClick={() =>
                        setCollapsed((current) => {
                          const next = new Set(current);
                          if (next.has(group.key)) next.delete(group.key);
                          else next.add(group.key);
                          return next;
                        })
                      }
                      className="flex items-center gap-2"
                    >
                      {isCollapsed ? (
                        <ChevronRight aria-hidden className="h-3.5 w-3.5 text-fg-muted" strokeWidth={1.75} />
                      ) : (
                        <ChevronDown aria-hidden className="h-3.5 w-3.5 text-fg-muted" strokeWidth={1.75} />
                      )}
                      {head.swatch && <span data-color={head.colorKey ?? undefined} className={`h-2.5 w-2.5 rounded-[3px] ${head.swatch}`} />}
                      <span className="font-[650]">{head.label}</span>
                      <span className="type-count text-fg-muted">{group.cards.length}</span>
                    </button>
                  </div>
                )}
                {!isCollapsed &&
                  group.cards.map((card) => (
                    <div
                      key={card.task.id}
                      role="row"
                      className={`${row} h-9 border-b border-surface-3 hover:bg-surface-2 ${openTaskId === card.task.id ? 'bg-surface-2' : ''}`}
                      style={grid}
                    >
                      <span role="cell" className="flex items-center">
                        <Checkbox
                          aria-label={t('selection.select', { title: card.task.title })}
                          checked={selection.isSelected(card.task.id)}
                          onCheckedChange={() => selection.toggle(card.task.id)}
                        />
                      </span>
                      <span role="cell" className="flex items-center">
                        <CompleteCheck
                          done={card.task.completedAt !== null}
                          title={card.task.title}
                          onToggle={() => void setCompleted(card.task.id, card.task.title, card.task.completedAt === null)}
                        />
                      </span>
                      {visible.map((field) => (
                        <span key={field.key} role="cell" className="flex min-w-0 items-center">
                          {field.kind === 'title' ? (
                            <TitleCell card={card} onOpen={onOpen} />
                          ) : (
                            <Cell card={card} field={field} fieldLabel={labelOf(field)} view={view} boards={boards} people={people} />
                          )}
                        </span>
                      ))}
                    </div>
                  ))}
              </div>
            );
          })
        )}
      </div>
      <DeleteSelectionBar selection={selection} />
    </div>
  );
}
