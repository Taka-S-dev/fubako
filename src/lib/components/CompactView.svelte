<script lang="ts">
  import { tick } from 'svelte';
  import WindowControls from './WindowControls.svelte';
  import CompactIcon from './CompactIcon.svelte';
  import type { Task, TaskLink } from '$lib/types';
  import { SEPARATOR, type MenuItem } from '$lib/menu';
  import {
    formatNoteFilter,
    NOTE_STATUSES,
    noteFilterLabel,
    noteGroups,
    parseNoteFilter,
    toggleNoteStatus,
    type NoteFilter,
  } from '$lib/noteFilter';
  import CompactBadges from './CompactBadges.svelte';
  import CompactDetails from './CompactDetails.svelte';

  let {
    tasks,
    pinned,
    ontogglepin,
    onexpand,
    onopen,
    oncontext,
    onstep,
    onaddstep,
    oncreate,
    onshowall,
    onopenlink,
    onlinkcontext,
    oncopytext,
    onmenu,
  }: {
    tasks: Task[];
    pinned: boolean;
    ontogglepin: () => void;
    /** 元の大きさに戻す */
    onexpand: () => void;
    /** 行を押したときの動作。作業のフォルダを開く */
    onopen: (t: Task) => void;
    /** 行の右クリック。フォルダのほかに、参照もここから開ける */
    oncontext: (e: MouseEvent, t: Task) => void;
    /** やることに印を付ける・外す。保存できなければ false */
    onstep: (t: Task, index: number, text: string, done: boolean) => Promise<boolean>;
    /** やることを足す。保存できなければ false */
    onaddstep: (t: Task, text: string) => Promise<boolean>;
    /** 新しい作業を作る */
    oncreate: () => void;
    /** 大きい窓に戻して、その作業の詳細を開く */
    onshowall: (t: Task) => void;
    onopenlink: (url: string) => void;
    onlinkcontext: (e: MouseEvent, link: TaskLink) => void;
    oncopytext: (text: string, what: string) => void;
    /** メニューを出す。開き方は親がほかのメニューとそろえる */
    onmenu: (e: MouseEvent, items: MenuItem[], anchor?: HTMLElement) => void;
  } = $props();

  /*
   * 付箋に出すもの。何で絞っているかは左上にいつも出す。
   * この端末の見た目の好みなので、設定ファイルではなく WebView の保存領域に置く
   */
  const FILTER_KEY = 'fubako.noteFilter';
  function loadFilter(): NoteFilter {
    try {
      return parseNoteFilter(localStorage.getItem(FILTER_KEY));
    } catch {
      return parseNoteFilter(null);
    }
  }
  let filter = $state.raw(loadFilter());
  const filterLabel = $derived(noteFilterLabel(filter));
  function setFilter(next: NoteFilter) {
    filter = next;
    openPath = null;
    try {
      localStorage.setItem(FILTER_KEY, formatNoteFilter(next));
    } catch {
      // 保存できなくても今の表示のまま使える
    }
  }
  function filterMenu(e: MouseEvent & { currentTarget: HTMLElement }) {
    onmenu(
      e,
      [
        ...NOTE_STATUSES.map(({ status, label }) => ({
          label,
          checked: () => filter.statuses.includes(status),
          action: () => setFilter(toggleNoteStatus(filter, status)),
        })),
        SEPARATOR,
        {
          label: '優先だけ',
          checked: () => filter.priority,
          action: () => setFilter({ ...filter, priority: !filter.priority }),
        },
      ],
      e.currentTarget
    );
  }

  const groups = $derived(noteGroups(tasks, filter));
  const total = $derived(groups.reduce((sum, g) => sum + g.total, 0));
  /** 状態を1つに絞っているときは、左上に出ているので見出しを重ねない */
  const single = $derived(filter.statuses.length === 1 ? filter.statuses[0] : null);

  /** 中身（要約・やること・参照・関連）を開いている作業 */
  let openPath = $state<string | null>(null);
  /** 中身をキーボードで開いたか。戻ったときの居場所の示し方を変える */
  let byKeyboard = false;
  function openDetails(e: MouseEvent, t: Task) {
    // キーボードで押したときの click は、押した回数が 0 になる
    byKeyboard = e.detail === 0;
    openPath = t.path;
  }
  // 完了や保管で一覧から消えたら、中身も閉じる
  const openTask = $derived(
    groups.flatMap((g) => g.tasks).find((t) => t.path === openPath) ?? null
  );

  /** 吹き出しは次の行に重なるので短くする。作業名は、行で切れているときだけ添える */
  function describe(e: PointerEvent & { currentTarget: HTMLElement }, t: Task) {
    const name = e.currentTarget.querySelector('.name');
    const cut = !!name && name.scrollWidth > name.clientWidth;
    e.currentTarget.title = cut ? `${t.name}\nフォルダを開く` : 'フォルダを開く';
  }

  let list: HTMLDivElement | undefined = $state();

  /** 中身を閉じて一覧に戻る。閉じるものが無ければ false */
  export function closeDetails(): boolean {
    if (!openTask) return false;
    const path = openTask.path;
    openPath = null;
    // 開いた行に戻し、キーボードなら続きから動けるようにする。マウスで開いたときに
    // ボタンへ戻すと、押してもいない青い枠が残って見えるので、行のほうに当てる
    const target = byKeyboard ? `[data-more="${CSS.escape(path)}"]` : `[data-row="${CSS.escape(path)}"]`;
    tick().then(() => list?.querySelector<HTMLElement>(target)?.focus({ preventScroll: true }));
    return true;
  }
