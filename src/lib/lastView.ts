import type { ListSortKey, ViewName } from './types';

/** 次の起動で戻す表示。絞り込みや検索語は、作業が消えたように見えるので含めない */
export interface LastView {
  view: ViewName;
  sortKey: ListSortKey;
  sortAsc: boolean;
}

export const DEFAULT_VIEW: LastView = { view: 'board', sortKey: 'activity', sortAsc: false };

const VIEWS: readonly unknown[] = ['board', 'list', 'cal', 'dash'] satisfies ViewName[];
const SORT_KEYS: readonly unknown[] = [
  'status',
  'name',
  'date',
  'progress',
  'due',
  'activity',
] satisfies ListSortKey[];

/** 保存しておいた文字列を読む。知らない値は、その項目だけ既定に戻す */
export function parseLastView(raw: string | null): LastView {
  let saved: Partial<LastView> | null;
  try {
    saved = JSON.parse(raw ?? 'null');
  } catch {
    saved = null;
  }
  const view = VIEWS.includes(saved?.view) ? saved!.view! : DEFAULT_VIEW.view;
  // 向きは並べる項目と組で意味を持つので、片方でも読めなければ両方を既定にする
  const sorted = SORT_KEYS.includes(saved?.sortKey) && typeof saved?.sortAsc === 'boolean';
  return {
    view,
    sortKey: sorted ? saved!.sortKey! : DEFAULT_VIEW.sortKey,
    sortAsc: sorted ? saved!.sortAsc! : DEFAULT_VIEW.sortAsc,
  };
}
