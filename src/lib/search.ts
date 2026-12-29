import type { Task } from './types';

/** 検索語を「タグ限定」「本文」「除外」「作業名」「日付」に分けたもの */
export interface SearchTerms {
  tags: string[];
  text: string[];
  /** `-語` で指定した、含んでいたら外す語 */
  exclude: string[];
  /** `-保留`。保留は本文に無い属性なので、語の除外とは別に持つ */
  withoutHeld: boolean;
  /** `名前:語`。作業名だけから、曖昧一致（文字がこの順に含まれる）で探す語 */
  names: string[];
  /** `-名前:語`。作業名に含んでいたら外す語 */
  excludeNames: string[];
  /** `日付:2026-12`。フォルダ名の先頭の日付で絞る。数字だけにして持つ。1〜2桁なら月 */
  dates: string[];
  /** `-日付:2026-12`。この数字で始まる日付のものを外す */
  excludeDates: string[];
}

/** 除外に使える属性の名前。本文の語ではなくタスクの状態を指す */
const HELD = '保留';

/** 探す場所を絞る書き方。全角のコロンも受ける（日本語入力のまま打つと全角になるため） */
const NAME_FIELD = /^名前[:：]/;
const DATE_FIELD = /^日付[:：]/;

/** 引用符の組。日本語入力では “” になることがある */
const QUOTES: Record<string, string> = { '"': '"', '“': '”', '”': '”' };

/** 1語分。値が引用符で囲まれていれば、空白を含めたひとまとまりの語として読む */
interface Token {
  negate: boolean;
  /** 書いたまま（前の - を除く）。タグや書き方の判定に使う */
  head: string;
  value: string;
}

/**
 * 検索欄の文字を語に分ける。空白で区切るが、引用符の中の空白は区切りにしない。
 * 閉じていない引用符は、打っている途中とみなして最後までを語にする
 */
