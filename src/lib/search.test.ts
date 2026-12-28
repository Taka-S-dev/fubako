import { describe, expect, it } from 'vitest';
import {
  applyTagToQuery,
  collectTags,
  filterLabel,
  filterTasks,
  hasTerms,
  matchHint,
  parseTerms,
  tagSuggestions,
  tagsToShow,
} from './search';
import type { Task } from './types';

/** 検索に関わる項目だけを指定して、残りは既定値で埋めたタスクを作る */
function task(over: Partial<Task>): Task {
  return {
    path: 'C:\\work\\20260802_調査',
    folder_name: '20260802_調査',
    name: '調査',
    date_prefix: '20260802',
    status: 'doing',
    archived: false,
    tags: [],
    due: null,
    memo: '',
    checklist: [],
    manual_progress: null,
    progress_mode: 'auto',
    progress: null,
    checklist_done: 0,
    checklist_total: 0,
    remaining_min: null,
    created_at: null,
    completed_at: null,
    on_hold_since: null,
    links: [],
    summary: '',
    summary_at: null,
    previous_name: null,
    related: [],
    meta_rev: "none",
    id: null,
    last_activity: null,
    content_changed_at: null,
    file_count: 0,
    file_names: [],
    stale: false,
    ...over,
  };
}

describe('parseTerms', () => {
  it('タグ限定と本文を分ける', () => {
    expect(parseTerms('#調査 ライブラリ')).toEqual({ tags: ['調査'], text: ['ライブラリ'], exclude: [], withoutHeld: false });
  });

  it('全角の ＃ も半角と同じくタグとして扱う', () => {
    // 日本語入力のまま打つと全角になるため
    expect(parseTerms('＃調査')).toEqual({ tags: ['調査'], text: [], exclude: [], withoutHeld: false });
  });

  it('空白の連続や前後の空白があっても語が増えない', () => {
    expect(parseTerms('  調査   ライブラリ ')).toEqual({ tags: [], text: ['調査', 'ライブラリ'], exclude: [], withoutHeld: false });
  });

  it('# だけの入力はまだタグ名が無いので条件にしない', () => {
    // 打ち始めた瞬間に候補が全部消えないようにするため
    expect(parseTerms('#')).toEqual({ tags: [], text: [], exclude: [], withoutHeld: false });
  });
});

describe('filterTasks', () => {
  const tasks = [
    task({ name: '障害調査', tags: ['調査', '緊急'], memo: 'ログを見る' }),
    task({ name: '記事執筆', tags: ['執筆'], file_names: ['資料\\下書き.md'] }),
    task({ name: '棚卸し', tags: [], checklist: [{ text: '在庫表を更新', done: false, estimate_min: null }] }),
  ];

  it('条件が無ければ全件そのまま返す', () => {
    expect(filterTasks(tasks, parseTerms(''))).toHaveLength(3);
  });

  it('タグ条件と本文の語は AND で効く', () => {
    expect(filterTasks(tasks, parseTerms('#調査 ログ')).map((t) => t.name)).toEqual(['障害調査']);
    // タグは合うが本文が合わない
    expect(filterTasks(tasks, parseTerms('#調査 在庫'))).toHaveLength(0);
  });

  it('参照リンクの表示名と URL も本文として拾う', () => {
    const t = [task({ name: '申請', links: [{ url: 'https://example.com/req/9', label: '申請フォーム' }] })];
    expect(filterTasks(t, parseTerms('申請フォーム'))).toHaveLength(1);
    expect(filterTasks(t, parseTerms('req/9'))).toHaveLength(1);
  });

  it('サブフォルダの中のファイル名も本文として拾う', () => {
    expect(filterTasks(tasks, parseTerms('下書き')).map((t) => t.name)).toEqual(['記事執筆']);
  });

  it('やることの文言も本文として拾う', () => {
    expect(filterTasks(tasks, parseTerms('在庫表')).map((t) => t.name)).toEqual(['棚卸し']);
  });

  it('英字は大文字小文字を区別しない', () => {
    const t = [task({ name: 'API調査', file_names: ['README.md'] })];
    expect(filterTasks(t, parseTerms('readme'))).toHaveLength(1);
  });
});

describe('matchHint', () => {
  it('カードに出ている名前で当たったなら何も言わない', () => {
    const t = task({ name: '障害調査' });
    expect(matchHint(t, parseTerms('障害'))).toBeNull();
  });

  it('ファイル名で当たったらそのファイル名を返す', () => {
    const t = task({ name: '記事執筆', file_names: ['資料\\下書き.md'] });
    expect(matchHint(t, parseTerms('下書き'))).toBe('資料\\下書き.md');
  });

  it('参照リンクで当たったらその表示名を返す', () => {
    const t = task({ links: [{ url: 'https://example.com/t/42', label: 'チケット' }] });
    expect(matchHint(t, parseTerms('チケット'))).toBe('チケット');
    expect(matchHint(t, parseTerms('t/42'))).toBe('チケット');
  });

  it('やること・補足で当たったらその場所を返す', () => {
    const withChecklist = task({
      checklist: [{ text: '在庫表を更新', done: false, estimate_min: null }],
    });
    expect(matchHint(withChecklist, parseTerms('在庫表'))).toBe('やること');
    expect(matchHint(task({ memo: '担当は経理' }), parseTerms('経理'))).toBe('補足');
  });

  it('語が複数の場所に散っているときは何も言わない', () => {
    // 「ここが一致した」と1箇所を示すと嘘になる
    const t = task({ name: '調査', memo: '担当は経理', file_names: ['下書き.md'] });
    expect(matchHint(t, parseTerms('経理 下書き'))).toBeNull();
  });

  it('タグだけの絞り込みでは出さない', () => {
    expect(matchHint(task({ tags: ['調査'] }), parseTerms('#調査'))).toBeNull();
  });
});

