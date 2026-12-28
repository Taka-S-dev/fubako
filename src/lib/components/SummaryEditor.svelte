<script lang="ts">
  import { onMount } from 'svelte';

  let {
    value,
    title,
    onsave,
    onclose,
  }: {
    /** 今の要約。保存すると親が書き、新しい値で返ってくる */
    value: string;
    title: string;
    onsave: (text: string) => void;
    onclose: () => void;
  } = $props();

  // svelte-ignore state_referenced_locally
  let draft = $state(value);
  let area: HTMLTextAreaElement | undefined = $state();
  const dirty = $derived(draft.trim() !== value.trim());

  onMount(() => area?.focus());

  function save() {
    if (dirty) onsave(draft.trim());
  }

  /** 閉じても書いた内容は捨てない。補足の拡大画面と同じく、閉じるときに保存する */
  function close() {
    save();
    onclose();
  }

  // 画面全体の Esc（絞り込み解除やトレイ格納）まで伝えない。この画面を閉じるだけにする
  function onKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      e.stopPropagation();
      save();
    }
  }
</script>

<!-- 要約を広い画面で読み書きするための重ね窓。補足の拡大画面と同じ作法にそろえる -->
<!-- Esc と Ctrl+S をこの重ね窓の中だけで受けるため、ダイアログ自体でキー入力を拾う。
     Svelte はダイアログを操作できない要素とみなすので、この 1 つだけ外す -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="overlay" role="dialog" aria-modal="true" aria-label="要約" tabindex="-1" onkeydown={onKeydown}>
  <div class="editor">
    <header>
      <span class="title">要約 <span class="task">— {title}</span></span>
      <span class="status">{dirty ? '未保存' : '保存済み'}</span>
      <button class="btn primary" onclick={save} disabled={!dirty}>保存 <span class="key">Ctrl+S</span></button>
      <button class="btn" onclick={close}>閉じる <span class="key">Esc</span></button>
    </header>
    <textarea
      bind:this={area}
      bind:value={draft}
      spellcheck="false"
      placeholder="何の作業か、どこまで進んでいるか、大事なファイル"
    ></textarea>
    <p class="hint">
      最初の4行で何の作業か分かるように、大事なことから先に書きます。関連するメール・予定・チャットは要約とは別に持ち、詳細の「関連」に並びます。空にして保存すると要約を消します
    </p>
  </div>
</div>

<style>
  .overlay {
    position: fixed;
    inset: 0;
    background: var(--scrim);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 45;
    outline: none;
  }
  .editor {
    width: min(960px, 92vw);
    height: min(640px, 80vh);
    display: flex;
    flex-direction: column;
    background: var(--surface);
    border-radius: 12px;
    box-shadow: var(--shadow-lift);
    overflow: hidden;
  }
  header {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 14px;
    border-bottom: 1px solid var(--line);
    font-size: 12.5px;
  }
  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 600;
  }
  .task {
    font-weight: 400;
    color: var(--ink-2);
  }
  .status {
    color: var(--ink-3);
    font-size: 11.5px;
  }
  .key {
    margin-left: 4px;
    font-family: var(--mono);
    font-size: 10.5px;
    opacity: 0.7;
  }
  textarea {
    flex: 1;
    width: 100%;
    resize: none;
    border: none;
    outline: none;
    padding: 14px 18px;
    background: var(--surface);
    color: var(--ink);
    font: inherit;
    font-size: 13.5px;
    line-height: 1.7;
  }
  .hint {
    margin: 0;
    padding: 8px 18px 10px;
    border-top: 1px solid var(--line);
    font-size: 11.5px;
    line-height: 1.6;
    color: var(--ink-3);
  }
</style>
