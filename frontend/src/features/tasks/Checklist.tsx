'use client';

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CornerDownRight, Trash2 } from 'lucide-react';

import type { ChecklistItem } from '@/bindings/ChecklistItem';
import { useMutate } from '@/features/data';
import { Button, TextInput } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';

function Item({ item, items, depth }: { item: ChecklistItem; items: ChecklistItem[]; depth: number }) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const [text, setText] = useState(item.text);
  const [addingChild, setAddingChild] = useState(false);
  const [childText, setChildText] = useState('');
  const children = items.filter((i) => i.parentId === item.id);

  return (
    <li>
      <div className="group flex items-center gap-2 py-0.5" style={{ paddingLeft: depth * 20 }}>
        <input
          type="checkbox"
          checked={item.done}
          aria-label={item.text}
          onChange={(e) => mutate(() => clueless.checklist.toggle(item.id, e.target.checked))}
        />
        <TextInput
          aria-label={t('checklist.itemText')}
          className={`flex-1 border-transparent bg-transparent ${item.done ? 'text-fg-subtle line-through' : ''}`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => text.trim() && text !== item.text && mutate(() => clueless.checklist.updateText(item.id, text))}
        />
        <Button size="sm" variant="ghost" aria-label={t('checklist.addChild')} title={t('checklist.addChild')} onClick={() => setAddingChild(true)}>
          <CornerDownRight className="h-3.5 w-3.5" />
        </Button>
        <Button size="sm" variant="ghost" aria-label={t('common.delete')} title={t('common.delete')} onClick={() => mutate(() => clueless.checklist.delete(item.id))}>
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </div>
      {addingChild && (
        <form
          className="py-0.5"
          style={{ paddingLeft: (depth + 1) * 20 }}
          onSubmit={async (e) => {
            e.preventDefault();
            if (!childText.trim()) return;
            await mutate(() => clueless.checklist.add(item.taskId, childText, item.id));
            setChildText('');
            setAddingChild(false);
          }}
        >
          <TextInput
            autoFocus
            aria-label={t('checklist.newItem')}
            placeholder={t('checklist.newItem')}
            value={childText}
            onChange={(e) => setChildText(e.target.value)}
            onBlur={() => !childText && setAddingChild(false)}
            onKeyDown={(e) => e.key === 'Escape' && setAddingChild(false)}
          />
        </form>
      )}
      {children.length > 0 && (
        <ul>
          {children.map((child) => (
            <Item key={child.id} item={child} items={items} depth={depth + 1} />
          ))}
        </ul>
      )}
    </li>
  );
}

export function Checklist({ taskId, items }: { taskId: string; items: ChecklistItem[] }) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const [text, setText] = useState('');
  const roots = items.filter((i) => i.parentId === null);
  const done = items.filter((i) => i.done).length;

  return (
    <section aria-labelledby="checklist-heading" className="space-y-2">
      <h3 id="checklist-heading" className="text-sm font-semibold">
        {t('checklist.title')}{' '}
        {items.length > 0 && <span className="font-normal text-fg-subtle">{t('checklist.progress', { done, total: items.length })}</span>}
      </h3>
      <ul>
        {roots.map((item) => (
          <Item key={item.id} item={item} items={items} depth={0} />
        ))}
      </ul>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!text.trim()) return;
          await mutate(() => clueless.checklist.add(taskId, text));
          setText('');
        }}
      >
        <TextInput
          className="w-full"
          aria-label={t('checklist.newItem')}
          placeholder={t('checklist.newItem')}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </form>
    </section>
  );
}
