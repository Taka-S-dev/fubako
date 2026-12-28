import type { Task } from './types';

/** 検索語を「タグ限定」「本文」「除外」に分けたもの */
export interface SearchTerms {
  tags: string[];
  text: string[];
  /** `-語` で指定した、含んでいたら外す語 */
  exclude: string[];
  /** `-保留`。保留は本文に無い属性なので、語の除外とは別に持つ */
  withoutHeld: boolean;
}

/** 半角の # と全角の ＃ はどちらもタグ限定として扱う */
function tagPart(token: string): string | null {
  return token.startsWith('#') || token.startsWith('＃') ? token.slice(1) : null;
}

/** 半角の - と全角の － はどちらも除外として扱う */
function excludePart(token: string): string | null {
  return token.startsWith('-') || token.startsWith('－') ? token.slice(1) : null;
}

/** 除外に使える属性の名前。本文の語ではなくタスクの状態を指す */
const HELD = '保留';

export function parseTerms(query: string): SearchTerms {
  const tags: string[] = [];
  const text: string[] = [];
  const exclude: string[] = [];
  let withoutHeld = false;
  for (const token of query.trim().split(/\s+/).filter(Boolean)) {
    const tag = tagPart(token);
    const ex = excludePart(token);
    if (tag !== null) {
      if (tag) tags.push(tag);
    } else if (ex !== null) {
      if (ex === HELD) withoutHeld = true;
      else if (ex) exclude.push(ex);
    } else {
      text.push(token);
    }
  }
  return { tags, text, exclude, withoutHeld };
}

export function hasTerms(terms: SearchTerms): boolean {
  return (
    terms.tags.length > 0 || terms.text.length > 0 || terms.exclude.length > 0 || terms.withoutHeld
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
 * `-保留` なら保留中でないものだけを残す
 */
export function filterTasks(tasks: Task[], terms: SearchTerms): Task[] {
  if (!hasTerms(terms)) return tasks;
  const tagQueries = terms.tags.map((t) => t.toLowerCase());
  const words = terms.text.map((t) => t.toLowerCase());
  const banned = terms.exclude.map((t) => t.toLowerCase());
  return tasks.filter((t) => {
    if (terms.withoutHeld && t.on_hold_since) return false;
    const taskTags = t.tags.map((tag) => tag.toLowerCase());
    if (!tagQueries.every((q) => taskTags.some((tag) => tag.includes(q)))) return false;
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

export function filterLabel(terms: SearchTerms): string {
  const parts: string[] = [];
  if (terms.tags.length) parts.push(`タグ「${terms.tags.join('」「')}」`);
  if (terms.text.length) parts.push(`「${terms.text.join(' ')}」`);
  if (terms.exclude.length) parts.push(`「${terms.exclude.join(' ')}」を除く`);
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

/** 入力中の最後の語がタグなら、その途中の文字列を返す */
function activeTagPartial(query: string): string | null {
  const tokens = query.split(/\s+/);
  return tagPart(tokens[tokens.length - 1] ?? '');
}

/** 入力中のタグに対する候補。既に指定済みのタグは出さない */
export function tagSuggestions(query: string, allTags: string[], limit = 8): string[] {
  const partial = activeTagPartial(query);
  if (partial === null) return [];
  const tokens = query.split(/\s+/);
  const used = tokens
    .slice(0, -1)
    .map(tagPart)
    .filter((t): t is string => t !== null)
    .map((t) => t.toLowerCase());
  const q = partial.toLowerCase();
  return allTags
    .filter((t) => !used.includes(t.toLowerCase()) && (!q || t.toLowerCase().includes(q)))
    .sort((a, b) => Number(b.toLowerCase().startsWith(q)) - Number(a.toLowerCase().startsWith(q)))
    .slice(0, limit);
}

/** 入力中の最後の語を、選んだタグで置き換える */
export function applyTagToQuery(query: string, tag: string): string {
  const parts = query.split(/\s+/);
  parts[parts.length - 1] = `#${tag}`;
  return `${parts.join(' ')} `;
}
