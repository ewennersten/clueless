'use client';

import { useTranslation } from 'react-i18next';

import type { BoardView } from '@/bindings/BoardView';
import type { Person } from '@/bindings/Person';
import { useMutate } from '@/features/data';
import { PropertyValueView } from '@/features/tasks/PropertyValue';
import { Empty, personName, Select } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';

export function ListView({ view, people, onOpen }: { view: BoardView; people: Person[]; onOpen: (id: string) => void }) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const shown = view.properties.filter((p) => p.boardProperty.showInList);

  if (view.cards.length === 0) return <Empty>{t('board.empty')}</Empty>;

  return (
    <div className="h-full overflow-auto">
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-surface-panel text-left text-xs uppercase tracking-wide text-fg-muted">
          <tr>
            <th scope="col" className="px-6 py-2">{t('task.title')}</th>
            <th scope="col" className="py-2">{t('task.column')}</th>
            {shown.map(({ property }) => (
              <th key={property.id} scope="col" className="py-2">{property.name}</th>
            ))}
            <th scope="col" className="py-2">{t('task.assignee')}</th>
          </tr>
        </thead>
        <tbody>
          {view.cards.map((card) => {
            const membership = card.memberships.find((m) => m.boardId === view.board.id);
            return (
              <tr key={card.task.id} className="border-b border-line hover:bg-surface-hover">
                <td className="px-6 py-2">
                  <button
                    type="button"
                    className={`text-left hover:underline ${card.task.completedAt ? 'text-fg-muted line-through' : ''}`}
                    onClick={() => onOpen(card.task.id)}
                  >
                    {card.task.title}
                  </button>
                </td>
                <td className="py-2">
                  <Select
                    aria-label={t('task.columnFor', { title: card.task.title })}
                    value={membership?.columnId ?? ''}
                    onChange={(e) => mutate(() => clueless.tasks.move(card.task.id, view.board.id, e.target.value))}
                  >
                    {view.columns.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </Select>
                </td>
                {shown.map(({ property }) => (
                  <td key={property.id} className="py-2">
                    <PropertyValueView property={property} value={card.values[property.id]} people={people} />
                  </td>
                ))}
                <td className="py-2 text-fg-secondary">
                  {personName(people.find((p) => p.id === card.task.assigneePersonId), t('people.me'))}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
