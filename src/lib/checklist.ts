import type { ChecklistItem } from './types';

/**
 * やることの1件に済みの印を付けた（外した）一覧を返す。
 * 画面に出してから押すまでの間に、ほかで並びや中身が変わっていたら null。
 * 番号だけを頼りにすると、別の項目に印を付けてしまう
 */
export function withStepDone(
  checklist: ChecklistItem[],
  index: number,
  text: string,
  done: boolean
): ChecklistItem[] | null {
  if (checklist[index]?.text !== text) return null;
  return checklist.map((item, i) => (i === index ? { ...item, done } : { ...item }));
}

/**
 * 残っているやることを、元の番号と一緒に返す。keep に入っているものは済んでいても残す。
 * 印を付けたそばから消えると、押し間違えたときに戻せない
 */
export function remainingSteps(
  checklist: ChecklistItem[],
  keep: ReadonlySet<string>
): { item: ChecklistItem; index: number }[] {
  return checklist
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => !item.done || keep.has(item.text));
}
