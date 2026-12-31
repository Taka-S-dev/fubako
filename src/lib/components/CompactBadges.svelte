<script lang="ts">
  import type { Task } from '$lib/types';
  import { daysSince, isOverdue } from '$lib/format';
  import { isPriority } from '$lib/priority';
  import StarIcon from './StarIcon.svelte';

  // 付箋の一覧の行と、開いた中身の見出しで同じ印を出す
  let { task }: { task: Task } = $props();
</script>

<!-- 終わった作業に、急ぎの印や期限切れの赤は要らない -->
{#if isPriority(task) && !task.archived}
  <span class="star" class:held={task.on_hold_since} role="img" aria-label="優先" title="優先"
    ><StarIcon size={11} /></span
  >
{/if}
{#if task.on_hold_since}
  <span class="badge hold">保留</span>
{:else if task.stale}
  <span class="badge stale" title="この日数、フォルダに動きがありません">
    放置{daysSince(task.last_activity)}日
  </span>
{/if}
{#if task.due && !task.archived}
  <span class="badge due" class:overdue={isOverdue(task.due)} title="期限 {task.due.replaceAll('-', '/')}">
    {task.due.slice(5).replace('-', '/')}
  </span>
{/if}

<style>
  .star {
    flex: none;
    line-height: 0;
    color: var(--manila-strong);
  }
  .star.held {
    color: var(--slate);
  }
  .badge {
    flex: none;
    font-size: 10px;
    padding: 1px 5px;
    border-radius: 99px;
    white-space: nowrap;
  }
  .hold {
    background: var(--slate-soft);
    color: var(--slate);
  }
  /* 赤は期限切れに取っておく。放置は止まっているだけなので一段弱い色にする */
  .stale {
    background: var(--orange-soft);
    color: var(--orange);
  }
  .due {
    background: var(--slate-soft);
    color: var(--ink-2);
  }
  .due.overdue {
    background: var(--red);
    color: var(--on-solid);
  }
</style>
