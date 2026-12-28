import { describe, expect, it } from 'vitest';
import { buildSearchQuery, CHAT_SEARCH_EXAMPLE, DEFAULT_MAIL_SEARCH } from './searchquery';

const mail = { kind: 'mail', title: 'RE: お見積りのお願い', from: 'B社 営業 佐々木', date: '2026-12-12' };

describe('buildSearchQuery', () => {
  it('件名の頭の RE: を外し、差出人と受信日で絞る検索条件にする', () => {
    expect(buildSearchQuery(DEFAULT_MAIL_SEARCH, mail)).toBe(
      'subject:"お見積りのお願い" from:"B社 営業 佐々木" received:2026/12/12'
    );
  });

  it('値の無い差し込みは、その語ごと外す', () => {
    expect(buildSearchQuery(DEFAULT_MAIL_SEARCH, { kind: 'mail', title: 'FW: 転送: 見積' })).toBe('subject:"見積"');
  });

  it('年・月・日を別々に差し込めば、日付の並びが違う書き方にも合わせられる', () => {
    expect(buildSearchQuery('件名:{title} 受信日時:{m}/{d}/{y}', mail)).toBe('件名:お見積りのお願い 受信日時:12/12/2026');
  });

  it('知らない差し込みは、そのまま残す', () => {
    expect(buildSearchQuery('{title} {unknown}', { kind: 'mail', title: '見積' })).toBe('見積 {unknown}');
  });
});

describe('チャットの検索条件', () => {
  it('設定の例の形で、チャネル名と日付から組み立てられる', () => {
    expect(buildSearchQuery(CHAT_SEARCH_EXAMPLE, { kind: 'chat', title: '#調達', from: 'Slack', date: '2026-12-18' })).toBe(
      'in:#調達 on:2026-12-18'
    );
  });
});
