<script lang="ts">
  import { joinPrefix, newFolderName } from '$lib/format';

  let {
    templates,
    prefixes,
    oncreate,
    onclose,
  }: {
    templates: string[];
    /** 設定で登録した接頭辞。無ければ選ぶ欄を出さない */
    prefixes: string[];
    oncreate: (name: string, useTemplate: boolean) => void;
    onclose: () => void;
  } = $props();

  let name = $state('');
  // 前回の選択は残さない。気づかないまま違う接頭辞で作るのを防ぐ
  let prefix = $state('');
  let useTemplate = $state(true);
  let inputEl: HTMLInputElement | undefined = $state();

  $effect(() => {
    inputEl?.focus();
  });

  // 矢印キーは押すたびに選択が変わる。そこで入力欄へ戻すと次の候補へ進めないので、
  // キーで選んでいる間は留まり、Enter で戻す
  let pickedByKey = false;
  function onPrefixKeydown(e: KeyboardEvent) {
    pickedByKey = true;
    if (e.key !== 'Enter' && e.key !== 'Escape') return;
    e.preventDefault();
    inputEl?.focus();
  }

  const folderName = $derived(newFolderName(prefix, name.trim()));

  function submit() {
    if (!name.trim()) return;
    oncreate(joinPrefix(prefix, name.trim()), useTemplate);
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'Enter') submit();
    if (e.key === 'Escape') onclose();
  }
</script>

<div
  class="overlay"
  onclick={onclose}
  onkeydown={(e) => e.key === 'Escape' && onclose()}
  role="presentation"
>
  <div
    class="modal"
    onclick={(e) => e.stopPropagation()}
    onkeydown={(e) => e.stopPropagation()}
    role="dialog"
    aria-label="新しい作業"
    tabindex="-1"
  >
    <h2>新しい作業</h2>
    <div class="name-row">
      {#if prefixes.length > 0}
        <!-- マウスで選んだら、そのまま作業名を打てるよう入力欄へ戻す -->
        <select
          class="field prefix"
          aria-label="接頭辞"
          bind:value={prefix}
          onpointerdown={() => (pickedByKey = false)}
          onchange={() => !pickedByKey && inputEl?.focus()}
          onkeydown={onPrefixKeydown}
        >
          <option value="">接頭辞なし</option>
          {#each prefixes as p, i (i)}
            <option value={p}>{p}</option>
          {/each}
        </select>
      {/if}
      <input
        class="field big"
        bind:this={inputEl}
        bind:value={name}
        placeholder="作業名（例: 障害調査）"
        onkeydown={onkeydown}
      />
    </div>
    <p class="preview">
      作成されるフォルダ: <span class="mono">{folderName}</span>{#if !name.trim()}<span class="unset">（作業名）</span>{/if}
    </p>
    {#if templates.length > 0}
      <label class="tpl">
        <input type="checkbox" bind:checked={useTemplate} />
        テンプレートを展開（{templates.join(' / ')}）
      </label>
    {/if}
    <div class="buttons">
      <button class="btn" onclick={onclose}>キャンセル</button>
      <button class="btn primary" onclick={submit} disabled={!name.trim()}>作成 (Enter)</button>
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
    /* 低い窓では上の余白を詰め、ボタンまで収める */
    padding-top: clamp(10px, calc(50vh - 150px), 18vh);
    z-index: 40;
  }
  .modal {
    /* 付箋の幅でもはみ出さない */
    width: min(560px, calc(100vw - 20px));
    max-height: calc(100vh - 20px);
    overflow-y: auto;
    background: var(--surface);
    border-radius: 12px;
    box-shadow: var(--shadow-lift);
    padding: 20px 22px 18px;
  }
  h2 {
    margin: 0 0 12px;
    font-size: 15px;
  }
  .name-row {
    display: flex;
    gap: 8px;
  }
  .prefix {
    flex: none;
    width: auto;
    max-width: 40%;
  }
  .big {
    flex: 1;
    min-width: 0;
    font-size: 15px;
    padding: 10px 12px;
  }
  .preview {
    margin: 10px 0 0;
    font-size: 12px;
    color: var(--ink-2);
  }
  .preview .mono {
    color: var(--manila);
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  /* まだ打っていない部分。入力済みの名前と見分けられるよう薄くする */
  .unset {
    color: var(--ink-3);
  }
  .tpl {
    display: flex;
    align-items: center;
    gap: 7px;
    margin-top: 10px;
    font-size: 12px;
    color: var(--ink-2);
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 16px;
  }

  /* 付箋の幅では接頭辞を上に積み、作業名に幅を全部渡す。並べると名前がすぐ見切れる */
  @media (max-width: 519px) {
    .modal {
      padding: 16px;
    }
    .name-row {
      flex-direction: column;
      align-items: flex-start;
    }
    .prefix {
      max-width: 100%;
      font-size: 12px;
      padding: 5px 8px;
    }
    .big {
      flex: none;
      width: 100%;
    }
  }
</style>
