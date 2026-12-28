<script lang="ts">
  import { onMount } from 'svelte';
  import { api } from '$lib/api';
  import type { Locker } from '$lib/types';

  let {
    title,
    path,
    onretry = null,
    onclose,
  }: {
    title: string;
    /** 調べるフォルダ */
    path: string;
    /**
     * 断られた操作をやり直す。成功すれば親がこの画面を閉じ、また断られれば
     * 開き直して一覧を取り直す。事前に調べるだけのときは null
     */
    onretry?: (() => Promise<void>) | null;
    onclose: () => void;
  } = $props();

  let lockers = $state<Locker[] | null>(null);
  let failed = $state(false);
  let retrying = $state(false);
  /** 調べ始めてからこれより早く終われば、読み込み中の表示は出さない。出してすぐ消すとちらつく */
  const LOADING_DELAY_MS = 200;
  let showLoading = $state(false);
  let primary: HTMLButtonElement | undefined = $state();

  async function scan() {
    failed = false;
    const timer = setTimeout(() => (showLoading = true), LOADING_DELAY_MS);
    try {
      lockers = await api.findLockers(path);
    } catch {
      lockers = [];
      failed = true;
    } finally {
      clearTimeout(timer);
      showLoading = false;
    }
  }

  async function retry() {
    if (!onretry || retrying) return;
    retrying = true;
    try {
      await onretry();
    } finally {
      retrying = false;
    }
  }

  onMount(() => {
    scan();
    primary?.focus();
  });

  /** アプリを閉じて戻ってきたら、言われなくても取り直す */
  function onWindowFocus() {
    if (!retrying) scan();
  }

  function onKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onclose();
    }
  }

  const MAX_ITEMS = 3;
  function itemLabel(item: string): string {
    return item === '' ? 'このフォルダ' : item;
  }
</script>

<svelte:window onfocus={onWindowFocus} />

<div class="overlay" role="presentation" onclick={onclose}>
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div
    class="dialog"
    role="dialog"
    aria-modal="true"
    aria-labelledby="lockers-title"
    tabindex="-1"
    onclick={(e) => e.stopPropagation()}
    onkeydown={onKeydown}
  >
    <h2 id="lockers-title">{title}</h2>

    {#if lockers === null}
      <p class="lead" aria-live="polite">{showLoading ? '使っているアプリを調べています…' : ''}</p>
    {:else if lockers.length > 0}
      <p class="lead">
        次のアプリがこのフォルダを使っています。{#if onretry}閉じてから「もう一度試す」を押してください。{/if}
      </p>
      <ul class="list">
        {#each lockers as l (l.pid)}
          <li>
            {#if l.icon}
              <img class="icon" src={l.icon} alt="" width="24" height="24" />
            {:else}
              <span class="icon placeholder" aria-hidden="true"></span>
            {/if}
            <div class="body">
              <div class="app">
                <span class="name">{l.app}</span>
                <span class="pid mono" title="タスクマネージャーで探すときの番号">PID {l.pid}</span>
              </div>
              <div class="items">
                {#each l.items.slice(0, MAX_ITEMS) as item (item)}
                  <span class="item" class:folder={item === ''} title={itemLabel(item)}
                    >{itemLabel(item)}</span
                  >
                {/each}
                {#if l.items.length > MAX_ITEMS}
                  <span class="more" title={l.items.slice(MAX_ITEMS).join('\n')}
                    >ほか{l.items.length - MAX_ITEMS}件</span
                  >
                {/if}
              </div>
            </div>
          </li>
        {/each}
      </ul>
    {:else}
      <div class="empty">
        <p class="lead">
          {#if failed}
            使っているアプリを調べられませんでした。
          {:else if onretry}
            使っているアプリは見つかりませんでした。
          {:else}
            このフォルダを使っているアプリはありません。
          {/if}
        </p>
        {#if onretry}
          <ul class="hints">
            <li>いまアプリを閉じたところなら、「もう一度試す」を押してください</li>
            <li>管理者として動いているアプリと、ほかのユーザーのアプリは調べられません</li>
          </ul>
        {/if}
      </div>
    {/if}

    <div class="buttons">
      <button class="btn" onclick={scan} disabled={lockers === null || retrying}>再確認</button>
      <span class="spacer"></span>
      {#if onretry}
        <button class="btn" onclick={onclose}>閉じる</button>
        <button class="btn primary" bind:this={primary} onclick={retry} disabled={retrying}>
          {retrying ? '試しています…' : 'もう一度試す'}
        </button>
      {:else}
        <button class="btn primary" bind:this={primary} onclick={onclose}>閉じる</button>
      {/if}
    </div>
  </div>
</div>

<style>
  .overlay {
    position: fixed;
    inset: 0;
    background: var(--scrim);
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 14vh;
    z-index: 50;
  }
  .dialog {
    width: min(520px, 92vw);
    max-height: 72vh;
    display: flex;
    flex-direction: column;
    background: var(--surface);
    border-radius: 12px;
    box-shadow: var(--shadow-lift);
    padding: 18px 20px 16px;
    outline: none;
  }
  h2 {
    margin: 0 0 6px;
    font-size: 15px;
    line-height: 1.4;
    word-break: break-all;
  }
  .lead {
    margin: 0 0 12px;
    min-height: 1.5em;
    font-size: 12.5px;
    line-height: 1.6;
    color: var(--ink-2);
  }
  .list {
    list-style: none;
    margin: 0 0 14px;
    padding: 0;
    overflow-y: auto;
    border: 1px solid var(--line);
    border-radius: var(--radius);
  }
  .list li {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 12px;
  }
  .list li + li {
    border-top: 1px solid var(--line);
  }
  .icon {
    flex: none;
    width: 24px;
    height: 24px;
  }
  .icon.placeholder {
    border-radius: 6px;
    background: var(--surface-2);
    border: 1px solid var(--line);
  }
  .body {
    flex: 1;
    min-width: 0;
  }
  .app {
    display: flex;
    align-items: baseline;
    gap: 8px;
  }
  .name {
    font-weight: 600;
    font-size: 13px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .pid {
    margin-left: auto;
    flex: none;
    font-size: 10.5px;
    color: var(--ink-3);
  }
  .items {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-top: 4px;
  }
  .item,
  .more {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 11px;
    padding: 1px 7px;
    border-radius: 4px;
    background: var(--surface-2);
    border: 1px solid var(--line);
    color: var(--ink-2);
  }
  /* フォルダそのものを押さえているもの。名前を変えられない原因として一番気づきにくいので目立たせる */
  .item.folder {
    background: var(--manila-soft);
    border-color: var(--manila-tab);
    color: var(--manila-ink);
  }
  .more {
    background: none;
    color: var(--ink-3);
  }
  .empty {
    margin-bottom: 14px;
  }
  .empty .lead {
    margin-bottom: 6px;
  }
  .hints {
    margin: 0;
    padding-left: 18px;
    font-size: 12px;
    line-height: 1.7;
    color: var(--ink-3);
  }
  .buttons {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .spacer {
    flex: 1;
  }
</style>
