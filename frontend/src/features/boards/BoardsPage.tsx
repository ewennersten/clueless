'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Archive, ArchiveRestore } from 'lucide-react';

import { COLOR_KEYS, DEFAULT_COLOR, fillClass } from '@/features/colors';
import { useCluelessQuery, useMutate } from '@/features/data';
import { Button, Empty, Field, PageHeader, Select, TextInput } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';

export function BoardsPage() {
  const { t } = useTranslation();
  const mutate = useMutate();
  const [showArchived, setShowArchived] = useState(false);
  const [name, setName] = useState('');
  const [color, setColor] = useState<string>(DEFAULT_COLOR);
  const { data: boards = [], loading } = useCluelessQuery(() => clueless.boards.list(showArchived), [showArchived]);

  return (
    <div className="flex h-full flex-col">
      <PageHeader title={t('boards.title')}>
        <label className="flex items-center gap-1.5 text-sm text-fg-muted">
          <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
          {t('boards.showArchived')}
        </label>
      </PageHeader>

      <form
        className="flex items-end gap-3 border-b border-line px-6 py-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim()) return;
          const created = await mutate(() =>
            clueless.boards.create({
              name,
              colorKey: color,
              columns: [
                { name: t('boards.defaultColumns.todo'), marksComplete: false },
                { name: t('boards.defaultColumns.doing'), marksComplete: false },
                { name: t('boards.defaultColumns.done'), marksComplete: true },
              ],
              placement: { kind: 'end' },
            }),
          );
          if (created) setName('');
        }}
      >
        <Field label={t('boards.name')} htmlFor="new-board-name">
          <TextInput id="new-board-name" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('boards.color')} htmlFor="new-board-color">
          <Select id="new-board-color" value={color} onChange={(e) => setColor(e.target.value)}>
            {COLOR_KEYS.map((key) => (
              <option key={key} value={key}>
                {t(`colors.${key}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Button type="submit" variant="primary">
          {t('boards.create')}
        </Button>
      </form>

      <div className="flex-1 overflow-y-auto px-6 py-4">
        {!loading && boards.length === 0 ? (
          <Empty>{t('boards.empty')}</Empty>
        ) : (
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-3">
            {boards.map((board) => (
              <li key={board.id} className="overflow-hidden rounded border border-line bg-surface-1">
                <div aria-hidden className={`h-1.5 ${fillClass(board.colorKey)}`} />
                <div className="flex items-center justify-between gap-2 p-3">
                  <Link href={`/board?id=${board.id}`} className={`font-medium hover:underline ${board.archivedAt ? 'text-fg-subtle' : ''}`}>
                    {board.name}
                  </Link>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={board.archivedAt ? t('boards.unarchiveNamed', { name: board.name }) : t('boards.archiveNamed', { name: board.name })}
                    title={board.archivedAt ? t('boards.unarchive') : t('boards.archive')}
                    onClick={() => mutate(() => clueless.boards.setArchived(board.id, !board.archivedAt))}
                  >
                    {board.archivedAt ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
