import { describe, expect, it } from 'vitest';
import {
  formatNoteFilter,
  NOTE_DONE_LIMIT,
  noteFilterLabel,
  noteGroups,
  parseNoteFilter,
  toggleNoteStatus,
} from './noteFilter';
import type { Status, Task } from './types';

const task = (name: string, status: Status, o: Partial<Task> = {}) =>
  ({
    name,
    folder_name: name,
    status,
    archived: status === 'done',
    priority: null,
    on_hold_since: null,
    last_activity: null,
    completed_at: null,
    ...o,
  }) as Task;

const pick = (...statuses: Status[]) => ({ statuses, priority: false });

const shape = (tasks: Task[], filter: Parameters<typeof noteGroups>[1]) =>
  noteGroups(tasks, filter).map((g) => [g.status, g.tasks.map((t) => t.name)]);

describe('noteGroups', () => {
  const tasks = [
    task('終わった', 'done', { priority: 'high' }),
    task('まだ', 'backlog'),
    task('急ぎ', 'backlog', { priority: 'high' }),
    task('いま', 'doing'),
  ];

  it('既定は進行中と未着手だけを、進行中を上にして出す', () => {
    expect(shape(tasks, parseNoteFilter(null))).toEqual([
      ['doing', ['いま']],
      ['backlog', ['急ぎ', 'まだ']],
    ]);
  });

  it('1つの状態だけに絞れる', () => {
    expect(shape(tasks, pick('doing'))).toEqual([['doing', ['いま']]]);
    expect(shape(tasks, pick('done'))).toEqual([['done', ['終わった']]]);
  });

  it('優先は、完了した作業の ★ を数えない', () => {
    expect(shape(tasks, { statuses: ['doing', 'backlog', 'done'], priority: true })).toEqual([['backlog', ['急ぎ']]]);
  });

  it('選んだ状態を全部、完了を最後にして出す', () => {
    expect(noteGroups(tasks, pick('doing', 'backlog', 'done')).map((g) => g.status)).toEqual(['doing', 'backlog', 'done']);
  });

  it('完了は新しく終わった順に上限まで出し、全体の件数も返す', () => {
    const many = Array.from({ length: NOTE_DONE_LIMIT + 3 }, (_, i) =>
      task(`t${i}`, 'done', { completed_at: `2026-01-${String(i + 1).padStart(2, '0')}T00:00:00` })
    );
    const [done] = noteGroups(many, pick('done'));
    expect(done.total).toBe(NOTE_DONE_LIMIT + 3);
    expect(done.tasks).toHaveLength(NOTE_DONE_LIMIT);
    expect(done.tasks[0].name).toBe(`t${NOTE_DONE_LIMIT + 2}`);
  });
});

describe('parseNoteFilter', () => {
  it('書いた値を読み戻せる', () => {
    const f = { statuses: ['doing', 'done'] as Status[], priority: true };
    expect(parseNoteFilter(formatNoteFilter(f))).toEqual(f);
  });

  it('空や知らない値だけなら、既定の進行中と未着手に戻す', () => {
    const initial = { statuses: ['doing', 'backlog'], priority: false };
    for (const raw of [null, '', 'unknown', 'priority']) expect(parseNoteFilter(raw)).toEqual(initial);
  });
});

describe('toggleNoteStatus', () => {
  it('押した状態だけを入れ替え、並びは決まった順に保つ', () => {
    expect(toggleNoteStatus(pick('done'), 'doing').statuses).toEqual(['doing', 'done']);
    expect(toggleNoteStatus(pick('doing', 'done'), 'doing').statuses).toEqual(['done']);
  });
});

describe('noteFilterLabel', () => {
  it('選んでいるものを名前で表す', () => {
    expect(noteFilterLabel(pick('doing', 'backlog'))).toBe('進行中・未着手');
    expect(noteFilterLabel(pick('doing', 'backlog', 'done'))).toBe('すべて');
    expect(noteFilterLabel(pick())).toBe('未選択');
    expect(noteFilterLabel({ statuses: ['doing'], priority: true })).toBe('優先・進行中');
  });
});
