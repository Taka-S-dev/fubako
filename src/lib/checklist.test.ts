import { describe, expect, it } from 'vitest';
import { remainingSteps, withStepDone } from './checklist';

const step = (text: string, done = false) => ({ text, done, estimate_min: null });

describe('withStepDone', () => {
  it('指した1件だけを変え、元の一覧は変えない', () => {
    const before = [step('集める'), step('まとめる')];
    expect(withStepDone(before, 1, 'まとめる', true)).toEqual([step('集める'), step('まとめる', true)]);
    expect(before[1].done).toBe(false);
  });

  it('ほかの道具が足した欄を残す', () => {
    const before = [{ ...step('集める'), note: 'x' }];
    expect(withStepDone(before, 0, '集める', true)).toEqual([{ ...step('集める', true), note: 'x' }]);
  });

  it('並びが変わっていたら、別の項目に印を付けない', () => {
    const moved = [step('先に足された'), step('集める')];
    expect(withStepDone(moved, 0, '集める', true)).toBeNull();
    expect(withStepDone([], 0, '集める', true)).toBeNull();
  });
});

describe('remainingSteps', () => {
  it('済んだものを除き、元の番号を保つ', () => {
    const list = [step('集める', true), step('まとめる'), step('送る')];
    expect(remainingSteps(list, new Set()).map((s) => s.index)).toEqual([1, 2]);
  });

  it('いま印を付けたものは残す', () => {
    const list = [step('集める', true), step('まとめる', true)];
    expect(remainingSteps(list, new Set(['まとめる'])).map((s) => s.index)).toEqual([1]);
  });
});
