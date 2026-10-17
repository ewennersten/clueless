'use client';

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Archive, ArchiveRestore, Trash2 } from 'lucide-react';

import type { PropertyDef } from '@/bindings/PropertyDef';
import type { PropertyType } from '@/bindings/PropertyType';
import { COLOR_KEYS, DEFAULT_COLOR, swatchClass } from '@/features/colors';
import { useCluelessQuery, useMutate } from '@/features/data';
import { Button, Empty, Field, PageHeader, Select, TextInput } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';

const TYPES: PropertyType[] = ['select', 'multi_select', 'checkbox', 'slider', 'number', 'text', 'date', 'person', 'url'];

function Options({ property }: { property: PropertyDef }) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const [label, setLabel] = useState('');
  const [color, setColor] = useState<string>(DEFAULT_COLOR);
  return (
    <div className="space-y-2 pl-4">
      <ul className="flex flex-wrap gap-2">
        {property.options.map((o) => (
          <li key={o.id} className={`flex items-center gap-1 rounded px-2 py-0.5 text-xs ${swatchClass(o.colorKey)}`}>
            {o.label}
            <button type="button" aria-label={t('properties.deleteOption', { label: o.label })} onClick={() => mutate(() => clueless.properties.deleteOption(o.id))}>
              <Trash2 className="h-3 w-3" />
            </button>
          </li>
        ))}
      </ul>
      <form
        className="flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!label.trim()) return;
          if (await mutate(() => clueless.properties.createOption(property.id, { label, colorKey: color }))) setLabel('');
        }}
      >
        <TextInput aria-label={t('properties.optionLabel')} placeholder={t('properties.optionLabel')} value={label} onChange={(e) => setLabel(e.target.value)} />
        <Select aria-label={t('properties.optionColor')} value={color} onChange={(e) => setColor(e.target.value)}>
          {COLOR_KEYS.map((key) => (
            <option key={key} value={key}>
              {t(`colors.${key}`)}
            </option>
          ))}
        </Select>
        <Button type="submit" size="sm">
          {t('properties.addOption')}
        </Button>
      </form>
    </div>
  );
}

export function PropertiesPage() {
  const { t } = useTranslation();
  const mutate = useMutate();
  const [showArchived, setShowArchived] = useState(false);
  const [name, setName] = useState('');
  const [type, setType] = useState<PropertyType>('select');
  const { data: properties = [], loading } = useCluelessQuery(() => clueless.properties.list(showArchived), [showArchived]);

  return (
    <div className="flex h-full flex-col">
      <PageHeader title={t('properties.title')}>
        <label className="flex items-center gap-1.5 text-sm text-fg-muted">
          <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
          {t('properties.showArchived')}
        </label>
      </PageHeader>
      <form
        className="flex items-end gap-3 border-b border-line px-6 py-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim()) return;
          const created = await mutate(() => clueless.properties.create({ name, type, options: [], placement: { kind: 'end' } }));
          if (created) setName('');
        }}
      >
        <Field label={t('properties.name')} htmlFor="new-property-name">
          <TextInput id="new-property-name" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('properties.type')} htmlFor="new-property-type">
          <Select id="new-property-type" value={type} onChange={(e) => setType(e.target.value as PropertyType)}>
            {TYPES.map((ty) => (
              <option key={ty} value={ty}>
                {t(`propertyTypes.${ty}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Button type="submit" variant="primary">
          {t('properties.create')}
        </Button>
      </form>
      <div className="flex-1 overflow-y-auto px-6 py-4">
        {!loading && properties.length === 0 ? (
          <Empty>{t('properties.empty')}</Empty>
        ) : (
          <ul className="space-y-3">
            {properties.map((p) => (
              <li key={p.id} className="space-y-2 rounded border border-line bg-surface-1 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className={`font-medium ${p.archivedAt ? 'text-fg-subtle' : ''}`}>
                    {p.name} <span className="text-xs font-normal text-fg-subtle">{t(`propertyTypes.${p.type}`)}</span>
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={p.archivedAt ? t('properties.unarchive') : t('properties.archive')}
                    title={p.archivedAt ? t('properties.unarchive') : t('properties.archive')}
                    onClick={() => mutate(() => clueless.properties.setArchived(p.id, !p.archivedAt))}
                  >
                    {p.archivedAt ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
                  </Button>
                </div>
                {(p.type === 'select' || p.type === 'multi_select') && <Options property={p} />}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
