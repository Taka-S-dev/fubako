<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { listen } from '@tauri-apps/api/event';
  import { getCurrentWebview } from '@tauri-apps/api/webview';
  import { getCurrentWindow } from '@tauri-apps/api/window';
  import { ask, open as openDialog } from '@tauri-apps/plugin-dialog';
  import { api, isConflict, isInUse, saveErrorText } from '$lib/api';
  import { CardDrag } from '$lib/dnd.svelte';
  import { collectTags, dateOptionsFor, nameOptionsFor, filterTasks, hasTerms, matchHint, parseTerms } from '$lib/search';
  import { SEPARATOR, wantsNativeMenu, type MenuItem, type OpenMenu } from '$lib/menu';
  import { linkLabel } from '$lib/links';
  import { isPriority, PRIORITY_HIGH } from '$lib/priority';
  import { withStepDone } from '$lib/checklist';
  import { parseLastView } from '$lib/lastView';
  import type { AppConfig, CalendarViewState, ChecklistItem, DeepArchiveListing, FolderEntry, FolderListing, ListViewState, MetaPatch, SavedFilter, SettingsTab, Status, Task, TaskLink, Theme, ViewName } from '$lib/types';
  import BoardView from '$lib/components/BoardView.svelte';
  import BulkBar from '$lib/components/BulkBar.svelte';
  import DeepDetail from '$lib/components/DeepDetail.svelte';
  import type { DeepView } from '$lib/deep';
  import DetailPanel from '$lib/components/DetailPanel.svelte';
  import ListView from '$lib/components/ListView.svelte';
  import CalendarView from '$lib/components/CalendarView.svelte';
  import Dashboard from '$lib/components/Dashboard.svelte';
  import ContextMenu from '$lib/components/ContextMenu.svelte';
  import CreateModal from '$lib/components/CreateModal.svelte';
  import LockersDialog from '$lib/components/LockersDialog.svelte';
  import Onboarding from '$lib/components/Onboarding.svelte';
  import SettingsModal from '$lib/components/SettingsModal.svelte';
  import TopBar from '$lib/components/TopBar.svelte';
  import CompactView from '$lib/components/CompactView.svelte';

  let config = $state<AppConfig | null>(null);
  let tasks = $state<Task[]>([]);

  // 前回の表示で始める。詳細の幅と同じく端末ごとの好みなので、WebView の保存領域に置く
  const VIEW_KEY = 'fubako.lastView';
  function loadLastView() {
    try {
      return parseLastView(localStorage.getItem(VIEW_KEY));
    } catch {
      return parseLastView(null);
    }
  }
  const lastView = loadLastView();
  let view = $state<ViewName>(lastView.view);

  // ビューは切り替えのたびに作り直されるため、表示条件はここで保持する
  const listState = $state<ListViewState>({
    statusFilter: 'all',
    sortKey: lastView.sortKey,
    sortAsc: lastView.sortAsc,
    hiddenColumns: lastView.hiddenColumns,
  });
  $effect(() => {
    const { sortKey, sortAsc, hiddenColumns } = listState;
    const json = JSON.stringify({ view, sortKey, sortAsc, hiddenColumns });
    try {
      localStorage.setItem(VIEW_KEY, json);
    } catch {
      // 保存できなくても、次の起動が既定の表示になるだけ
    }
  });
  const calState = $state<CalendarViewState>({
    year: new Date().getFullYear(),
    month: new Date().getMonth(),
    showStart: true,
    showDue: true,
    showDone: true,
  });
  let loaded = $state(false);
  let query = $state('');
  let selectedPath = $state<string | null>(null);
  /** 一括操作の対象。詳細パネルの選択とは別に持つので、片方を触っても他方は消えない */
  let markedPaths = $state<string[]>([]);
  /** Shift での範囲選択の起点 */
  let markAnchor: string | null = null;
  const emptyListing: FolderListing = { entries: [], deeper_omitted: false, count_capped: false };
  let listing = $state<FolderListing>(emptyListing);
  let showCreate = $state(false);
  let showSettings = $state(false);
  let settingsTab = $state<SettingsTab>('storage');
  function openSettings(tab: SettingsTab = 'storage') {
    settingsTab = tab;
    showSettings = true;
  }
  let autostart = $state(false);
  /** undo があれば「元に戻す」を添える。戻せなかったら false を返す */
  type Toast = { id: number; msg: string; kind: 'info' | 'error'; undo?: () => boolean };
  let toasts = $state<Toast[]>([]);
  let topBar: ReturnType<typeof TopBar> | undefined = $state();

  const drag = new CardDrag(dropOn);
  let menu = $state<OpenMenu | null>(null);

  // オンボーディング用
  let obWork = $state('');
  let obArchive = $state('');

  let toastSeq = 0;
  /** 同時に残しておくエラーの数。古いものから消す */
  const MAX_ERRORS = 3;
  function toast(msg: string, kind: 'info' | 'error' = 'info') {
    const id = ++toastSeq;
    toasts.push({ id, msg, kind });
    // エラーは押すまで残す。長い文は4秒では読み切れず、読む前に消えると何が起きたか分からない
    if (kind === 'error') {
      const errors = toasts.filter((t) => t.kind === 'error');
      if (errors.length > MAX_ERRORS) {
        const drop = new Set(errors.slice(0, errors.length - MAX_ERRORS).map((t) => t.id));
        toasts = toasts.filter((t) => !drop.has(t.id));
      }
      return;
    }
    setTimeout(() => dismissToast(id), 4000);
  }
  function dismissToast(id: number) {
    toasts = toasts.filter((t) => t.id !== id);
  }

  /** 消したことを知らせ、しばらく「元に戻す」を出す。読んで押すまでの間を見て、ふつうより長く残す */
  function toastUndo(msg: string, undo: () => boolean) {
    const id = ++toastSeq;
    toasts.push({ id, msg, kind: 'info', undo });
    setTimeout(() => dismissToast(id), 8000);
  }
  function runUndo(t: Toast) {
    dismissToast(t.id);
    if (!t.undo?.()) toast('元に戻せませんでした。別の作業を開いたあとは戻せません', 'error');
  }
  // 別の作業を開いたら、前の作業の「元に戻す」は片付ける。押しても戻せないため
  $effect(() => {
    void selectedPath;
    untrack(() => {
      if (toasts.some((t) => t.undo)) toasts = toasts.filter((t) => !t.undo);
    });
  });

  // 地の明暗は設定が「自動」なら OS に従う。app.html が先に OS の値を
  // 置いているので、ここは設定を読んだあとの上書きと、自動のときの追従を担う
  const prefersDark =
    typeof window === 'undefined' ? null : window.matchMedia('(prefers-color-scheme: dark)');
  let osDark = $state(prefersDark?.matches ?? false);
  // 設定画面で選んでいる最中の試着。保存すれば config が追いつき、
  // やめれば捨てられる。地の書き換えはこの一箇所だけが行う
  let themePreview = $state<Theme | null>(null);

  $effect(() => {
    const theme: Theme = themePreview ?? config?.theme ?? 'auto';
    const dark = theme === 'auto' ? osDark : theme === 'dark';
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  });

  const configured = $derived(!!config?.work_root && !!config?.archive_root);

  /**
   * これより狭いと、ボードは3列が収まらず横スクロールになる。
   * その幅まで縮めるのは脇に置いて使うときなので、置き場所に合わせた
   * 表示へ切り替える。設定ではなく幅で決めるのは、細くする操作そのものが
   * 意思表示になっているため
   */
  const COMPACT_WIDTH = 520;
  let windowWidth = $state(typeof window === 'undefined' ? 1180 : window.innerWidth);
  const compact = $derived(loaded && configured && windowWidth < COMPACT_WIDTH);
  const selected = $derived(tasks.find((t) => t.path === selectedPath) ?? null);
  const markedSet = $derived(new Set(markedPaths));

  const allTags = $derived(collectTags(tasks));
  const terms = $derived(parseTerms(query));
  /**
   * 漏斗で選んだ絞り込み。検索欄とは別の層で、セッション中だけ効く。
   * 保存しないので、次の起動では必ず全件に戻る（保留を忘れさせないため）
   */
  let activeFilter = $state<SavedFilter | null>(null);
  const activeTerms = $derived(activeFilter ? parseTerms(activeFilter.query) : null);
  // 日付と作業名の候補は、漏斗と検索欄のほかの条件で絞った後の作業から出す
  const candidateBase = $derived(activeTerms ? filterTasks(tasks, activeTerms) : tasks);
  const allDates = $derived(dateOptionsFor(candidateBase, query));
  const allNames = $derived(nameOptionsFor(candidateBase, query));
  /** 漏斗の絞り込みを先に掛け、その上に検索欄の語を重ねる */
  const filtered = $derived(
    filterTasks(activeTerms ? filterTasks(tasks, activeTerms) : tasks, terms)
  );
  /**
   * ディープアーカイブの検索。頼まれたときだけ読み、開いている間は使い回す。
   * 検索欄を空にすると閉じ、次に探すときは読み直す
   */
  let deepOpen = $state(false);
  let deepLoading = $state(false);
  let deepList = $state<DeepArchiveListing | null>(null);
  /** 右のペインに出しているディープアーカイブの作業。普段の選択とは同時に持たない */
  let deepSelectedPath = $state<string | null>(null);

  /*
   * 右のペインの幅。左端の仕切りをドラッグして変え、次回も同じ幅で開く。
   * この端末の見た目の好みなので、設定ファイルではなく WebView の保存領域に置く
   */
  const PANEL_DEFAULT = 340;
  const PANEL_MIN = 300;
  /** ボード側に残す幅。ペインを広げすぎて一覧が潰れないように */
  const BOARD_MIN = 360;
  const PANEL_KEY = 'fubako.panelWidth';
  function loadPanelWidth(): number {
    try {
      const n = Number(localStorage.getItem(PANEL_KEY));
      return n >= PANEL_MIN ? n : PANEL_DEFAULT;
    } catch {
      return PANEL_DEFAULT;
    }
  }
  let panelWidth = $state(loadPanelWidth());
  let mainEl: HTMLDivElement | undefined = $state();
  function clampPanel(w: number): number {
    const max = Math.max(PANEL_MIN, (mainEl?.clientWidth ?? 1200) - BOARD_MIN);
    return Math.round(Math.min(max, Math.max(PANEL_MIN, w)));
  }
  function savePanelWidth() {
    try {
      localStorage.setItem(PANEL_KEY, String(panelWidth));
    } catch {
      // 保存できなくても今の幅のまま使える
    }
  }
  function startPanelResize(e: PointerEvent) {
    if (!mainEl) return;
    e.preventDefault();
    const handle = e.currentTarget as HTMLElement;
    handle.setPointerCapture(e.pointerId);
    const right = mainEl.getBoundingClientRect().right;
    const move = (ev: PointerEvent) => (panelWidth = clampPanel(right - ev.clientX));
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      savePanelWidth();
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
  }
  /** キーボードでも幅を変えられるように。左で広く、右で狭く */
  function panelResizeKey(e: KeyboardEvent) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    e.stopPropagation();
    panelWidth = clampPanel(panelWidth + (e.key === 'ArrowLeft' ? 20 : -20));
    savePanelWidth();
  }
  /** ボードとリストへ渡す形。検索語が無いとき・ほかのビューでは出さない */
  const deep = $derived<DeepView | null>(
    deepOpen && hasTerms(terms) && (view === 'board' || view === 'list')
      ? {
          tasks: deepList ? filterTasks(deepList.tasks, terms) : [],
          loading: deepLoading,
          capped: deepList?.capped ?? false,
          terms,
          selectedPath: deepSelectedPath,
          onselect: (t: Task) => {
            deepSelectedPath = t.path;
            selectedPath = null;
          },
          onopen: openDeep,
          onrestore: restoreDeep,
          onclose: () => (deepOpen = false),
        }
      : null
  );
  $effect(() => {
    if (!hasTerms(terms)) deepOpen = false;
  });

  /** 結果を閉じたり別のビューへ移ったりすれば、ペインも一緒に消える */
  const deepSelected = $derived(
    deep ? (deepList?.tasks.find((t) => t.path === deepSelectedPath) ?? null) : null
  );

  /** 漏斗で外れている件数。バッジの説明に使う */
  const filterHidden = $derived(activeTerms ? tasks.length - filterTasks(tasks, activeTerms).length : 0);
  // 一括操作は見えているものにだけ効く。絞り込みで外れたものを
  // 黙って動かすと、選んだ覚えのない変化になる
  const markedTasks = $derived(filtered.filter((t) => markedSet.has(t.path)));
  // カードに出ていない場所で当たったものだけ、一致箇所を持つ
  const hints = $derived.by(() => {
    const map = new Map<string, string>();
    for (const t of filtered) {
      const hint = matchHint(t, terms);
      if (hint) map.set(t.path, hint);
    }
    return map;
  });

  let detail: ReturnType<typeof DetailPanel> | undefined = $state();
  let compactView: ReturnType<typeof CompactView> | undefined = $state();

  /**
   * 詳細パネルの書きかけを保存し終えてから、フォルダを動かす。
   * 動かしたあとでは、元の場所へ保存できない
   */
  async function draftsSaved(): Promise<boolean> {
    if (!detail || (await detail.flush())) return true;
    toast('書きかけの変更が保存できていないため、中止しました。詳細パネルを確かめてください', 'error');
    return false;
  }

  /**
   * 使っているアプリの一覧。移動や名前の変更が「使用中」で断られたときに開き、
   * 右クリックから調べるときにも使う。seq は、やり直しがまた断られたときに
   * 開き直して一覧を取り直すための印
   */
  let lockView = $state<{
    title: string;
    path: string;
    retry: (() => Promise<void>) | null;
    seq: number;
  } | null>(null);
  let lockSeq = 0;
  function showLockers(task: Task, title: string, retry: (() => Promise<void>) | null) {
    lockView = { title, path: task.path, retry, seq: ++lockSeq };
  }
  /** 移動や名前の変更の失敗を伝える。開いているアプリのせいなら、その一覧を出す */
  function failMove(e: unknown, task: Task, title: string, retry: () => Promise<void>) {
    if (isInUse(e)) showLockers(task, title, retry);
    else toast(String(e), 'error');
  }
  /** 断られた操作がやり直しで通ったら、一覧を閉じる */
  function moveSucceeded() {
    if (lockView?.retry) lockView = null;
  }

  /** 最後に頼んだ読み直し。重なったときは、古い一覧で新しい一覧を戻さないようこれだけを使う */
  let latestRefresh: Promise<void> | undefined;
  let refreshSeq = 0;
  function refresh(): Promise<void> {
    latestRefresh = loadTasks(++refreshSeq);
    return latestRefresh;
  }

  async function loadTasks(seq: number): Promise<void> {
    try {
      const next = await api.listTasks();
      if (seq !== refreshSeq) return latestRefresh;
      tasks = next;
      if (selectedPath && !tasks.some((t) => t.path === selectedPath)) {
        selectedPath = null;
      }
      // 移動や削除で消えたものを選んだままにしない
      const alive = new Set(tasks.map((t) => t.path));
      if (markedPaths.some((p) => !alive.has(p))) {
        markedPaths = markedPaths.filter((p) => alive.has(p));
      }
    } catch (e) {
      toast(String(e), 'error');
    }
  }

  async function loadAll() {
    try {
      config = await api.getConfig();
      autostart = await api.getAutostart().catch(() => false);
      await refresh();
      // 起動時に伝えられなかった不具合は、画面が出たこの時点で知らせる
      const warning = await api.takeStartupWarning().catch(() => null);
      if (warning) toast(warning, 'error');
    } catch (e) {
      toast(String(e), 'error');
    } finally {
      loaded = true;
    }
    // リンクで起動されたときは、読み込みが済んでから受け取る
    await takeLink();
  }

  /**
   * fubako:// のリンクで頼まれた表示の変更を受け取る。形は Rust 側で確かめ済みで、
   * ここでできるのは作業を選ぶことと、検索欄に言葉を入れることだけ
   */
  async function takeLink() {
    const pending = await api.takePendingLink().catch(() => null);
    if (!pending) return;
    if (pending.result === 'rejected') {
      toast(`受け付けないリンクです（${pending.reason}）`, 'error');
      return;
    }
    const command = pending.command;
    if (command.kind === 'search') {
      query = command.q;
      return;
    }
    await refresh();
    const task = tasks.find((t) => t.id === command.id);
    if (task) {
      selectedPath = task.path;
    } else {
      toast('リンクの作業が見つかりません。ディープアーカイブにある作業は、検索から探してください', 'error');
    }
  }

  // 選択タスクの中身プレビューを読み込む
  $effect(() => {
    const path = selected?.path ?? deepSelected?.path;
    if (!path) {
      listing = emptyListing;
      return;
    }
    api
      .listFolder(path)
      .then((result) => {
        if ((selected?.path ?? deepSelected?.path) === path) listing = result;
      })
      .catch(() => (listing = emptyListing));
  });
  /** 入力欄と選択テキストの上では OS 標準を残し、それ以外の既定メニューは出さない */
  function onContextMenu(e: MouseEvent) {
    if (wantsNativeMenu(e.target)) return;
    e.preventDefault();
  }

  function openMenu(e: MouseEvent, items: MenuItem[], anchor?: HTMLElement) {
    e.preventDefault();
    e.stopPropagation();
    if (anchor) {
      if (menu?.anchor === anchor) {
        menu = null;
        return;
      }
      const box = anchor.getBoundingClientRect();
      menu = { x: box.left, y: box.bottom + 2, items, anchor };
      return;
    }
    menu = { x: e.clientX, y: e.clientY, items };
  }

  function togglePriority(task: Task) {
    handleSaveMeta(task, { priority: isPriority(task) ? null : PRIORITY_HIGH });
  }

  function priorityItem(task: Task): MenuItem {
    return {
      label: isPriority(task) ? '優先を外す' : '優先にする',
      action: () => togglePriority(task),
    };
  }

  function taskMenu(e: MouseEvent, task: Task) {
    selectedPath = task.path;
    const items: MenuItem[] = [
      { label: 'エクスプローラーで開く', action: () => handleOpen(task) },
      { label: 'パスをコピー', action: () => handleCopyPath(task) },
      // 名前を変えられないときに、先に原因を確かめる入口
      {
        label: '使っているアプリを調べる',
        action: () => showLockers(task, `「${task.name}」を使っているアプリ`, null),
      },
      SEPARATOR,
    ];
    if (task.archived) {
      items.push({ label: '作業に戻す', action: () => handleReopen(task) });
      if (config?.deep_archive_root) {
        items.push({
          label: 'ディープアーカイブへ',
          action: () => handleDeepArchiveOne(task),
          danger: true,
        });
      }
    } else {
      items.push(priorityItem(task), {
        label: '完了してアーカイブ',
        action: () => handleComplete(task),
      });
    }
    openMenu(e, items);
  }

  function entryMenu(e: MouseEvent, task: Task, entry: FolderEntry) {
    const full = `${task.path}\\${entry.rel}`;
    // サブフォルダの中のものは、その親フォルダを開く
    const parent = entry.rel.includes('\\')
      ? `${task.path}\\${entry.rel.slice(0, entry.rel.lastIndexOf('\\'))}`
      : task.path;
    openMenu(e, [
      {
        label: entry.is_dir ? 'エクスプローラーで開く' : '開く',
        action: () => api.openEntry(full).catch((err) => toast(String(err), 'error')),
      },
      {
        label: '保存場所を開く',
        action: () => api.openInExplorer(parent).catch((err) => toast(String(err), 'error')),
      },
      SEPARATOR,
      {
        label: 'パスをコピー',
        action: async () => {
          try {
            await navigator.clipboard.writeText(full);
            toast('パスをコピーしました');
          } catch {
            toast('コピーに失敗しました', 'error');
          }
        },
      },
    ]);
  }

  // 選ぶだけ。同じカードで選択を外すと詳細パネルが開閉して幅が変わり、
  // ボードがガタつく。閉じるのは右上の × と Esc に任せる
  function selectCard(t: Task, e?: MouseEvent) {
    if (drag.suppressClick) return;
    // Ctrl は1件ずつ足し引き、Shift は起点からの範囲。エクスプローラーと同じ作法
    if (e?.ctrlKey || e?.metaKey) {
      toggleMark(t.path);
      markAnchor = t.path;
      return;
    }
    if (e?.shiftKey && markAnchor) {
      markRange(markAnchor, t.path);
      return;
    }
    markedPaths = [];
    markAnchor = t.path;
    selectedPath = t.path;
    deepSelectedPath = null;
  }

  /** 画面に並んでいる順のパス。並び順はビューが決めるので DOM から読む */
  function visiblePaths(): string[] {
    return [...document.querySelectorAll<HTMLElement>('[data-task]')]
      .map((el) => el.dataset.task)
      .filter((p): p is string => !!p);
  }

  function toggleMark(path: string) {
    markedPaths = markedPaths.includes(path)
      ? markedPaths.filter((p) => p !== path)
      : [...markedPaths, path];
  }

  function markRange(from: string, to: string) {
    const paths = visiblePaths();
    const a = paths.indexOf(from);
    const b = paths.indexOf(to);
    if (a < 0 || b < 0) return;
    const range = paths.slice(Math.min(a, b), Math.max(a, b) + 1);
    markedPaths = [...new Set([...markedPaths, ...range])];
  }

  function clearMarks() {
    markedPaths = [];
    markAnchor = null;
  }

  /** 完了列に入り切らないぶんは、絞り込み済みのリストで見せる */
  function showDoneInList() {
    listState.statusFilter = 'done';
    view = 'list';
  }

  // エクスプローラーと同じ作法。押したカードを選んだうえで開く
  function openCard(t: Task) {
    selectedPath = t.path;
    handleOpen(t);
  }

  const statusLabels: Record<Status, string> = {
    backlog: '未着手',
    doing: '進行中',
    done: '完了',
  };

  /** 印の付いたカードを掴んだら、印の付いた全件が動く。1枚だけ動くと取り残しに気づけない */
  async function bulkDrop(status: Status) {
    if (status === 'done') {
      await bulkComplete();
      return;
    }
    const targets = markedTasks.filter((t) => t.status !== status);
    if (targets.length === 0) return;
    await runBulk(`を${statusLabels[status]}にしました`, targets, async (t) => {
      // アーカイブ側のものは、先に作業ディレクトリへ戻してから状態を変える
      const path = t.archived ? await api.reopenTask(t.path) : t.path;
      await api.setTaskMeta(path, { status });
    });
  }

  async function dropOn(task: Task, status: Status) {
    if (markedSet.has(task.path) && markedPaths.length > 1) {
      await bulkDrop(status);
      return;
    }
    if (task.status === status) return;
    if (!(await draftsSaved())) return;
    try {
      if (status === 'done') {
        const newPath = await api.completeTask(task.path);
        if (selectedPath === task.path) selectedPath = newPath;
        toast(`「${task.name}」をアーカイブへ移動しました`);
      } else if (task.archived) {
        const newPath = await api.reopenTask(task.path);
        await api.setTaskMeta(newPath, { status });
        if (selectedPath === task.path) selectedPath = newPath;
        toast(`「${task.name}」を作業ディレクトリへ戻しました`);
      } else {
        await api.setTaskMeta(task.path, { status });
      }
      moveSucceeded();
      await refresh();
    } catch (e) {
      const title =
        status === 'done'
          ? `「${task.name}」をアーカイブへ移動できません`
          : `「${task.name}」を作業に戻せません`;
      failMove(e, task, title, () => dropOn(task, status));
    }
  }

  async function handleCreate(name: string, useTemplate: boolean) {
    try {
      const task = await api.createTask(name, useTemplate);
      showCreate = false;
      await refresh();
      selectedPath = task.path;
      toast(`${task.folder_name} を作成しました`);
    } catch (e) {
      toast(String(e), 'error');
    }
  }

  async function handleComplete(task: Task) {
    if (!(await draftsSaved())) return;
    try {
      const newPath = await api.completeTask(task.path);
      selectedPath = newPath;
      moveSucceeded();
      await refresh();
      toast(`「${task.name}」をアーカイブへ移動しました`);
    } catch (e) {
      failMove(e, task, `「${task.name}」をアーカイブへ移動できません`, () => handleComplete(task));
    }
  }

  async function handleReopen(task: Task) {
    if (!(await draftsSaved())) return;
    try {
      const newPath = await api.reopenTask(task.path);
      selectedPath = newPath;
      moveSucceeded();
      await refresh();
      toast(`「${task.name}」を作業ディレクトリへ戻しました`);
    } catch (e) {
      failMove(e, task, `「${task.name}」を作業に戻せません`, () => handleReopen(task));
    }
  }

  /** 今のタスクの内容をそのまま送るための下敷き。状態だけ差し替えて使う */
  /**
   * 一括操作。1件ずつ試し、失敗したものだけ選択に残す。
   * 移動はファイルが開かれている等の理由で個別に失敗しうるので、
   * 途中で止めず、最後に成否をまとめて伝えて再試行できる形にする
   */
  async function runBulk(clause: string, targets: Task[], fn: (t: Task) => Promise<unknown>) {
    if (targets.length === 0) return;
    if (!(await draftsSaved())) return;
    let done = 0;
    const failed: Task[] = [];
    let firstError = '';
    for (const t of targets) {
      try {
        await fn(t);
        done++;
      } catch (e) {
        failed.push(t);
        if (!firstError) firstError = `${t.name}: ${saveErrorText(e)}`;
      }
    }
    await refresh();
    markedPaths = failed.map((t) => t.path);
    const more = failed.length > 1 ? ` ほか${failed.length - 1}件` : '';
    if (failed.length === 0) {
      toast(`${done} 件${clause}`);
    } else if (done === 0) {
      toast(`${failed.length} 件すべて失敗しました（${firstError}${more}）`, 'error');
    } else {
      toast(`${done} 件${clause}。${failed.length} 件が失敗しました（${firstError}${more}）`, 'error');
    }
  }

  async function bulkComplete() {
    const targets = markedTasks.filter((t) => !t.archived);
    if (targets.length === 0) return;
    const ok = await ask(`${targets.length} 件をフォルダごとアーカイブへ移動します。`, {
      title: 'まとめて完了',
      kind: 'warning',
      okLabel: '移動する',
      cancelLabel: 'キャンセル',
    });
    if (!ok) return;
    await runBulk('をアーカイブへ移動しました', targets, (t) => api.completeTask(t.path));
  }

  async function bulkReopen() {
    const targets = markedTasks.filter((t) => t.archived);
    if (targets.length === 0) return;
    const ok = await ask(`${targets.length} 件をフォルダごと作業ディレクトリへ戻します。`, {
      title: 'まとめて作業に戻す',
      kind: 'warning',
      okLabel: '戻す',
      cancelLabel: 'キャンセル',
    });
    if (!ok) return;
    await runBulk('を作業ディレクトリへ移動しました', targets, (t) => api.reopenTask(t.path));
  }

  async function bulkDeepArchive() {
    const targets = markedTasks.filter((t) => t.archived);
    if (targets.length === 0) return;
    const ok = await ask(
      `${targets.length} 件をディープアーカイブへ移動します。\n移動後はアプリの表示・検索対象から外れます（フォルダをこのウィンドウにドロップすれば、作業として戻せます）。`,
      {
        title: 'ディープアーカイブ',
        kind: 'warning',
        okLabel: '移動する',
        cancelLabel: 'キャンセル',
      }
    );
    if (!ok) return;
    await runBulk('をディープアーカイブへ移動しました', targets, (t) => api.deepArchiveTask(t.path));
  }

  async function bulkAddTag(tag: string) {
    const targets = markedTasks.filter((t) => !t.tags.includes(tag));
    if (targets.length === 0) {
      toast(`「${tag}」は選択したすべてに付いています`);
      return;
    }
    await runBulk(`に「${tag}」を付けました`, targets, (t) =>
      // 一覧の値から作ったタグ一式で上書きするので、読んだときから変わっていないことを確かめる
      api.setTaskMeta(t.path, { tags: [...t.tags, tag], baseRev: t.meta_rev })
    );
  }

  async function bulkRemoveTag(tag: string) {
    const targets = markedTasks.filter((t) => t.tags.includes(tag));
    await runBulk(`から「${tag}」を外しました`, targets, (t) =>
      api.setTaskMeta(t.path, { tags: t.tags.filter((x) => x !== tag), baseRev: t.meta_rev })
    );
  }

  /** 保存できたら新しい指紋を返す。詳細パネルはそれを次の保存の基準にする */
  async function handleSaveMeta(
    task: Task,
    patch: MetaPatch,
    quiet = false
  ): Promise<string | null> {
    try {
      const rev = await api.setTaskMeta(task.path, patch);
      // 読み直しは待たない。先に指紋を返さないと、パネルが自分の保存を
      // ほかでの書き換えと取り違える
      refresh();
      return rev;
    } catch (e) {
      // ぶつかったときは最新を読み込む。詳細パネルは書きかけの欄を残して取り直す
      if (isConflict(e)) await refresh();
      // 自動の保存がぶつかったときは、パネルが取り直して続きを引き受ける
      if (!(quiet && isConflict(e))) toast(saveErrorText(e), 'error');
      return null;
    }
  }

  async function copyText(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast(`${what}をコピーしました`);
    } catch {
      toast('コピーに失敗しました', 'error');
    }
  }

  async function handleCopyPath(task: Task) {
    try {
      await navigator.clipboard.writeText(task.path);
      toast('パスをコピーしました');
    } catch {
      toast('コピーに失敗しました', 'error');
    }
  }

  function handleOpen(task: Task) {
    api.openInExplorer(task.path).catch((e) => toast(String(e), 'error'));
  }

  // 開ける形かは Rust 側で絞る。弾かれた理由はそのまま伝える
  // 参照は `.todo.json` に入るため、フォルダごと他人から届くことがある。
  // プログラムが黙って起動するのだけは避け、意図を一度だけ確かめる。
  // 設定から来る「よく使う場所」は自分で書いたものなので確認しない
  async function handleOpenLink(url: string, trusted = false) {
    try {
      await api.openLink(url, trusted);
    } catch (e) {
      if (String(e) !== 'EXECUTABLE') {
        toast(String(e), 'error');
        return;
      }
      const ok = await ask(`${url}

これはプログラムです。実行しますか。`, {
        title: '参照を開く',
        kind: 'warning',
        okLabel: '実行する',
        cancelLabel: 'キャンセル',
      });
      if (!ok) return;
      api.openLink(url, true).catch((err) => toast(String(err), 'error'));
    }
  }

  /** タスクに属さない場所の一覧。ルートは設定不要で常に出す */
  function placesMenu(e: MouseEvent) {
    const items: MenuItem[] = [];
    const add = (label: string, path: string | null | undefined) => {
      if (path) items.push({ label, title: path, action: () => handleOpenLink(path, true) });
    };
    add('作業ディレクトリ', config?.work_root);
    add('アーカイブ', config?.archive_root);
    if (config?.places?.length) {
      items.push(SEPARATOR);
      // 末尾の区切りを落とし、フォルダ名だけを見出しにする
      for (const place of config.places) {
        add(place.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || place, place);
      }
    }
    openMenu(e, items);
  }

  /**
   * 漏斗のメニュー。選んだ絞り込みは検索欄には入れず、一覧の層で効かせる。
   * 効いているものには印を付け、もう一度選ぶと外れる。
   * 「保留を非表示」は設定不要で最初からある
   */
  function filtersMenu(e: MouseEvent) {
    const builtin: SavedFilter = { name: '保留を非表示', query: '-保留' };
    const saved = (config?.saved_filters ?? []).filter((f) => f.name && f.query);
    const entry = (f: SavedFilter): MenuItem => {
      const on = activeFilter?.name === f.name && activeFilter?.query === f.query;
      return { label: (on ? '✓ ' : '　') + f.name, action: () => (activeFilter = on ? null : f) };
    };
    const items: MenuItem[] = [entry(builtin)];
    if (saved.length) {
      items.push(SEPARATOR);
      for (const f of saved) items.push(entry(f));
    }
    if (activeFilter) {
      items.push(SEPARATOR, { label: '絞り込みを解除', action: () => (activeFilter = null) });
    }
    items.push(SEPARATOR);
    // 検索欄で組んだ条件をそのまま取っておける。名前は後から設定で変えればよい
    const q = query.trim();
    if (q && !saved.some((f) => f.query === q)) {
      items.push({ label: `いまの検索「${q}」を保存`, action: () => saveFilter(q) });
    }
    items.push({ label: '絞り込みを編集…', action: () => openSettings('view') });
    openMenu(e, items);
  }

  async function searchDeep() {
    deepOpen = true;
    deepLoading = true;
    try {
      deepList = await api.listDeepArchive();
    } catch (e) {
      deepOpen = false;
      toast(String(e), 'error');
    } finally {
      deepLoading = false;
    }
  }

  async function openDeep(t: Task) {
    try {
      await api.openInExplorer(t.path);
    } catch (e) {
      toast(String(e), 'error');
    }
  }

  /** ドロップで戻すのと同じ処理を、結果の行から呼ぶ */
  async function restoreDeep(t: Task) {
    const ok = await ask(`「${t.name}」をフォルダごと作業ディレクトリへ戻します。`, {
      title: '作業に戻す',
      kind: 'info',
      okLabel: '戻す',
      cancelLabel: 'キャンセル',
    });
    if (!ok) return;
    try {
      const back = await api.importTask(t.path);
      if (deepList) deepList = { ...deepList, tasks: deepList.tasks.filter((x) => x.path !== t.path) };
      deepSelectedPath = null;
      await refresh();
      selectedPath = back.path;
      toast(`「${t.name}」を作業に戻しました`);
    } catch (e) {
      toast(saveErrorText(e), 'error');
    }
  }

  async function saveFilter(q: string) {
    if (!config) return;
    const next: AppConfig = {
      ...config,
      saved_filters: [...(config.saved_filters ?? []), { name: q, query: q }],
    };
    try {
      await api.setConfig(next);
      config = next;
      toast(`「${q}」を絞り込みに追加しました（名前は設定で変えられます）`);
    } catch (e) {
      toast(String(e), 'error');
    }
  }

  // 場所を指すものなので、ファイル項目と同じ右クリックの作法に揃える
  function linkMenu(e: MouseEvent, link: TaskLink) {
    openMenu(e, [
      { label: '開く', action: () => handleOpenLink(link.url) },
      {
        label: 'コピー',
        action: async () => {
          try {
            await navigator.clipboard.writeText(link.url);
            toast('リンクをコピーしました');
          } catch {
            toast('コピーに失敗しました', 'error');
          }
        },
      },
    ]);
  }

  /**
   * 付箋の行の右クリック。中身を開かなくても、参照へ直接行けるようにする。
   * 開き方は詳細の欄と同じで、プログラムを指していれば実行の前に確かめる
   */
  function compactMenu(e: MouseEvent, task: Task) {
    const items: MenuItem[] = [
      { label: 'エクスプローラーで開く', action: () => handleOpen(task) },
      { label: 'パスをコピー', action: () => handleCopyPath(task) },
      SEPARATOR,
      task.archived ? { label: '作業に戻す', action: () => handleReopen(task) } : priorityItem(task),
    ];
    // 付箋で未着手を見て「やろう」となったら、窓を戻さずに始められるようにする
    if (task.status === 'backlog') {
      items.push({ label: '進行中にする', action: () => handleSaveMeta(task, { status: 'doing' }) });
    }
    if (!task.archived) {
      items.push({ label: '完了してアーカイブ', action: () => handleComplete(task) });
    }
    if (task.links.length) {
      items.push(SEPARATOR);
      for (const link of task.links) {
        items.push({ label: linkLabel(link), title: link.url, action: () => handleOpenLink(link.url) });
      }
    }
    openMenu(e, items);
  }

  function handleOpenEntry(task: Task, entry: FolderEntry) {
    api.openEntry(`${task.path}\\${entry.rel}`).catch((e) => toast(String(e), 'error'));
  }

  async function handleSaveSettings(next: AppConfig, auto: boolean) {
    try {
      const warning = await api.setConfig(next);
      config = next;
      await api.setAutostart(auto).catch(() => {});
      autostart = auto;
      showSettings = false;
      themePreview = null;
      await refresh();
      // 保存自体は済んでいるので、伝えることがあっても閉じるところまでは進める
      toast(warning ?? '設定を保存しました', warning ? 'error' : 'info');
    } catch (e) {
      toast(String(e), 'error');
    }
  }

  async function pickOnboarding(target: 'work' | 'archive') {
    const dir = await openDialog({ directory: true, title: 'フォルダを選択' });
    if (typeof dir === 'string') {
      if (target === 'work') obWork = dir;
      else obArchive = dir;
    }
  }

  async function finishOnboarding() {
    if (!config || !obWork || !obArchive) return;
    await handleSaveSettings({ ...config, work_root: obWork, archive_root: obArchive }, autostart);
  }

  /** 常に最前面に出しているか。付箋のあいだだけ使う */
  let pinned = $state(false);
  async function setPinned(next: boolean) {
    if (pinned === next) return;
    try {
      await getCurrentWindow().setAlwaysOnTop(next);
      pinned = next;
    } catch (e) {
      toast(String(e), 'error');
    }
  }

  // 付箋でなくなったら最前面を解く。大きい窓には解くボタンが無く、
  // 手で広げたときや最大化したときに、ほかの窓を覆ったままになるため
  $effect(() => {
    if (compact) return () => void setPinned(false);
  });

  async function enterCompact() {
    try {
      await api.enterCompact();
      await setPinned(true);
    } catch (e) {
      toast(String(e), 'error');
    }
  }

  function leaveCompact() {
    api.leaveCompact().catch((e) => toast(String(e), 'error'));
  }

  /** 付箋から大きい窓に戻し、その作業の詳細を開く */
  function showAllDetails(task: Task) {
    selectCard(task);
    leaveCompact();
  }

  /**
   * 付箋でのやることの保存。続けて操作しても、前の保存を読み直してから次を送る。
   * change は最新の一覧を受け取って次の一覧を返す。変えられなければ null
   */
  let stepSaving: Promise<unknown> = Promise.resolve();
  function changeSteps(
    task: Task,
    change: (now: ChecklistItem[]) => ChecklistItem[] | null
  ): Promise<boolean> {
    const run = async () => {
      const now = tasks.find((t) => t.path === task.path);
      const checklist = now && change(now.checklist);
      if (!checklist) {
        toast('やることがほかで書き換えられました。もう一度試してください', 'error');
        return false;
      }
      const rev = await handleSaveMeta(now, { checklist, baseRev: now.meta_rev });
      // 次の保存が古い指紋を送らないよう、読み直しが済むまで待つ
      await latestRefresh;
      return rev !== null;
    };
    const result = stepSaving.then(run);
    stepSaving = result.catch(() => {});
    return result;
  }
  const markStep = (task: Task, index: number, text: string, done: boolean) =>
    changeSteps(task, (now) => withStepDone(now, index, text, done));
  const addStep = (task: Task, text: string) =>
    changeSteps(task, (now) => [...now, { text, done: false, estimate_min: null }]);

  // ホットキーで呼び出したあと、手をマウスへ移さずにしまえるようにする。
  // 閉じるボタンと同じくトレイへ格納するだけで、終了はしない
  async function hideToTray() {
    try {
      await getCurrentWindow().hide();
    } catch (e) {
      toast(String(e), 'error');
    }
  }

  // 呼び出し → 絞り込み → 選択 → 開く、をキーボードだけで通せるようにする。
  // 並び順はビューごとに違うため、描画された順序をそのまま辿る

  /** 描画中のカードを列ごとにまとめる。列を持たないビューは1列として扱う */
  function cardColumns(): HTMLElement[][] {
    const groups = new Map<string, HTMLElement[]>();
    for (const el of document.querySelectorAll<HTMLElement>('[data-task]')) {
      const key = el.closest<HTMLElement>('[data-status]')?.dataset.status ?? '';
      const group = groups.get(key);
      if (group) group.push(el);
      else groups.set(key, [el]);
    }
    // Map は挿入順を保つので、値の並びはそのまま描画順になる
    return [...groups.values()];
  }

  function selectCardElement(el: HTMLElement | undefined) {
    if (!el) return;
    selectedPath = el.dataset.task ?? null;
    // フォーカスも連れていく。前に押したボタンに残すと、続く Enter がそちらに効く。
    // 検索欄からたどっているときは、続けて打てるように残す
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.dataset.search === undefined) {
      active.blur();
      el.focus({ preventScroll: true });
    }
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function moveSelection(dx: number, dy: number) {
    const columns = cardColumns();
    if (!columns.length) return;

    let col = -1;
    let row = -1;
    columns.forEach((cards, i) => {
      const at = cards.findIndex((el) => el.dataset.task === selectedPath);
      if (at >= 0) {
        col = i;
        row = at;
      }
    });

    // 未選択のときは、進む向きに応じて端から入る
    if (col < 0) {
      const cards = columns[0];
      selectCardElement(dy < 0 ? cards[cards.length - 1] : cards[0]);
      return;
    }

    if (dx !== 0) {
      // 空の列はカードを持たないためそもそも並びに現れない。
      // 列を移るときは縦位置をできるだけ保つ
      const target = columns[col + dx];
      if (!target) return;
      selectCardElement(target[Math.min(row, target.length - 1)]);
      return;
    }

    const cards = columns[col];
    selectCardElement(cards[Math.max(0, Math.min(cards.length - 1, row + dy))]);
  }

  /** フォーカス中のボタンなどが Enter を使うか。選択中の作業を指すもの（カードや予定）だけは「開く」に使う */
  function ownsEnter(target: EventTarget | null): boolean {
    const control =
      target instanceof Element
        ? target.closest<HTMLElement>('button, a[href], select, summary, [role="button"]')
        : null;
    return !!control && (control.dataset.task ?? control.dataset.opens) !== selectedPath;
  }

  function onKeydown(e: KeyboardEvent) {
    // 使っているアプリの一覧を開いている間は、背後の一覧を動かさない。Esc はそれを閉じるだけ
    if (lockView) {
      if (e.key === 'Escape') lockView = null;
      return;
    }
    if (e.key === 'Escape') {
      if (showCreate) showCreate = false;
      // 設定の画面は、保存していない変更を確かめてから自分で閉じる
      else if (showSettings) return;
      // 付箋で中身を開いていれば、まず一覧に戻る
      else if (compactView?.closeDetails()) return;
      // 一括選択は Esc で捨てる。誤って掴んだまま操作するのを防ぐ
      else if (markedPaths.length) clearMarks();
      // 絞り込み中はまず解除する（フィルタバーの案内と一致させる）
      else if (query) topBar?.clear();
      // 選択は解除せずにしまう。しまうために選択を捨てさせると、呼び戻した
      // ときに続きから始められない。パネルを閉じるだけなら右上のボタンを使う。
      // 初期設定中だけは、行き先が分からなくなるので残す
      else if (configured) hideToTray();
      return;
    }
    const inField =
      e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
    // 検索欄からは続けて一覧へ入れる。候補が出ている間は TopBar 側が先に処理する
    const inSearch = e.target instanceof HTMLElement && e.target.dataset.search !== undefined;
    if (!e.isComposing && (!inField || inSearch)) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        moveSelection(0, e.key === 'ArrowDown' ? 1 : -1);
        return;
      }
      if (e.key === 'Enter' && selected && !ownsEnter(e.target)) {
        e.preventDefault();
        handleOpen(selected);
        return;
      }
    }
    // 左右は検索欄では文字カーソルの移動なので、入力欄の外でだけ列移動に使う
    if (!inField && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      moveSelection(e.key === 'ArrowRight' ? 1 : -1, 0);
      return;
    }
    // 入力欄の外の Ctrl+Z は、いちばん新しい「元に戻す」を押したのと同じにする。
    // 入力欄の中では、打った文字の取り消しのまま
    if (e.ctrlKey && e.key.toLowerCase() === 'z' && !inField) {
      const last = toasts.findLast((t) => t.undo);
      if (last) {
        e.preventDefault();
        runUndo(last);
        return;
      }
    }
    if (e.ctrlKey && e.key.toLowerCase() === 'w') {
      // 閉じるボタンと同じく、選んでいるものを保ったまましまう。
      // Esc は絞り込みや選択を片付けてから閉じるので、続きから戻れない
      e.preventDefault();
      if (configured) hideToTray();
    } else if (e.ctrlKey && e.key.toLowerCase() === 'n') {
      e.preventDefault();
      showCreate = true;
    } else if (e.ctrlKey && e.key.toLowerCase() === 'a' && !inField) {
      e.preventDefault();
      markedPaths = visiblePaths();
    } else if (e.ctrlKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      topBar?.focusSearch(true);
    } else if (e.key === '/' && !inField) {
      e.preventDefault();
      topBar?.focusSearch();
    }
  }

  async function handleRename(task: Task, name: string) {
    if (!(await draftsSaved())) return;
    try {
      const newPath = await api.renameTask(task.path, name);
      selectedPath = newPath;
      moveSucceeded();
      await refresh();
    } catch (e) {
      failMove(e, task, `「${task.name}」の名前を変更できません`, () => handleRename(task, name));
    }
  }

  async function handleDeepArchiveOne(task: Task) {
    const ok = await ask(
      `「${task.name}」をディープアーカイブへ移動します。\n移動後はアプリの表示・検索対象から外れます（フォルダをこのウィンドウにドロップすれば、作業として戻せます）。`,
      { title: 'ディープアーカイブ', kind: 'warning', okLabel: '移動する', cancelLabel: 'キャンセル' }
    );
    if (!ok) return;
    await deepArchiveOne(task);
  }

  /** 確かめたあとの移動。断られてやり直すときは、確かめ直さずにここから呼ぶ */
  async function deepArchiveOne(task: Task) {
    if (!(await draftsSaved())) return;
    try {
      await api.deepArchiveTask(task.path);
      moveSucceeded();
      await refresh();
      toast(`「${task.name}」をディープアーカイブへ移動しました`);
    } catch (e) {
      failMove(e, task, `「${task.name}」をディープアーカイブへ移せません`, () => deepArchiveOne(task));
    }
  }

  async function handleDeepSweep(candidates: Task[]) {
    if (candidates.length === 0) return;
    const ok = await ask(
      `${candidates.length} 件の完了タスクをディープアーカイブへ移動します。\n移動後はアプリの表示・検索対象から外れます（フォルダをこのウィンドウにドロップすれば、作業として戻せます）。`,
      { title: 'アーカイブ整理', kind: 'warning', okLabel: '移動する', cancelLabel: 'キャンセル' }
    );
    if (!ok || !(await draftsSaved())) return;
    let moved = 0;
    for (const t of candidates) {
      try {
        await api.deepArchiveTask(t.path);
        moved++;
      } catch (e) {
        toast(saveErrorText(e), 'error');
      }
    }
    await refresh();
    if (moved > 0) toast(`${moved} 件をディープアーカイブへ移動しました`);
  }

  async function importDropped(paths: string[]) {
    if (!configured || paths.length === 0) return;
    const shown = paths.slice(0, 4).join('\n');
    const ok = await ask(
      `${paths.length} 件のフォルダを作業ディレクトリへ移動して管理対象にします。\n\n${shown}${paths.length > 4 ? '\n…' : ''}`,
      { title: 'フォルダの取り込み', kind: 'info', okLabel: '移動して取り込む', cancelLabel: 'キャンセル' }
    );
    if (!ok) return;
    let imported = 0;
    for (const p of paths) {
      try {
        await api.importTask(p);
        imported++;
      } catch (e) {
        toast(saveErrorText(e), 'error');
      }
    }
    await refresh();
    if (imported > 0) toast(`${imported} 件を取り込みました`);
  }

  onMount(() => {
    loadAll();
    // 「自動」のとき、Windows の外観設定を切り替えたらその場で追いかける
    const onSchemeChange = (e: MediaQueryListEvent) => (osDark = e.matches);
    prefersDark?.addEventListener('change', onSchemeChange);
    const unlisteners = [
      listen('tasks-changed', refresh),
      listen('link-opened', takeLink),
      // 一覧は出ているので止めずに知らせる。同じ失敗は、直るまで繰り返さない
      listen<string>('export-failed', (e) => toast(`期限を書き出せませんでした: ${e.payload}`, 'error')),
      listen('focus-search', () => topBar?.focusSearch(true)),
      listen('quick-create', () => {
        if (configured) showCreate = true;
      }),
      getCurrentWebview().onDragDropEvent((event) => {
        if (event.payload.type === 'drop') {
          importDropped(event.payload.paths);
        }
      }),
    ];
    return () => {
      prefersDark?.removeEventListener('change', onSchemeChange);
      unlisteners.forEach((p) => p.then((u) => u()));
    };
  });
