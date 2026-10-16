'use client';

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, Trash2, X } from 'lucide-react';

import type { BoardView } from '@/bindings/BoardView';
import type { Column } from '@/bindings/Column';
import { COLOR_KEYS } from '@/features/colors';
import { useCluelessQuery, useMutate } from '@/features/data';
import { Button, Field, Select, TextInput } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';

function ColumnRow({ column, columns, index }: { column: Column; columns: Column[]; index: number }) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const [name, setName] = useState(column.name);
  const [deleteTarget, setDeleteTarget] = useState('');
  const others = columns.filter((c) => c.id !== column.id);

  return (
    <li className="space-y-2 rounded border border-line p-2">
      <div className="flex items-center gap-2">
        <TextInput
          aria-label={t('boardSettings.columnName')}
          className="flex-1"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => name !== column.name && mutate(() => clueless.columns.update(column.id, { name }))}
        />
        <Button
          size="sm"
          variant="ghost"
          aria-label={t('boardSettings.moveUp')}
          disabled={index === 0}
          onClick={() => mutate(() => clueless.columns.reorder(column.id, { kind: 'before', id: columns[index - 1].id }))}
        >
          <ArrowUp className="h-3.5 w-3.5" />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          aria-label={t('boardSettings.moveDown')}
          disabled={index === columns.length - 1}
          onClick={() => mutate(() => clueless.columns.reorder(column.id, { kind: 'after', id: columns[index + 1].id }))}
        >
          <ArrowDown className="h-3.5 w-3.5" />
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={column.marksComplete}
            onChange={(e) => mutate(() => clueless.columns.update(column.id, { marksComplete: e.target.checked }))}
          />
          {t('boardSettings.marksComplete')}
        </label>
        <label className="flex items-center gap-1.5">
          {t('boardSettings.wipLimit')}
          <TextInput
            type="number"
            min={1}
            className="w-16"
            defaultValue={column.wipLimit ?? ''}
            onBlur={(e) => {
              const next = e.target.value === '' ? null : Number(e.target.value);
              if (next !== column.wipLimit) void mutate(() => clueless.columns.update(column.id, { wipLimit: next }));
            }}
          />
        </label>
        <Select
          aria-label={t('boardSettings.columnColor')}
          value={column.colorKey ?? ''}
          onChange={(e) => mutate(() => clueless.columns.update(column.id, { colorKey: e.target.value || null }))}
        >
          <option value="">{t('common.none')}</option>
          {COLOR_KEYS.map((key) => (
            <option key={key} value={key}>
              {t(`colors.${key}`)}
            </option>
          ))}
        </Select>
      </div>
      <div className="flex items-center gap-2 text-sm">
        <Select aria-label={t('boardSettings.moveCardsTo')} value={deleteTarget} onChange={(e) => setDeleteTarget(e.target.value)}>
          <option value="">{t('boardSettings.moveCardsTo')}</option>
          {others.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <Button size="sm" variant="ghost" onClick={() => mutate(() => clueless.columns.delete(column.id, deleteTarget || null))}>
          <Trash2 className="h-3.5 w-3.5" />
          {t('boardSettings.deleteColumn')}
        </Button>
      </div>
    </li>
  );
}

