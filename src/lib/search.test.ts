import { describe, expect, it } from 'vitest';
import {
  applyCommandToQuery,
  applyDateToQuery,
  commandSuggestions,
  applyTagToQuery,
  collectDates,
  dateOptionsFor,
  dateSuggestions,
  nameOptionsFor,
  nameSuggestions,
  applyNameToQuery,
  fuzzyMatch,
  tagMatches,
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
    priority: null,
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

/** 作業名と日付の条件が無いときの値 */
const NO_FIELDS = { names: [], excludeNames: [], dates: [], excludeDates: [] };

describe('parseTerms', () => {
  it('タグ限定と本文を分ける', () => {
    expect(parseTerms('#調査 ライブラリ')).toEqual({ tags: ['調査'], text: ['ライブラリ'], exclude: [], withoutHeld: false, ...NO_FIELDS });
  });

  it('全角の ＃ も半角と同じくタグとして扱う', () => {
    // 日本語入力のまま打つと全角になるため
    expect(parseTerms('＃調査')).toEqual({ tags: ['調査'], text: [], exclude: [], withoutHeld: false, ...NO_FIELDS });
  });

  it('空白の連続や前後の空白があっても語が増えない', () => {
    expect(parseTerms('  調査   ライブラリ ')).toEqual({ tags: [], text: ['調査', 'ライブラリ'], exclude: [], withoutHeld: false, ...NO_FIELDS });
  });

  it('# だけの入力はまだタグ名が無いので条件にしない', () => {
    // 打ち始めた瞬間に候補が全部消えないようにするため
    expect(parseTerms('#')).toEqual({ tags: [], text: [], exclude: [], withoutHeld: false, ...NO_FIELDS });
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

describe('探す場所と時期を絞る', () => {
  const tasks = [
    task({ name: 'ノートPC見積比較', folder_name: '20261228_ノートPC見積比較', date_prefix: '20261228' }),
    task({ name: '予算申請', folder_name: '20261105_予算申請', date_prefix: '20261105', file_names: ['見積書.xlsx'] }),
    task({ name: 'サーバー見積', folder_name: '20251210_サーバー見積', date_prefix: '20251210' }),
  ];
  const names = (q: string) => filterTasks(tasks, parseTerms(q)).map((t) => t.name);

  it('名前: は作業名だけから探し、中のファイル名では当たらない', () => {
    expect(names('見積')).toEqual(['ノートPC見積比較', '予算申請', 'サーバー見積']);
    expect(names('名前:見積')).toEqual(['ノートPC見積比較', 'サーバー見積']);
    expect(names('-名前:見積')).toEqual(['予算申請']);
    // 作業名は曖昧一致。飛び飛びに打っても、候補と同じものが残る
    expect(names('名前:ノトPC')).toEqual(['ノートPC見積比較']);
  });

  it('日付: は年・月・日の前方一致で、区切りの書き方を問わない', () => {
    expect(names('日付:2026')).toEqual(['ノートPC見積比較', '予算申請']);
    expect(names('日付:2026-12')).toEqual(['ノートPC見積比較']);
    expect(names('日付:2026/12/28')).toEqual(['ノートPC見積比較']);
    expect(names('日付：２０２５')).toEqual(['サーバー見積']);
    expect(names('名前:見積 -日付:2025')).toEqual(['ノートPC見積比較']);
    // 1〜2桁は月。候補で月だけ打ったときと同じ意味になる
    expect(names('日付:12')).toEqual(['ノートPC見積比較', 'サーバー見積']);
    expect(names('日付:11')).toEqual(['予算申請']);
    expect(filterLabel(parseTerms('日付:12'))).toBe('日付「12月」で絞り込み中');
  });

  it('日本語入力のまま打った全角のコロン・数字・長音でも効く', () => {
    expect(names('日付：２０２６ー１２')).toEqual(['ノートPC見積比較']);
    expect(names('名前：見積　日付：２０２５')).toEqual(['サーバー見積']);
  });

  it('書き方のコロンの後に空白があっても、続く語を値として読む', () => {
    expect(names('日付： 2026-12')).toEqual(['ノートPC見積比較']);
    expect(names('名前：　見積 日付:2025')).toEqual(['サーバー見積']);
  });

  it('値の無い 名前: や 日付: は打っている途中なので条件にしない', () => {
    expect(hasTerms(parseTerms('名前:'))).toBe(false);
    expect(hasTerms(parseTerms('日付:'))).toBe(false);
  });

  it('引用符で囲んだ語は、空白を含めたひとまとまりとして探す', () => {
    const t = [task({ name: 'ノートPC 入れ替え' }), task({ name: '入れ替え', memo: 'ノートPC' })];
    expect(filterTasks(t, parseTerms('ノートPC 入れ替え'))).toHaveLength(2);
    expect(filterTasks(t, parseTerms('"ノートPC 入れ替え"'))).toHaveLength(1);
    expect(parseTerms('名前:“ノートPC 入れ替え”').names).toEqual(['ノートPC 入れ替え']);
    // 閉じる前は、最後までを1語として扱う
    expect(parseTerms('"ノートPC 入').text).toEqual(['ノートPC 入']);
  });

  it('絞り込みバーに作業名と日付の条件が出る', () => {
    expect(filterLabel(parseTerms('名前:見積 日付:202612'))).toBe(
      '作業名「見積」 かつ 日付「2026-12」で絞り込み中'
    );
  });
});

describe('日付の候補', () => {
  const tasks = [
    task({ date_prefix: '20261228' }),
    task({ date_prefix: '20261201' }),
    task({ date_prefix: '20261105' }),
    task({ date_prefix: '20251210' }),
    task({ date_prefix: null }),
  ];
  const dates = collectDates(tasks);

  it('作業がある月と年を、新しい順に件数付きで並べる', () => {
    expect(dates).toEqual([
      { value: '2026-12', count: 2 },
      { value: '2026-11', count: 1 },
      { value: '2026', count: 3 },
      { value: '2025-12', count: 1 },
      { value: '2025', count: 1 },
    ]);
  });

  it('何も打っていなければ月だけ、数字を打てばそれで始まる年と月を出す', () => {
    expect(dateSuggestions('日付:', dates).map((d) => d.value)).toEqual(['2026-12', '2026-11', '2025-12']);
    expect(dateSuggestions('名前:見積 日付:2025', dates).map((d) => d.value)).toEqual(['2025-12', '2025']);
    expect(dateSuggestions('見積', dates)).toEqual([]);
  });

  it('件数はほかの条件で絞った後で数え、0 件になる月は出さない', () => {
    const t = [
      task({ name: 'test', date_prefix: '20260806' }),
      task({ name: 'test2', date_prefix: '20260806' }),
      task({ name: '見積', date_prefix: '20261228' }),
    ];
    expect(dateOptionsFor(t, '名前：test 日付：')).toEqual([
      { value: '2026-08', count: 2 },
      { value: '2026', count: 2 },
    ]);
    // 打ち始めた数字は、まだ条件にしない
    expect(dateOptionsFor(t, '日付:2026-1').map((d) => d.value)).toContain('2026-12');
  });

  it('選んだ日付で最後の語を置き換え、除外の - は残す', () => {
    expect(applyDateToQuery('名前:見積 日付:20', '2026-12')).toBe('名前:見積 日付:2026-12 ');
    expect(applyDateToQuery('-日付:', '2025')).toBe('-日付:2025 ');
  });
});

describe('候補の曖昧一致', () => {
  it('打った文字がこの順に含まれていれば一致し、一致した位置を返す', () => {
    expect(fuzzyMatch('ntpc', 'notePC')?.hits).toEqual([0, 2, 4, 5]);
    expect(fuzzyMatch('cp', 'pc')).toBeNull();
  });

  it('先頭から続けて合うものほど上に来る', () => {
    const a = fuzzyMatch('調査', '調査報告')!.score;
    const b = fuzzyMatch('調査', '障害の調査')!.score;
    const c = fuzzyMatch('調査', '調べた審査')!.score;
    expect(a).toBeGreaterThan(b);
    expect(b).toBeGreaterThan(c);
  });

  it('日付は年を飛ばして月だけ打っても候補に出る', () => {
    const dates = [
      { value: '2026-12', count: 2 },
      { value: '2026-11', count: 1 },
      { value: '2026', count: 3 },
      { value: '2025-12', count: 1 },
    ];
    expect(dateSuggestions('日付:12', dates).map((d) => d.value)).toEqual(['2026-12', '2025-12']);
    expect(dateSuggestions('日付:2612', dates)[0]).toMatchObject({ value: '2026-12', hits: [2, 3, 5, 6] });
  });

  it('タグも曖昧一致で探し、一致した位置を返す', () => {
    expect(tagMatches('#しょう', ['顧客対応', '障害しょうさい'])).toEqual([
      { value: '障害しょうさい', hits: [2, 3, 4] },
    ]);
  });
});

describe('作業名の候補', () => {
  const tasks = [
    task({ name: 'test', date_prefix: '20260806' }),
    task({ name: 'test', date_prefix: '20260802' }),
    task({ name: 'ノートPC見積比較', date_prefix: '20261228' }),
    task({ name: '予算申請', date_prefix: '20260802', tags: ['経理'] }),
  ];

  it('新しい順に並べ、同じ名前は1つにまとめ、ほかの条件で絞る', () => {
    expect(nameOptionsFor(tasks, '名前:').map((n) => n.value)).toEqual(['ノートPC見積比較', 'test', '予算申請']);
    expect(nameOptionsFor(tasks, '#経理 名前:').map((n) => n.value)).toEqual(['予算申請']);
  });

  it('曖昧一致で合う順に出し、選ぶと引用符付きで入る', () => {
    const opts = nameOptionsFor(tasks, '名前:');
    expect(nameSuggestions('名前：ノトPC', opts).map((n) => n.value)).toEqual(['ノートPC見積比較']);
    expect(nameSuggestions('見積', opts)).toEqual([]);
    expect(applyNameToQuery('日付:2026 名前:ノト', 'ノートPC見積比較')).toBe('日付:2026 名前:"ノートPC見積比較" ');
  });
});

describe('/ から絞り方を選ぶ', () => {
  const labels = (q: string) => commandSuggestions(q).map((c) => c.label);

  it('語の先頭の / で絞り方の候補が出る。日本語入力の ・ や ／ でも同じ', () => {
    expect(labels('/')).toEqual(['名前', '日付', 'タグ']);
    expect(labels('見積 ・')).toEqual(['名前', '日付', 'タグ']);
    expect(labels('／')).toEqual(['名前', '日付', 'タグ']);
    // 途中の / は URL などの一部なので開かない
    expect(labels('req/9')).toEqual([]);
  });

  it('選んでいる途中の / … は検索の語にしない', () => {
    expect(hasTerms(parseTerms('・'))).toBe(false);
    expect(parseTerms('見積 /ひづ').text).toEqual(['見積']);
    // 絞り方に当たらないものは、ふつうの語として探す
    expect(parseTerms('/api').text).toEqual(['/api']);
  });

  it('名前・読み・英字のどれで打っても絞れる', () => {
    expect(labels('/日')).toEqual(['日付']);
    expect(labels('/ひづ')).toEqual(['日付']);
    expect(labels('/tag')).toEqual(['タグ']);
  });

  it('選ぶと書き方に置き換わり、続けて値を打てるよう空白は足さない', () => {
    expect(applyCommandToQuery('見積 /な', '名前:')).toBe('見積 名前:');
    expect(applyCommandToQuery('/', '#')).toBe('#');
  });
});
