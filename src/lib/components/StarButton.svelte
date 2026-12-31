<script lang="ts">
  import StarIcon from './StarIcon.svelte';

  let {
    on,
    held = false,
    size = 14,
    tabbable = true,
    onclick,
  }: {
    on: boolean;
    /** 保留中。★ は残るが並び順には効かないので、色を落とす */
    held?: boolean;
    size?: number;
    /** カードや行に並べるときは false。1件ごとに Tab の止まる所が増えるため、キーボードでは詳細の ★ を使う */
    tabbable?: boolean;
    onclick: () => void;
  } = $props();
</script>

<!-- カードや行の中に置くので、選択やフォルダを開く操作へは伝えない -->
<button
  type="button"
  class="star"
  class:on
  class:held
  tabindex={tabbable ? 0 : -1}
  aria-pressed={on}
  aria-label="優先"
  title={on ? '優先を外す' : '優先にする'}
  onclick={(e) => {
    e.stopPropagation();
    onclick();
  }}
  ondblclick={(e) => e.stopPropagation()}
>
  <StarIcon filled={on} {size} />
</button>

<style>
  .star {
    display: inline-grid;
    place-items: center;
    flex: none;
    width: 24px;
    height: 24px;
    padding: 0;
    border: none;
    border-radius: 4px;
    background: none;
    color: var(--ink-3);
    line-height: 0;
    /* 付いていない ☆ は、置いた側が --star-idle を 0 にすると隠れる（載せたときだけ 1 に戻す） */
    opacity: var(--star-idle, 1);
  }
  .star:hover {
    color: var(--ink);
    background: var(--surface-2);
  }
  .star.on {
    color: var(--manila-strong);
    opacity: 1;
  }
  .star.on.held {
    color: var(--slate);
  }
  .star:focus-visible {
    opacity: 1;
  }
</style>