function tokenize(query: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < query.length) {
    while (i < query.length && /\s/.test(query[i])) i++;
    if (i >= query.length) break;
    let negate = false;
    if (query[i] === '-' || query[i] === '－') {
      negate = true;
      i++;
    }
    // 書き方の部分（#・名前:・日付:）を読む
    const rest = query.slice(i);
    const head = rest.match(/^[#＃]/)?.[0] ?? rest.match(NAME_FIELD)?.[0] ?? rest.match(DATE_FIELD)?.[0] ?? '';
    i += head.length;
    // 「日付： 2026」のように書き方の後に空白を入れても、続く語をその値として読む
    if (NAME_FIELD.test(head) || DATE_FIELD.test(head)) {
      while (i < query.length && /\s/.test(query[i])) i++;
    }
    let value = '';
    const close = QUOTES[query[i]];
    if (close) {
      const end = query.indexOf(close, i + 1);
      value = query.slice(i + 1, end < 0 ? query.length : end);
      i = end < 0 ? query.length : end + 1;
    } else {
      const start = i;
      while (i < query.length && !/\s/.test(query[i])) i++;
      value = query.slice(start, i);
    }
    tokens.push({ negate, head, value: value.trim() });
  }
  return tokens;
}

/** 日付の指定を数字だけにする。2026-12・2026/12・2026.12 をどれも 202612 として扱う */
export function dateDigits(value: string): string {
  return value.replace(/[^0-9０-９]/g, '').replace(/[０-９]/g, (d) => String(d.charCodeAt(0) - 0xff10));
}

export function parseTerms(query: string): SearchTerms {
  const terms: SearchTerms = {
    tags: [],
    text: [],
    exclude: [],
    withoutHeld: false,
    names: [],
    excludeNames: [],
    dates: [],
    excludeDates: [],
  };
  const tokens = tokenize(query);
  // `/` から絞り方を選んでいる途中の最後の語は、検索の語ではないので条件にしない
  if (commandSuggestions(query).length) tokens.pop();
  for (const { negate, head, value } of tokens) {
    // 書き方だけで値がまだ無いものは、打っている途中なので条件にしない
    if (!value) continue;
    if (head === '#' || head === '＃') {
      if (negate) terms.exclude.push(head + value);
      else terms.tags.push(value);
    } else if (NAME_FIELD.test(head)) {
      (negate ? terms.excludeNames : terms.names).push(value);
    } else if (DATE_FIELD.test(head)) {
      const digits = dateDigits(value);
      if (digits) (negate ? terms.excludeDates : terms.dates).push(digits);
    } else if (negate) {
      if (value === HELD) terms.withoutHeld = true;
      else terms.exclude.push(value);
    } else {
      terms.text.push(value);
    }
  }
  return terms;
}

export function hasTerms(terms: SearchTerms): boolean {
  return (
    terms.tags.length > 0 ||
    terms.text.length > 0 ||
    terms.exclude.length > 0 ||
    terms.withoutHeld ||
    terms.names.length > 0 ||
    terms.excludeNames.length > 0 ||
    terms.dates.length > 0 ||
    terms.excludeDates.length > 0
  );
}

/** 検索の対象になる文字列。カードに出ていない場所も含む */
function haystack(t: Task): string {
  return [
    t.folder_name,
    t.name,
    t.memo,
    t.summary,
    t.related.map((r) => `${r.title} ${r.from ?? ''}`).join(' '),
    t.tags.join(' '),
    t.date_prefix ?? '',
    t.checklist.map((i) => i.text).join(' '),
    t.links.map((l) => `${l.label} ${l.url}`).join(' '),
    t.file_names.join(' '),
  ]
    .join(' ')
    .toLowerCase();
}

/**
 * タグ条件をすべて満たし、本文の語をすべて含み、除外の語を1つも含まず、
 * 作業名と日付の条件に合い、`-保留` なら保留中でないものだけを残す
 */
export function filterTasks(tasks: Task[], terms: SearchTerms): Task[] {
  if (!hasTerms(terms)) return tasks;
  const tagQueries = terms.tags.map((t) => t.toLowerCase());
  const words = terms.text.map((t) => t.toLowerCase());
  const banned = terms.exclude.map((t) => t.toLowerCase());
  const names = terms.names.map((t) => t.toLowerCase());
  const bannedNames = terms.excludeNames.map((t) => t.toLowerCase());
  return tasks.filter((t) => {
    if (terms.withoutHeld && t.on_hold_since) return false;
    const taskTags = t.tags.map((tag) => tag.toLowerCase());
    if (!tagQueries.every((q) => taskTags.some((tag) => tag.includes(q)))) return false;
    // 作業名は候補と同じく曖昧一致で見る（打った文字がこの順に含まれていればよい）。
    // 外すほうは曖昧にすると関係ない作業まで消えるので、そのまま含むかで見る
    if (!names.every((w) => fuzzyMatch(w, t.name) !== null)) return false;
    if (bannedNames.length) {
      const title = `${t.name} ${t.folder_name}`.toLowerCase();
      if (bannedNames.some((w) => title.includes(w))) return false;
    }
    const date = t.date_prefix ?? '';
    if (!terms.dates.every((d) => dateMatches(date, d))) return false;
    if (terms.excludeDates.some((d) => dateMatches(date, d))) return false;
    if (!words.length && !banned.length) return true;
    const hay = haystack(t);
    if (banned.some((w) => hay.includes(w))) return false;
    return words.every((w) => hay.includes(w));
  });
}

/** カードと一覧の行に並べるタグの数。これを超えたぶんは数だけ出す */
export const TAG_LIMIT = 3;

/**
 * カードと一覧の行に並べるタグ。検索に一致したタグを先に並べ、hit で印を付ける。
 * 並べきれないタグに一致すると、何で絞り込まれたのか画面から読めなくなるため
 */
export function tagsToShow(
  tags: string[],
  terms: SearchTerms,
  limit = TAG_LIMIT
): { shown: { tag: string; hit: boolean }[]; rest: string[] } {
  const queries = [...terms.tags, ...terms.text].map((q) => q.toLowerCase());
  const marked = tags.map((tag) => ({
    tag,
    hit: queries.some((q) => tag.toLowerCase().includes(q)),
  }));
  const ordered = [...marked.filter((t) => t.hit), ...marked.filter((t) => !t.hit)];
  return { shown: ordered.slice(0, limit), rest: ordered.slice(limit).map((t) => t.tag) };
}

/**
 * カードに出ていない場所で一致したとき、その場所を返す（出ているなら null）。
 * ファイル名・補足・やることで当たった作業は、カードのどこを見ても
 * 打った文字が無く、なぜ出てきたのか分からないため。
 * 一致した場所を1つに特定できないときは、誤解を招くので何も言わない
 */
export function matchHint(task: Task, terms: SearchTerms): string | null {
  if (!terms.text.length) return null;
  const visibleTags = tagsToShow(task.tags, terms).shown.map((t) => t.tag);
  const shown = [task.folder_name, task.name, ...visibleTags].join(' ').toLowerCase();
  const hidden = terms.text.map((w) => w.toLowerCase()).filter((w) => !shown.includes(w));
  if (!hidden.length) return null;

  // ファイル名は当たった名前そのものが手がかりになる
  const file = task.file_names.find((n) => {
    const lower = n.toLowerCase();
    return hidden.every((w) => lower.includes(w));
  });
  if (file) return file;

  const checklist = task.checklist.map((i) => i.text).join(' ').toLowerCase();
  if (hidden.every((w) => checklist.includes(w))) return 'やること';

  const link = task.links.find((l) => {
    const lower = `${l.label} ${l.url}`.toLowerCase();
    return hidden.every((w) => lower.includes(w));
  });
  if (link) return link.label || link.url;

  const memo = task.memo.toLowerCase();
  if (hidden.every((w) => memo.includes(w))) return '補足';

  const summary = task.summary.toLowerCase();
  if (hidden.every((w) => summary.includes(w))) return '要約';

  // 関連するメールやチャットの件名で当たったなら、その件名を出す
  const related = task.related.find((r) => {
    const lower = `${r.title} ${r.from ?? ''}`.toLowerCase();
    return hidden.every((w) => lower.includes(w));
  });
  if (related) return related.title;

  return null;
}

/**
 * フォルダ名の日付（20261228）が、日付の指定に合うか。1〜2桁は月として
 * どの年でも合わせ（`日付:12` は12月）、それより長いものは年からの前方一致で見る
 */
export function dateMatches(date: string, digits: string): boolean {
  if (digits.length <= 2) return date.length >= 6 && date.slice(4, 6) === digits.padStart(2, '0');
  return date.startsWith(digits);
}

/** 日付の数字を、打ったときの形に近い 2026-12 の形で見せる */
function showDate(digits: string): string {
  if (digits.length <= 2) return `${Number(digits)}月`;
  return [digits.slice(0, 4), digits.slice(4, 6), digits.slice(6, 8)].filter(Boolean).join('-');
}

export function filterLabel(terms: SearchTerms): string {
  const parts: string[] = [];
  if (terms.tags.length) parts.push(`タグ「${terms.tags.join('」「')}」`);
  if (terms.names.length) parts.push(`作業名「${terms.names.join('」「')}」`);
  if (terms.dates.length) parts.push(`日付「${terms.dates.map(showDate).join('」「')}」`);
  if (terms.text.length) parts.push(`「${terms.text.join('」「')}」`);
  if (terms.exclude.length) parts.push(`「${terms.exclude.join(' ')}」を除く`);
  if (terms.excludeNames.length) parts.push(`作業名「${terms.excludeNames.join('」「')}」を除く`);
  if (terms.excludeDates.length) parts.push(`日付「${terms.excludeDates.map(showDate).join('」「')}」を除く`);
  if (terms.withoutHeld) parts.push('保留を除く');
  return `${parts.join(' かつ ')}で絞り込み中`;
}

/** 表記ゆれを防ぐため、既存タグを使用頻度順に並べる */
export function collectTags(tasks: Task[]): string[] {
  const counts = new Map<string, number>();
  for (const t of tasks) {
    for (const tag of t.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ja'))
    .map(([tag]) => tag);
}

/** 半角の # と全角の ＃ はどちらもタグ限定として扱う */
function tagPart(token: string): string | null {
  return token.startsWith('#') || token.startsWith('＃') ? token.slice(1) : null;
}

/** 日付の候補の1件。value は 2026-12 か 2026 の形 */
export interface DateOption {
  value: string;
  count: number;
}

/**
 * 作業がある月と年を、新しい順に件数付きで並べる。
 * 日付を正しい形で打たなくても、`日付:` から選べるようにするため
 */
export function collectDates(tasks: Task[]): DateOption[] {
  const counts = new Map<string, number>();
  const add = (key: string) => counts.set(key, (counts.get(key) ?? 0) + 1);
  for (const t of tasks) {
    const d = t.date_prefix;
    if (!d || d.length < 6) continue;
    add(d.slice(0, 4));
    add(`${d.slice(0, 4)}-${d.slice(4, 6)}`);
  }
  return [...counts.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.value.localeCompare(a.value));
}

/**
 * `日付:` の候補を、今の検索の条件に足したときの件数で数える。打っている途中の
 * 最後の語は除いて絞る。全体で数えると、選んだ途端に 0 件になる候補が混ざる
 */
export function dateOptionsFor(tasks: Task[], query: string): DateOption[] {
  const settled = query.replace(/\S*$/, '');
  return collectDates(filterTasks(tasks, parseTerms(settled)));
}

/** `/` から選べる絞り方。選ぶと insert が欄に入り、続けてその値の候補が出る */
export interface CommandOption {
  label: string;
  text: string;
  insert: string;
  /** 読みと英字。日本語入力で変換する前の文字や、英字で打っても選べるように */
  aliases: string[];
}

export const COMMANDS: CommandOption[] = [
  { label: '名前', text: '作業名だけで探す', insert: '名前:', aliases: ['なまえ', 'name'] },
  { label: '日付', text: '時期で絞る', insert: '日付:', aliases: ['ひづけ', 'date'] },
  { label: 'タグ', text: 'タグで絞る', insert: '#', aliases: ['たぐ', 'tag'] },
];

/**
 * 入力中の最後の語が `/` で始まるなら、その後ろの途中の文字列を返す。
 * 日本語入力のまま打つと `/` は「・」や「／」になるので、どれも受ける
 */
function activeCommandPartial(query: string): string | null {
  const tokens = query.split(/\s+/);
  const m = (tokens[tokens.length - 1] ?? '').match(/^[/／・](.*)$/);
  return m ? m[1] : null;
}

/** `/` に対する絞り方の候補。名前・読み・英字のどれかに曖昧一致すれば出す */
export function commandSuggestions(query: string): (CommandOption & { hits: number[] })[] {
  const partial = activeCommandPartial(query);
  if (partial === null) return [];
  return ranked(COMMANDS, (c) => {
    // 名前で当たったときだけ文字に色を付ける。読みで当たったときは位置が名前と合わない
    const own = fuzzyMatch(partial, c.label);
    if (own) return own;
    const alias = c.aliases.map((a) => fuzzyMatch(partial, a)).find((m) => m);
    return alias ? { score: alias.score, hits: [] } : null;
  }).map(({ item, hits }) => ({ ...item, hits }));
}

/** 入力中の `/…` を選んだ絞り方に置き換える。続けて値を打てるよう、空白は足さない */
export function applyCommandToQuery(query: string, insert: string): string {
  return query.replace(/\S*$/, insert);
}

/** 作業名の候補の1件。同じ名前を見分けられるよう日付を添える */
export interface NameOption {
  value: string;
  date: string;
}

/**
 * `名前:` の候補を、今の検索のほかの条件で絞った作業から作る。新しい日付の順に並べ、
 * 同じ名前は1つにまとめる。打っている途中の最後の語は条件に入れない
 */
export function nameOptionsFor(tasks: Task[], query: string): NameOption[] {
  const settled = query.replace(/\S*$/, '');
  const seen = new Set<string>();
  return filterTasks(tasks, parseTerms(settled))
    .map((t) => ({ value: t.name, date: t.date_prefix ? showDate(t.date_prefix) : '' }))
    .sort((a, b) => b.date.localeCompare(a.date))
    .filter((o) => !seen.has(o.value) && !!seen.add(o.value));
}

/** 入力中の最後の語が `名前:` なら、その後ろの途中の文字列を返す */
function activeNamePartial(query: string): { negate: string; partial: string } | null {
  const tokens = query.split(/\s+/);
  const m = (tokens[tokens.length - 1] ?? '').match(/^([-－]?)名前[:：]["“]?(.*)$/);
  return m ? { negate: m[1], partial: m[2] } : null;
}

/** 入力中の `名前:` に対する候補。何も打っていなければ新しい順、打てば曖昧一致で合う順 */
export function nameSuggestions(
  query: string,
  names: NameOption[],
  limit = 8
): (NameOption & { hits: number[] })[] {
  const active = activeNamePartial(query);
  if (!active) return [];
  return ranked(names, (n) => fuzzyMatch(active.partial, n.value))
    .slice(0, limit)
    .map(({ item, hits }) => ({ ...item, hits }));
}

/** 入力中の最後の語を、選んだ作業名で置き換える。空白を含む名前でも1語になるよう引用符で囲む */
export function applyNameToQuery(query: string, value: string): string {
  const active = activeNamePartial(query);
  return replaceLast(query, `${active?.negate ?? ''}名前:"${value}"`);
}

/** 入力中の最後の語が `日付:` なら、その後ろの途中の文字列を返す */
function activeDatePartial(query: string): { negate: string; partial: string } | null {
  const tokens = query.split(/\s+/);
  const m = (tokens[tokens.length - 1] ?? '').match(/^([-－]?)日付[:：](.*)$/);
  return m ? { negate: m[1], partial: m[2] } : null;
}

/**
 * 入力中の `日付:` に対する候補。何も打っていなければ最近の月だけを出し、
 * 数字を打ち始めたら、それで始まる年と月を出す
 */
export function dateSuggestions(
  query: string,
  dates: DateOption[],
  limit = 8
): (DateOption & { hits: number[] })[] {
  const active = activeDatePartial(query);
  if (!active) return [];
  const q = dateDigits(active.partial);
  if (!q) return dates.filter((d) => d.value.length > 4).slice(0, limit).map((d) => ({ ...d, hits: [] }));
  return ranked(dates, (d) => fuzzyMatch(q, d.value))
    .slice(0, limit)
    .map(({ item, hits }) => ({ ...item, hits }));
}

/** 曖昧一致の結果。hits は一致した文字の位置 */
export interface FuzzyHit {
  score: number;
  hits: number[];
}

/**
 * 打った文字が、この順番で含まれていれば一致とみなす（fzf と同じ考え方）。
 * 先頭からの一致と、続けて並んでいる一致ほど点を高くし、間が空くほど下げる
 */
export function fuzzyMatch(query: string, text: string): FuzzyHit | null {
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  if (!q) return { score: 0, hits: [] };
  let best: FuzzyHit | null = null;
  // 1文字目の置き場所ごとに、残りを左から詰めて当て、いちばん点の高いものを採る
  for (let start = t.indexOf(q[0]); start >= 0; start = t.indexOf(q[0], start + 1)) {
    const hits = [start];
    for (let i = 1, at = start + 1; i < q.length; i++, at++) {
      at = t.indexOf(q[i], at);
      if (at < 0) break;
      hits.push(at);
    }
    if (hits.length < q.length) break;
    // 続けて並ぶ一致を最も重く見る。先頭からの一致は少しだけ上げる
    let score = hits[0] === 0 ? 3 : 0;
    for (let i = 0; i < hits.length; i++) {
      score += 1;
      if (i > 0) score += hits[i] === hits[i - 1] + 1 ? 5 : -(hits[i] - hits[i - 1] - 1);
    }
    if (!best || score > best.score) best = { score, hits };
  }
  return best;
}

/** 一致したものを点の高い順に並べる。同点なら元の並び（新しい順・よく使う順）を保つ */
function ranked<T>(items: T[], match: (item: T) => FuzzyHit | null): { item: T; hits: number[] }[] {
  return items
    .map((item, index) => ({ item, index, m: match(item) }))
    .filter((x): x is { item: T; index: number; m: FuzzyHit } => x.m !== null)
    .sort((a, b) => b.m.score - a.m.score || a.index - b.index)
    .map(({ item, m }) => ({ item, hits: m.hits }));
}

/** 入力中の最後の語を、選んだ日付で置き換える。除外の - は残す */
export function applyDateToQuery(query: string, value: string): string {
  const active = activeDatePartial(query);
  return replaceLast(query, `${active?.negate ?? ''}日付:${value}`);
}

/** 入力中の最後の語を置き換え、続けて打てるよう空白を足す */
function replaceLast(query: string, token: string): string {
  const parts = query.split(/\s+/);
  parts[parts.length - 1] = token;
  return `${parts.join(' ')} `;
}

/** 入力中の最後の語がタグなら、その途中の文字列を返す */
function activeTagPartial(query: string): string | null {
  const tokens = query.split(/\s+/);
  return tagPart(tokens[tokens.length - 1] ?? '');
}

/** 入力中のタグに対する候補。既に指定済みのタグは出さない */
export function tagSuggestions(query: string, allTags: string[], limit = 8): string[] {
  return tagMatches(query, allTags, limit).map((m) => m.value);
}

/** タグの候補と、打った文字に一致した位置。曖昧一致で、合い方のよい順に並べる */
export function tagMatches(
  query: string,
  allTags: string[],
  limit = 8
): { value: string; hits: number[] }[] {
  const partial = activeTagPartial(query);
  if (partial === null) return [];
  const tokens = query.split(/\s+/);
  const used = tokens
    .slice(0, -1)
    .map(tagPart)
    .filter((t): t is string => t !== null)
    .map((t) => t.toLowerCase());
  const free = allTags.filter((t) => !used.includes(t.toLowerCase()));
  return ranked(free, (t) => fuzzyMatch(partial, t))
    .slice(0, limit)
    .map(({ item, hits }) => ({ value: item, hits }));
}

/** 入力中の最後の語を、選んだタグで置き換える */
export function applyTagToQuery(query: string, tag: string): string {
  return replaceLast(query, `#${tag}`);
}
