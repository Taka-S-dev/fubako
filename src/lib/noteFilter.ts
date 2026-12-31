import { byCompletedDesc, byPriorityThenActivity, isPriority } from './priority';
import type { Status, Task } from './types';

/** 付箋に出すもの。選んだ状態のどれかに当てはまる作業を出す */
export interface NoteFilter {
  statuses: Status[];
  /** そのうち ★ の付いたものだけにする */
  priority: boolean;
}

// 今やっているものを一番上に置く。ボードの左からの順ではなく、見たい順
export const NOTE_STATUSES: readonly { status: Status; label: string }[] = [
  { status: 'doing', label: '進行中' },
  { status: 'backlog', label: '未着手' },
  { status: 'done', label: '完了' },
];

/**
 * 保存しておいた値を読む。知らない値は捨て、状態が1つも残らなければ既定に戻す。
 * 何も出ない付箋で始まると、作業が消えたように見えるため
 */
export function parseNoteFilter(raw: string | null): NoteFilter {
  const saved = (raw ?? '').split(',');
  const statuses = NOTE_STATUSES.map((s) => s.status).filter((s) => saved.includes(s));
  if (!statuses.length) return { statuses: ['doing', 'backlog'], priority: false };
  return { statuses, priority: saved.includes('priority') };
}

export function formatNoteFilter(f: NoteFilter): string {
  return [...f.statuses, ...(f.priority ? ['priority'] : [])].join(',');
}

/** 状態を1つ、出す・出さないで切り替える。並びは決まった順に保つ */
export function toggleNoteStatus(f: NoteFilter, status: Status): NoteFilter {
  const on = !f.statuses.includes(status);
  const statuses = NOTE_STATUSES.map((s) => s.status).filter((s) =>
    s === status ? on : f.statuses.includes(s)
  );
  return { ...f, statuses };
}

/** 左上に出す、いま選んでいるものの名前 */
export function noteFilterLabel(f: NoteFilter): string {
  if (!f.statuses.length) return '未選択';
  if (f.statuses.length === NOTE_STATUSES.length) return f.priority ? '優先' : 'すべて';
  const names = NOTE_STATUSES.filter((s) => f.statuses.includes(s.status)).map((s) => s.label);
  return (f.priority ? '優先・' : '') + names.join('・');
}

/** 完了を出す上限。増え続けるので、付箋では最近終わったものだけを見せる */
export const NOTE_DONE_LIMIT = 20;

export interface NoteGroup {
  status: Status;
  label: string;
  /** 上限で切る前の件数 */
  total: number;
  tasks: Task[];
}

function matches(t: Task, f: NoteFilter): boolean {
  if (!f.statuses.includes(t.status)) return false;
  // 完了した作業の ★ は並びにも効かないので、ここでも数えない
  return !f.priority || (isPriority(t) && !t.archived);
}

/** 付箋に出す作業を、状態ごとに分けて返す。空の状態は含めない */
export function noteGroups(tasks: Task[], filter: NoteFilter): NoteGroup[] {
  const shown = tasks.filter((t) => matches(t, filter));
  return NOTE_STATUSES.map(({ status, label }) => {
    const own = shown
      .filter((t) => t.status === status)
      .sort(status === 'done' ? byCompletedDesc : byPriorityThenActivity);
    return {
      status,
      label,
      total: own.length,
      tasks: status === 'done' ? own.slice(0, NOTE_DONE_LIMIT) : own,
    };
  }).filter((g) => g.total > 0);
}
