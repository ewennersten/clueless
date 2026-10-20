/**
 * Which fields a card shows (docs/SPEC.md, Cards): a board chooses its built-in fields
 * (`cardFields`) and properties (`showOnCard`); a task can show or hide any field on
 * every board it is on (`TaskSummary.cardFields`), which wins.
 */
import type { BoardPropertyView } from '@/bindings/BoardPropertyView';
import type { CardField } from '@/bindings/CardField';
import type { CardFields } from '@/bindings/CardFields';
import type { PropertyDef } from '@/bindings/PropertyDef';
import { propertyField } from '@/features/boards/listFields';

export const CARD_FIELDS: CardField[] = ['assignee', 'due', 'description', 'checklist'];

/** What a board's cards show unless a task says otherwise. */
export interface CardDefaults {
  cardFields: CardFields;
  properties: BoardPropertyView[];
}

/** A task on no board follows the default built-in fields and shows no properties. */
export const NO_BOARD: CardDefaults = {
  cardFields: { assignee: true, due: true, description: false, checklist: true },
  properties: [],
};

const isBuiltIn = (field: string): field is CardField => (CARD_FIELDS as string[]).includes(field);

/** The board's own choice for a field (built-in, or `property:<id>`). */
export function boardShows(board: CardDefaults, field: string): boolean {
  if (isBuiltIn(field)) return board.cardFields[field];
  return board.properties.some((p) => p.boardProperty.showOnCard && propertyField(p.property.id) === field);
}

/** Whether a card shows a field on this board: the task's own setting wins. */
export function cardShows(own: Record<string, boolean>, board: CardDefaults, field: string): boolean {
  return own[field] ?? boardShows(board, field);
}

/** The properties a card shows: the board's (in its order), then those the task adds. */
export function cardProperties(own: Record<string, boolean>, board: CardDefaults, library: PropertyDef[]): PropertyDef[] {
  const fromBoard = board.properties.map((p) => p.property).filter((p) => cardShows(own, board, propertyField(p.id)));
  const added = library.filter((p) => own[propertyField(p.id)] === true && !fromBoard.some((b) => b.id === p.id));
  return [...fromBoard, ...added];
}
