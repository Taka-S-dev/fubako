<script lang="ts">
  // 付箋にする・元に戻すの2つで同じ絵を使い、矢印の向きだけを変えて対だと分かるようにする
  let { back = false }: { back?: boolean } = $props();
</script>

<svg
  width="16"
  height="16"
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="1.8"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
>
  <path d="M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4" />
  <!-- 塗った小さい窓が付箋。右上に出るので、絵でも右上に置く -->
  <rect x="14" y="4" width="7" height="6" rx="1.2" fill="currentColor" />
  <path d="M7 16l5-5" />
  <path d={back ? 'M7 12v4h4' : 'M8 11h4v4'} />
</svg>