describe('tagSuggestions', () => {
  const all = ['調査', '執筆', '緊急'];

  it('タグを打ち始めていないときは何も出さない', () => {
    expect(tagSuggestions('調査', all)).toEqual([]);
  });

  it('# だけでも既存タグを一覧できる', () => {
    expect(tagSuggestions('#', all)).toEqual(all);
  });

  it('前方一致を部分一致より先に並べる', () => {
    expect(tagSuggestions('#急', ['緊急', '急ぎ'])).toEqual(['急ぎ', '緊急']);
  });

  it('既に指定済みのタグは候補から外す', () => {
    expect(tagSuggestions('#調査 #', all)).toEqual(['執筆', '緊急']);
  });
});

describe('applyTagToQuery', () => {
  it('入力中の語だけを差し替え、続けて打てるよう末尾に空白を足す', () => {
    expect(applyTagToQuery('#調', '調査')).toBe('#調査 ');
    expect(applyTagToQuery('ログ #執', '執筆')).toBe('ログ #執筆 ');
  });
});

describe('collectTags', () => {
  it('使用頻度の高い順に並べ、同数なら五十音順にする', () => {
    const tasks = [
      task({ tags: ['執筆', '調査'] }),
      task({ tags: ['調査'] }),
      task({ tags: ['緊急'] }),
    ];
    expect(collectTags(tasks)).toEqual(['調査', '緊急', '執筆']);
  });
});

describe('除外', () => {
  it('-語 は本文のどこかにその語を含むものを外す', () => {
    const tasks = [task({ name: '調査' }), task({ name: 'test', memo: 'ベンチ' })];
    expect(filterTasks(tasks, parseTerms('-test')).map((t) => t.name)).toEqual(['調査']);
    expect(filterTasks(tasks, parseTerms('-ベンチ')).map((t) => t.name)).toEqual(['調査']);
  });

  it('-保留 は語ではなく状態で外す', () => {
    const tasks = [
      task({ name: '待ち', on_hold_since: '2026-08-25T10:00:00+09:00' }),
      task({ name: '進行' }),
    ];
    expect(filterTasks(tasks, parseTerms('-保留')).map((t) => t.name)).toEqual(['進行']);
    // 「保留」という語を補足に持つだけのものは外さない
    const memo = [task({ name: '相談', memo: '保留にするか検討' })];
    expect(filterTasks(memo, parseTerms('-保留'))).toHaveLength(1);
  });

  it('全角の － も除外として読み、空の - は無視する', () => {
    expect(parseTerms('－test').exclude).toEqual(['test']);
    expect(parseTerms('-').exclude).toEqual([]);
    expect(hasTerms(parseTerms('-'))).toBe(false);
  });

  it('タグ・本文・除外を組み合わせられる', () => {
    const tasks = [
      task({ name: 'A', tags: ['調査'] }),
      task({ name: 'B', tags: ['調査'], on_hold_since: '2026-08-25T10:00:00+09:00' }),
      task({ name: 'C', tags: ['発表'] }),
    ];
    expect(filterTasks(tasks, parseTerms('#調査 -保留')).map((t) => t.name)).toEqual(['A']);
  });

  it('絞り込みバーの文言に除外が出る', () => {
    expect(filterLabel(parseTerms('-保留'))).toBe('保留を除くで絞り込み中');
    expect(filterLabel(parseTerms('#調査 -test'))).toBe(
      'タグ「調査」 かつ 「test」を除くで絞り込み中'
    );
  });
});

describe('tagsToShow', () => {
  const tags = ['today', 'test', 'test1', 'test4', 'sasasa'];

  it('検索語が無ければ、付けた順に上限まで並べて残りを返す', () => {
    const r = tagsToShow(tags, parseTerms(''));
    expect(r.shown.map((t) => t.tag)).toEqual(['today', 'test', 'test1']);
    expect(r.shown.every((t) => !t.hit)).toBe(true);
    expect(r.rest).toEqual(['test4', 'sasasa']);
  });

  it('一致したタグは、上限の外にあっても先頭に出して印を付ける', () => {
    const r = tagsToShow(tags, parseTerms('sasasa'));
    expect(r.shown[0]).toEqual({ tag: 'sasasa', hit: true });
    expect(r.rest).toEqual(['test1', 'test4']);
  });

  it('#タグ の条件にも同じく印を付ける', () => {
    expect(tagsToShow(tags, parseTerms('#test4')).shown[0]).toEqual({ tag: 'test4', hit: true });
  });
});

describe('matchHint と並べきれないタグ', () => {
  it('一致したタグは先頭に並ぶので、ほかの場所を一致箇所として挙げない', () => {
    const t = task({ tags: ['a', 'b', 'c', 'd', 'sasasa'], memo: 'sasasa のメモ' });
    expect(matchHint(t, parseTerms('sasasa'))).toBeNull();
  });
});

describe('要約と関連', () => {
  it('要約に書かれた言葉でも探せて、一致した場所は要約と伝える', () => {
    const t = task({ summary: '見積の比較。山田さんとのやりとり' });
    expect(filterTasks([t], parseTerms('やりとり'))).toHaveLength(1);
    expect(matchHint(t, parseTerms('やりとり'))).toBe('要約');
  });

  it('関連するメールの件名や相手でも探せて、一致した件名を伝える', () => {
    const t = task({
      related: [{ kind: 'mail', title: '見積のご相談', from: '佐藤', date: '2026-12-20' }],
    });
    expect(filterTasks([t], parseTerms('佐藤'))).toHaveLength(1);
    expect(matchHint(t, parseTerms('ご相談'))).toBe('見積のご相談');
  });
});
