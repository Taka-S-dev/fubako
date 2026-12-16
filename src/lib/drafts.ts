import type { Status } from './types';

/** 打ち終わりを待って保存する欄。ほかの欄は操作のたびに保存する */
export interface DraftFields {
  status: Status;
  due: string;
  memo: string;
}

const LABELS: Record<keyof DraftFields, string> = { status: '状態', due: '期限', memo: '補足' };

/** 基準から変わった欄だけを取り出す */
export function changedFields(local: DraftFields, base: DraftFields): Partial<DraftFields> {
  return Object.fromEntries(
    Object.entries(local).filter(([k, v]) => v !== base[k as keyof DraftFields])
  );
}

/**
 * 手元の書きかけと、ほかで書き換えられた値を突き合わせる。
 * 手元で直していない欄は新しい値にし、直した欄は残す。
 * 両方で違う値に変わった欄は kept に入れ、黙って上書きしないよう呼び出し側で知らせる
 */
export function mergeDrafts(
  local: DraftFields,
  base: DraftFields,
  remote: DraftFields
): { fields: DraftFields; kept: string[] } {
  const changed = changedFields(local, base);
  const kept = (Object.keys(changed) as (keyof DraftFields)[])
    .filter((k) => remote[k] !== base[k] && remote[k] !== local[k])
    .map((k) => LABELS[k]);
  return { fields: { ...remote, ...changed }, kept };
}

/** 年を打っている途中の日付（0002 年など）は、まだ保存しない */
export function dueSettled(due: string): boolean {
  return !due || due >= '1900';
}
