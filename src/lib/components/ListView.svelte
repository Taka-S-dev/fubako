<script lang="ts">
  import type { ListColumn, ListSortKey, ListViewState, Status, Task } from '$lib/types';
  import { HIDEABLE_COLUMNS } from '$lib/lastView';
  import { SEPARATOR, type MenuItem } from '$lib/menu';
  import { daysSince, fmtDate, fmtPrefix, isOverdue, relativeDays } from '$lib/format';
  import { byPriority, isPriority } from '$lib/priority';
  import StarButton from './StarButton.svelte';
  import StarIcon from './StarIcon.svelte';
  import { matchHint, tagsToShow, type SearchTerms } from '$lib/search';
  import type { DeepView } from '$lib/deep';

  let {
    tasks,
    selectedPath,
    markedPaths,
    hints,
    terms,
    state,
    onselect,
    onopen,
    oncontext,
    onmenu,
    onstar,
    deep = null,
  }: {
    tasks: Task[];
    selectedPath: string | null;
    /** 一括操作の対象として選ばれている行 */
    markedPaths: Set<string>;
    /** 検索の一致箇所（一覧に出ていない場所で当たったものだけ） */
    hints: Map<string, string>;
    /** 検索の条件。一致したタグを先に並べて印を付ける */
    terms: SearchTerms;
    /** 表示条件は親が持つ。ビューを切り替えても選び直さずに済む */
    state: ListViewState;
    onselect: (t: Task, e: MouseEvent) => void;
    onopen: (t: Task) => void;
    oncontext: (e: MouseEvent, t: Task) => void;
    onstar: (t: Task) => void;
    /** 見出しの右クリックで出す、表示する列を選ぶメニュー */
    onmenu: (e: MouseEvent, items: MenuItem[]) => void;
    /** ディープアーカイブの検索結果。頼まれたときだけ表の末尾に別の区切りで出す */
    deep?: DeepView | null;
  } = $props();

  type SortKey = ListSortKey;

  const statusLabel: Record<Status, string> = {
    backlog: '未着手',
    doing: '進行中',
    done: '完了',
  };
  const statusOrder: Record<Status, number> = { doing: 0, backlog: 1, done: 2 };

  function setSort(key: SortKey) {
    if (state.sortKey === key) {
      state.sortAsc = !state.sortAsc;
    } else {
      state.sortKey = key;
      state.sortAsc = key === 'name' || key === 'status';
    }
  }

  type Filter = ListViewState['statusFilter'];
  function matchesFilter(t: Task, f: Filter): boolean {
    if (f === 'all') return true;
    // 完了した作業には ★ を見せないので、数にも入れない
    if (f === 'priority') return isPriority(t) && !t.archived;
    return t.status === f;
  }

  const rows = $derived.by(() => {
    const filtered = tasks.filter((t) => matchesFilter(t, state.statusFilter));
    const dir = state.sortAsc ? 1 : -1;
    return [...filtered].sort((a, b) => {
      let cmp = 0;
      switch (state.sortKey) {
        case 'status':
          cmp = statusOrder[a.status] - statusOrder[b.status];
          break;
        case 'name':
          cmp = a.name.localeCompare(b.name, 'ja');
          break;
        case 'date':
          cmp = (a.date_prefix ?? '').localeCompare(b.date_prefix ?? '');
          break;
        case 'progress':
          cmp = (a.progress ?? -1) - (b.progress ?? -1);
          break;
        case 'due':
          cmp = (a.due ?? '9999').localeCompare(b.due ?? '9999');
          break;
        case 'activity':
          cmp = (a.last_activity ?? '').localeCompare(b.last_activity ?? '');
          break;
      }
      // ★ はどの順でも先に出す。向きを逆にしても下へは行かない
      return byPriority(a, b) || cmp * dir || a.folder_name.localeCompare(b.folder_name, 'ja');
    });
  });

  const filterDefs: { value: Filter; label: string }[] = [
    { value: 'all', label: 'すべて' },
    { value: 'backlog', label: '未着手' },
    { value: 'doing', label: '進行中' },
    { value: 'done', label: '完了' },
    { value: 'priority', label: '優先' },
  ];

  /** 列の名前。表示する列を選ぶメニューに出す */
  const columnLabels: Record<ListColumn, string> = {
    status: '状態',
    date: '日付',
    name: '作業名',
    progress: '進捗',
    due: '期限',
    activity: '更新',
    tags: 'タグ',
  };
  const show = (c: ListColumn) => !state.hiddenColumns.includes(c);
  /** 出している列の数（左端の ★ も含む）。全体にまたがる行（空のとき、ディープアーカイブの見出し）の幅に使う */
  const visibleCount = $derived(8 - state.hiddenColumns.length);

  /** 見出しの右クリック。要らない列を隠せば、作業名に幅を回せる */
  function columnMenu(e: MouseEvent) {
    const items: MenuItem[] = HIDEABLE_COLUMNS.map((c) => ({
      label: `${show(c) ? '✓' : '　'} ${columnLabels[c]}`,
      action: () => {
        state.hiddenColumns = show(c)
          ? [...state.hiddenColumns, c]
          : state.hiddenColumns.filter((x) => x !== c);
      },
    }));
    if (state.hiddenColumns.length) {
      items.push(SEPARATOR, { label: 'すべての列を表示', action: () => (state.hiddenColumns = []) });
    }
    onmenu(e, items);
  }

  const headers: { key: SortKey; label: string; cls?: string }[] = [
    { key: 'status', label: '状態' },
    { key: 'date', label: '日付' },
    { key: 'name', label: '作業名' },
    { key: 'progress', label: '進捗' },
    { key: 'due', label: '期限' },
    { key: 'activity', label: '更新' },
  ];