export function BoardSettings({ view, onClose }: { view: BoardView; onClose: () => void }) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const [boardName, setBoardName] = useState(view.board.name);
  const [newColumn, setNewColumn] = useState('');
  const { data: library = [] } = useCluelessQuery(() => clueless.properties.list(), []);
  const selected = new Map(view.properties.map((p) => [p.property.id, p.boardProperty]));
  const ordered = view.properties.map((p) => p.property.id);

  return (
    <aside aria-label={t('boardSettings.title')} className="absolute inset-y-0 right-0 z-20 flex w-[26rem] flex-col border-l border-line bg-surface-panel">
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <h2 className="font-semibold">{t('boardSettings.title')}</h2>
        <Button size="sm" variant="ghost" aria-label={t('common.close')} onClick={onClose}>
          <X className="h-4 w-4" />
        </Button>
      </div>
      <div className="flex-1 space-y-6 overflow-y-auto p-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('boards.name')} htmlFor="board-name">
            <TextInput
              id="board-name"
              value={boardName}
              onChange={(e) => setBoardName(e.target.value)}
              onBlur={() => boardName !== view.board.name && mutate(() => clueless.boards.update(view.board.id, { name: boardName }))}
            />
          </Field>
          <Field label={t('boards.color')} htmlFor="board-color">
            <Select id="board-color" value={view.board.colorKey} onChange={(e) => mutate(() => clueless.boards.update(view.board.id, { colorKey: e.target.value }))}>
              {COLOR_KEYS.map((key) => (
                <option key={key} value={key}>
                  {t(`colors.${key}`)}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <section className="space-y-2" aria-labelledby="columns-heading">
          <h3 id="columns-heading" className="text-sm font-semibold">
            {t('boardSettings.columns')}
          </h3>
          <ul className="space-y-2">
            {view.columns.map((column, index) => (
              <ColumnRow key={column.id} column={column} columns={view.columns} index={index} />
            ))}
          </ul>
          <form
            className="flex gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!newColumn.trim()) return;
              const created = await mutate(() =>
                clueless.columns.create({ boardId: view.board.id, name: newColumn, marksComplete: false, placement: { kind: 'end' } }),
              );
              if (created) setNewColumn('');
            }}
          >
            <TextInput
              className="flex-1"
              aria-label={t('boardSettings.newColumn')}
              placeholder={t('boardSettings.newColumn')}
              value={newColumn}
              onChange={(e) => setNewColumn(e.target.value)}
            />
            <Button type="submit">{t('common.add')}</Button>
          </form>
        </section>

        <section className="space-y-2" aria-labelledby="board-properties-heading">
          <h3 id="board-properties-heading" className="text-sm font-semibold">
            {t('boardSettings.properties')}
          </h3>
          <p className="text-xs text-fg-muted">{t('boardSettings.propertiesHint')}</p>
          <ul className="space-y-1">
            {library.map((property) => {
              const bp = selected.get(property.id);
              const index = ordered.indexOf(property.id);
              return (
                <li key={property.id} className="flex items-center gap-2 text-sm">
                  <label className="flex flex-1 items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={Boolean(bp)}
                      onChange={(e) =>
                        mutate(() =>
                          e.target.checked
                            ? clueless.properties.setOnBoard({ boardId: view.board.id, propertyId: property.id })
                            : clueless.properties.removeFromBoard(view.board.id, property.id),
                        )
                      }
                    />
                    {property.name}
                  </label>
                  {bp && (
                    <>
                      <label className="flex items-center gap-1 text-xs text-fg-secondary">
                        <input
                          type="checkbox"
                          checked={bp.showOnCard}
                          onChange={(e) =>
                            mutate(() =>
                              clueless.properties.setOnBoard({ boardId: view.board.id, propertyId: property.id, showOnCard: e.target.checked, showInList: bp.showInList }),
                            )
                          }
                        />
                        {t('boardSettings.onCard')}
                      </label>
                      <label className="flex items-center gap-1 text-xs text-fg-secondary">
                        <input
                          type="checkbox"
                          checked={bp.showInList}
                          onChange={(e) =>
                            mutate(() =>
                              clueless.properties.setOnBoard({ boardId: view.board.id, propertyId: property.id, showOnCard: bp.showOnCard, showInList: e.target.checked }),
                            )
                          }
                        />
                        {t('boardSettings.inList')}
                      </label>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={t('boardSettings.moveUp')}
                        disabled={index <= 0}
                        onClick={() => mutate(() => clueless.properties.reorderOnBoard(view.board.id, property.id, { kind: 'before', id: ordered[index - 1] }))}
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </Button>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        </section>

        <Button variant="secondary" onClick={() => mutate(() => clueless.boards.setArchived(view.board.id, !view.board.archivedAt))}>
          {view.board.archivedAt ? t('boards.unarchive') : t('boards.archive')}
        </Button>
      </div>
    </aside>
  );
}
