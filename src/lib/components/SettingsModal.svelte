<script lang="ts">
  import { message, open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
  import { onMount } from 'svelte';
  import { accelFromEvent, formatAccel, isModifier } from '$lib/hotkey';
  import type { AppConfig, SettingsTab, Theme } from '$lib/types';
  import { buildSearchQuery, CHAT_SEARCH_EXAMPLE, DEFAULT_MAIL_SEARCH } from '$lib/searchquery';

  let {
    config,
    autostart,
    opentab = 'storage',
    onsave,
    onpreviewtheme,
    onclose,
  }: {
    config: AppConfig;
    autostart: boolean;
    /** 開いたときに出すタブ */
    opentab?: SettingsTab;
    onsave: (config: AppConfig, autostart: boolean) => void;
    /** 選んだ見た目をその場で当てる。保存せず閉じれば呼び出し側が戻す */
    onpreviewtheme: (theme: Theme) => void;
    onclose: () => void;
  } = $props();

  // モーダルは開くたびに再マウントされるため、開いた時点の値で初期化する
  // svelte-ignore state_referenced_locally
  const initial = $state.snapshot(config);
  // svelte-ignore state_referenced_locally
  const initialAutostart = autostart;

  let workRoot = $state(initial.work_root ?? '');
  let archiveRoot = $state(initial.archive_root ?? '');
  let deepRoot = $state(initial.deep_archive_root ?? '');
  let deepMonths = $state(initial.deep_archive_months);
  let exportMd = $state(initial.export_md ?? '');
  let exportOnHold = $state(initial.export_include_on_hold ?? true);
  let acceptLinks = $state(initial.accept_links ?? false);
  let hotkey = $state(initial.hotkey);
  let staleDays = $state(initial.stale_days);
  let summaryFull = $state(initial.summary_full ?? false);
  let mailSearch = $state(initial.mail_search_template ?? DEFAULT_MAIL_SEARCH);
  let chatSearch = $state(initial.chat_search_template ?? '');
  let templatesText = $state(initial.template_files.join('\n'));
  let prefixesText = $state((initial.name_prefixes ?? []).join('\n'));
  let placesText = $state((initial.places ?? []).join('\n'));
  // 「名前 = クエリ」を 1 行 1 つ。欄で直接並べ替え・削除できる
  let filtersText = $state(
    (initial.saved_filters ?? []).map((f) => `${f.name} = ${f.query}`).join('\n')
  );

  /** `名前 = クエリ` の行を読む。= が無い行と、どちらかが空の行は捨てる */
  function parseFilters(text: string) {
    const out: { name: string; query: string }[] = [];
    for (const line of text.split('\n')) {
      const at = line.search(/[=＝]/);
      if (at < 0) continue;
      const name = line.slice(0, at).trim();
      const query = line.slice(at + 1).trim();
      if (name && query) out.push({ name, query });
    }
    return out;
  }
  let theme = $state<Theme>(initial.theme ?? 'auto');
  let auto = $state(initialAutostart);
  // 絞り込みの書き方。普段は畳んでおき、知りたいときだけ開く
  let showSyntax = $state(false);

  async function pick(target: 'work' | 'archive' | 'deep') {
    const dir = await openDialog({ directory: true, title: 'フォルダを選択' });
    if (typeof dir === 'string') {
      if (target === 'work') workRoot = dir;
      else if (target === 'archive') archiveRoot = dir;
      else deepRoot = dir;
    }
  }

  async function pickExport() {
    const file = await saveDialog({
      title: '期限の書き出し先',
      defaultPath: exportMd || 'Fubako の期限.md',
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    });
    if (typeof file === 'string') exportMd = file;
  }

  // 既存の行を保ったまま末尾へ足す。並べ替えと削除は欄で直接できる
  async function addPlace() {
    const dir = await openDialog({ directory: true, title: 'フォルダを選択' });
    if (typeof dir !== 'string') return;
    const lines = placesText.split('\n').filter((l) => l.trim());
    if (lines.includes(dir)) return;
    lines.push(dir);
    placesText = lines.join('\n');
  }

  /** 画面の値から作った設定。保存するものと、変更があるかの比べ合わせの両方に使う */
  function current(): AppConfig {
    return {
      // 隠し設定(display_name等)はUIに出さずそのまま引き継ぐ
      ...initial,
      work_root: workRoot || null,
      archive_root: archiveRoot || null,
      deep_archive_root: deepRoot || null,
      deep_archive_months: Math.max(1, Number(deepMonths) || 6),
      export_md: exportMd.trim() || null,
      export_include_on_hold: exportOnHold,
      accept_links: acceptLinks,
      hotkey: hotkey.trim(),
      stale_days: Math.max(1, Number(staleDays) || 14),
      summary_full: summaryFull,
      mail_search_template: mailSearch.trim() || DEFAULT_MAIL_SEARCH,
      chat_search_template: chatSearch.trim(),
      template_files: templatesText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
      // 末尾の空白は区切りとして使えるように残す
      name_prefixes: [
        ...new Set(
          prefixesText
            .split('\n')
            .map((s) => s.trimStart())
            .filter(Boolean)
        ),
      ],
      places: placesText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
      saved_filters: parseFilters(filtersText),
      theme,
    };
  }

  // 開いた時点の値と比べて、保存していない変更があるかを見る。
  // 保存するときと同じ形に直してから比べるので、空白の違いなど保存しても変わらないものは変更に数えない
  const snapshot = () => JSON.stringify([current(), auto]);
  // svelte-ignore state_referenced_locally
  const baseline = snapshot();
  const dirty = $derived(snapshot() !== baseline);
  const canSave = $derived(!!workRoot && !!archiveRoot);

  // どの設定がどのタブにあるか。見えていないタブに変更が残っていることを、印で知らせるのに使う
  const TABS: { id: SettingsTab; label: string; keys: (keyof AppConfig)[] }[] = [
    {
      id: 'storage',
      label: '保存先',
      keys: ['work_root', 'archive_root', 'deep_archive_root', 'deep_archive_months'],
    },
    { id: 'create', label: '新規作成', keys: ['template_files', 'name_prefixes'] },
    { id: 'view', label: '表示', keys: ['theme', 'stale_days', 'summary_full', 'saved_filters', 'places'] },
    { id: 'startup', label: '起動', keys: ['hotkey'] },
    { id: 'links', label: '連携', keys: ['export_md', 'export_include_on_hold', 'accept_links', 'mail_search_template', 'chat_search_template'] },
  ];
  // svelte-ignore state_referenced_locally
  let tab = $state<SettingsTab>(opentab);
  // svelte-ignore state_referenced_locally
  const before = current();
  const changedTabs = $derived.by(() => {
    const now = current();
    return TABS.filter(
      (t) =>
        t.keys.some((k) => JSON.stringify(now[k]) !== JSON.stringify(before[k])) ||
        (t.id === 'startup' && auto !== initialAutostart)
    ).map((t) => t.id);
  });

  let bodyEl: HTMLDivElement | undefined = $state();
  function showTab(id: SettingsTab) {
    if (id === tab) return;
    tab = id;
    // 記録中のまま隠れると、押したキーがどこにも効かなくなる
    recording = false;
    if (bodyEl) bodyEl.scrollTop = 0;
  }

  function onTabKeydown(e: KeyboardEvent) {
    const at = TABS.findIndex((t) => t.id === tab);
    const last = TABS.length - 1;
    const next = {
      ArrowRight: at === last ? 0 : at + 1,
      ArrowLeft: at === 0 ? last : at - 1,
      Home: 0,
      End: last,
    }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    showTab(TABS[next].id);
    document.getElementById(`settings-tab-${TABS[next].id}`)?.focus();
  }

  function save() {
    if (!canSave) return;
    onsave(current(), auto);
  }

  /**
   * 外側のクリックや Esc で閉じるとき、保存していない変更があれば保存するかを聞く。
   * 聞かないと、うっかり閉じたときに変更が黙って消える。
   * 「キャンセル」ボタンは保存しないと決めて押すものなので聞かない
   */
  const SAVE = '保存';
  const DONT_SAVE = '保存しない';
  let confirming = false;
  async function requestClose() {
    if (!dirty) {
      onclose();
      return;
    }
    if (confirming) return;
    confirming = true;
    try {
      const answer = await message('設定の変更を保存しますか？', {
        title: '設定',
        buttons: { yes: SAVE, no: DONT_SAVE, cancel: 'キャンセル' },
      });
      // ボタンの文字で返る場合と Yes / No で返る場合がある。
      // どちらでもないとき（× で閉じたなど）は、何も失わないよう設定の画面に残る
      if (answer === 'Yes' || answer === SAVE) save();
      else if (answer === 'No' || answer === DONT_SAVE) onclose();
    } finally {
      confirming = false;
    }
  }

  // ホットキーは記法を覚えずに済むよう、実際に押した組み合わせを取り込む
  let recording = $state(false);
  let rejected = $state(false);

  function startRecording() {
    recording = true;
    rejected = false;
  }

  function onHotkeyKeydown(e: KeyboardEvent) {
    if (!recording) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') {
      recording = false;
      return;
    }
    // 修飾キーだけ押している間は待つ
    if (isModifier(e.code)) return;
    const accel = accelFromEvent(e);
    if (!accel) {
      rejected = true;
      return;
    }
    hotkey = accel;
    recording = false;
    rejected = false;
  }

  function clearHotkey() {
    hotkey = '';
    recording = false;
    rejected = false;
  }

  function onkeydown(e: KeyboardEvent) {
    // 記録中のキーはホットキーとして取り込むので、ここでは扱わない
    if (recording) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      requestClose();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      save();
    }
  }

  // 開いたらキー入力を設定の画面が受けるようにする（Esc と Ctrl+S をここで扱うため）
  let modal: HTMLDivElement | undefined = $state();
  onMount(() => modal?.focus());
