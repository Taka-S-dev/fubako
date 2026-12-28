import type { RelatedItem } from './types';

/** メールの既定の形。Outlook の検索欄の書き方 */
export const DEFAULT_MAIL_SEARCH = 'subject:"{title}" from:{from} received:{date}';
/** チャットの例。ツールで書き方が違うので既定にはせず、設定の欄の案内にだけ出す */
export const CHAT_SEARCH_EXAMPLE = 'in:{title} on:{y}-{m}-{d}';

/** 返信や転送で件名の頭に付く印。残すと、印の無い元のメールが外れる */
const REPLY_PREFIX = /^(\s*(re|fw|fwd|転送|返信)\s*[:：]\s*)+/i;

/**
 * 関連するメールやチャットを、メールソフトやチャットの検索欄に貼る検索条件にする。
 * 値の無い差し込み（差出人や日付が無いとき）は、その語ごと外して、`from:` だけが残らないようにする。
 * 空白を含む値は、引用符で囲まれていなければ囲む
 */
export function buildSearchQuery(template: string, item: RelatedItem): string {
  const [y, m, d] = (item.date ?? '').split('-');
  const values: Record<string, string> = {
    title: item.title.replace(REPLY_PREFIX, '').trim(),
    from: (item.from ?? '').trim(),
    date: item.date ? `${y}/${m}/${d}` : '',
    y: y ?? '',
    m: m ?? '',
    d: d ?? '',
  };
  const words = template.trim().split(/\s+/).filter(Boolean);
  const out: string[] = [];
  for (const word of words) {
    let missing = false;
    const filled = word.replace(/(")?\{(\w+)\}(")?/g, (all, open: string, key: string, close: string) => {
      if (!(key in values)) return all;
      const value = values[key];
      if (!value) {
        missing = true;
        return '';
      }
      const quoted = open && close;
      const needsQuotes = !quoted && /\s/.test(value);
      return `${open ?? ''}${needsQuotes ? `"${value}"` : value}${close ?? ''}`;
    });
    if (!missing) out.push(filled);
  }
  return out.join(' ');
}
