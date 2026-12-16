import { describe, expect, it } from 'vitest';
import { changedFields, dueSettled, mergeDrafts, type DraftFields } from './drafts';

const base: DraftFields = { status: 'doing', due: '', memo: '元' };

describe('mergeDrafts', () => {
  it('手元で直していない欄は、ほかで変わった値を取り込む', () => {
    const remote = { ...base, memo: '外' };
    expect(mergeDrafts(base, base, remote)).toEqual({ fields: remote, kept: [] });
  });

  it('別々の欄が変わったときは、両方を残す', () => {
    const r = mergeDrafts({ ...base, memo: '手元' }, base, { ...base, due: '2026-12-20' });
    expect(r).toEqual({ fields: { status: 'doing', due: '2026-12-20', memo: '手元' }, kept: [] });
  });

  it('同じ欄が違う値になったときは、手元を残して知らせる', () => {
    const r = mergeDrafts({ ...base, memo: '手元' }, base, { ...base, memo: '外' });
    expect(r.fields.memo).toBe('手元');
    expect(r.kept).toEqual(['補足']);
  });

  it('同じ値になっていれば、ぶつかったとはみなさない', () => {
    const same = { ...base, memo: '同じ' };
    expect(mergeDrafts(same, base, same).kept).toEqual([]);
  });
});

describe('changedFields', () => {
  it('直した欄だけを返す。期限を消したことも変更に数える', () => {
    expect(changedFields(base, base)).toEqual({});
    expect(changedFields({ ...base, due: '' }, { ...base, due: '2026-12-20' })).toEqual({ due: '' });
  });
});

describe('dueSettled', () => {
  it('年を打っている途中の日付は確定とみなさない', () => {
    expect(dueSettled('0202-12-20')).toBe(false);
    expect(dueSettled('2026-12-20')).toBe(true);
    expect(dueSettled('')).toBe(true);
  });
});
