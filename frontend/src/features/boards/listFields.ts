/**
 * The fields of a board's list view and how they sort, filter and group. Field keys
 * match `ListSettings` in Rust: `title`, `column`, `due`, `assignee`, `completed`,
 * `boards` or `property:<id>`.
 */
import type { Board } from '@/bindings/Board';
import type { BoardView } from '@/bindings/BoardView';
import type { FilterOp } from '@/bindings/FilterOp';
import type { ListFilter } from '@/bindings/ListFilter';
import type { ListSettings } from '@/bindings/ListSettings';
import type { Person } from '@/bindings/Person';
import type { PropertyDef } from '@/bindings/PropertyDef';
import type { PropertyType } from '@/bindings/PropertyType';
import type { JsonValue } from '@/bindings/serde_json/JsonValue';
import type { TaskSummary } from '@/bindings/TaskSummary';

export type FieldKind = 'title' | 'column' | 'due' | 'assignee' | 'completed' | 'boards' | PropertyType;

export interface Field {
  key: string;
  kind: FieldKind;
  property?: PropertyDef;
}

export const propertyField = (id: string) => `property:${id}`;

/** Every field a board's list can show, in display order (title first). */
export function fieldsOf(view: BoardView): Field[] {
  const properties = view.properties
    .filter((p) => p.boardProperty.showInList)
    .map(({ property }) => ({ key: propertyField(property.id), kind: property.type as FieldKind, property }));
  return [
    { key: 'title', kind: 'title' },
    { key: 'column', kind: 'column' },
    ...properties,
    { key: 'due', kind: 'due' },
    { key: 'assignee', kind: 'assignee' },
    { key: 'completed', kind: 'completed' },
    { key: 'boards', kind: 'boards' },
  ];
}

/** Fields that can group rows: discrete values only. */
export function groupable(field: Field): boolean {
  return ['column', 'assignee', 'completed', 'select', 'person', 'checkbox'].includes(field.kind);
}

/** Filter operators that make sense for a kind of field. */
export function opsFor(kind: FieldKind): FilterOp[] {
  switch (kind) {
    case 'title':
    case 'text':
    case 'url':
      return ['contains', 'isEmpty', 'isNotEmpty'];
    case 'column':
    case 'boards':
      return ['is', 'isNot'];
    case 'select':
    case 'multi_select':
    case 'person':
    case 'assignee':
      return ['is', 'isNot', 'isEmpty', 'isNotEmpty'];
    case 'checkbox':
    case 'completed':
      return ['is'];
    case 'due':
    case 'date':
    case 'number':
    case 'slider':
      return ['before', 'after', 'isEmpty', 'isNotEmpty'];
  }
}

export interface Ctx {
  view: BoardView;
  boards: Board[];
  people: Person[];
}

function columnOf(card: TaskSummary, view: BoardView): string | null {
  return card.memberships.find((m) => m.boardId === view.board.id)?.columnId ?? null;
}

/** The raw value of a field: ids for references, strings, numbers or booleans. */
export function rawValue(card: TaskSummary, field: Field, ctx: Ctx): JsonValue {
  switch (field.kind) {
    case 'title':
      return card.task.title;
    case 'column':
      return columnOf(card, ctx.view);
    case 'due':
      return card.task.dueAt;
    case 'assignee':
      return card.task.assigneePersonId;
    case 'completed':
      return card.task.completedAt !== null;
    case 'boards':
      return card.memberships.map((m) => m.boardId);
    default:
      return field.property ? (card.values[field.property.id] ?? null) : null;
  }
}

const isEmpty = (v: JsonValue) => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);

/** A sortable key; option fields sort by option position, people by name. */
function sortKey(card: TaskSummary, field: Field, ctx: Ctx): string | number | null {
  const v = rawValue(card, field, ctx);
  if (isEmpty(v)) return null;
  switch (field.kind) {
    case 'column':
      return ctx.view.columns.findIndex((c) => c.id === v);
    case 'select':
      return field.property?.options.findIndex((o) => o.id === v) ?? null;
    case 'multi_select': {
      const positions = (v as string[]).map((id) => field.property?.options.findIndex((o) => o.id === id) ?? -1);
      return Math.min(...positions);
    }
    case 'person':
    case 'assignee':
      return ctx.people.find((p) => p.id === v)?.displayName.toLowerCase() ?? '';
    case 'completed':
    case 'checkbox':
      return v ? 1 : 0;
    case 'boards':
      return (v as string[]).length;
    case 'number':
    case 'slider':
      return Number(v);
    default:
      return String(v).toLowerCase();
  }
}

