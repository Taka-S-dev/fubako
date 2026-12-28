import { describe, expect, it } from 'vitest';
import { DEFAULT_VIEW, parseLastView } from './lastView';

describe('parseLastView', () => {
  it('保存した表示と並び順をそのまま戻す', () => {
    const saved = { view: 'list', sortKey: 'due', sortAsc: true, hiddenColumns: ['tags', 'progress'] };
    expect(parseLastView(JSON.stringify(saved))).toEqual(saved);
  });

  it('保存が無い、または壊れていれば既定で開く', () => {
    for (const raw of [null, '', '{', 'null', '3', '"list"', '[]']) {
      expect(parseLastView(raw), String(raw)).toEqual(DEFAULT_VIEW);
    }
  });

  it('知らない値は、その項目だけ既定に戻す', () => {
    expect(parseLastView('{"view":"gantt","sortKey":"name","sortAsc":true}')).toEqual({
      view: 'board',
      sortKey: 'name',
      sortAsc: true,
      hiddenColumns: [],
    });
    expect(parseLastView('{"view":"list","sortKey":"size","sortAsc":true}')).toEqual({
      ...DEFAULT_VIEW,
      view: 'list',
    });
  });
});

describe('隠している列', () => {
  it('知らない列と、隠せない作業名は読まない', () => {
    const raw = JSON.stringify({ view: 'list', hiddenColumns: ['tags', 'name', 'size', 'tags', 3] });
    expect(parseLastView(raw).hiddenColumns).toEqual(['tags']);
  });

  it('配列でなければ、何も隠さない', () => {
    expect(parseLastView('{"hiddenColumns":"tags"}').hiddenColumns).toEqual([]);
  });
});
