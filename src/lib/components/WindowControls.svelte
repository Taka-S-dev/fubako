<script lang="ts">
  import { onMount } from 'svelte';
  import { getCurrentWindow } from '@tauri-apps/api/window';

  // OS のタイトルバーを外したので、最小化・最大化・閉じるをここに置く。
  // 形と大きさは Windows 11 のボタンに合わせ、記号も OS の字体で描く。
  // 移動・端への吸着・ダブルクリックでの最大化は、置き場所の帯に
  // data-tauri-drag-region を付けて Windows の移動処理に任せる
  // 付箋では「元の大きさに戻す」と紛らわしいので、最大化は出さない
  let { maximizable = true }: { maximizable?: boolean } = $props();

  const win = getCurrentWindow();
  let maximized = $state(false);
  // ほかのウィンドウを選んでいる間は、OS のタイトルバーと同じく記号を薄くする
  let focused = $state(true);

  onMount(() => {
    const unlisten: (() => void)[] = [];
    const sync = async () => {
      maximized = await win.isMaximized();
    };
    sync();
    win.isFocused().then((f) => (focused = f));
    win.onResized(sync).then((f) => unlisten.push(f));
    win.onFocusChanged(({ payload }) => (focused = payload)).then((f) => unlisten.push(f));
    return () => unlisten.forEach((f) => f());
  });
</script>

<!-- キーボードでは Alt+F4 や Win+↑↓ を使う。OS のボタンと同じく Tab では止めない -->
<div class="window-controls" class:inactive={!focused}>
  <button tabindex="-1" aria-label="最小化" title="最小化" onclick={() => win.minimize()}>
    &#xE921;
  </button>
  {#if maximizable}
    <button
      tabindex="-1"
      aria-label={maximized ? '元に戻す' : '最大化'}
      title={maximized ? '元に戻す (縮小)' : '最大化'}
      onclick={() => win.toggleMaximize()}
    >
      {maximized ? '\uE923' : '\uE922'}
    </button>
  {/if}
  <!-- 閉じてもトレイに残る。動きはこれまでの OS のボタンと同じ -->
  <button class="close" tabindex="-1" aria-label="閉じる" title="閉じる" onclick={() => win.close()}>
    &#xE8BB;
  </button>
</div>

<style>
  .window-controls {
    display: flex;
    align-self: stretch;
    flex: none;
    /* ダイアログを開いていても、ウィンドウは閉じたり畳んだりできるようにする */
    position: relative;
    z-index: 75;
  }
  button {
    width: 46px;
    border: none;
    border-radius: 0;
    padding: 0;
    background: transparent;
    color: var(--ink);
    font-family: 'Segoe Fluent Icons', 'Segoe MDL2 Assets';
    font-size: 10px;
    line-height: 1;
    cursor: default;
  }
  .inactive button {
    color: var(--ink-3);
  }
  button:hover {
    color: var(--ink);
    background: color-mix(in srgb, var(--ink) 9%, transparent);
  }
  button:active {
    background: color-mix(in srgb, var(--ink) 6%, transparent);
  }
  /* 閉じるだけは、Windows と同じ赤で知らせる */
  .close:hover {
    background: #c42b1c;
    color: #fff;
  }
  .close:active {
    background: #c84031;
    color: #fff;
  }
</style>