/** Sort cards by the settings' keys; empty values always go last. */
export function sortCards(cards: TaskSummary[], settings: ListSettings, fields: Field[], ctx: Ctx): TaskSummary[] {
  const keys = settings.sort
    .map((s) => ({ field: fields.find((f) => f.key === s.field), descending: s.descending }))
    .filter((k): k is { field: Field; descending: boolean } => !!k.field);
  if (!keys.length) return cards;
  return [...cards].sort((a, b) => {
    for (const { field, descending } of keys) {
      const x = sortKey(a, field, ctx);
      const y = sortKey(b, field, ctx);
      if (x === y) continue;
      if (x === null) return 1;
      if (y === null) return -1;
      const order = x < y ? -1 : 1;
      return descending ? -order : order;
    }
    return 0;
  });
}

function asIds(value: JsonValue | null | undefined): string[] {
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
  return typeof value === 'string' ? [value] : [];
}

function dayOf(value: JsonValue): string {
  return String(value).slice(0, 10);
}

export function matches(card: TaskSummary, filter: ListFilter, field: Field, ctx: Ctx): boolean {
  const v = rawValue(card, field, ctx);
  switch (filter.op) {
    case 'isEmpty':
      return isEmpty(v);
    case 'isNotEmpty':
      return !isEmpty(v);
    case 'contains':
      return String(v ?? '')
        .toLowerCase()
        .includes(String(filter.value ?? '').toLowerCase());
    case 'is':
    case 'isNot': {
      let hit: boolean;
      if (field.kind === 'checkbox' || field.kind === 'completed') hit = Boolean(v) === Boolean(filter.value);
      else {
        const wanted = asIds(filter.value);
        hit = asIds(v).some((id) => wanted.includes(id));
      }
      return filter.op === 'is' ? hit : !hit;
    }
    case 'before':
    case 'after': {
      if (isEmpty(v) || filter.value == null) return false;
      const numeric = field.kind === 'number' || field.kind === 'slider';
      const left = numeric ? Number(v) : dayOf(v);
      const right = numeric ? Number(filter.value) : dayOf(filter.value);
      return filter.op === 'before' ? left < right : left > right;
    }
  }
}

export function filterCards(cards: TaskSummary[], settings: ListSettings, fields: Field[], ctx: Ctx): TaskSummary[] {
  const active = settings.filters
    .map((f) => ({ filter: f, field: fields.find((x) => x.key === f.field) }))
    .filter((x): x is { filter: ListFilter; field: Field } => !!x.field);
  return cards.filter((card) => active.every(({ filter, field }) => matches(card, filter, field, ctx)));
}

export interface Group {
  key: string;
  /** Value the group stands for (column id, option id, person id, boolean) or null. */
  value: JsonValue;
  cards: TaskSummary[];
}

/** Groups in the field's natural order (columns, options, people), empty last. */
export function groupCards(cards: TaskSummary[], field: Field | undefined, ctx: Ctx): Group[] {
  if (!field) return [{ key: 'all', value: null, cards }];
  const order: JsonValue[] =
    field.kind === 'column'
      ? ctx.view.columns.map((c) => c.id)
      : field.kind === 'select'
        ? (field.property?.options.map((o) => o.id) ?? [])
        : field.kind === 'completed' || field.kind === 'checkbox'
          ? [false, true]
          : ctx.people.map((p) => p.id);
  const groups = new Map<string, Group>(order.map((value) => [String(value), { key: String(value), value, cards: [] }]));
  const none: Group = { key: 'none', value: null, cards: [] };
  for (const card of cards) {
    const v = rawValue(card, field, ctx);
    const key = field.kind === 'checkbox' || field.kind === 'completed' ? String(Boolean(v)) : isEmpty(v) ? null : String(v);
    const group = key !== null ? groups.get(key) : undefined;
    (group ?? none).cards.push(card);
  }
  return [...groups.values(), none].filter((g) => g.cards.length > 0);
}