</script>

<svelte:window bind:innerWidth={windowWidth} onkeydown={onKeydown} oncontextmenu={onContextMenu} />

<div class="app">
  <!-- 脇に置ける幅まで縮めたときは、置き場所に合った表示へ入れ替える -->
  {#if compact}
    <CompactView
      bind:this={compactView}
      tasks={filtered}
      {pinned}
      ontogglepin={() => setPinned(!pinned)}
      onexpand={leaveCompact}
      onopen={handleOpen}
      oncontext={compactMenu}
      onstep={markStep}
      onaddstep={addStep}
      oncreate={() => (showCreate = true)}
      onshowall={showAllDetails}
      onopenlink={handleOpenLink}
      onlinkcontext={linkMenu}
      oncopytext={copyText}
      onmenu={openMenu}
    />
  {:else}
    <TopBar
      bind:this={topBar}
      bind:query
      bind:view
      {configured}
      alltags={allTags}
      alldates={allDates}
      allnames={allNames}
      total={tasks.length}
      shown={filtered.length}
      showFilterBar={loaded && configured}
      oncreate={() => (showCreate = true)}
      onplaces={placesMenu}
      onfilters={filtersMenu}
      activeFilter={activeFilter?.name ?? null}
      {filterHidden}
      deepAvailable={!!config?.deep_archive_root && (view === 'board' || view === 'list')}
      deepShown={deepOpen}
      ondeep={searchDeep}
      onsettings={() => openSettings()}
      oncompact={enterCompact}
    />

  {#if !loaded}
    <div class="center-note">読み込み中…</div>
  {:else if !configured}
    <Onboarding
      work={obWork}
      archive={obArchive}
      onpick={pickOnboarding}
      onstart={finishOnboarding}
    />
  {:else}
    {#if markedPaths.length}
      <BulkBar
        marked={markedTasks}
        oncomplete={bulkComplete}
        onreopen={bulkReopen}
        ondeep={bulkDeepArchive}
        onaddtag={bulkAddTag}
        onremovetag={bulkRemoveTag}
        onclear={clearMarks}
      />
    {/if}
    <div class="main" bind:this={mainEl} style="--panel-width: {panelWidth}px">
      {#if view === 'list'}
        <ListView
          tasks={filtered}
          {selectedPath}
          markedPaths={markedSet}
          {hints}
          {terms}
          state={listState}
          onselect={selectCard}
          onopen={openCard}
          oncontext={taskMenu}
          onmenu={openMenu}
          onstar={togglePriority}
          {deep}
        />
      {:else if view === 'cal'}
        <CalendarView tasks={filtered} {selectedPath} state={calState} onselect={selectCard} />
      {:else if view === 'dash'}
        <Dashboard
          {tasks}
          deepMonths={config?.deep_archive_months ?? 6}
          hasDeepRoot={!!config?.deep_archive_root}
          onselect={(t) => (selectedPath = t.path)}
          ondeepsweep={handleDeepSweep}
        />
      {:else}
        <BoardView
          tasks={filtered}
          {selectedPath}
          markedPaths={markedSet}
          {hints}
          {terms}
          dragOver={drag.over}
          dragging={drag.dragging}
          filtering={!!query}
          onselect={selectCard}
          onopen={openCard}
          onshowdone={showDoneInList}
          onpointerdown={drag.start}
          oncontext={taskMenu}
          onstar={togglePriority}
          {deep}
        />
      {/if}

      {#if selected || deepSelected}
        <!-- ドラッグで幅を変え、ダブルクリックで元の幅に戻す。
             フォーカスできる separator は WAI-ARIA のウィンドウ分割の作法で、操作できる部品として
             扱われる。Svelte の検査は separator を一律に操作不可とみなすので、この 2 つだけ外す -->
        <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
        <div
          class="splitter"
          role="separator"
          aria-orientation="vertical"
          aria-label="詳細パネルの幅"
          aria-valuenow={panelWidth}
          aria-valuemin={PANEL_MIN}
          aria-valuemax={clampPanel(Number.MAX_SAFE_INTEGER)}
          tabindex="0"
          title="ドラッグで幅を変更（ダブルクリックで元に戻す）"
          onpointerdown={startPanelResize}
          ondblclick={() => {
            panelWidth = PANEL_DEFAULT;
            savePanelWidth();
          }}
          onkeydown={panelResizeKey}
        ></div>
      {/if}
      {#if selected}
        <DetailPanel
          bind:this={detail}
          task={selected}
          {listing}
          summaryFull={config?.summary_full ?? false}
          mailSearchTemplate={config?.mail_search_template}
          chatSearchTemplate={config?.chat_search_template ?? ''}
          alltags={allTags}
          onclose={() => (selectedPath = null)}
          onopen={handleOpen}
          oncopy={handleCopyPath}
          oncomplete={handleComplete}
          onreopen={handleReopen}
          onrename={handleRename}
          onsave={handleSaveMeta}
          onopenentry={handleOpenEntry}
          onopenlink={handleOpenLink}
          onlinkcontext={linkMenu}
          onentrycontext={entryMenu}
          onmenu={openMenu}
          oncopytext={copyText}
          onremoved={toastUndo}
        />
      {:else if deepSelected}
        <DeepDetail
          task={deepSelected}
          {listing}
          onclose={() => (deepSelectedPath = null)}
          onopen={openDeep}
          oncopy={handleCopyPath}
          onrestore={restoreDeep}
          onopenentry={handleOpenEntry}
          onopenlink={(url) => handleOpenLink(url)}
        />
      {/if}
    </div>
  {/if}
  {/if}

  {#if drag.dragging && drag.task}
    <div class="ghost" style="left: {drag.ghost.x + 12}px; top: {drag.ghost.y + 10}px">
      {drag.task.name}
    </div>
  {/if}

  {#if menu}
    <ContextMenu x={menu.x} y={menu.y} items={menu.items} onclose={() => (menu = null)} />
  {/if}

  <!-- 読み上げは並べる枠で知らせる。エラーは押して閉じるボタンなので、そちらには役割を付けられない -->
  <div class="toasts" aria-live="polite">
    {#each toasts as t (t.id)}
      {#if t.kind === 'error'}
        <button
          class="toast error"
          title="クリックで閉じる"
          onclick={() => dismissToast(t.id)}
        >
          <span>{t.msg}</span><span class="toast-x" aria-hidden="true">✕</span>
        </button>
      {:else if t.undo}
        <div class="toast with-action">
          <span>{t.msg}</span>
          <button class="toast-action" onclick={() => runUndo(t)} title="元に戻す (Ctrl+Z)">
            元に戻す
          </button>
        </div>
      {:else}
        <div class="toast">{t.msg}</div>
      {/if}
    {/each}
  </div>
</div>

{#if showCreate && config}
  <CreateModal
    templates={config.template_files}
    prefixes={config.name_prefixes}
    oncreate={handleCreate}
    onclose={() => (showCreate = false)}
  />
{/if}

{#if lockView}
  {#key lockView.seq}
    <LockersDialog
      title={lockView.title}
      path={lockView.path}
      onretry={lockView.retry}
      onclose={() => (lockView = null)}
    />
  {/key}
{/if}

{#if showSettings && config}
  <SettingsModal
    {config}
    {autostart}
    opentab={settingsTab}
    onsave={handleSaveSettings}
    onpreviewtheme={(t) => (themePreview = t)}
    onclose={() => {
      themePreview = null;
      showSettings = false;
    }}
  />
{/if}

<style>
  .app {
    display: flex;
    flex-direction: column;
    height: 100vh;
  }

  .center-note {
    flex: 1;
    display: grid;
    place-items: center;
    color: var(--ink-3);
  }
  .main {
    flex: 1;
    display: flex;
    min-height: 0;
  }
  /* 詳細パネルの左端の仕切り。普段は見えず、触れたときだけ線が出る */
  .splitter {
    flex: none;
    width: 6px;
    margin-right: -3px;
    position: relative;
    z-index: 1;
    cursor: col-resize;
    touch-action: none;
  }
  .splitter:hover,
  .splitter:focus-visible {
    background: var(--line-strong);
    outline: none;
  }
  .ghost {
    position: fixed;
    z-index: 70;
    pointer-events: none;
    background: var(--surface);
    border: 1px solid var(--manila);
    border-radius: var(--radius);
    box-shadow: var(--shadow-lift);
    padding: 6px 12px;
    font-size: 12.5px;
    font-weight: 600;
    max-width: 240px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .toasts {
    position: fixed;
    bottom: 16px;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    flex-direction: column;
    gap: 8px;
    z-index: 60;
  }
  .toast {
    background: var(--ink);
    color: var(--on-solid);
    padding: 8px 16px;
    border-radius: 99px;
    font-size: 12.5px;
    box-shadow: var(--shadow-lift);
    animation: rise 0.18s ease;
  }
  /* 「元に戻す」は文と同じ帯に置く。押せることが分かるよう、色を変えて太くする */
  .toast.with-action {
    display: flex;
    align-items: center;
    gap: 14px;
    padding-right: 8px;
  }
  .toast-action {
    border: none;
    background: none;
    color: var(--toast-action);
    font: inherit;
    font-weight: 700;
    padding: 2px 8px;
    border-radius: 99px;
  }
  .toast-action:hover {
    background: color-mix(in srgb, var(--on-solid) 14%, transparent);
  }
  /* エラーは押すまで残るので、閉じられることが分かる形にする。長い文は折り返して読ませる */
  .toast.error {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    max-width: min(640px, 90vw);
    border: none;
    border-radius: 12px;
    background: var(--red);
    font: inherit;
    font-size: 12.5px;
    line-height: 1.5;
    text-align: left;
    cursor: pointer;
  }
  .toast-x {
    flex: none;
    opacity: 0.75;
  }
  .toast.error:hover .toast-x {
    opacity: 1;
  }
  @keyframes rise {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }
</style>