</script>

<div class="list-wrap">
  <div class="filters">
    {#each filterDefs as f (f.value)}
      <button
        class="chip"
        class:active={state.statusFilter === f.value}
        onclick={() => (state.statusFilter = f.value)}
      >
        {#if f.value === 'priority'}<span class="chip-star"><StarIcon size={11} /></span>{/if}
        {f.label}
        <span class="chip-count">
          {tasks.filter((t) => matchesFilter(t, f.value)).length}
        </span>
      </button>
    {/each}
  </div>

  <div class="table-scroll">
    <table>
      <thead>
        <tr oncontextmenu={columnMenu} title="右クリックで表示する列を選ぶ">
          <!-- 見出しは出さない。★ はどの順でも上に来るので、並べる操作が要らない -->
          <td class="star-cell"></td>
          {#each headers.filter((h) => show(h.key as ListColumn)) as h (h.key)}
            <th>
              <button class="th-btn" onclick={() => setSort(h.key)}>
                {h.label}
                {#if state.sortKey === h.key}<span class="arrow">{state.sortAsc ? '▲' : '▼'}</span>{/if}
              </button>
            </th>
          {/each}
          {#if show('tags')}<th class="th-plain">タグ</th>{/if}
        </tr>
      </thead>
      <tbody>
        {#each rows as t (t.path)}
          {@const tagView = tagsToShow(t.tags, terms)}
          <tr
            data-task={t.path}
            class:selected={t.path === selectedPath}
            class:marked={markedPaths.has(t.path)}
            onclick={(e) => onselect(t, e)}
            ondblclick={() => onopen(t)}
            oncontextmenu={(e) => oncontext(e, t)}
          >
            <td class="star-cell">
              {#if !t.archived}<StarButton
                  on={isPriority(t)}
                  held={!!t.on_hold_since}
                  tabbable={false}
                  onclick={() => onstar(t)}
                />{/if}
            </td>
            {#if show('status')}
            <td>
              <span class="st st-{t.status}">
                <span class="st-dot"></span>{statusLabel[t.status]}
              </span>
              {#if t.on_hold_since}<span class="hold-mini" title="保留中。放置の判定はされません"
                  >保留</span
                >{/if}
              {#if t.stale}<span
                  class="stale-mini"
                  title="この日数、フォルダに動きがありません">放置 {daysSince(t.last_activity)}日</span
                >{/if}
            </td>
            {/if}
            {#if show('date')}
            <td>{#if t.date_prefix}<span class="mono dim">{fmtPrefix(t.date_prefix)}</span>{:else}<span class="none">—</span>{/if}</td>
            {/if}
            <td class="name-cell" title={t.path}>
              {t.name}
              {#if hints.get(t.path)}
                <span class="hit">{hints.get(t.path)} に一致</span>
              {/if}
            </td>
            {#if show('progress')}
            <td>
              {#if t.progress !== null && !t.archived}
                <span class="mini-bar-wrap">
                  <span class="mini-bar"><span class="mini-fill" style="width:{t.progress}%"
                    ></span></span>
                  <span class="mono dim">{t.progress}%</span>
                </span>
              {:else}
                <span class="none">—</span>
              {/if}
            </td>
            {/if}
            {#if show('due')}
            <td>
              {#if t.due}
                <span class="mono" class:overdue={!t.archived && isOverdue(t.due)}>
                  {t.due.replaceAll('-', '/').slice(5)}
                </span>
              {:else}
                <span class="none">—</span>
              {/if}
            </td>
            {/if}
            {#if show('activity')}
            <td class="dim">
              {t.archived ? `完了 ${fmtDate(t.completed_at)}` : relativeDays(t.last_activity)}
            </td>
            {/if}
            {#if show('tags')}
            <td class="tags-cell">
              {#each tagView.shown as tg (tg.tag)}<span class="tag" class:hit={tg.hit}>{tg.tag}</span
                >{/each}
              <!-- 並べきれないぶんは数だけ出す。黙って省くと、付いていないように見える -->
              {#if tagView.rest.length}<span class="tag more" title={tagView.rest.join(', ')}
                  >+{tagView.rest.length}</span
                >{/if}
            </td>
            {/if}
          </tr>
        {:else}
          <tr><td colspan={visibleCount} class="empty">該当する作業はありません</td></tr>
        {/each}
      </tbody>
      {#if deep}
        <!-- 並べ替えの対象にはしない。管理の外にあるので、開くか作業へ戻すかだけ -->
        <tbody class="deep">
          <tr class="deep-head">
            <td colspan={visibleCount + (show('tags') ? 0 : 1)}>
              <span class="deep-title">ディープアーカイブ</span>
              <span class="dim">
                {#if deep.loading}探しています…{:else}{deep.tasks.length} 件{#if deep.capped}・上限で打ち切り（語を足して絞ってください）{/if}{/if}
              </span>
              <button class="deep-close" onclick={deep.onclose} aria-label="ディープアーカイブの結果を閉じる">✕</button>
            </td>
          </tr>
          {#if !deep.loading}
            {#each deep.tasks as t (t.path)}
              {@const hint = matchHint(t, deep.terms)}
              <tr
                class="deep-row"
                class:selected={deep.selectedPath === t.path}
                title={t.path}
                onclick={() => deep.onselect(t)}
              >
                <td class="star-cell"></td>
                {#if show('status')}<td class="dim">ディープ</td>{/if}
                {#if show('date')}<td class="mono dim">{fmtPrefix(t.date_prefix) ?? '—'}</td>{/if}
                <td class="name-cell">
                  <span class="name">{t.name}</span>
                  {#if hint}<span class="hint">{hint} に一致</span>{/if}
                </td>
                {#if show('progress') || show('due')}<td colspan={Number(show('progress')) + Number(show('due'))}></td>{/if}
                {#if show('activity')}<td class="dim">完了 {fmtDate(t.completed_at)}</td>{/if}
                <!-- 操作はタグの列に置く。タグの列を隠していても、開く・戻すは要るので出す -->
                <td class="deep-acts">
                  <button onclick={(e) => { e.stopPropagation(); deep.onopen(t); }}>開く</button>
                  <button onclick={(e) => { e.stopPropagation(); deep.onrestore(t); }}>作業に戻す</button>
                </td>
              </tr>
            {:else}
              <tr><td colspan={visibleCount + (show('tags') ? 0 : 1)} class="empty">一致する作業はありません</td></tr>
            {/each}
          {/if}
        </tbody>
      {/if}
    </table>
  </div>
</div>

<style>
  .list-wrap {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    padding: 12px 16px 16px;
    gap: 10px;
  }
  .filters {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    flex: none;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    border: 1px solid var(--line-strong);
    background: var(--surface);
    color: var(--ink-2);
    border-radius: 99px;
    padding: 4px 12px;
    font-size: 12px;
    white-space: nowrap;
  }
  .chip.active {
    background: var(--ink);
    border-color: var(--ink);
    color: var(--on-solid);
  }
  .chip-star {
    line-height: 0;
    color: var(--manila-strong);
  }
  .chip.active .chip-star {
    color: inherit;
  }
  .chip-count {
    font-size: 10.5px;
    opacity: 0.7;
  }

  .table-scroll {
    flex: 1;
    overflow: auto;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: 12px;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
  }
  thead th {
    position: sticky;
    top: 0;
    background: var(--surface-2);
    border-bottom: 1px solid var(--line);
    text-align: left;
    padding: 0;
    z-index: 1;
  }
  thead .star-cell {
    position: sticky;
    top: 0;
    z-index: 1;
    background: var(--surface-2);
    border-bottom: 1px solid var(--line);
  }
  .th-btn {
    width: 100%;
    text-align: left;
    border: none;
    background: none;
    padding: 9px 12px;
    font-size: 12px;
    font-weight: 600;
    color: var(--ink-2);
    white-space: nowrap;
  }
  .th-btn:hover {
    color: var(--ink);
  }
  .th-plain {
    padding: 9px 12px;
    font-size: 12px;
    font-weight: 600;
    color: var(--ink-2);
  }
  .arrow {
    font-size: 9px;
    margin-left: 3px;
  }
  tbody tr {
    border-bottom: 1px solid var(--surface-2);
    cursor: pointer;
  }
  tbody tr {
    --star-idle: 0;
  }
  tbody tr:hover {
    --star-idle: 1;
    background: var(--surface-2);
  }
  /* 選択は色味の無い面と左端の線で示す。マニラの線は一括操作の印に取っておく。
     暗い地ではマニラの薄色が茶色く濁り、選んだ行が汚れて見える。
     面だけではマウスを載せた行と見分けにくいので、線を添える */
  tbody tr.selected,
  tbody tr.selected:hover {
    background: var(--row-selected);
    box-shadow: inset 3px 0 0 var(--ink-2);
  }
  /* 一括操作の対象。行では地の色が選択と同じになってしまうため、左端に帯を出す */
  tbody tr.marked {
    background: var(--manila-soft);
    box-shadow: inset 3px 0 0 var(--manila-strong);
  }
  td {
    padding: 7px 12px;
    white-space: nowrap;
  }
  /* ディープアーカイブの区切り。普段の行より沈めて、触れない行だと分かるようにする */
  tbody.deep tr.deep-head {
    cursor: default;
  }
  tbody.deep tr.deep-row.selected {
    box-shadow: inset 3px 0 0 var(--ink-3);
  }
  .deep-head td {
    padding-top: 12px;
    border-top: 1px dashed var(--line-strong);
    font-size: 11.5px;
  }
  .deep-title {
    margin-right: 8px;
    font-weight: 600;
    color: var(--ink-2);
  }
  .deep-close {
    float: right;
    border: none;
    background: none;
    color: var(--ink-3);
    cursor: pointer;
  }
  .deep-close:hover {
    color: var(--ink);
  }
  .deep-row {
    background: var(--surface-sunk);
    color: var(--ink-2);
  }
  .deep-acts {
    text-align: right;
  }
  .deep-acts button {
    border: none;
    background: none;
    color: var(--ink-2);
    font: inherit;
    font-size: 11.5px;
    padding: 1px 6px;
    border-radius: 4px;
    cursor: pointer;
  }
  .deep-acts button:hover {
    background: var(--surface-2);
    color: var(--ink);
  }
  /* 余った幅は作業名が受け取る。ほかの列は中身の幅に縮み、長い名前だけが省略される */
  /* 作業名には表の幅の4割を回す。全部を回すと、広い画面や列を隠したときに作業名の後ろだけが
     大きく空いて、ほかの列が右の端に追いやられる。余りは列のあいだに均等に配られる。
     狭いときも全角16字ぶんより狭くはせず、収まらなければ表ごと横にスクロールする */
  .name-cell {
    width: 40%;
    max-width: 0;
    min-width: 17em;
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* ★ は行の左端に縦一列でそろえる。表の途中に置くと、ほとんど空の列が間に挟まって見える */
  .star-cell {
    width: 30px;
    padding: 0 0 0 8px;
    line-height: 0;
  }
  .star-cell + td,
  .star-cell + th .th-btn {
    padding-left: 4px;
  }
  /* タグはたくさん付くと列を押し広げる。上限を設け、あふれたぶんは省く（全部は詳細で見られる） */
  .tags-cell {
    max-width: 16em;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* 空の欄。列ごとに字形や太さが変わらないよう、どの列でも同じ線を引く */
  .none {
    color: var(--ink-3);
    font-family: var(--sans);
  }
  /* 絞り込み中だけ現れる。作業名ではないので細く添える */
  .hit {
    margin-left: 6px;
    font-weight: 400;
    font-size: 11px;
    color: var(--ink-3);
  }
  .dim {
    color: var(--ink-3);
    font-size: 12px;
  }
  .st {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 12px;
    color: var(--ink-2);
  }
  .st-dot {
    width: 7px;
    height: 7px;
    border-radius: 2px;
    background: var(--slate);
  }
  .st-doing .st-dot {
    background: var(--manila);
  }
  .st-done .st-dot {
    background: var(--green);
  }
  /* ボードの印と同じく言葉で出す。記号だけでは何の警告か読めない */
  .stale-mini {
    display: inline-block;
    margin-left: 5px;
    padding: 0 5px;
    border-radius: 99px;
    background: var(--orange-soft);
    color: var(--orange);
    font-size: 11px;
  }
  /* 放置と同じ位置に添えるが、意図して止めている状態なので警告色にしない */
  .hold-mini {
    display: inline-block;
    margin-left: 5px;
    padding: 0 5px;
    border-radius: 99px;
    background: var(--slate-soft);
    color: var(--slate);
    font-size: 11px;
    /* 選択行の地と近い色なので、縁で形を残す */
    box-shadow: inset 0 0 0 1px var(--line-strong);
  }
  .mini-bar-wrap {
    display: inline-flex;
    align-items: center;
    gap: 7px;
  }
  .mini-bar {
    display: inline-block;
    width: 72px;
    height: 4px;
    border-radius: 99px;
    background: var(--slate-soft);
    overflow: hidden;
  }
  /* 選択行の地は溝と近い色なので、溝を一段濃くして長さを読めるようにする */
  tr.selected .mini-bar {
    background: var(--line-strong);
  }
  .mini-fill {
    display: block;
    height: 100%;
    border-radius: 99px;
    background: var(--manila);
  }
  .overdue {
    color: var(--red);
    font-weight: 600;
  }
  .tag {
    background: var(--surface-2);
    border: 1px solid var(--line);
    color: var(--ink-2);
    padding: 0 6px;
    border-radius: 4px;
    font-size: 11px;
    margin-right: 4px;
  }
  .tag.more {
    background: none;
    color: var(--ink-3);
  }
  /* 検索に一致したタグ。詳細パネルのタグと同じ色で、何で絞り込まれたかを示す */
  .tag.hit {
    background: var(--manila-soft);
    border-color: var(--manila-tab);
    color: var(--manila-ink);
  }
  .empty {
    text-align: center;
    color: var(--ink-3);
    padding: 32px;
  }
</style>
