import { describe, expect, it } from 'vitest';
import { DEFAULT_VIEW, parseLastView } from './lastView';

describe('parseLastView', () => {
  it('保存した表示と並び順をそのまま戻す', () => {
    const saved = { view: 'list', sortKey: 'due', sortAsc: true };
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
    });
    expect(parseLastView('{"view":"list","sortKey":"size","sortAsc":true}')).toEqual({
      ...DEFAULT_VIEW,
      view: 'list',
    });
  });
});