</script>

<!-- 焦点が設定の画面の外にあるときのキーも受ける。画面の中のキーは下の modal が受けて外へ流さない -->
<svelte:window {onkeydown} />

<div class="overlay" onclick={requestClose} role="presentation">
  <div
    class="modal"
    bind:this={modal}
    onclick={(e) => e.stopPropagation()}
    onkeydown={(e) => {
      onkeydown(e);
      e.stopPropagation();
    }}
    role="dialog"
    aria-modal="true"
    aria-labelledby="settings-title"
    tabindex="-1"
  >
    <h2 id="settings-title">設定</h2>

    <div class="tabs" role="tablist" aria-label="設定の分類">
      {#each TABS as t (t.id)}
        <button
          id="settings-tab-{t.id}"
          class="tab"
          class:active={tab === t.id}
          role="tab"
          aria-selected={tab === t.id}
          aria-controls="settings-panel-{t.id}"
          tabindex={tab === t.id ? 0 : -1}
          onclick={() => showTab(t.id)}
          onkeydown={onTabKeydown}
        >
          {t.label}{#if changedTabs.includes(t.id)}<span
              class="dot"
              role="img"
              aria-label="変更あり"
              title="保存していない変更があります"
            ></span>{/if}
        </button>
      {/each}
    </div>

    <!-- 項目が増えてもボタンが隠れないよう、スクロールするのはこの中だけにする -->
    <div class="body" bind:this={bodyEl}>
      <div
        id="settings-panel-storage"
        role="tabpanel"
        aria-labelledby="settings-tab-storage"
        hidden={tab !== 'storage'}
      >
        <div class="row">
          <span class="label">作業ディレクトリ</span>
          <div class="pick">
            <input class="field mono" bind:value={workRoot} placeholder="C:\work" />
            <button class="btn" onclick={() => pick('work')}>選択…</button>
          </div>
        </div>
        <div class="row">
          <span class="label">アーカイブ先</span>
          <div class="pick">
            <input class="field mono" bind:value={archiveRoot} placeholder="C:\work\archive" />
            <button class="btn" onclick={() => pick('archive')}>選択…</button>
          </div>
        </div>
        <div class="row">
          <span class="label">ディープアーカイブ先（任意）</span>
          <div class="pick">
            <input class="field mono" bind:value={deepRoot} placeholder="C:\work\deep_archive" />
            <button class="btn" onclick={() => pick('deep')}>選択…</button>
          </div>
          <p class="hint">
            古い完了タスクの退避先。ここはスキャン・検索の対象外になります（コールドストレージ）。
            指定すると、完了したタスクを1件ずつ退避できるようになります
          </p>
        </div>
        <div class="row">
          <span class="label">ディープアーカイブへ移す目安</span>
          <div class="pick months">
            <span>完了から</span>
            <input class="field days" type="number" min="1" bind:value={deepMonths} />
            <span>か月で整理対象にする</span>
          </div>
        </div>
      </div>
      <div
        id="settings-panel-create"
        role="tabpanel"
        aria-labelledby="settings-tab-create"
        hidden={tab !== 'create'}
      >
        <div class="row">
          <span class="label">新規作成テンプレート</span>
          <textarea
            class="field mono"
            rows="3"
            bind:value={templatesText}
            placeholder={'メモ.md\n資料/'}
          ></textarea>
          <p class="hint">1行1項目。末尾が / ならフォルダを作成</p>
        </div>
        <div class="row">
          <span class="label">接頭辞</span>
          <textarea
            class="field mono"
            rows="3"
            bind:value={prefixesText}
            placeholder={'障害\n【調査】'}
          ></textarea>
          <p class="hint">
            1行1つ。新規作成で選ぶと、日付の後ろ、作業名の前に入ります。
            文字で終わるものには、区切りの _ を自動で挟みます
          </p>
        </div>
      </div>
      <div
        id="settings-panel-view"
        role="tabpanel"
        aria-labelledby="settings-tab-view"
        hidden={tab !== 'view'}
      >
        <div class="row">
          <span class="label">外観</span>
          <div class="seg" role="radiogroup" aria-label="外観">
            {#each [['auto', '自動'], ['light', 'ライト'], ['dark', 'ダーク']] as [value, label] (value)}
              <button
                class="seg-btn"
                class:active={theme === value}
                onclick={() => {
                  theme = value as Theme;
                  onpreviewtheme(theme);
                }}>{label}</button
              >
            {/each}
          </div>
          <p class="hint">自動は Windows の設定に従います</p>
        </div>
        <div class="row">
          <span class="label">放置とみなす日数</span>
          <input class="field days" type="number" min="1" bind:value={staleDays} />
        </div>
        <div class="row">
          <span class="label">要約の表示</span>
          <div class="seg" role="radiogroup" aria-label="要約の表示">
            <button class="seg-btn" class:active={!summaryFull} onclick={() => (summaryFull = false)}
              >最初の4行まで</button
            >
            <button class="seg-btn" class:active={summaryFull} onclick={() => (summaryFull = true)}
              >すべて</button
            >
          </div>
          <p class="hint">最初の4行までのときは、「続きを読む」でその場に全文を出せます。鉛筆から大きく開いて編集することもできます</p>
        </div>
        <div class="row">
          <span class="label">絞り込み</span>
          <div class="pick">
            <textarea
              class="field mono"
              rows="3"
              bind:value={filtersText}
              placeholder={'調査だけ = #調査 -保留\n今週の発表 = #発表'}
            ></textarea>
          </div>
          <p class="hint">
            1行1つ、「名前 = 検索語」。トップバーの漏斗から選べます
            <button class="syntax-toggle" onclick={() => (showSyntax = !showSyntax)} aria-expanded={showSyntax}>
              書き方{showSyntax ? ' ▲' : ' ▼'}
            </button>
          </p>
          {#if showSyntax}
            <table class="syntax">
              <tbody>
                <tr><td class="mono">#調査</td><td>タグ「調査」が付いたもの</td></tr>
                <tr><td class="mono">ライブラリ</td><td>その語を名前・補足・ファイル名などに含むもの</td></tr>
                <tr><td class="mono">-test</td><td>その語を含むものを除く</td></tr>
                <tr><td class="mono">-保留</td><td>保留中のものを除く</td></tr>
              </tbody>
            </table>
            <p class="hint">
              空白で区切ると全部を満たすものだけが残ります。例: <span class="mono">調査だけ = #調査 -保留</span>
            </p>
          {/if}
        </div>
        <div class="row">
          <span class="label">よく使う場所</span>
          <div class="pick">
            <textarea
              class="field mono"
              rows="3"
              bind:value={placesText}
              placeholder={'C:\\work\\一時置き\n\\\\server\\共有'}
            ></textarea>
            <button class="btn" onclick={addPlace}>追加…</button>
          </div>
          <p class="hint">
            1行1つ。共有フォルダのパスは貼り付けても構いません。
            作業ディレクトリとアーカイブは設定しなくても一覧に出ます
          </p>
        </div>
      </div>
      <div
        id="settings-panel-startup"
        role="tabpanel"
        aria-labelledby="settings-tab-startup"
        hidden={tab !== 'startup'}
      >
        <div class="row">
          <span class="label">呼び出しホットキー</span>
          <div class="hk-row">
            <button
              class="field hk"
              class:recording
              onclick={startRecording}
              onkeydown={onHotkeyKeydown}
            >
              {#if recording}
                <span class="hk-prompt">キーを押してください…</span>
              {:else if hotkey}
                <span class="hk-keys">{formatAccel(hotkey)}</span>
              {:else}
                <span class="hk-prompt">未設定</span>
              {/if}
            </button>
            <button class="btn" onclick={clearHotkey} disabled={!hotkey && !recording}>クリア</button>
          </div>
          <p class="hint">
            {#if recording}
              {#if rejected}
                そのキーは使えません。Ctrl・Alt・Shift のいずれかと文字キーを組み合わせてください
              {:else}
                Esc で取り消し
              {/if}
            {:else}
              枠をクリックしてから使いたいキーを押します。修飾キーとの組み合わせが必要です
            {/if}
          </p>
        </div>
        <label class="auto">
          <input type="checkbox" bind:checked={auto} />
          Windows サインイン時に起動する（トレイに常駐）
        </label>
      </div>
      <div
        id="settings-panel-links"
        role="tabpanel"
        aria-labelledby="settings-tab-links"
        hidden={tab !== 'links'}
      >
        <div class="row">
          <span class="label">期限の書き出し先（任意）</span>
          <div class="pick">
            <input class="field mono" bind:value={exportMd} placeholder="C:\Vault\Fubako の期限.md" />
            <button class="btn" onclick={pickExport}>選択…</button>
          </div>
          <p class="hint">
            期限つきで終わっていない作業を、Obsidian の Tasks プラグインの書き方で1つの md に書き出します。
            Vault の中に置くと、Tasks の一覧や、ノートから期限を拾う道具に Fubako の期限が並びます。書き出しは一方通行で、
            md を直しても Fubako には戻りません。Fubako が書いたファイルだけを上書きするので、
            今あるノートは指定できません
          </p>
          <label class="auto">
            <input type="checkbox" bind:checked={exportOnHold} />
            保留中の作業も書き出す
          </label>
        </div>
        <div class="row">
          <span class="label">ほかのアプリからのリンク</span>
          <label class="auto">
            <input type="checkbox" bind:checked={acceptLinks} />
            fubako:// のリンクを受け付ける
          </label>
          <p class="hint">
            オンにすると、ほかのアプリやノートのリンクから、作業を選んで開いたり、検索欄に言葉を入れたりできます。
            リンクでできるのは表示を変えることだけです。使わないならオフのままにしてください（オフの間はリンクの登録を消し、届いたリンクも受け取りません）
          </p>
        </div>
        <div class="row">
          <span class="label">メールの検索条件</span>
          <div class="pick">
            <input class="field mono" bind:value={mailSearch} placeholder={DEFAULT_MAIL_SEARCH} aria-label="メールの検索条件" />
            <button class="btn" onclick={() => (mailSearch = DEFAULT_MAIL_SEARCH)} disabled={mailSearch === DEFAULT_MAIL_SEARCH}
              >既定に戻す</button
            >
          </div>
          <p class="hint">
            関連するメールの「…」から「検索条件をコピー」したときの形です。メールソフトの検索欄に貼ると、件名・差出人・受信日で絞り込めます。
            既定は Outlook の書き方です。{'{title}'}（件名。頭の RE: や FW: は外す）・{'{from}'}（差出人）・{'{date}'}（2026/12/12）・{'{y}'} {'{m}'} {'{d}'}（年・月・日）を差し込めます。値の無いものは、その語ごと外します
          </p>
          <p class="hint mono">例: {buildSearchQuery(mailSearch || DEFAULT_MAIL_SEARCH, { kind: 'mail', title: 'RE: お見積りのお願い', from: '佐々木', date: '2026-12-12' })}</p>
        </div>
        <div class="row">
          <span class="label">チャットの検索条件（任意）</span>
          <input class="field mono" bind:value={chatSearch} placeholder={`${CHAT_SEARCH_EXAMPLE}（Slack の例）`} aria-label="チャットの検索条件" />
          <p class="hint">
            書いておくと、関連するチャットの「…」に「検索条件をコピー」が出ます。Teams や Slack で書き方が違うので、既定は空です（空のときは件名のコピーだけ）。
            差し込める値はメールと同じです
          </p>
          {#if chatSearch.trim()}
            <p class="hint mono">例: {buildSearchQuery(chatSearch, { kind: 'chat', title: '#調達', from: 'Slack', date: '2026-12-18' })}</p>
          {/if}
        </div>
      </div>
    </div>

    <div class="buttons">
      {#if !canSave}
        <span class="unsaved" role="status">作業ディレクトリとアーカイブ先を指定すると保存できます</span>
      {:else if dirty}
        <span class="unsaved" role="status">保存していない変更があります</span>
      {/if}
      <button class="btn" onclick={onclose}>キャンセル</button>
      <button class="btn primary" onclick={save} disabled={!canSave} title="保存 (Ctrl+S)">保存</button>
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
    padding-top: 8vh;
    z-index: 40;
  }
  .modal {
    width: 520px;
    /* タブを替えても保存ボタンの位置が動かないよう、高さを中身に合わせない */
    height: min(84vh, 620px);
    display: flex;
    flex-direction: column;
    background: var(--surface);
    border-radius: 12px;
    box-shadow: var(--shadow-lift);
    padding: 20px 0 0;
  }
  .modal:focus {
    outline: none;
  }
  .modal > h2 {
    padding: 0 22px;
  }
  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 14px 22px 4px;
  }
  .tabs {
    display: flex;
    gap: 4px;
    padding: 0 22px;
    border-bottom: 1px solid var(--line);
  }
  .tab {
    position: relative;
    margin-bottom: -1px;
    padding: 6px 12px 8px;
    border: none;
    border-bottom: 2px solid transparent;
    background: none;
    color: var(--ink-2);
    font-size: 12.5px;
  }
  .tab:hover {
    color: var(--ink);
  }
  .tab.active {
    border-bottom-color: var(--manila);
    color: var(--ink);
    font-weight: 600;
  }
  .dot {
    position: absolute;
    top: 6px;
    right: 4px;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--manila);
  }
  h2 {
    margin: 0 0 8px;
    font-size: 15px;
  }
  .row {
    margin-bottom: 12px;
  }
  .label {
    display: block;
    font-size: 11.5px;
    color: var(--ink-2);
    margin-bottom: 4px;
  }
  .pick {
    display: flex;
    gap: 6px;
  }
  .pick .field {
    flex: 1;
  }
  /* 複数行の欄に添える選択ボタンは、伸びずに上端へ揃える */
  .pick > .btn {
    align-self: flex-start;
  }
  .days {
    width: 90px;
  }
  .months {
    align-items: center;
    font-size: 12px;
    color: var(--ink-2);
  }
  .seg {
    display: inline-flex;
    border: 1px solid var(--line-strong);
    border-radius: 99px;
    overflow: hidden;
  }
  .seg-btn {
    border: none;
    background: var(--surface);
    color: var(--ink-2);
    padding: 5px 14px;
    font-size: 12px;
  }
  .seg-btn + .seg-btn {
    border-left: 1px solid var(--line);
  }
  .seg-btn.active {
    background: var(--ink);
    color: var(--on-solid);
  }
  .hint {
    margin: 4px 0 0;
    font-size: 11px;
    color: var(--ink-3);
  }
  .syntax-toggle {
    margin-left: 6px;
    padding: 0 4px;
    border: none;
    background: none;
    color: var(--ink-2);
    font: inherit;
    text-decoration: underline;
    cursor: pointer;
  }
  .syntax-toggle:hover {
    color: var(--ink);
  }
  .syntax {
    margin-top: 6px;
    border-collapse: collapse;
    font-size: 11.5px;
    color: var(--ink-2);
  }
  .syntax td {
    padding: 2px 12px 2px 0;
    vertical-align: top;
  }
  .syntax td.mono {
    color: var(--ink);
    white-space: nowrap;
  }
  .hk-row {
    display: flex;
    gap: 8px;
  }
  .hk {
    flex: 1;
    text-align: left;
    cursor: pointer;
  }
  .hk.recording {
    border-color: var(--manila);
    background: var(--manila-soft);
  }
  .hk-keys {
    font-family: var(--mono);
    font-weight: 600;
  }
  .hk-prompt {
    color: var(--ink-3);
  }
  textarea.field {
    resize: vertical;
  }
  .auto {
    display: flex;
    align-items: center;
    gap: 7px;
    font-size: 12.5px;
    margin: 14px 0 4px;
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    align-items: center;
    gap: 8px;
    padding: 12px 22px 16px;
    border-top: 1px solid var(--line);
  }
  .unsaved {
    margin-right: auto;
    font-size: 12px;
    color: var(--manila-ink);
  }
</style>
