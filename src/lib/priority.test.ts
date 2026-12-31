import { describe, expect, it } from 'vitest';
import { byPriorityThenActivity, isPriority } from './priority';
import type { Task } from './types';

/** 並び順に関わる項目だけを持つタスク */
function task(name: string, day: number, over: Partial<Task> = {}): Task {
  return {
    name,
    archived: false,
    priority: null,
    on_hold_since: null,
    last_activity: `2026-12-${String(day).padStart(2, '0')}T10:00:00+09:00`,
    ...over,
  } as Task;
}

const order = (tasks: Task[]) => [...tasks].sort(byPriorityThenActivity).map((t) => t.name);

describe('byPriorityThenActivity', () => {
  it('★ は、長く触っていなくても上に出る', () => {
    expect(order([task('新', 20), task('急ぎ', 1, { priority: 'high' }), task('中', 10)])).toEqual([
      '急ぎ',
      '新',
      '中',
    ]);
  });

  it('★ どうしは最近動いた順に並ぶ', () => {
    const high = { priority: 'high' };
    expect(order([task('古', 1, high), task('新', 5, high)])).toEqual(['新', '古']);
  });

  it('保留中や完了した作業は、★ が付いていても上に出ない', () => {
    const held = task('保留', 1, { priority: 'high', on_hold_since: '2026-12-01T10:00:00+09:00' });
    const done = task('完了', 2, { priority: 'high', archived: true });
    expect(order([held, done, task('普通', 10)])).toEqual(['普通', '完了', '保留']);
  });
});

describe('isPriority', () => {
  it('知らない値は ★ とみなさない', () => {
    expect(isPriority({ priority: 'high' })).toBe(true);
    expect(isPriority({ priority: 'low' })).toBe(false);
    expect(isPriority({ priority: null })).toBe(false);
  });
});
