<script lang="ts">
  import { onMount } from 'svelte';
  import { prefersReducedMotion } from 'svelte/motion';
  import { fly } from 'svelte/transition';
  import { remainingSteps } from '$lib/checklist';
  import { fmtDate, isSummaryOutdated } from '$lib/format';
  import { linkKind, linkLabel } from '$lib/links';
  import CompactBadges from './CompactBadges.svelte';
  import type { RelatedItem, Task, TaskLink } from '$lib/types';

  let {
    task,
    onback,
    onopen,
    onstep,
    onaddstep,
    onshowall,
    onopenlink,
    onlinkcontext,
    oncopytext,
  }: {
    task: Task;
    /** 一覧に戻る */
    onback: () => void;
    /** 作業のフォルダを開く */
    onopen: (t: Task) => void;
    /** やることに印を付ける・外す。保存できなければ false */
    onstep: (t: Task, index: number, text: string, done: boolean) => Promise<boolean>;
    /** やることを足す。保存できなければ false */
    onaddstep: (t: Task, text: string) => Promise<boolean>;
    /** 大きい窓に戻して、この作業の詳細を開く */
    onshowall: (t: Task) => void;
    onopenlink: (url: string) => void;
    onlinkcontext: (e: MouseEvent, link: TaskLink) => void;
    /** 文字をコピーして知らせる。what は知らせに出す名前（件名など） */
    oncopytext: (text: string, what: string) => void;
  } = $props();

  const summary = $derived(task.summary.trim());
  const empty = $derived(
    !summary && !task.checklist.length && !task.links.length && !task.related.length
  );

  /** 開いてから印に触れたもの。済んでも、閉じるまでは消さずに残す */
  let touched = $state.raw<ReadonlySet<string>>(new Set());
  const steps = $derived(remainingSteps(task.checklist, touched));

  async function toggle(e: Event & { currentTarget: HTMLInputElement }, index: number, text: string) {
    const box = e.currentTarget;
    const done = box.checked;
    touched = new Set([...touched, text]);
    // 保存できなかったら、押す前の見た目に戻す
    if (!(await onstep(task, index, text, done))) box.checked = !done;
  }

  let newStep = $state('');
  async function addStep(e: KeyboardEvent) {
    const text = newStep.trim();
    // 変換を確定する Enter では足さない
    if (e.key !== 'Enter' || e.isComposing || !text) return;
    newStep = '';
    // 保存できなかったら、打った文字を失わせない。その間に次を打っていれば、それを優先する
    if (!(await onaddstep(task, text)) && !newStep) newStep = text;
  }

  let full = $state(false);
  /** 要約が行数の上限で切れているか。切れているときだけ「続きを読む」を出す */
  let cut = $state(false);
  let summaryEl: HTMLParagraphElement | undefined = $state();
  $effect(() => {
    const el = summaryEl;
    void summary;
    if (!el || full) return;
    const measure = () => (cut = el.scrollHeight > el.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  });

  /** 相手と日付。日付は年まで出す */
  const relatedMeta = (item: RelatedItem) =>
    [item.from, item.date?.replaceAll('-', '/')].filter(Boolean).join('、');

  // 開いたら操作の起点を中へ移す。後ろに隠れた一覧に残すと、キーボードで迷う。
  // 戻るボタンに当てると、開くたびに青い枠が出て目を引くので、面そのものに当てる
  let root: HTMLElement;
  onMount(() => root.focus({ preventScroll: true }));
</script>

<section
  class="details"
  class:backlog={task.status === 'backlog'}
  class:done={task.status === 'done'}
  class:held={task.on_hold_since}
  tabindex="-1"
  bind:this={root}
  aria-label="{task.name}の中身"
  transition:fly={{ x: '100%', opacity: 1, duration: prefersReducedMotion.current ? 0 : 160 }}
>
  <header>
    <button class="tab" onclick={onback} title="一覧に戻る（Esc）">
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2.2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M15 6l-6 6 6 6" />
      </svg>
      <span class="name">{task.name}</span>
    </button>
    <CompactBadges {task} />
  </header>

  <div class="sheet">

    <div class="body">
      {#if empty && task.archived}
        <p class="nothing">要約・やること・参照はありません</p>
      {/if}
      {#if summary}
        <section>
          <!-- 要約は書いた時点の話なので、下のやることと食い違うことがある。いつのものかを添える -->
          <h3>要約 {#if task.summary_at}<span class="aside">{fmtDate(task.summary_at)}</span>{/if}</h3>
          <p class="summary" class:clamped={!full} bind:this={summaryEl}>{summary}</p>
          {#if cut}
            <button class="link" aria-expanded={full} onclick={() => (full = !full)}>
              {full ? '閉じる' : '続きを読む'}
            </button>
          {/if}
          {#if isSummaryOutdated(task)}
            <p class="note outdated">このあとファイルが更新されています</p>
          {/if}
        </section>
      {/if}

      {#if task.checklist.length || !task.archived}
        <section>
          <h3>
            やること
            {#if task.checklist.length}
              <span class="aside">{task.checklist.filter((i) => i.done).length}/{task.checklist.length}</span>
            {/if}
          </h3>
          {#if steps.length}
            <ul>
              {#each steps as { item, index } (index)}
                <li>
                  <label>
                    <input type="checkbox" checked={item.done} onchange={(e) => toggle(e, index, item.text)} />
                    <span>{item.text}</span>
                  </label>
                </li>
              {/each}
            </ul>
          {:else if task.checklist.length}
            <p class="note">すべて済んでいます</p>
          {/if}
          {#if !task.archived}
            <div class="new-step">
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2.2"
                stroke-linecap="round"
                aria-hidden="true"
              >
                <path d="M12 5v14M5 12h14" />
              </svg>
              <input
                type="text"
                bind:value={newStep}
                onkeydown={addStep}
                placeholder="やることを追加（Enter）"
                aria-label="やることを追加"
              />
            </div>
          {/if}
        </section>
      {/if}

      {#if task.links.length}
        <section>
          <h3>参照</h3>
          <ul>
            {#each task.links as link, i (i)}
              <li>
                <button
                  class="item"
                  title="{link.url}&#10;右クリックでコピー"
                  onclick={() => onopenlink(link.url)}
                  oncontextmenu={(e) => onlinkcontext(e, link)}
                >
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    {#if linkKind(link.url) === 'web'}
                      <circle cx="12" cy="12" r="9" />
                      <path d="M3 12h18" />
                      <path d="M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18" />
                    {:else if linkKind(link.url) === 'file'}
                      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" />
                      <path d="M14 3v5h5" />
                    {:else}
                      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
                    {/if}
                  </svg>
                  <span class="open">{linkLabel(link)}</span>
                </button>
              </li>
            {/each}
          </ul>
        </section>
      {/if}

      {#if task.related.length}
        <section>
          <h3>関連</h3>
          <ul>
            {#each task.related as item, i (i)}
              <li>
                <!-- メールや予定はここから開けない。探すときに使う件名を写せるようにする -->
                <button class="item" title="押すと件名をコピー" onclick={() => oncopytext(item.title, '件名')}>
                  <span>{item.title}{#if relatedMeta(item)}<span class="meta">{relatedMeta(item)}</span>{/if}</span>
                  <svg
                    class="copy"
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
                    <rect x="9" y="9" width="12" height="12" rx="2" />
                    <path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" />
                  </svg>
                </button>
              </li>
            {/each}
          </ul>
        </section>
      {/if}
    </div>

    <footer>
      <button class="main" onclick={() => onopen(task)}>フォルダを開く</button>
      <button onclick={() => onshowall(task)} title="元の大きさに戻して、この作業の詳細を開く">詳細をすべて見る</button>
    </footer>
  </div>
</section>

<style>
  /* 開いたフォルダ。見出しのタブと、中の紙の2つでできている */
  .details {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    background: var(--bg);
    color: var(--ink);
    font-size: 12px;
    outline: none;
  }
  .details > header {
    flex: none;
    display: flex;
    align-items: center;
    gap: 5px;
    padding-right: 4px;
  }
  .sheet {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    border: 1px solid var(--line);
    border-top: 2px solid var(--manila-tab);
    border-radius: 0 6px 6px 6px;
    background: var(--surface);
    overflow: hidden;
  }
  button {
    font: inherit;
    color: inherit;
    cursor: pointer;
  }
  .details button:focus-visible {
    outline-offset: -2px;
    border-radius: 6px;
  }
  /* 作業名を書いたタブが、そのまま一覧へ戻るボタンになる */
  .tab {
    flex: 0 1 auto;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 4px;
    margin-right: auto;
    padding: 5px 14px 5px 7px;
    border: none;
    border-radius: 6px 10px 0 0;
    background: var(--manila-tab);
    text-align: left;
  }
  .tab:hover svg {
    transform: translateX(-2px);
  }
  .tab svg {
    flex: none;
    transition: transform 0.12s;
  }
  /* タブの色は状態の色。ボードのカードと同じ */
  .backlog .tab {
    background: var(--slate-soft);
  }
  .backlog .sheet {
    border-top-color: var(--slate-soft);
  }
  .done .tab {
    background: var(--green-soft);
  }
  .done .sheet {
    border-top-color: var(--green-soft);
  }
  /* 一覧の行と同じく、保留は色を抜いて沈める */
  .held .tab {
    background: var(--slate-soft);
    color: var(--ink-2);
  }
  .held .sheet {
    border-top-color: var(--slate-soft);
    background: var(--surface-sunk);
  }
  .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 600;
  }
  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .body > section {
    flex: none;
  }
  h3 {
    margin: 0 0 4px;
    font-size: 11px;
    font-weight: 600;
    color: var(--ink-2);
  }
  .aside {
    margin-left: 3px;
    font-weight: 400;
    color: var(--ink-3);
    font-variant-numeric: tabular-nums;
  }
  .summary {
    margin: 0;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    line-height: 1.55;
  }
  /* 長い要約が、下のやることとリンクを見えないところまで押し下げないようにする */
  .summary.clamped {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 4;
    line-clamp: 4;
    overflow: hidden;
  }
  .note {
    margin: 3px 0 0;
    font-size: 10.5px;
    color: var(--ink-3);
  }
  .note.outdated {
    color: var(--manila-ink);
  }
  .nothing {
    margin: 0;
    line-height: 1.55;
    color: var(--ink-2);
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  label {
    display: flex;
    align-items: flex-start;
    gap: 7px;
    padding: 3px 0;
    line-height: 1.45;
    cursor: pointer;
  }
  input[type='checkbox'] {
    flex: none;
    margin: 2px 0 0;
  }
  /* 枠は打ち始めるまで出さず、上のチェックの列と頭をそろえる */
  .new-step {
    display: flex;
    align-items: center;
    gap: 7px;
    margin-top: 2px;
    color: var(--ink-3);
    border-bottom: 1px solid transparent;
  }
  .new-step:focus-within {
    border-bottom-color: var(--focus);
  }
  .new-step svg {
    flex: none;
  }
  .new-step input {
    flex: 1;
    min-width: 0;
    padding: 4px 0;
    border: none;
    outline: none;
    background: none;
    font: inherit;
    color: var(--ink);
  }
  label span {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  /* 保存の返事を待たず、押した時点で済んだ見た目にする */
  label:has(:checked) span {
    color: var(--ink-3);
    text-decoration: line-through;
  }
  .item {
    width: calc(100% + 12px);
    margin: 0 -6px;
    padding: 4px 6px;
    display: flex;
    align-items: flex-start;
    gap: 7px;
    border: none;
    border-radius: 5px;
    background: none;
    text-align: left;
    line-height: 1.4;
  }
  .item:hover {
    background: var(--surface-2);
  }
  .item svg {
    flex: none;
    margin-top: 1px;
    color: var(--ink-3);
  }
  .item > span {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .item:hover .open {
    text-decoration: underline;
  }
  .meta {
    margin-left: 6px;
    font-size: 10.5px;
    color: var(--ink-3);
  }
  .link {
    padding: 0;
    border: none;
    background: none;
    font-size: 11px;
    color: var(--ink-2);
    text-decoration: underline;
  }
  .link:hover {
    color: var(--ink);
  }
  footer {
    flex: none;
    display: flex;
    justify-content: space-between;
    padding: 4px 6px;
    border-top: 1px solid var(--line);
  }
  footer button {
    padding: 4px 7px;
    border: none;
    border-radius: 5px;
    background: none;
    font-size: 11.5px;
    color: var(--ink-2);
    white-space: nowrap;
  }
  /* 付箋から一番よく行く先。もう一方より先に目に入るようにする */
  footer .main {
    color: var(--ink);
    font-weight: 600;
  }
  footer button:hover {
    background: var(--surface-2);
    color: var(--ink);
  }
</style>