</script>

{#snippet rows(items: Task[])}
  <ul>
    {#each items as task (task.path)}
      <li
        class="item"
        class:done={task.status === 'done'}
        class:held={task.on_hold_since}
        tabindex="-1"
        data-row={task.path}
      >
        <!-- 押したらフォルダを開く。中身の確認は右端のボタンから -->
        <button
          class="row"
          onclick={() => onopen(task)}
          oncontextmenu={(e) => oncontext(e, task)}
          title="フォルダを開く"
          onpointerenter={(e) => describe(e, task)}
        >
          <span class="name">{task.name}</span>
          <CompactBadges {task} />
          {#if task.checklist.length}
            <span class="steps">{task.checklist.filter((i) => i.done).length}/{task.checklist.length}</span>
          {/if}
        </button>
        <button
          class="more"
          data-more={task.path}
          aria-label="{task.name}の中身を見る"
          title="要約・やること・参照を見る"
          onclick={(e) => openDetails(e, task)}
          oncontextmenu={(e) => oncontext(e, task)}
        >
          <svg
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M9 6l6 6-6 6" />
          </svg>
        </button>
      </li>
    {/each}
  </ul>
{/snippet}

<div class="compact">
  <!-- OS のタイトルバーの代わりも兼ねる。空いているところをつかめばウィンドウが動く -->
  <header data-tauri-drag-region>
    <!-- 押した瞬間に「外側を触った」として閉じると、続く click でまた開いてしまう -->
    <button
      class="filter"
      onclick={filterMenu}
      onpointerdown={(e) => e.stopPropagation()}
      aria-haspopup="menu"
      title="付箋に出すものを選ぶ"
    >
      {#if single}<span class="dot {single}"></span>{/if}
      <span class="label">{filterLabel}</span>
      {total}
      <svg
        width="11"
        height="11"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2.2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M6 9l6 6 6-6" />
      </svg>
    </button>
    <button class="add" onclick={oncreate} aria-label="新しい作業" title="新しい作業 (Ctrl+N)">
      <svg
        width="15"
        height="15"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        aria-hidden="true"
      >
        <path d="M12 5v14M5 12h14" />
      </svg>
    </button>
    <button
      class="pin"
      class:on={pinned}
      onclick={ontogglepin}
      aria-label={pinned ? '最前面を解除' : '最前面に固定'}
      title={pinned ? '最前面を解除' : '最前面に固定'}
    >
      <svg
        width="14"
        height="14"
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
    <button class="expand" onclick={onexpand} aria-label="元の大きさに戻す" title="元の大きさに戻す">
      <CompactIcon back />
    </button>
    <div class="caption">
      <WindowControls maximizable={false} />
    </div>
  </header>

  {#if groups.length === 0}
    <p class="empty">{!filter.statuses.length
        ? '左上を押して、出すものを選んでください'
        : filterLabel === 'すべて'
          ? '作業はありません'
          : `${filterLabel}の作業はありません`}</p>
  {:else}
    <div class="stage">
      <div class="list" bind:this={list} inert={!!openTask}>
        {#each groups as group (group.status)}
          <section>
            {#if !single}
              <h2><span class="dot {group.status}"></span>{group.label} {group.total}</h2>
            {/if}
            {@render rows(group.tasks)}
            {#if group.total > group.tasks.length}
              <p class="rest">ほか {group.total - group.tasks.length} 件は、元の大きさに戻してリストで見られます</p>
            {/if}
          </section>
        {/each}
      </div>
      {#if openTask}
        <CompactDetails
          task={openTask}
          onback={closeDetails}
          {onopen}
          {onstep}
          {onaddstep}
          {onshowall}
          {onopenlink}
          {onlinkcontext}
          {oncopytext}
        />
      {/if}
    </div>
  {/if}

</div>

<style>
  .compact {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-height: 0;
    padding: 6px 8px 8px;
    gap: 6px;
  }
  header {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: none;
  }
  /* 付箋の余白を打ち消して右上の角に寄せる */
  .caption {
    display: flex;
    align-self: stretch;
    margin: -6px -8px 0 0;
  }
  /* 残りの幅は空けておく。そこをつかんで付箋を動かす */
  .filter {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    margin-right: auto;
    padding: 3px 5px;
    margin-left: -5px;
    border: none;
    border-radius: 5px;
    background: none;
    font: inherit;
    font-size: 11px;
    color: var(--ink-2);
    white-space: nowrap;
    cursor: pointer;
  }
  .filter:hover {
    background: var(--surface-2);
    color: var(--ink);
  }
  .filter svg {
    flex: none;
  }
  .label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .expand {
    display: inline-flex;
    padding: 4px;
    border: 1px solid var(--line-strong);
    border-radius: 6px;
    background: var(--surface);
    color: var(--ink);
  }
  .expand:hover {
    background: var(--surface-2);
  }
  .add {
    display: inline-flex;
    padding: 4px;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--ink);
  }
  .add:hover {
    background: var(--surface-2);
  }
  .pin {
    border: 1px solid transparent;
    background: none;
    color: var(--ink-3);
    border-radius: 6px;
    padding: 3px;
    display: inline-flex;
  }
  .pin.on {
    color: var(--accent);
    border-color: var(--manila-tab);
    background: var(--manila-soft);
  }

  /* 中身はこの枠の右の外から滑り込み、一覧をちょうど覆う */
  .stage {
    position: relative;
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .list {
    overflow-y: auto;
    min-height: 0;
    flex: 1;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  section + section {
    margin-top: 10px;
  }
  h2 {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 0 0 5px;
    font-size: 11px;
    font-weight: 400;
    color: var(--ink-2);
  }
  /* 状態の色。ボードとリストの見出しと同じ四角で、行ごとには繰り返さない */
  .dot {
    flex: none;
    width: 7px;
    height: 7px;
    border-radius: 2px;
    background: var(--slate);
  }
  .dot.doing {
    background: var(--manila);
  }
  .dot.done {
    background: var(--green);
  }
  .rest {
    margin: 6px 0 0;
    font-size: 10.5px;
    color: var(--ink-3);
  }
  li + li {
    margin-top: 3px;
  }
  .item {
    display: flex;
    border: 1px solid var(--line);
    border-radius: 6px;
    background: var(--surface);
    overflow: hidden;
    outline: none;
  }
  .row {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 6px 4px 6px 10px;
    border: none;
    background: none;
    font: inherit;
    font-size: 12px;
    color: inherit;
    text-align: left;
    cursor: pointer;
  }
  /* 載せた行は端まで塗る。右端は別の動きなので、そこに載せたときだけもう一段濃くする */
  .item:hover {
    background: var(--surface-2);
  }
  .more:hover {
    background: color-mix(in srgb, var(--ink) 9%, transparent);
  }
  /* 角を切り落とす枠の中にあるので、フォーカスの線は内側に描く */
  .row:focus-visible,
  .more:focus-visible {
    outline-offset: -2px;
    border-radius: 6px;
  }
  /* 押す場所の幅は、件数の有無によらずどの行でも同じにする */
  .more {
    flex: none;
    display: grid;
    place-items: center;
    width: 32px;
    padding: 0;
    border: none;
    background: none;
    color: var(--ink-2);
    cursor: pointer;
  }
  .more:hover {
    color: var(--ink);
  }
  .steps {
    flex: none;
    color: var(--ink-2);
    font-size: 10.5px;
    font-variant-numeric: tabular-nums;
  }
  .done .row {
    color: var(--ink-2);
  }
  /* 保留は手を止めている印。ボードと同じく沈めて、色の意味を揃える */
  .item.held:not(:hover) {
    background: var(--surface-sunk);
  }
  .held .row {
    color: var(--ink-2);
  }
  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .empty {
    flex: 1;
    margin: 0;
    display: grid;
    place-items: center;
    font-size: 11px;
    color: var(--ink-3);
  }
</style>
