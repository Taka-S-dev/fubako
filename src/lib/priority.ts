import type { Task } from './types';

/** ★ を付けた作業に保存する値。ほかの値は知らないものとして触らない */
export const PRIORITY_HIGH = 'high';

/** ★ が付いているか。画面に印を出すかどうかだけを決め、並び順は ranksFirst が決める */
export function isPriority(t: Pick<Task, 'priority'>): boolean {
  return t.priority === PRIORITY_HIGH;
}

/**
 * 並びの上に出すか。保留は「今は見なくていい」印、完了は終わったものなので、
 * ★ が残っていても上に出さない。★ は消さず、保留を外したり作業に戻したりすれば再び効く
 */
function ranksFirst(t: Task): boolean {
  return isPriority(t) && !t.archived && !t.on_hold_since;
}

/** ★ を先に出す。同じものどうしは 0 を返すので、続けて別の順で比べる */
export function byPriority(a: Task, b: Task): number {
  return Number(ranksFirst(b)) - Number(ranksFirst(a));
}

/** ★ を先に、その中と残りは最近動いた順に並べる */
export function byPriorityThenActivity(a: Task, b: Task): number {
  return byPriority(a, b) || (b.last_activity ?? '').localeCompare(a.last_activity ?? '');
}

/** 完了したものを、新しく終わった順に並べる */
export function byCompletedDesc(a: Task, b: Task): number {
  return (b.completed_at ?? b.folder_name).localeCompare(a.completed_at ?? a.folder_name);
}
