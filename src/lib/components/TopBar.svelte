<script lang="ts">
  import {
    applyCommandToQuery,
    applyDateToQuery,
    applyNameToQuery,
    applyTagToQuery,
    commandSuggestions,
    dateSuggestions,
    filterLabel,
    hasTerms,
    nameSuggestions,
    parseTerms,
    tagMatches,
    type DateOption,
    type NameOption,
  } from '$lib/search';
  import type { ViewName } from '$lib/types';
  import WindowControls from './WindowControls.svelte';

  let {
    query = $bindable(),
    view = $bindable(),
    configured,
    alltags,
    alldates,
    allnames,
    pinned,
    total,
    shown,
    showFilterBar,
    oncreate,
    onplaces,
    onfilters,
    activeFilter,
    filterHidden,
    deepAvailable,
    deepShown,
    ondeep,
    onsettings,
    ontogglepin,
  }: {
    query: string;
    view: ViewName;
    configured: boolean;
    /** 入力中の #タグ に対する候補。使用頻度順 */
    alltags: string[];
    /** `日付:` に対する候補。作業がある月と年を新しい順に */
    alldates: DateOption[];
    /** `名前:` に対する候補。ほかの条件で絞った作業の名前 */
    allnames: NameOption[];
    pinned: boolean;
    total: number;
    shown: number;
    showFilterBar: boolean;
    oncreate: () => void;
    onplaces: (e: MouseEvent) => void;
    /** 保存した絞り込みの一覧。中身は親が組み立てる */
    onfilters: (e: MouseEvent) => void;
    /** 漏斗で効いている絞り込みの名前。無ければ null */
    activeFilter: string | null;
    /** 漏斗で外れている件数 */
    filterHidden: number;
    /** ディープアーカイブ先が設定されている */
    deepAvailable: boolean;
    /** ディープアーカイブの結果を出している */
    deepShown: boolean;
    /** ディープアーカイブも探す */
    ondeep: () => void;
    onsettings: () => void;
    ontogglepin: () => void;
  } = $props();

  const views: { id: ViewName; label: string }[] = [
    { id: 'board', label: 'ボード' },
    { id: 'list', label: 'リスト' },
    { id: 'cal', label: 'カレンダー' },
    { id: 'dash', label: 'ダッシュボード' },
  ];

  let searchEl: HTMLInputElement | undefined = $state();
  let focused = $state(false);
  // 候補が出たら、いちばん上をはじめから選んでおく。Enter ですぐ決まる（fzf と同じ）
  let highlight = $state(0);
  let dismissed = $state(false);

  const terms = $derived(parseTerms(query));
  /**
   * 入力中の語に対する候補。`#` ならタグ、`日付:` なら作業がある月と年、`名前:` なら作業名。
   * 打った文字が順に含まれていれば残し（曖昧一致）、一致した文字の位置を hits に持つ
   */
  type Suggestion = {
    key: string;
    label: string;
    hits: number[];
    count?: number;
    /** 右に添える小さな文字（作業名の日付） */
    note?: string;
    apply: () => string;
  };
  const tagItems = $derived(tagMatches(query, alltags));
  const tagMode = $derived(tagItems.length > 0);
  const commandMode = $derived(commandSuggestions(query).length > 0);
  const suggestions = $derived.by((): Suggestion[] => {
    if (!focused || dismissed) return [];
    // `/` なら絞り方を選ぶ。選ぶと書き方が入り、続けてその値の候補に切り替わる
    if (commandMode) {
      return commandSuggestions(query).map((c) => ({
        key: c.label,
        label: c.label,
        hits: c.hits,
        note: c.text,
        apply: () => applyCommandToQuery(query, c.insert),
      }));
    }
    if (tagMode) {
      return tagItems.map((t) => ({
        key: t.value,
        label: t.value,
        hits: t.hits,
        apply: () => applyTagToQuery(query, t.value),
      }));
    }
    const names = nameSuggestions(query, allnames);
    if (names.length) {
      return names.map((n, i) => ({
        key: `${n.value}\u0000${i}`,
        label: n.value,
        hits: n.hits,
        note: n.date,
        apply: () => applyNameToQuery(query, n.value),
      }));
    }
    return dateSuggestions(query, alldates).map((d) => ({
      key: d.value,
      label: d.value,
      hits: d.hits,
      count: d.count,
      apply: () => applyDateToQuery(query, d.value),
    }));
  });
  /** 候補が減って選んでいた位置が外れたら、いちばん下に寄せる */
  const active = $derived(Math.min(highlight, suggestions.length - 1));

  /** 候補の文字を、一致した文字とそれ以外に分ける */
  function segments(label: string, hits: number[]): { text: string; hit: boolean }[] {
    const set = new Set(hits);
    const out: { text: string; hit: boolean }[] = [];
    for (let i = 0; i < label.length; i++) {
      const hit = set.has(i);
      const last = out[out.length - 1];
      if (last && last.hit === hit) last.text += label[i];
      else out.push({ text: label[i], hit });
    }
    return out;
  }

  /** Ctrl+F や `/` から呼ばれる */
  export function focusSearch(select = false) {
    searchEl?.focus();
    if (select) searchEl?.select();
  }

  export function clear() {
    query = '';
    searchEl?.focus();
  }

  function applySuggestion(item: Suggestion) {
    query = item.apply();
    highlight = 0;
    searchEl?.focus();
  }

  function onSearchKeydown(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (e.key === 'Escape' && suggestions.length) {
      // 候補を閉じるだけで、絞り込みは解除しない
      e.stopPropagation();
      dismissed = true;
      highlight = 0;
      return;
    }
    if (!suggestions.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      highlight = Math.min(active + 1, suggestions.length - 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      highlight = Math.max(active - 1, 0);
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      // Tab でも決める。候補が出ている間に Tab で次の欄へ移ると、打ちかけの語が残る
      e.preventDefault();
      e.stopPropagation();
      applySuggestion(suggestions[active]);
    }
  }
</script>

<!-- OS のタイトルバーの代わりも兼ねる。空いているところをつかめばウィンドウが動く。
     アプリの名前と印は置かない。名前はタスクバーにあり、印は右の「フォルダを開く」と紛らわしい -->
<header class="topbar" data-tauri-drag-region>
  <nav class="view-seg" aria-label="表示切り替え">
    {#each views as v (v.id)}
      <button class="view-btn" class:active={view === v.id} onclick={() => (view = v.id)}>
        {v.label}
      </button>
    {/each}
  </nav>
  <div class="search-wrap">
    <input
      class="search"
      data-search
      class:filtering={!!query}
      bind:this={searchEl}
      bind:value={query}
      placeholder="検索（Ctrl+F）　/ で絞り方を選ぶ"
      disabled={!configured}
      oninput={() => {
        dismissed = false;
        highlight = 0;
      }}
      onkeydown={onSearchKeydown}
      onfocus={() => (focused = true)}
      onblur={() => (focused = false)}
    />
    <!-- 欄の右端に、検索の解除と、検索に重ねる絞り込みを置く。離して置くと、
         漏斗が検索の一部ではなく、右の操作ボタンの仲間に見える -->
    <div class="search-tools">
      {#if query}
        <button class="clear" onclick={clear} aria-label="絞り込みを解除" title="絞り込みを解除 (Esc)"
          >✕</button
        >
      {/if}
    <!-- 漏斗の絞り込みは検索とは別の層。効いている間は角に外した件数を小さく出すだけで、
         帯は出さない。保存しないので、再起動すれば必ず全件に戻る -->
    <button
      class="funnel"
      class:on={!!activeFilter}
      onclick={onfilters}
      disabled={!configured}
      aria-pressed={!!activeFilter}
      aria-label="絞り込みを選ぶ"
      title={activeFilter ? `絞り込み: ${activeFilter}（${filterHidden} 件を除外）` : '絞り込みを選ぶ'}
    >
      {#if activeFilter}<span class="hidden-count" aria-hidden="true">{filterHidden}</span>{/if}
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M22 3H2l8 9.46V19l4 2v-8.54L22 3z" />
      </svg>
    </button>
    </div>
    <!-- 書き方の一覧は常には出さない。欄に入るたびに出すと、覚えた後は一覧を隠すだけになる。
         入口はプレースホルダーの「/ で絞り方を選ぶ」だけにし、/ を打てば候補と書き方が出る -->
    {#if suggestions.length > 0}
      <ul class="search-suggest">
        {#each suggestions as item, i (item.key)}
          <li>
            <button
              class:active={i === active}
              onmousedown={(e) => e.preventDefault()}
              onclick={() => applySuggestion(item)}
              onmousemove={() => (highlight = i)}
            >
              <span class="sugg-label"
                >{#if tagMode}<span class="hash">#</span>{/if}{#each segments(item.label, item.hits) as seg, j (j)}{#if seg.hit}<mark
                      >{seg.text}</mark
                    >{:else}{seg.text}{/if}{/each}</span
              >
              {#if item.count !== undefined}<span class="sugg-count">{item.count} 件</span>{/if}
              {#if item.note}<span class="sugg-count" class:mono={!commandMode}>{item.note}</span>{/if}
            </button>
          </li>
        {/each}
        <!-- 詳しい書き方は、知りたくて / を打ったときだけ見せる。いつも出すと一覧を隠す -->
        {#if commandMode}
          <li class="sugg-foot">
            <span><kbd>"A社 見積"</kbd> 空白ごと探す</span>
            <span><kbd>-下書き</kbd> 含むものを除く</span>
            <span>語を並べると、すべてを含むもの</span>
          </li>
        {/if}
      </ul>
    {/if}
  </div>
  <div class="top-actions">
    <!-- 幅が足りないときは「＋」だけにする。名前は読み上げとツールチップに残す -->
    <button
      class="btn primary new"
      onclick={oncreate}
      disabled={!configured}
      aria-label="新しい作業"
      title="新しい作業 (Ctrl+N)"
    >
      ＋<span class="new-label">新しい作業</span>
    </button>
    <button
      class="btn gear"
      class:pinned
      onclick={ontogglepin}
      aria-pressed={pinned}
      aria-label="常に最前面に表示"
      title={pinned ? '常に最前面: オン' : '常に最前面に表示'}
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill={pinned ? 'currentColor' : 'none'}
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M12 17v5" />
        <path
          d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"
        />
      </svg>
    </button>
    <!-- タスクに属さない場所への入口。一覧の中身は親が組み立てる -->
    <button
      class="btn gear"
      onclick={onplaces}
      disabled={!configured}
      aria-label="フォルダを開く"
      title="フォルダを開く"
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
      </svg>
    </button>
    <button class="btn gear" onclick={onsettings} aria-label="設定" title="設定">
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="3" />
        <path
          d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"
        />
      </svg>
    </button>
  </div>
  <div class="caption">
    <WindowControls />
  </div>
</header>

<!-- 記号だけ打っている途中は条件が無いので、バーはまだ出さない -->
{#if showFilterBar && hasTerms(terms)}
  <div class="filter-bar" role="status">
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M22 3H2l8 9.46V19l4 2v-8.54L22 3z" />
    </svg>
    <span class="filter-term">{filterLabel(terms)}</span>
    <span class="filter-count">{total} 件中 {shown} 件</span>
    <!-- 普段は探さない場所。過去のものを思い出したいときだけ、ここから頼む -->
    {#if deepAvailable && !deepShown}
      <button class="filter-deep" onclick={ondeep}>ディープアーカイブも探す</button>
    {/if}
    <button class="filter-clear" onclick={clear}>絞り込みを解除 (Esc)</button>
  </div>
{/if}

<style>
  .topbar {
    --pad-y: 10px;
    --pad-x: 16px;
    display: flex;
    align-items: center;
    gap: 14px;
    padding: var(--pad-y) var(--pad-x);
    background: var(--surface);
    border-bottom: 1px solid var(--line);
    flex: none;
  }
  /* 帯の余白を打ち消して右上の角に寄せる。最大化したとき、画面の角へ
     マウスを投げれば閉じるに当たる */
  .caption {
    display: flex;
    align-self: stretch;
    margin: calc(-1 * var(--pad-y)) calc(-1 * var(--pad-x)) calc(-1 * var(--pad-y)) 0;
  }
  .search-wrap {
    flex: 1;
    max-width: 560px;
    margin: 0 auto;
    position: relative;
  }
  .search {
    width: 100%;
    padding: 8px 64px 8px 14px;
    font-size: 12.5px;
    border: 1px solid var(--line-strong);
    border-radius: 99px;
    background: var(--surface-2);
  }
  .search:focus {
    background: var(--surface);
    outline: 2px solid var(--focus);
    outline-offset: -1px;
  }
  /* 絞り込み中は枠だけ色を付ける。地や太字まで変えると強すぎる */
  .search.filtering {
    border-color: var(--manila);
    color: var(--ink);
  }

  /* 絞り込み中であることと、解除方法を常に見える場所に出す。
     仕事の邪魔をしないよう、薄い地色で細く置く */
  .filter-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: none;
    padding: 2px 16px;
    background: var(--manila-soft);
    border-bottom: 1px solid var(--line);
    color: var(--ink-2);
    font-size: 11.5px;
  }
  .filter-bar svg {
    color: var(--manila-ink);
  }
  .filter-term {
    font-weight: 600;
    color: var(--manila-ink);
  }
  .filter-count {
    color: var(--ink-2);
  }
  .filter-deep {
    border: none;
    background: none;
    color: var(--ink-2);
    font: inherit;
    font-size: 11px;
    text-decoration: underline;
    padding: 1px 4px;
    cursor: pointer;
  }
  .filter-deep:hover {
    color: var(--ink);
  }
  .filter-clear {
    margin-left: auto;
    border: none;
    background: none;
    color: var(--manila-ink);
    border-radius: 99px;
    padding: 1px 8px;
    font-size: 11px;
    cursor: pointer;
  }
  .filter-clear:hover {
    background: var(--surface);
    color: var(--ink);
  }
  .search-tools {
    position: absolute;
    right: 5px;
    top: 50%;
    transform: translateY(-50%);
    display: flex;
    align-items: center;
    gap: 2px;
  }
  /* / の候補の下に添える書き方。押せないので、候補より小さく沈める */
  .sugg-foot {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 14px;
    margin-top: 4px;
    padding: 6px 10px 4px;
    border-top: 1px solid var(--line);
    font-size: 11px;
    color: var(--ink-3);
  }
  .sugg-foot kbd {
    font-family: var(--mono);
    font-size: 10.5px;
    padding: 0 4px;
    border: 1px solid var(--line);
    border-radius: 4px;
    background: var(--surface-2);
    color: var(--ink-2);
  }
  .clear {
    border: none;
    background: none;
    color: var(--ink-3);
    padding: 2px 6px;
    border-radius: 99px;
  }
  .clear:hover {
    color: var(--ink);
  }
  .search-suggest {
    position: absolute;
    top: calc(100% + 4px);
    left: 12px;
    right: 12px;
    z-index: 30;
    list-style: none;
    margin: 0;
    padding: 4px;
    background: var(--surface);
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    box-shadow: var(--shadow-lift);
    max-height: 240px;
    overflow-y: auto;
  }
  .search-suggest button {
    width: 100%;
    text-align: left;
    border: none;
    background: none;
    padding: 6px 10px;
    border-radius: 5px;
    font-size: 12.5px;
  }
  .search-suggest button:hover,
  .search-suggest button.active {
    background: var(--manila-soft);
  }
  .search-suggest button {
    display: flex;
    align-items: baseline;
  }
  /* 打った文字に一致したところ。fzf と同じく、選ぶ手がかりとして色で示す */
  .search-suggest mark {
    background: none;
    color: var(--manila-ink);
    font-weight: 700;
  }
  .sugg-count {
    margin-left: auto;
    font-size: 11px;
    color: var(--ink-3);
  }
  .search-suggest .hash {
    color: var(--manila);
    font-weight: 700;
    margin-right: 1px;
  }
  .top-actions {
    display: flex;
    gap: 8px;
    flex: none;
  }
  .view-seg {
    display: inline-flex;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    overflow: hidden;
    flex: none;
  }
  .view-btn {
    border: none;
    background: var(--surface);
    padding: 6px 13px;
    font-size: 12px;
    color: var(--ink-2);
  }
  .view-btn + .view-btn {
    border-left: 1px solid var(--line-strong);
  }
  .view-btn:hover {
    background: var(--surface-2);
  }
  .view-btn.active {
    background: var(--ink);
    color: var(--on-solid);
  }
  .gear {
    padding: 0;
    width: 34px;
    height: 34px;
    justify-content: center;
    color: var(--ink-2);
  }
  .gear:hover {
    color: var(--ink);
  }
  .gear svg {
    display: block;
  }
  /* 検索欄の中に置く。欄の文字と同じく、普段は控えめにする */
  .funnel {
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    padding: 0;
    border: none;
    border-radius: 99px;
    background: none;
    color: var(--ink-3);
  }
  .funnel:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .funnel:hover {
    color: var(--ink);
    background: var(--surface-2);
  }
  .funnel {
    position: relative;
  }
  .funnel.on {
    color: var(--manila-ink);
  }
  /* 外した件数。目に入る程度で、読みに行けば分かる大きさ */
  /* 欄の枠からはみ出さないよう、漏斗の右肩に小さく重ねる */
  .hidden-count {
    position: absolute;
    top: 0;
    right: -2px;
    min-width: 13px;
    height: 13px;
    padding: 0 3px;
    border-radius: 7px;
    background: var(--manila);
    color: var(--on-solid);
    font-size: 9px;
    font-weight: 700;
    line-height: 13px;
    text-align: center;
  }
  .gear.pinned {
    background: var(--manila-soft);
    border-color: var(--manila);
    color: var(--manila-ink);
  }

  /* 付箋のように細くしたときは、ヘッダーを削って一覧に幅を渡す */
  @media (max-width: 960px) {
    .new {
      width: 34px;
      height: 34px;
      padding: 0;
      justify-content: center;
      font-size: 16px;
    }
    .new-label {
      display: none;
    }
  }
  @media (max-width: 720px) {
    .topbar {
      --pad-y: 8px;
      --pad-x: 10px;
      gap: 8px;
    }
    .view-btn {
      padding: 6px 9px;
    }
  }
  /* さらに狭いときは 2 段にする。上の段は表示の切り替えとウィンドウのボタンで、
     間の空きをつかめば動かせる。検索欄と操作は下の段に並べる */
  @media (max-width: 760px) {
    .topbar {
      display: grid;
      grid-template-columns: auto 1fr auto;
      grid-template-areas:
        'views . caption'
        'search search actions';
      row-gap: 8px;
    }
    .view-seg {
      grid-area: views;
      justify-self: start;
    }
    .caption {
      grid-area: caption;
      margin-bottom: 0;
    }
    .search-wrap {
      grid-area: search;
      max-width: none;
      margin: 0;
    }
    .top-actions {
      grid-area: actions;
    }
  }
</style>
