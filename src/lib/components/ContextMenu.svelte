<script lang="ts">
  import { onDestroy } from 'svelte';
  import { isAction, type MenuItem } from '$lib/menu';

  let {
    x,
    y,
    items,
    onclose,
  }: {
    x: number;
    y: number;
    items: MenuItem[];
    onclose: () => void;
  } = $props();

  /** 画面の端で見切れないよう、はみ出す分だけ内側へ寄せる */
  const MARGIN = 6;

  let el: HTMLDivElement | undefined = $state();
  let pos = $state({ x: 0, y: 0 });
  /** 大きさを測るまで位置が決まらないので、それまでは描かない */
  let placed = $state(false);
  let highlight = $state(-1);

  const actions = $derived(items.filter(isAction));

  $effect(() => {
    const node = el;
    // 開いたまま別の場所を右クリックすると同じ要素が使い回されるため、
    // x と y を読んで位置を計算し直す
    const [wantX, wantY] = [x, y];
    if (!node) return;
    const box = node.getBoundingClientRect();
    pos = {
      x: Math.max(MARGIN, Math.min(wantX, window.innerWidth - box.width - MARGIN)),
      y: Math.max(MARGIN, Math.min(wantY, window.innerHeight - box.height - MARGIN)),
    };
    placed = true;
    highlight = -1;
    node.focus();
  });

  // キーボードで開いたときは、閉じたら開いたボタンへ戻す。マウスのときに戻すと、
  // 触っていないボタンに青い枠だけが残って見える。
  // メニューへ焦点を移した後では分からなくなるので、作られた時点で覚える
  const opener = document.activeElement;
  const byKeyboard = opener instanceof HTMLElement && opener.matches(':focus-visible');
  onDestroy(() => {
    if (byKeyboard && opener.isConnected) opener.focus({ preventScroll: true });
  });

  function run(item: MenuItem) {
    if (!isAction(item)) return;
    if (!item.checked) onclose();
    item.action();
  }

  function onKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onclose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      highlight = (highlight + 1) % actions.length;
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      highlight = (highlight - 1 + actions.length) % actions.length;
    } else if ((e.key === 'Enter' || e.key === ' ') && highlight >= 0) {
      e.preventDefault();
      run(actions[highlight]);
    }
  }
</script>

<!-- 外側のどこを触っても閉じる。スクロールでも位置がずれるので閉じる -->
<svelte:window onpointerdown={onclose} onwheel={onclose} onresize={onclose} onblur={onclose} />

<div
  bind:this={el}
  class="menu"
  role="menu"
  tabindex="-1"
  class:placed
  style="left: {pos.x}px; top: {pos.y}px"
  onkeydown={onKeydown}
  onpointerdown={(e) => e.stopPropagation()}
  oncontextmenu={(e) => e.preventDefault()}
>
  {#each items as item, i (i)}
    {#if isAction(item)}
      {@const index = actions.indexOf(item)}
      <button
        role={item.checked ? 'menuitemcheckbox' : 'menuitem'}
        aria-checked={item.checked?.()}
        class:danger={item.danger}
        class:active={index === highlight}
        title={item.title}
        onmouseenter={() => (highlight = index)}
        onclick={() => run(item)}
      >
        {#if item.checked}
          <span class="check" class:on={item.checked()} aria-hidden="true">
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
          </span>
        {/if}{item.label}
      </button>
    {:else}
      <hr />
    {/if}
  {/each}
</div>

<style>
  .menu {
    position: fixed;
    z-index: 80;
    min-width: 176px;
    /* 狭い窓でも横にはみ出さない。長い名前は項目の側で詰める */
    max-width: min(320px, calc(100vw - 12px));
    padding: 4px;
    background: var(--surface);
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    box-shadow: var(--shadow-lift);
    /* 位置が決まるまで見せない。visibility で隠すと焦点を受け取れず、Esc が背後の
       画面に届いて、メニューではなくウィンドウがしまわれる */
    opacity: 0;
  }
  .menu.placed {
    opacity: 1;
  }
  .menu:focus {
    outline: none;
  }
  button {
    display: block;
    width: 100%;
    text-align: left;
    border: none;
    background: none;
    padding: 6px 10px;
    border-radius: 5px;
    font-size: 12.5px;
    color: var(--ink);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .check {
    display: inline-grid;
    place-items: center;
    width: 14px;
    height: 14px;
    margin-right: 8px;
    border: 1px solid var(--line-strong);
    border-radius: 3px;
    vertical-align: -2px;
    color: transparent;
  }
  .check.on {
    border-color: var(--ink);
    background: var(--ink);
    color: var(--surface);
  }
  button.active {
    background: var(--manila-soft);
  }
  button.danger {
    color: var(--red);
  }
  button.danger.active {
    background: var(--red);
    color: var(--on-solid);
  }
  hr {
    margin: 4px 6px;
    border: none;
    border-top: 1px solid var(--line);
  }
</style>
