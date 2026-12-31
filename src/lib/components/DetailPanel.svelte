<script module lang="ts">
  import type { DraftFields } from '$lib/drafts';

  /**
   * 保存できないまま離れた書きかけ。パネルを閉じても捨てず、同じ作業を開いたときに戻す。
   * フォルダ名が変わっても追えるよう、あれば id で引く
   */
  const leftDrafts = new Map<string, { fields: DraftFields; base: DraftFields; notice: string }>();
</script>

<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { changedFields, dueSettled, mergeDrafts } from '$lib/drafts';
  import MemoEditor from './MemoEditor.svelte';
  import SummaryEditor from './SummaryEditor.svelte';
  import type {
    ChecklistItem,
    FolderEntry,
    FolderListing,
    MetaPatch,
    ProgressMode,
    RelatedItem,
    TaskLink,
    Status,
    Task,
  } from '$lib/types';
  import {
    fmtDateTime,
    fmtDurationCompact,
    fmtMinutes,
    fmtSize,
    parseDuration,
    relativeDays,
  } from '$lib/format';
  import { linkKind, linkLabel } from '$lib/links';
  import { SEPARATOR, type MenuItem } from '$lib/menu';
  import { isPriority, PRIORITY_HIGH } from '$lib/priority';
  import StarButton from './StarButton.svelte';
  import { buildSearchQuery, DEFAULT_MAIL_SEARCH } from '$lib/searchquery';

  let {
    task,
    listing,
    summaryFull = false,
    mailSearchTemplate = DEFAULT_MAIL_SEARCH,
    chatSearchTemplate = '',
    alltags = [],
    onclose,
    onopen,
    oncopy,
    oncomplete,
    onreopen,
    onrename,
    onsave,
    onopenentry,
    onopenlink,
    onlinkcontext,
    onentrycontext,
    onmenu,
    oncopytext,
    onremoved,
  }: {
    task: Task;
    listing: FolderListing;
    /** 要約をすべて出すか。false なら最初の数行と関連の行を数件だけ出す */
    summaryFull?: boolean;
    /** 関連するメールをメールソフトで探す検索条件の形 */
    mailSearchTemplate?: string;
    /** チャットを探す検索条件の形。空なら検索条件のコピーは出さない */
    chatSearchTemplate?: string;
    /** 他のタスクで使われているタグ。よく使う順 */
    alltags?: string[];
    onclose: () => void;
    onopen: (t: Task) => void;
    oncopy: (t: Task) => void;
    oncomplete: (t: Task) => void;
    onreopen: (t: Task) => void;
    onrename: (t: Task, name: string) => void;
    /** 保存できたら新しい指紋を返す。できなければ null。quiet なら、ぶつかったことを知らせない */
    onsave: (t: Task, patch: MetaPatch, quiet?: boolean) => Promise<string | null>;
    onopenentry: (t: Task, entry: FolderEntry) => void;
    onopenlink: (url: string) => void;
    onlinkcontext: (e: MouseEvent, link: TaskLink) => void;
    onentrycontext: (e: MouseEvent, t: Task, entry: FolderEntry) => void;
    /** 右クリックなどで出すメニュー。開き方は親がほかのメニューとそろえる */
    onmenu: (e: MouseEvent, items: MenuItem[]) => void;
    /** 文字をコピーして知らせる。what は知らせに出す名前（件名など） */
    oncopytext: (text: string, what: string) => void;
    /** 消したことを知らせる。restore を呼べば戻せる。戻せなかったら false */
    onremoved: (message: string, restore: () => boolean) => void;
  } = $props();

  let status = $state<Status>('doing');
  let tags = $state<string[]>([]);
  let due = $state('');
  let memo = $state('');
  let checklist = $state<ChecklistItem[]>([]);
  let manualProgress = $state<number | null>(null);
  let progressMode = $state<ProgressMode>('auto');
  let onHold = $state(false);
  let starred = $state(false);
  let links = $state<TaskLink[]>([]);
  let newLinkUrl = $state('');
  let newItemText = $state('');

  /** 補足を広い画面で編集している */
  let memoExpanded = $state(false);
  /*
   * 補足を折り返すかどうか。ログや表を貼るなら折り返さないほうが読める。
   * この端末の見た目の好みなので、設定ファイルではなく WebView の保存領域に置く
   */
  const MEMO_WRAP_KEY = 'fubako.memoWrap';
  function loadMemoWrap(): boolean {
    try {
      return localStorage.getItem(MEMO_WRAP_KEY) !== 'off';
    } catch {
      return true;
    }
  }
  let memoWrap = $state(loadMemoWrap());
  $effect(() => {
    try {
      localStorage.setItem(MEMO_WRAP_KEY, memoWrap ? 'on' : 'off');
    } catch {
      // 保存できなくても今の表示のまま使える
    }
  });

  /**
   * 開いている作業と、最後に読んだ・自分で保存した .todo.json の指紋（rev）。
   * 保存のときに渡して、その間のほかでの書き換えを見分ける。
   * 作業ごとに別のものを持つので、保存を待つ間に別の作業へ移っても取り違えない。
   * seen は一覧から受け取った最後の指紋。保存直後に残っている古い一覧を、
   * ほかでの書き換えと見誤らないために使う
   */
  interface Session {
    task: Task;
    rev: string;
    seen: string;
  }
  let session: Session | null = null;
  /** 自動で保存する欄の、最後に読んだ・保存した値。手元で直したかどうかの基準にする */
  let synced = $state.raw<DraftFields>({ status: 'doing', due: '', memo: '' });
  /** 保存は1件ずつ順に送る。前の保存が返した指紋で次を比べるため */
  let saving: Promise<void> = Promise.resolve();
  let inflight = $state(0);
  /** 直前の保存に失敗した。押し直せるように保存ボタンを出す */
  let saveFailed = $state(false);
  /** ほかで書き換えられたが、手元の書きかけを残した欄の知らせ。出ている間は自動で保存しない */
  let keptNotice = $state('');

  /** 打つ手が止まってから保存するまでの時間 */
  const AUTOSAVE_MS = 800;

  const draftKey = (t: Task) => t.id || t.path;
  const fieldsOf = (t: Task): DraftFields => ({ status: t.status, due: t.due ?? '', memo: t.memo });
  const localFields = (): DraftFields => ({ status, due, memo });
  const isDirty = () => Object.keys(changedFields(localFields(), synced)).length > 0;

  /** 手元の書きかけを残しつつ、ファイルの値を取り込む */
  function takeFields(local: DraftFields, base: DraftFields, t: Task) {
    const remote = fieldsOf(t);
    const { fields, kept } = mergeDrafts(local, base, remote);
    ({ status, due, memo } = fields);
    synced = remote;
    if (kept.length) {
      keptNotice = `ほかで書き換えられました。${kept.join('・')}は手元の書きかけを残しています。保存すると上書きします`;
    }
  }

  /**
   * 開いている作業がほかで書き換えられたときに、手元の値を取り直す。
   * 取り直さないと、次の保存が古い値で書き戻して、ほかでの変更を黙って消す
   */
  function adoptOutsideChange(s: Session) {
    const t = s.task;
    s.rev = t.meta_rev;
    saveFailed = false;
    // その場で保存する欄は書きかけを持たないので、そのまま取り直す
    tags = [...t.tags];
    if (JSON.stringify(checklist) !== JSON.stringify(t.checklist)) {
      checklist = t.checklist.map((i) => ({ ...i }));
      // 並びが変わり得るので、行の番号で持っている編集は畳む
      editingItem = -1;
      busyRow = -1;
    }
    if (JSON.stringify(links) !== JSON.stringify(t.links)) {
      links = t.links.map((l) => ({ ...l }));
      editingLink = -1;
      opening = -1;
    }
    manualProgress = t.manual_progress;
    progressMode = t.progress_mode;
    onHold = t.on_hold_since !== null;
    starred = isPriority(t);
    takeFields(localFields(), synced, t);
  }

  function enter(t: Task) {
    session = { task: t, rev: t.meta_rev, seen: t.meta_rev };
    saveFailed = false;
    keptNotice = '';
    const left = leftDrafts.get(draftKey(t));
    leftDrafts.delete(draftKey(t));
    takeFields(left?.fields ?? fieldsOf(t), left?.base ?? fieldsOf(t), t);
    if (left?.notice && !keptNotice && isDirty()) keptNotice = left.notice;
    tags = [...t.tags];
    tagInput = '';
    memoExpanded = false;
    checklist = t.checklist.map((i) => ({ ...i }));
    manualProgress = t.manual_progress;
    progressMode = t.progress_mode;
    onHold = t.on_hold_since !== null;
    starred = isPriority(t);
    links = t.links.map((l) => ({ ...l }));
    newLinkUrl = '';
    editingLink = -1;
    opening = -1;
    busyRow = -1;
    newItemText = '';
    renaming = false;
    editingItem = -1;
    summaryExpanded = false;
    bodyOpen = false;
    relatedOpen = false;
    relatedForm = null;
    openRelated = [];
  }

  /** 作業から離れる前に書きかけを保存する。保存できるまでは控えを残す */
  function leave() {
    const s = session;
    if (s && isDirty()) {
      const key = draftKey(s.task);
      const left = { fields: localFields(), base: synced, notice: keptNotice };
      leftDrafts.set(key, left);
      // ほかでの変更とぶつかっているものは、確かめずに上書きしない
      if (!keptNotice) {
        send(draftPatch()).then((ok) => {
          if (ok && leftDrafts.get(key) === left) leftDrafts.delete(key);
        });
      }
    }
    session = null;
  }
  onDestroy(leave);

  $effect(() => {
    const t = task;
    const busy = inflight > 0;
    untrack(() => {
      if (!session || session.task.path !== t.path) {
        leave();
        enter(t);
        return;
      }
      session.task = t;
      // 保存の返事を待つ間は、届いた変化が自分の保存によるものか見分けられない
      if (busy || t.meta_rev === session.seen) return;
      session.seen = t.meta_rev;
      if (t.meta_rev !== session.rev) adoptOutsideChange(session);
    });
  });

  // 名前の編集はフォルダ名そのものを変更する（表示名は持たない）
  let renaming = $state(false);
  let renameText = $state('');
  let renameInput: HTMLInputElement | undefined = $state();

  function startRename() {
    renameText = task.name;
    renaming = true;
    queueMicrotask(() => renameInput?.select());
  }

  // Enter で確定すると入力欄が外れて blur も発火するため、二重実行を防ぐ
  function commitRename() {
    if (!renaming) return;
    renaming = false;
    const next = renameText.trim();
    if (next && next !== task.name) onrename(task, next);
  }

  function onRenameKeydown(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.key === 'Enter') commitRename();
    if (e.key === 'Escape') renaming = false;
  }

  /** 要約を書いたあとに中のファイルが更新されていれば、要約は古いかもしれない */
  const summaryOutdated = $derived(
    !!task.summary_at &&
      !!task.content_changed_at &&
      new Date(task.content_changed_at).getTime() > new Date(task.summary_at).getTime()
  );

  /** 要約の本文と、関連するメール・予定の行。関連の行は本文に紛れないよう別に並べる */
  const summaryBody = $derived(task.summary.trim());

  // 要約はほかの道具が書くが、持ち主は利用者なので画面でも直せる。
  // 長くなりがちなので、直すのも全文を読むのも拡大画面で行う（補足の拡大画面と同じ作法）
  let summaryExpanded = $state(false);
  function saveSummary(text: string) {
    if (text !== task.summary.trim()) send({ summary: text });
  }

  /** 一覧に出す行数と件数。超えたぶんは拡大画面で読む */
  const SUMMARY_LINES = 4;
  const RELATED_SHOWN = 3;
  let summaryBodyEl: HTMLParagraphElement | undefined = $state();
  // 「続きを読む」「ほか○件」はその場で広げる。押した場所で続きが出るのが期待される動きで、
  // 別の画面まで開くと驚かせる。拡大画面は鉛筆（読みながら直す）だけから開く
  let bodyOpen = $state(false);
  let relatedOpen = $state(false);
  const showAllBody = $derived(summaryFull || bodyOpen);
  const showAllRelated = $derived(summaryFull || relatedOpen);
  /** 本文が行数の上限で切れているか。切れているときだけ「続きを読む」を出す */
  let summaryCut = $state(false);
  $effect(() => {
    const el = summaryBodyEl;
    void summaryBody;
    if (!el || showAllBody) {
      // 広げている間も「閉じる」を出すため、切れていたかどうかは保つ
      if (summaryFull) summaryCut = false;
      return;
    }
    const measure = () => (summaryCut = el.scrollHeight > el.clientHeight + 1);
    measure();
    // パネルの幅を変えると折り返しが変わり、切れるかどうかも変わる
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  });
  const relatedShown = $derived(
    showAllRelated ? task.related : task.related.slice(0, RELATED_SHOWN)
  );
  /** 上限を超えたぶんの件数。広げていても、閉じる操作を出すために数えておく */
  const relatedExtra = $derived(Math.max(0, task.related.length - RELATED_SHOWN));

  /**
   * 関連の項目を、画面で足したり直したりする入力欄。index が -1 なら新しく足す。
   * 持ち主は利用者なので、エージェントが書いたものも直せる
   */
  // 入力欄の値は、欄を閉じたあとも読めるよう、開いているかどうかとは別に持つ
  /** 開いている入力欄。null なら閉じている。-1 なら新しく足す、0 以上ならその番号の項目を直す */
  let relatedForm = $state<number | null>(null);
  let formKind = $state('mail');
  let formTitle = $state('');
  let formFrom = $state('');
  let formDate = $state('');
  let relatedTitleInput: HTMLTextAreaElement | undefined = $state();
  /** 種類ごとの書き方の例。種類の欄を狭く保つため、「その他」の説明もここに出す */
  const FORM_HINTS: Record<string, { title: string; from: string }> = {
    mail: { title: 'メールの件名', from: '差出人・宛先' },
    event: { title: '予定名', from: '相手・主催' },
    chat: { title: 'スレッド名・チャンネル名', from: 'ツール名・相手' },
    other: { title: '内容（口頭・電話など）', from: '相手' },
  };
  const formHint = $derived(FORM_HINTS[formKind] ?? FORM_HINTS.other);

  function startAddRelated() {
    formKind = 'mail';
    formTitle = '';
    formFrom = '';
    formDate = '';
    relatedForm = -1;
    queueMicrotask(() => relatedTitleInput?.focus());
  }

  function startEditRelated(index: number) {
    const item = task.related[index];
    formKind = item.kind;
    formTitle = item.title;
    formFrom = item.from ?? '';
    formDate = item.date ?? '';
    relatedForm = index;
    queueMicrotask(() => relatedTitleInput?.select());
  }

  /** 関連の一覧を書き戻す。画面の値は反応する入れ物なので、普通のデータに写してから送る */
  function saveRelated(next: RelatedItem[]) {
    send({ related: $state.snapshot(next) as RelatedItem[] });
  }

  function commitRelatedForm() {
    const index = relatedForm;
    if (index === null) return;
    // 件名の欄は折り返して全体を見せるが、貼り付けで入った改行は1行に戻す
    const title = formTitle.replace(/\s*[\r\n]+\s*/g, ' ').trim();
    if (!title) {
      relatedTitleInput?.focus();
      return;
    }
    relatedForm = null;
    // 直すときは元の項目を土台にし、ほかの道具が足した欄を消さない
    const base = index >= 0 ? $state.snapshot(task.related[index]) : {};
    const item: RelatedItem = { ...base, kind: formKind, title };
    const from = formFrom.trim();
    if (from) item.from = from;
    else delete item.from;
    if (formDate) item.date = formDate;
    else delete item.date;
    const same = (r: RelatedItem) =>
      r.kind === item.kind && r.title === item.title && (r.date ?? '') === (item.date ?? '');
    let next: RelatedItem[];
    if (index >= 0) {
      next = task.related.map((r, i) => (i === index ? item : r));
    } else {
      // 同じもの（種類・件名・日付が同じ）は重ねない
      if (task.related.some(same)) return;
      next = [...task.related, item];
    }
    openRelated = [];
    saveRelated(next);
  }

  function onRelatedFormKeydown(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.isComposing) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      commitRelatedForm();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      relatedForm = null;
    }
  }

  /** 関連の項目を削除する。元のメールや予定には触れず、この一覧の記録だけを消す。一覧の並びは先頭から切り出しているので、表示の番号がそのまま全体の番号になる */
  function removeRelated(index: number) {
    const item = $state.snapshot(task.related[index]) as RelatedItem;
    openRelated = [];
    saveRelated(task.related.filter((_, i) => i !== index));
    removed(`関連「${shorten(item.title)}」を削除しました`, () => {
      const key = JSON.stringify(item);
      if (task.related.some((r) => JSON.stringify($state.snapshot(r)) === key)) return;
      const next = [...task.related];
      next.splice(Math.min(index, next.length), 0, item);
      saveRelated(next);
    });
  }

  /** 知らせに出す名前。長いものは先頭だけにする */
  function shorten(text: string): string {
    return text.length > 24 ? text.slice(0, 23) + '…' : text;
  }

  /**
   * 消したものを、知らせの「元に戻す」から戻せるようにする。消すたびに確かめるより、
   * すぐ消して戻せるほうが手が止まらない。戻すのは、この作業を開いている間だけ。
   * 離れた作業の中身を後から書き換えると、その間のほかの変更とぶつかる
   */
  function removed(message: string, restore: () => void) {
    const s = session;
    onremoved(message, () => {
      if (!s || session !== s) return false;
      restore();
      return true;
    });
  }

  /** 相手と日付。日付は年まで出す */
  function relatedMeta(item: RelatedItem): string {
    return [item.from, item.date?.replaceAll('-', '/')].filter(Boolean).join('、');
  }

  /** 全文を出している関連の行。見切れた行を押すと、折り返して全部を見せる */
  let openRelated = $state<number[]>([]);
  function toggleRelated(index: number) {
    openRelated = openRelated.includes(index)
      ? openRelated.filter((i) => i !== index)
      : [...openRelated, index];
  }

  /**
   * 関連の行の操作（コピー・編集・削除）。参照やファイルの行と同じく右クリックで出し、
   * 行に触れたときだけ出る「…」からも開ける。行ごとにボタンを並べると一覧が騒がしい
   */
  /** 行を選んでいるときの Ctrl+C。よく使うコピーを、マウスに持ち替えずにできるように */
  function onRelatedItemKeydown(e: KeyboardEvent, item: RelatedItem) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && !window.getSelection()?.toString()) {
      e.preventDefault();
      oncopytext(item.title, '件名');
    }
  }

  /** その種類の検索条件の形。無ければ空 */
  function searchTemplate(item: RelatedItem): string {
    if (item.kind === 'mail') return mailSearchTemplate;
    if (item.kind === 'chat') return chatSearchTemplate.trim();
    return '';
  }

  function relatedMenu(e: MouseEvent, index: number) {
    const item = task.related[index];
    onmenu(e, [
      { label: '件名をコピー', action: () => oncopytext(item.title, '件名') },
      // 同じ件名のやりとりが多いので、差出人や日付まで入れた検索条件も出す。
      // チャットは書き方がツールで違うので、設定で形を書いたときだけ出す
      ...(searchTemplate(item)
        ? [
            {
              label: '検索条件をコピー',
              title: buildSearchQuery(searchTemplate(item), item),
              action: () => oncopytext(buildSearchQuery(searchTemplate(item), item), '検索条件'),
            },
          ]
        : []),
      { label: '編集', action: () => startEditRelated(index) },
      SEPARATOR,
      { label: '削除', action: () => removeRelated(index), danger: true },
    ]);
  }

  const dirty = $derived(Object.keys(changedFields({ status, due, memo }, synced)).length > 0);

  // 打つ手が止まったら保存する
  $effect(() => {
    const changed = changedFields({ status, due, memo }, synced);
    if (Object.keys(changed).length === 0) {
      keptNotice = '';
      return;
    }
    if (keptNotice || !dueSettled(due)) return;
    const timer = setTimeout(autosave, AUTOSAVE_MS);
    return () => clearTimeout(timer);
  });

  let tagInput = $state('');
  let tagFocused = $state(false);
  let tagHighlight = $state(-1);

  const SUGGEST_LIMIT = 6;

  // タグが増えても一覧が長くならないよう、頻度順の上位だけを出す。
  // 絞り込み時は前方一致を優先し、打った文字で始まるタグが埋もれないようにする
  const suggestions = $derived.by(() => {
    const q = tagInput.trim().toLowerCase();
    const pool = alltags.filter((t) => !tags.includes(t));
    if (!q) return pool.slice(0, SUGGEST_LIMIT);
    return pool
      .filter((t) => t.toLowerCase().includes(q))
      .sort(
        (a, b) =>
          Number(b.toLowerCase().startsWith(q)) - Number(a.toLowerCase().startsWith(q))
      )
      .slice(0, SUGGEST_LIMIT);
  });

  function addTag(raw: string) {
    const value = raw.replace(/[,、]/g, '').trim();
    tagInput = '';
    tagHighlight = -1;
    if (!value || tags.includes(value)) return;
    tags.push(value);
    save();
  }

  function removeTag(index: number) {
    const [tag] = tags.splice(index, 1);
    save();
    removed(`タグ「${shorten(tag)}」を外しました`, () => {
      if (tags.includes(tag)) return;
      tags.splice(Math.min(index, tags.length), 0, tag);
      save();
    });
  }

  function onTagKeydown(e: KeyboardEvent) {
    // 日本語変換中の Enter は確定操作なのでタグ追加に使わない
    if (e.isComposing) return;
    if (e.key === 'Enter' || e.key === ',' || e.key === '、') {
      e.preventDefault();
      e.stopPropagation();
      addTag(tagHighlight >= 0 ? suggestions[tagHighlight] : tagInput);
    } else if (e.key === 'ArrowDown' && suggestions.length) {
      e.preventDefault();
      e.stopPropagation();
      tagHighlight = Math.min(tagHighlight + 1, suggestions.length - 1);
    } else if (e.key === 'ArrowUp' && suggestions.length) {
      e.preventDefault();
      e.stopPropagation();
      tagHighlight = Math.max(tagHighlight - 1, -1);
    } else if (e.key === 'Backspace' && !tagInput && tags.length) {
      e.stopPropagation();
      removeTag(tags.length - 1);
    } else if (e.key === 'Escape' && (tagInput || tagHighlight >= 0)) {
      // 候補を閉じるだけ。空のときは通常どおり上位へ渡す
      e.stopPropagation();
      tagInput = '';
      tagHighlight = -1;
    }
  }

  function onTagBlur() {
    tagFocused = false;
    if (tagInput.trim()) addTag(tagInput);
  }

  // 手動なのに値が無い状態は「未設定」とみなし、やることがあれば自動計算に戻す
  const manualMode = $derived(
    checklist.length === 0 || (progressMode === 'manual' && manualProgress !== null)
  );

  // 表示用の進捗（ローカル編集を即時反映）
  const localProgress = $derived.by(() => {
    if (manualMode) return manualProgress;
    const ests = checklist.map((i) => i.estimate_min).filter((e): e is number => e != null);
    const avg = ests.length ? Math.max(1, Math.round(ests.reduce((a, b) => a + b, 0) / ests.length)) : 1;
    const w = (i: ChecklistItem) => Math.max(1, i.estimate_min ?? avg);
    const total = checklist.reduce((a, i) => a + w(i), 0);
    const done = checklist.filter((i) => i.done).reduce((a, i) => a + w(i), 0);
    return Math.round((done * 100) / Math.max(1, total));
  });
  const localRemaining = $derived.by(() => {
    const rest = checklist.filter((i) => !i.done && i.estimate_min != null);
    if (!checklist.some((i) => i.estimate_min != null)) return null;
    return rest.reduce((a, i) => a + (i.estimate_min ?? 0), 0);
  });

  /** 今の作業へ保存を送る。保存できたら true */
  function send(patch: MetaPatch, quiet = false): Promise<boolean> {
    const s = session;
    if (!s) return Promise.resolve(false);
    const target = s.task;
    inflight++;
    const result = saving.then(async () => {
      try {
        const rev = await onsave(target, { ...patch, baseRev: s.rev }, quiet);
        if (rev) s.rev = rev;
        if (s === session) {
          saveFailed = !rev;
          if (rev) {
            const { status: st, due: d, memo: m } = patch;
            synced = {
              status: st ?? synced.status,
              due: d === undefined ? synced.due : (d ?? ''),
              memo: m ?? synced.memo,
            };
          }
        }
        return rev !== null;
      } finally {
        inflight--;
      }
    });
    saving = result.then(
      () => {},
      () => {}
    );
    return result;
  }

  /** その場で保存する欄の変更を送る */
  function save() {
    send(
      $state.snapshot({
        tags,
        checklist,
        manualProgress,
        progressMode,
        onHold,
        links,
        // ほかでの変更とぶつかっている書きかけは、ついでに上書きしない
        ...(keptNotice ? {} : draftPatch()),
      })
    );
  }

  /** ★ は優先度だけを送る。まとめて送ると、ほかの道具が書いた段階まで書き換えてしまう */
  async function toggleStar() {
    const s = session;
    starred = !starred;
    const ok = await send({ priority: starred ? PRIORITY_HIGH : null });
    // 保存できなかったら、付いたように見せたままにしない
    if (!ok && s && s === session) starred = isPriority(s.task);
  }

  function draftPatch(): MetaPatch {
    const changed = changedFields(localFields(), synced);
    return 'due' in changed ? { ...changed, due: changed.due || null } : changed;
  }

  function autosave() {
    if (keptNotice || !isDirty()) return;
    send(draftPatch(), true);
  }

  /** 保存ボタン。知らせを読んだうえで押すので、ぶつかった欄も手元の値で上書きする */
  function saveDrafts() {
    if (!isDirty()) return;
    keptNotice = '';
    send(draftPatch());
  }

  function onDueBlur() {
    // 年を打ちかけのまま離れたときは、元の期限に戻す
    if (!dueSettled(due)) due = synced.due;
    autosave();
  }

  /** フォルダを動かす前に親が呼ぶ。書きかけが残っていなければ true */
  export async function flush(): Promise<boolean> {
    autosave();
    await saving;
    return !isDirty();
  }

  function setMode(mode: ProgressMode) {
    if (progressMode === mode) return;
    // 手動へ切り替えたときに数値が消えないよう、その時点の計算値を引き継ぐ
    if (mode === 'manual' && manualProgress === null) {
      manualProgress = localProgress ?? 0;
    }
    progressMode = mode;
    save();
  }

  // やることの文言も後から直せる。作業名の編集と同じ作法
  let editingItem = $state(-1);
  let editingText = $state('');
  let editingInput: HTMLInputElement | undefined = $state();

  function startEditItem(index: number) {
    editingItem = index;
    editingText = checklist[index].text;
    queueMicrotask(() => editingInput?.select());
  }

  // Enter で確定すると入力欄が外れて blur も発火するため、二重実行を防ぐ
  function commitEditItem() {
    if (editingItem < 0) return;
    const index = editingItem;
    editingItem = -1;
    const next = editingText.trim();
    // 空にするのは削除ではなく打ち間違いとみなし、元の文言を残す
    if (next && next !== checklist[index].text) {
      checklist[index].text = next;
      save();
    }
  }

  function onEditItemKeydown(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.key === 'Enter') commitEditItem();
    if (e.key === 'Escape') editingItem = -1;
  }

  // ネットワーク越しの共有フォルダはエクスプローラーが出るまで数秒かかる。
  // その間に反応が無いと押し直され、窓が何枚も開く。open_path はシェルが
  // 要求を受け取った時点で戻るため、完了は戻り値では分からない。
  // 代わりに、相手のウィンドウが出てこちらが焦点を失うのを合図にする。
  // かかる時間は場所によって桁が違うので、固定の待ち時間では合わせられない

  /** 開かなかったときに押し直せなくならないための保険 */
  const OPEN_GUARD_MS = 8000;
  /** これより速く開くなら手応えは要らない。出してすぐ消すとちらつくだけ */
  const BUSY_DELAY_MS = 300;
  /** 一度出したら最低これだけは残す。出た直後に消えると瞬きに見える */
  const BUSY_MIN_MS = 400;

  // 連打の抑止（押した瞬間から）と、表示（遅らせる）は別物として持つ。
  // 同じ場所を2件登録できるので、URL ではなく行そのもので覚える
  let opening = $state(-1);
  let busyRow = $state(-1);
  let shownAt = 0;
  let guardTimer: ReturnType<typeof setTimeout> | undefined;
  let showTimer: ReturnType<typeof setTimeout> | undefined;
  let hideTimer: ReturnType<typeof setTimeout> | undefined;

  function clearOpening() {
    if (opening < 0) return;
    opening = -1;
    clearTimeout(guardTimer);
    clearTimeout(showTimer);
    if (busyRow < 0) return;
    const shownFor = performance.now() - shownAt;
    if (shownFor >= BUSY_MIN_MS) {
      busyRow = -1;
    } else {
      hideTimer = setTimeout(() => (busyRow = -1), BUSY_MIN_MS - shownFor);
    }
  }

  function requestOpenLink(index: number) {
    if (opening === index) return;
    clearTimeout(guardTimer);
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    opening = index;
    busyRow = -1;
    showTimer = setTimeout(() => {
      busyRow = index;
      shownAt = performance.now();
    }, BUSY_DELAY_MS);
    guardTimer = setTimeout(clearOpening, OPEN_GUARD_MS);
    onopenlink(links[index].url);
  }

  // 参照リンク。やることと同じく、操作のたびに保存する
  function addLink() {
    const url = newLinkUrl.trim();
    if (!url) return;
    links.push({ url, label: '' });
    newLinkUrl = '';
    save();
  }

  function removeLink(index: number) {
    // 行が詰まると位置がずれるため、進行中の目印は落とす
    opening = -1;
    busyRow = -1;
    const [link] = $state.snapshot(links.splice(index, 1));
    save();
    removed(`参照「${shorten(link.label || link.url)}」を削除しました`, () => {
      links.splice(Math.min(index, links.length), 0, link);
      save();
    });
  }

  // 編集は表示名と URL の両方。鉛筆が片方だけを指すと、どちらが変わるのか
  // 押す前に分からない。打ち間違えた URL を直す手段にもなる
  let editingLink = $state(-1);
  let editingLabel = $state('');
  let editingUrl = $state('');
  let editingLinkInput: HTMLInputElement | undefined = $state();

  function startEditLink(index: number) {
    editingLink = index;
    editingLabel = links[index].label;
    editingUrl = links[index].url;
    queueMicrotask(() => editingLinkInput?.select());
  }

  function commitEditLink() {
    if (editingLink < 0) return;
    const index = editingLink;
    editingLink = -1;
    const url = editingUrl.trim();
    // URL を空にするのは削除ではなく打ち間違いとみなし、元の値を残す
    const label = editingLabel.trim();
    const next = { url: url || links[index].url, label: label === url ? '' : label };
    if (next.url !== links[index].url || next.label !== links[index].label) {
      links[index] = next;
      save();
    }
  }

  function onEditLinkKeydown(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.key === 'Enter') commitEditLink();
    if (e.key === 'Escape') editingLink = -1;
  }

  // やることの操作は待たせず即保存する
  function toggleItem(index: number) {
    checklist[index].done = !checklist[index].done;
    save();
  }
  function removeItem(index: number) {
    const [item] = $state.snapshot(checklist.splice(index, 1));
    save();
    removed(`やること「${shorten(item.text)}」を削除しました`, () => {
      checklist.splice(Math.min(index, checklist.length), 0, item);
      save();
    });
  }
  function addItem() {
    const text = newItemText.trim();
    if (!text) return;
    checklist.push({ text, done: false, estimate_min: null });
    newItemText = '';
    save();
  }
  // 単位つき自由入力("1.5h"/"90m"/"45分"、単位なしは分)を分に正規化して保存
  function setEstimate(index: number, value: string) {
    checklist[index].estimate_min = parseDuration(value);
    save();
  }

  // ステッパー: 15分刻みで増減（ボタンと↑↓キーの両方から使う）
  function stepEstimate(index: number, delta: number) {
    const next = (checklist[index].estimate_min ?? 0) + delta;
    checklist[index].estimate_min = next > 0 ? next : null;
    save();
  }

  function onEstimateKeydown(e: KeyboardEvent, index: number) {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      stepEstimate(index, e.key === 'ArrowUp' ? 15 : -15);
    }
  }
</script>

<!-- 開いた相手のウィンドウが前に出たら、開き終わったとみなす -->
<svelte:window onblur={clearOpening} />

<aside class="panel">
  <header>
    <div class="path-line">
      <span class="mono path" title={task.path}>{task.path}</span>
      <!-- ウィンドウを閉じる ✕ の真下に来るので、同じ記号にせず右のパネルの形で描く -->
      <button class="icon-btn" onclick={onclose} title="詳細を閉じる (Esc)" aria-label="詳細を閉じる">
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
          <rect x="3" y="3" width="18" height="18" rx="2" />
          <!-- 塗った右側が、今開いているこのパネル -->
          <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4z" fill="currentColor" />
        </svg>
      </button>
    </div>
    {#if renaming}
      <div class="rename-row">
        <input
          class="field rename-input"
          bind:this={renameInput}
          bind:value={renameText}
          onkeydown={onRenameKeydown}
          onblur={commitRename}
          aria-label="作業名"
        />
        <span class="rename-hint">
          Enterで確定。フォルダ名{task.date_prefix ? 'の日付以降' : ''}が変わります
        </span>
      </div>
    {:else}
      <h2>
        {#if !task.archived}
          <div class="star-slot"><StarButton on={starred} held={onHold} size={16} onclick={toggleStar} /></div>
        {/if}
        <span class="title-text">{task.name}</span>
        <button class="rename-btn" onclick={startRename} title="名前を変更">
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M12 20h9" />
            <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
          </svg>
        </button>
      </h2>
      <!-- 名前を変えたあとも、前の名前で覚えていれば探し当てられるように -->
      {#if task.previous_name}
        <p class="previous-name" title="名前を変える前の名前">元の名前: {task.previous_name}</p>
      {/if}
    {/if}
    <div class="actions">
      <button class="btn" onclick={() => onopen(task)}>エクスプローラーで開く</button>
      <button class="btn" onclick={() => oncopy(task)}>パスをコピー</button>
      {#if task.archived}
        <!-- ディープアーカイブへの退避はまれで戻しにくいため、カードの右クリックへ置いている -->
        <button class="btn" onclick={() => onreopen(task)}>作業に戻す</button>
      {:else}
        <span class="break"></span>
        <button class="btn primary" onclick={() => oncomplete(task)}>完了してアーカイブ</button>
      {/if}
    </div>
  </header>

  <section class="meta">
    {#if !task.archived}
      <div class="row">
        <span class="label">状態</span>
        <!-- 状態と保留は別軸なので、同じ列に並べて1行に収める -->
        <div class="status-body">
          <div class="seg" role="radiogroup" aria-label="状態">
            <button
              class="seg-btn"
              class:active={status === 'backlog'}
              onclick={() => {
                status = 'backlog';
                autosave();
              }}>未着手</button
            >
            <button
              class="seg-btn"
              class:active={status === 'doing'}
              onclick={() => {
                status = 'doing';
                autosave();
              }}>進行中</button
            >
          </div>
          <label class="hold" title="保留中は放置として印を付けません">
            <input
              type="checkbox"
              checked={onHold}
              onchange={(e) => {
                onHold = e.currentTarget.checked;
                save();
              }}
            />
            保留{#if task.on_hold_since}<span class="hold-since"
                >{relativeDays(task.on_hold_since)}から</span
              >{/if}
          </label>
        </div>
      </div>
    {:else}
      <div class="row">
        <span class="label">完了日</span>
        <span>{fmtDateTime(task.completed_at)}</span>
      </div>
    {/if}
    <!-- アーカイブ済みは完了日が状態を語るため、空の進捗操作は出さない -->
    {#if !task.archived}
    <div class="row progress-row">
      <span class="label">進捗</span>
      <div class="p-body">
        {#if manualMode}
          <div class="p-line">
            <!-- 自動モードのバーと同じく、進んだぶんを左から塗る -->
            <input
              type="range"
              min="0"
              max="100"
              step="5"
              value={manualProgress ?? 0}
              class:unset={manualProgress === null}
              style="--filled: {manualProgress ?? 0}%"
              oninput={(e) => (manualProgress = Number(e.currentTarget.value))}
              onchange={save}
              aria-label="進捗率"
            />
            <span class="p-value mono">
              {manualProgress !== null ? `${manualProgress}%` : '—'}
            </span>
            {#if manualProgress !== null}
              <button
                class="icon-btn"
                onclick={() => {
                  manualProgress = null;
                  save();
                }}
                title={checklist.length > 0 ? '自動計算に戻す' : '進捗をクリア'}
              >
                ✕
              </button>
            {/if}
          </div>
        {:else}
          <div class="p-line">
            <div
              class="bar"
              role="progressbar"
              aria-valuenow={localProgress}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div class="fill" style="width: {localProgress}%"></div>
            </div>
            <span class="p-value mono">{localProgress}%</span>
          </div>
        {/if}
        {#if (localRemaining !== null && localRemaining > 0) || checklist.length > 0}
          <div class="p-meta">
            {#if localRemaining !== null && localRemaining > 0}
              <span>残り{fmtMinutes(localRemaining)}</span>
            {/if}
            {#if checklist.length > 0}
              <span class="mode-seg" role="radiogroup" aria-label="進捗の計算方法">
                <button
                  class="mode-btn"
                  class:active={progressMode === 'auto'}
                  onclick={() => setMode('auto')}
                  title="やることの消化から自動計算">自動</button
                >
                <button
                  class="mode-btn"
                  class:active={progressMode === 'manual'}
                  onclick={() => setMode('manual')}
                  title="スライダーで手動入力">手動</button
                >
              </span>
            {/if}
          </div>
        {/if}
      </div>
    </div>
    {/if}
    <div class="row tag-row">
      <span class="label">タグ</span>
      <div class="tag-field" class:focused={tagFocused}>
        <div class="chips">
          {#each tags as tag, i (tag)}
            <span class="chip">
              {tag}
              <button class="chip-x" onclick={() => removeTag(i)} aria-label="{tag} を外す">✕</button>
            </span>
          {/each}
          <input
            class="tag-input"
            bind:value={tagInput}
            placeholder={tags.length ? '' : 'タグを追加'}
            onkeydown={onTagKeydown}
            onfocus={() => (tagFocused = true)}
            onblur={onTagBlur}
            aria-label="タグを追加"
          />
        </div>
        {#if tagFocused && suggestions.length > 0}
          <ul class="suggest">
            {#each suggestions as s, i (s)}
              <li>
                <button
                  class:active={i === tagHighlight}
                  onmousedown={(e) => e.preventDefault()}
                  onclick={() => addTag(s)}
                >
                  {s}
                </button>
              </li>
            {/each}
          </ul>
        {/if}
      </div>
    </div>
    <!-- 完了した作業の期限は過ぎた予定なので、付いていたときだけ記録として読ませる -->
    {#if !task.archived}
      <div class="row">
        <span class="label">期限</span>
        <input
          class="field due"
          class:empty={!due}
          type="date"
          bind:value={due}
          onblur={onDueBlur}
        />
      </div>
    {:else if task.due}
      <div class="row">
        <span class="label">期限</span>
        <span>{task.due.replaceAll('-', '/')}</span>
      </div>
    {/if}
    <!-- 中身を読んだほかの道具が書いた要約。自分で書く補足とは分け、上に置いて先に読ませる。
         まだ無い作業でも、見出しの下の鉛筆から自分で書けるよう、行は常に出す（関連とそろえる） -->
    <div class="row summary-row">
        <div class="summary-label">
          <span class="label">要約</span>
          {#if task.summary}
          <button class="expand" onclick={() => (summaryExpanded = true)} title="要約を大きく開いて編集" aria-label="要約を大きく開いて編集">
            <svg
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M12 20h9" />
              <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
            </svg>
          </button>
          {/if}
        </div>
        <div class="summary">
          {#if summaryBody}
            <p
              class="summary-text"
              class:clamped={!showAllBody}
              style="--summary-lines: {SUMMARY_LINES}"
              bind:this={summaryBodyEl}
            >{summaryBody}</p>
            {#if summaryCut && !summaryFull}
              <button class="more-link" aria-expanded={bodyOpen} onclick={() => (bodyOpen = !bodyOpen)}
                >{bodyOpen ? '閉じる' : '続きを読む'}</button
              >
            {/if}
          {:else}
            <!-- 空の欄は、状態ではなく次にできることを見せる（タグの「タグを追加」、関連の「関連を追加」とそろえる） -->
            <button class="empty-action" onclick={() => (summaryExpanded = true)}>要約を追加</button>
          {/if}
          {#if task.summary_at}
            <p class="summary-meta">
              {fmtDateTime(task.summary_at)} の要約{#if summaryOutdated}<span class="outdated"
                  >・そのあとファイルが更新されています</span
                >{/if}
            </p>
          {/if}
        </div>
      </div>
    <!-- 関連するメール・予定・チャット。要約とは別の欄で持つので、要約が無くても出る。
         まだ無い作業でも、見出しの下の「＋」から足せる -->
    {#snippet relatedEditor()}
      {#if relatedForm !== null}
        <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
        <div class="related-form" role="group" aria-label="関連の項目" onkeydown={onRelatedFormKeydown}>
          <!-- 件名はいちばん長いので1行を使い、長ければ折り返して全体を見せる -->
          <textarea
            class="field related-title"
            rows="1"
            bind:this={relatedTitleInput}
            bind:value={formTitle}
            placeholder={formHint.title}
            aria-label="件名"
          ></textarea>
          <div class="related-form-line">
            <select class="field related-kind" bind:value={formKind} aria-label="種類">
              <option value="mail">メール</option>
              <option value="event">予定</option>
              <option value="chat">チャット</option>
              <option value="other">その他</option>
              {#if !['mail', 'event', 'chat', 'other'].includes(formKind)}
                <option value={formKind}>{formKind}</option>
              {/if}
            </select>
            <input class="field" bind:value={formFrom} placeholder={formHint.from} aria-label="相手" />
          </div>
          <div class="related-form-line">
            <input class="field related-date" type="date" bind:value={formDate} aria-label="日付" />
            <div class="related-form-buttons">
              <button class="btn" onclick={() => (relatedForm = null)}>やめる</button>
              <button class="btn primary" onclick={commitRelatedForm} disabled={!formTitle.trim()}
                >{relatedForm >= 0 ? '保存' : '追加'}</button
              >
            </div>
          </div>
        </div>
      {/if}
    {/snippet}
    <div class="row related-row-wrap">
        <!-- 足す入口は、要約の鉛筆と同じく見出しの下に置く -->
        <div class="summary-label">
          <span class="label">関連</span>
          {#if task.related.length}
          <button class="expand" onclick={startAddRelated} title="関連を追加" aria-label="関連を追加">
            <svg
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              aria-hidden="true"
            >
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
          {/if}
        </div>
        <div class="summary">
          <ul class="related" aria-label="関連するメール・予定・チャット">
            {#each relatedShown as item, i (i)}
              {#if relatedForm === i}
                <li>{@render relatedEditor()}</li>
              {:else}
              <li class="related-row" oncontextmenu={(e) => relatedMenu(e, i)}>
                <!-- 押すと見切れた部分まで見せる。コピーと外すは右端のボタンに分ける -->
                <button
                  class="related-item"
                  class:open={openRelated.includes(i)}
                  aria-expanded={openRelated.includes(i)}
                  onclick={() => toggleRelated(i)}
                  onkeydown={(e) => onRelatedItemKeydown(e, item)}
                  title={openRelated.includes(i)
                    ? '押すと1行に戻す。右クリックでコピー・編集・削除'
                    : [item.title, relatedMeta(item), '右クリックでコピー・編集・削除'].filter(Boolean).join('\n')}
                >
                  <svg
                    class="related-icon"
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    {#if item.kind === 'mail'}
                      <rect x="3" y="5" width="18" height="14" rx="2" />
                      <path d="m3 7 9 6 9-6" />
                    {:else if item.kind === 'chat'}
                      <!-- 吹き出し。どのツールかは相手の欄に書く。各社のロゴは使わない -->
                      <path d="M21 12a8 8 0 0 1-11.8 7L4 20l1.1-4.2A8 8 0 1 1 21 12Z" />
                    {:else if item.kind === 'event'}
                      <rect x="3" y="4" width="18" height="17" rx="2" />
                      <path d="M16 2v4M8 2v4M3 10h18" />
                    {:else}
                      <!-- その他（口頭・電話など）と、知らない種類。付箋の印。鎖だとリンクに見える -->
                      <path d="M15 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10l6-6V5a2 2 0 0 0-2-2h-4" />
                      <path d="M15 21v-4a2 2 0 0 1 2-2h4" />
                    {/if}
                  </svg>
                  <span class="related-text"
                    >{item.title}{#if relatedMeta(item)}<span class="related-meta">{relatedMeta(item)}</span>{/if}</span
                  >
                </button>
                <!-- よく使うコピーだけは1回で押せるよう表に出し、編集と削除は「…」の中にしまう -->
                <button
                  class="related-action"
                  onclick={() => oncopytext(item.title, '件名')}
                  aria-label="件名をコピー"
                  title="件名をコピー（Ctrl+C でも）"
                >
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <rect x="9" y="9" width="12" height="12" rx="2" />
                    <path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" />
                  </svg>
                </button>
                <button
                  class="related-action"
                  onclick={(e) => relatedMenu(e, i)}
                  aria-label="この関連の操作"
                  title="編集・削除など"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <circle cx="5" cy="12" r="1.6" />
                    <circle cx="12" cy="12" r="1.6" />
                    <circle cx="19" cy="12" r="1.6" />
                  </svg>
                </button>
              </li>
              {/if}
            {/each}
          </ul>
          {#if task.related.length === 0 && relatedForm === null}
            <button class="empty-action" onclick={startAddRelated}>関連を追加</button>
          {/if}
          {#if relatedExtra > 0 && !summaryFull}
            <button class="more-link" aria-expanded={relatedOpen} onclick={() => (relatedOpen = !relatedOpen)}
              >{relatedOpen ? '閉じる' : `ほか${relatedExtra}件`}</button
            >
          {/if}
          {#if relatedForm === -1}{@render relatedEditor()}{/if}
        </div>
      </div>
    {#if summaryExpanded}
      <SummaryEditor
        value={task.summary}
        title={task.name}
        onsave={saveSummary}
        onclose={() => (summaryExpanded = false)}
      />
    {/if}
  </section>


  <section class="checklist">
    <h3>やること</h3>
    {#if checklist.length === 0 && !task.archived}
      <p class="hint">追加すると、消化状況から進捗を自動計算します</p>
    {/if}

    {#if checklist.length > 0}
      <ul class="items">
        {#each checklist as item, i (i)}
          <li class:done={item.done}>
            <input
              type="checkbox"
              checked={item.done}
              onchange={() => toggleItem(i)}
              aria-label={item.text}
            />
            {#if editingItem === i}
              <input
                class="item-edit"
                bind:this={editingInput}
                bind:value={editingText}
                onkeydown={onEditItemKeydown}
                onblur={commitEditItem}
                aria-label="やることの文言"
              />
            {:else}
              <button class="item-text" onclick={() => startEditItem(i)} title="クリックで編集">
                {item.text}
              </button>
            {/if}
            <span class="est-wrap">
              <input
                class="est mono"
                type="text"
                placeholder="見積"
                title="見積。1.5h / 90m / 1h30m / 45分 など。単位なしの数値は分。↑↓で15分刻み"
                value={item.estimate_min != null ? fmtDurationCompact(item.estimate_min) : ''}
                onchange={(e) => setEstimate(i, e.currentTarget.value)}
                onkeydown={(e) => onEstimateKeydown(e, i)}
              />
              <span class="steppers">
                <button
                  class="step"
                  onclick={() => stepEstimate(i, 15)}
                  aria-label="見積を15分増やす"
                  tabindex="-1">▴</button
                >
                <button
                  class="step"
                  onclick={() => stepEstimate(i, -15)}
                  aria-label="見積を15分減らす"
                  tabindex="-1">▾</button
                >
              </span>
            </span>
            <button class="icon-btn" onclick={() => removeItem(i)} aria-label="削除" title="削除">
              ✕
            </button>
          </li>
        {/each}
      </ul>
    {/if}

    <div class="add-row">
      <input
        class="field"
        bind:value={newItemText}
        placeholder="やることを追加（Enter）"
        onkeydown={(e) => e.key === 'Enter' && addItem()}
      />
      <button class="btn" onclick={addItem} disabled={!newItemText.trim()}>追加</button>
    </div>
  </section>

  <!-- 補足はやることの後ろに置く。次に手を動かすことのほうが、書き添えより先に見たい -->
  <section class="meta memo-section">
    <div class="row memo-row">
      <!-- 広げるボタンは「補足」の見出しの下に置き、どの欄のものか読めるようにする -->
      <div class="memo-label">
        <span class="label">補足</span>
        <button
          class="expand"
          onclick={() => (memoExpanded = true)}
          title="大きく開いて編集"
          aria-label="補足を大きく開いて編集"
        >
          <!-- 「広げる」と一目で分かる、四隅へ伸びる矢印（Lucide の expand）。線の太さは他のボタンとそろえる -->
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="m15 15 6 6" />
            <path d="m15 9 6-6" />
            <path d="M21 16v5h-5" />
            <path d="M21 8V3h-5" />
            <path d="M3 16v5h5" />
            <path d="m3 21 6-6" />
            <path d="M3 8V3h5" />
            <path d="M9 9 3 3" />
          </svg>
        </button>
      </div>
      <textarea
        class="field"
        class:nowrap={!memoWrap}
        rows="4"
        wrap={memoWrap ? 'soft' : 'off'}
        bind:value={memo}
        onblur={autosave}
        placeholder="作業名に書ききれない補足"
      ></textarea>
    </div>
    {#if memoExpanded}
      <MemoEditor
        bind:value={memo}
        bind:wrap={memoWrap}
        title={task.name}
        {dirty}
        notice={keptNotice}
        onsave={saveDrafts}
        onclose={() => {
          memoExpanded = false;
          autosave();
        }}
      />
    {/if}
    <!-- 普段は自動で保存する。確かめが要るときと、失敗したときだけ出す -->
    {#if dirty && (keptNotice || saveFailed)}
      <div class="save-row">
        {#if keptNotice}<p class="kept-notice">{keptNotice}</p>{/if}
        <button class="btn primary" onclick={saveDrafts}>変更を保存</button>
      </div>
    {/if}
  </section>

  <!-- フォルダに入れられない置き場所。中身と違い、こちらは手で登録する -->
  <section class="links">
    <h3>参照 {#if links.length}<span class="count">{links.length}</span>{/if}</h3>
    {#if links.length > 0}
      <ul>
        {#each links as link, i (i)}
          <li>
            {#if editingLink === i}
              <!-- 確定は欄ごとではなく、2つを囲むこの箱から焦点が出たとき。
                   欄ごとに閉じると、表示名から場所へ移るだけで編集が終わる -->
              <div
                class="link-edit-rows"
                onfocusout={(e) => {
                  if (e.currentTarget.contains(e.relatedTarget as Node)) return;
                  commitEditLink();
                }}
              >
                <input
                  class="link-edit"
                  bind:this={editingLinkInput}
                  bind:value={editingLabel}
                  onkeydown={onEditLinkKeydown}
                  placeholder="表示名（省略可）"
                  aria-label="参照の表示名"
                />
                <input
                  class="link-edit mono"
                  bind:value={editingUrl}
                  onkeydown={onEditLinkKeydown}
                  aria-label="参照の場所"
                />
              </div>
            {:else}
              <!-- 種類のアイコン。フォルダの中身と同じく、名前を読まずに行き先が分かる -->
              <svg
                class="link-icon"
                class:spinning={busyRow === i}
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                {#if busyRow === i}
                  <!-- 開くまで数秒かかるので、その間はここが回って動きを出す -->
                  <path d="M21 12a9 9 0 1 1-6.2-8.6" />
                {:else if linkKind(link.url) === 'web'}
                  <circle cx="12" cy="12" r="9" />
                  <path d="M3 12h18" />
                  <path d="M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18" />
                {:else if linkKind(link.url) === 'file'}
                  <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" />
                  <path d="M14 3v5h5" />
                {:else}
                  <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
                {/if}
              </svg>
              <button
                class="link-open"
                title="{link.url}&#10;右クリックでコピー"
                onclick={() => requestOpenLink(i)}
                oncontextmenu={(e) => onlinkcontext(e, link)}
              >
                {linkLabel(link)}
              </button>
              {#if busyRow === i}
                <!-- 回転が使えない環境向け。既定では隠れている -->
                <span class="link-opening">開いています…</span>
              {/if}
              <button
                class="icon-btn"
                onclick={() => startEditLink(i)}
                aria-label="この参照を編集"
                title="表示名と場所を編集">✎</button
              >
              <button
                class="icon-btn"
                onclick={() => removeLink(i)}
                aria-label="削除"
                title="削除">✕</button
              >
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
    <div class="add-row">
      <input
        class="field"
        bind:value={newLinkUrl}
        placeholder="https://… または \\サーバー\共有\フォルダ"
        onkeydown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter' && !e.isComposing) addLink();
        }}
      />
      <button class="btn" onclick={addLink}>追加</button>
    </div>
  </section>

  <section class="files">
    <h3>フォルダの中身 <span class="count">{listing.entries.length} 項目</span></h3>
    {#if listing.entries.length === 0}
      <p class="empty">まだファイルがありません</p>
    {:else}
      <ul>
        {#each listing.entries as entry (entry.rel)}
          {@const depth = entry.rel.split('\\').length - 1}
          <li>
            <!-- 一覧はフォルダの直後にその中身が並ぶ。字下げなら幅が足りず
                 パスが削られても「中にある」ことだけは消えずに残る -->
            <button
              class="frow"
              style="--depth: {depth}"
              onclick={() => onopenentry(task, entry)}
              oncontextmenu={(e) => onentrycontext(e, task, entry)}
              title={entry.is_dir ? `${entry.rel} をエクスプローラーで開く` : `${entry.rel} を開く`}
            >
              {#if entry.icon}
                <img class="ficon" src={entry.icon} alt="" width="16" height="16" />
              {:else}
                <span class="ficon">{entry.is_dir ? '▸' : '·'}</span>
              {/if}
              <!-- 親フォルダは字下げと1つ上の行が示すので、名前だけを出す。
                   完全なパスは title で読める -->
              <span class="fname">{entry.rel.slice(entry.rel.lastIndexOf('\\') + 1)}</span>
              <span class="fmeta mono">
                {entry.is_dir ? '' : fmtSize(entry.size)}
              </span>
              <span class="fmeta mono">{fmtDateTime(entry.modified).slice(5)}</span>
            </button>
          </li>
        {/each}
      </ul>
      {#if listing.count_capped || listing.deeper_omitted}
        <p class="omitted">
          {#if listing.count_capped}件数が多いため、途中までを表示しています。{/if}
          {#if listing.deeper_omitted}深い階層のフォルダは省略しています。{/if}
          すべて見るにはエクスプローラーで開いてください。
        </p>
      {/if}
    {/if}
  </section>
</aside>

<style>
  .panel {
    /* 幅は親が持つ。左端の仕切りで変えられ、ボード側には最低限の幅を残す */
    width: var(--panel-width, 340px);
    max-width: calc(100% - 360px);
    flex: none;
    background: var(--surface);
    border-left: 1px solid var(--line);
    display: flex;
    flex-direction: column;
    overflow-y: auto;
  }

  header {
    padding: 14px 16px 12px;
    border-bottom: 1px solid var(--line);
  }
  .path-line {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 6px;
  }
  .path {
    flex: 1;
    font-size: 10.5px;
    color: var(--ink-3);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    direction: rtl;
    text-align: left;
  }
  .icon-btn {
    border: none;
    background: none;
    color: var(--ink-2);
    padding: 2px 6px;
    border-radius: 4px;
    flex: none;
  }
  .icon-btn:hover {
    background: var(--surface-2);
    color: var(--ink);
  }
  .icon-btn svg {
    display: block;
  }
  h2 {
    margin: 0 0 10px;
    font-size: 16px;
    line-height: 1.35;
    word-break: break-all;
    display: flex;
    align-items: baseline;
    gap: 6px;
  }
  .title-text {
    flex: 1;
  }
  /* ★ の左端を下のボタンの列にそろえ、高さは名前の1行目に収める */
  .star-slot {
    flex: none;
    align-self: flex-start;
    height: 22px;
    margin: -1px -2px 0 -4px;
  }
  .rename-btn {
    flex: none;
    border: none;
    background: none;
    color: var(--ink-3);
    padding: 2px 4px;
    border-radius: 4px;
    line-height: 0;
    opacity: 0;
    transition: opacity 0.12s ease;
  }
  header:hover .rename-btn,
  .rename-btn:focus-visible {
    opacity: 1;
  }
  .rename-btn:hover {
    color: var(--ink);
    background: var(--surface-2);
  }
  .rename-row {
    margin: 0 0 10px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .rename-input {
    font-size: 15px;
    font-weight: 600;
    padding: 5px 9px;
  }
  .rename-hint {
    font-size: 10.5px;
    color: var(--ink-3);
  }
  .previous-name {
    margin: -6px 0 10px;
    font-size: 11px;
    color: var(--ink-3);
  }
  .row.summary-row {
    align-items: start;
  }
  .summary-label {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 6px;
    padding-top: 2px;
  }
  /* 一覧では最初の数行だけを出す。続きは拡大画面で読む */
  .summary-text.clamped {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: var(--summary-lines, 4);
    line-clamp: var(--summary-lines, 4);
    overflow: hidden;
  }
  .more-link {
    margin-top: 2px;
    padding: 0;
    border: none;
    background: none;
    font: inherit;
    font-size: 11.5px;
    color: var(--ink-2);
    text-decoration: underline;
    cursor: pointer;
  }
  .more-link:hover {
    color: var(--ink);
  }
  .related {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .related-row {
    display: flex;
    align-items: flex-start;
    gap: 2px;
  }
  .related-item {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 4px 6px;
    margin-left: -6px;
    border: none;
    border-radius: 6px;
    background: none;
    font: inherit;
    font-size: 12px;
    color: var(--ink);
    text-align: left;
    cursor: pointer;
  }
  .related-item:hover {
    background: var(--surface-2);
  }
  .related-icon {
    flex: none;
    color: var(--ink-3);
  }
  .related-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* 押して開いた行は、見切れていた部分まで折り返して出す */
  .related-item.open {
    align-items: flex-start;
  }
  .related-item.open .related-icon {
    margin-top: 2px;
  }
  .related-item.open .related-text {
    white-space: normal;
    overflow-wrap: anywhere;
  }
  /* コピーは、行に触れたときと、キーボードで選んだときだけ出す。常に並ぶと一覧が騒がしい */
  /* 空の欄で押せる、次の操作。入力欄の案内文と同じ薄さで、触れたときだけ押せると分かる */
  .empty-action {
    align-self: flex-start;
    margin: 0 0 0 -6px;
    padding: 2px 6px;
    border: none;
    border-radius: 6px;
    background: none;
    font: inherit;
    font-size: 12.5px;
    color: var(--ink-3);
    cursor: pointer;
  }
  .empty-action:hover {
    background: var(--surface-2);
    color: var(--ink);
  }
  /* 押した行は、青い枠ではなく地の色で示す。一覧の中で枠が浮かないように */
  .related-item:focus-visible {
    outline: none;
    background: var(--surface-2);
  }
  .related-form {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin: 4px 0;
    padding: 8px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--surface-2);
  }
  .related-form-line {
    display: flex;
    gap: 6px;
  }
  .related-form-line .field,
  .related-title {
    min-width: 0;
    padding: 5px 8px;
    font-size: 12px;
  }
  .related-form-line .field:not(.related-kind, .related-date) {
    flex: 1;
  }
  /* 件名は書いた長さに合わせて伸ばす。Enter は改行ではなく決定に使う */
  textarea.field.related-title {
    resize: none;
    field-sizing: content;
    min-height: calc(1lh + 12px);
    max-height: calc(4lh + 12px);
  }
  .related-kind {
    flex: none;
    width: auto;
  }
  /* 狭いパネルではボタンに幅を譲る */
  .related-date {
    flex: 0 1 140px;
  }
  .related-form-buttons {
    display: flex;
    flex: none;
    gap: 6px;
    margin-left: auto;
  }
  .related-form-buttons .btn {
    white-space: nowrap;
    padding: 4px 10px;
    font-size: 12px;
  }
  .row.related-row-wrap {
    align-items: start;
  }

  .related-meta {
    margin-left: 6px;
    font-size: 11px;
    color: var(--ink-3);
  }
  .related-action {
    flex: none;
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    padding: 0;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--ink-3);
    cursor: pointer;
    opacity: 0;
  }
  .related-row:hover .related-action,
  .related-action:focus-visible {
    opacity: 1;
  }
  .related-action:hover {
    background: var(--surface-2);
    color: var(--ink);
  }

  .summary {
    min-width: 0;
  }
  /* 要約は読むためのもの。長くても欄の中でスクロールし、下の補足を押し出さない */
  .summary-text {
    margin: 0;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    font-size: 12.5px;
    line-height: 1.6;
  }
  .summary-meta {
    margin: 4px 0 0;
    font-size: 10.5px;
    color: var(--ink-3);
  }
  .outdated {
    color: var(--manila-ink);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .actions .btn {
    padding: 5px 10px;
    font-size: 12px;
  }
  /* 主操作の手前で必ず改行する。パネルは幅が狭く、ラベルの長さ次第で
     折り返しの位置が変わるため、成り行きに任せると崩れて見える。
     ボタン自体は文字なりの幅のまま（主操作は色が濃く、伸ばすと帯になる） */
  .actions .break {
    flex-basis: 100%;
    height: 0;
  }

  .meta {
    padding: 12px 16px;
    border-bottom: 1px solid var(--line);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .row {
    display: grid;
    grid-template-columns: 44px 1fr;
    align-items: center;
    gap: 10px;
  }
  .memo-row {
    align-items: start;
  }
  .memo-label {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 6px;
    padding-top: 8px;
  }
  .expand {
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    margin-left: -4px;
    padding: 0;
    border: 1px solid transparent;
    border-radius: 6px;
    background: none;
    color: var(--ink-3);
    cursor: pointer;
  }
  .expand:hover {
    color: var(--ink);
    background: var(--surface-2);
    border-color: var(--line);
  }
  /* タグは区切り記号を覚えずに済むよう、チップと候補で操作する */
  .tag-row {
    align-items: start;
  }
  .tag-field {
    position: relative;
    min-width: 0;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    padding: 4px 6px;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    background: var(--surface);
    min-height: 30px;
  }
  .tag-field.focused .chips {
    outline: 2px solid var(--focus);
    outline-offset: -1px;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    background: var(--manila-soft);
    border: 1px solid var(--manila-tab);
    color: var(--manila-ink);
    border-radius: 99px;
    padding: 1px 4px 1px 9px;
    font-size: 11.5px;
    max-width: 100%;
  }
  .chip-x {
    border: none;
    background: none;
    color: var(--manila-ink-2);
    font-size: 9px;
    line-height: 1;
    padding: 2px 3px;
    border-radius: 99px;
  }
  .chip-x:hover {
    background: var(--manila);
    color: var(--on-solid);
  }
  .tag-input {
    flex: 1;
    min-width: 70px;
    border: none;
    outline: none;
    background: none;
    padding: 2px;
    font-size: 12.5px;
  }
  .suggest {
    position: absolute;
    top: calc(100% + 3px);
    left: 0;
    right: 0;
    z-index: 5;
    list-style: none;
    margin: 0;
    padding: 3px;
    background: var(--surface);
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    box-shadow: var(--shadow-lift);
    max-height: 168px;
    overflow-y: auto;
  }
  .suggest button {
    width: 100%;
    text-align: left;
    border: none;
    background: none;
    padding: 5px 8px;
    border-radius: 5px;
    font-size: 12px;
  }
  .suggest button:hover,
  .suggest button.active {
    background: var(--manila-soft);
  }

  /* 進捗は状態の隣に置き、パネルを開いた時点で見えるようにする */
  .progress-row {
    align-items: center;
  }
  .p-body {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }
  .p-line {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  /* 既定のトラックは濃く「満タン」に見えるため、進捗バーと同じ配色に揃える */
  .p-line input[type='range'] {
    flex: 1;
    min-width: 0;
    height: 5px;
    appearance: none;
    background: linear-gradient(
      to right,
      var(--manila) var(--filled, 0%),
      var(--slate-soft) var(--filled, 0%)
    );
    border-radius: 99px;
  }
  .p-line input[type='range']::-webkit-slider-thumb {
    appearance: none;
    width: 13px;
    height: 13px;
    border-radius: 50%;
    background: var(--manila);
    border: 2px solid var(--surface);
    box-shadow: 0 0 0 1px var(--line-strong);
    cursor: pointer;
  }
  /* 未設定のときは、0% と読み違えないよう、つまみを薄くして置いてあるだけに見せる */
  .p-line input[type='range'].unset::-webkit-slider-thumb {
    background: var(--slate-soft);
  }
  .p-value {
    width: 38px;
    text-align: right;
    font-size: 11.5px;
    color: var(--ink-2);
    flex: none;
  }
  .p-meta {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 11px;
    color: var(--ink-3);
  }
  .p-meta .mode-seg {
    margin-left: auto;
  }
  .memo-row .label {
    padding-top: 7px;
  }
  .label {
    font-size: 12px;
    color: var(--ink-2);
  }
  textarea.field {
    resize: vertical;
    line-height: 1.5;
  }
  /* 補足は書いた量に合わせて伸ばす。長くなったら欄の中でスクロールする。
     field-sizing に対応していない環境では rows の高さのまま動く */
  .memo-row textarea.field {
    field-sizing: content;
    min-height: calc(4lh + 16px);
    /* 欄が伸びすぎると、下の参照ややることが画面の外へ押し出される。
       長く読み書きするときは拡大ボタンの画面へ移る */
    max-height: min(calc(14lh + 16px), 40vh);
  }
  /* 折り返さないときは横にスクロールし、桁がそろうよう等幅にする。
     幅は欄に固定して、長い行で欄が横に広がらないようにする */
  .memo-row textarea.field.nowrap {
    width: 100%;
    white-space: pre;
    overflow-x: auto;
    font-family: var(--mono);
    /* 横のスクロールバーが出ても、最後の行がその下に隠れないようにする */
    padding-bottom: 16px;
  }
  /* 期限が空のときは、ブラウザが出す yyyy/mm/dd を薄くして入力例として見せる */
  .due.empty:not(:focus) {
    color: var(--ink-3);
  }
  .seg {
    display: inline-flex;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    overflow: hidden;
    width: fit-content;
  }
  .seg-btn {
    border: none;
    background: var(--surface);
    padding: 5px 12px;
    color: var(--ink-2);
  }
  .seg-btn + .seg-btn {
    border-left: 1px solid var(--line-strong);
  }
  .seg-btn.active {
    background: var(--ink);
    color: var(--on-solid);
  }
  .save-row {
    display: flex;
    justify-content: flex-end;
    align-items: center;
    gap: 8px;
  }
  .kept-notice {
    margin: 0;
    flex: 1;
    font-size: 12px;
    color: var(--red);
  }

  /* やること */
  .links {
    padding: 12px 16px;
    border-bottom: 1px solid var(--line);
  }
  .links h3 {
    margin: 0 0 8px;
    font-size: 12px;
    color: var(--ink-2);
    font-weight: 600;
  }
  .links ul {
    list-style: none;
    margin: 0 0 8px;
    padding: 0;
  }
  .links li {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 2px 0;
  }
  .link-icon {
    flex: none;
    color: var(--ink-3);
  }
  .link-icon.spinning {
    color: var(--focus);
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  .link-opening {
    display: none;
    flex: none;
    font-size: 11px;
    color: var(--ink-3);
  }
  /* 動きを抑える設定では回転の代わりに文言で伝える。
     回さないだけにすると、その設定の人だけ手応えが無くなる */
  @media (prefers-reduced-motion: reduce) {
    .link-icon.spinning {
      animation: none;
    }
    .link-opening {
      display: inline;
    }
  }
  /* 開けることが分かるよう下線を出す。長いパスは畳んで、全体は title で読む */
  .link-open {
    flex: 1;
    min-width: 0;
    border: 0;
    padding: 2px 0;
    background: none;
    font: inherit;
    font-size: 12px;
    color: var(--focus);
    text-align: left;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    cursor: pointer;
  }
  .link-open:hover {
    text-decoration: underline;
  }
  .link-edit-rows {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .link-edit {
    flex: 1;
    min-width: 0;
    padding: 1px 4px;
    border: 1px solid var(--focus);
    border-radius: 4px;
    background: var(--surface);
    font: inherit;
    font-size: 12px;
    color: inherit;
  }
  .link-edit:focus {
    outline: none;
  }
  .checklist {
    padding: 12px 16px;
    border-bottom: 1px solid var(--line);
  }
  .checklist h3 {
    margin: 0 0 8px;
    font-size: 12px;
    color: var(--ink-2);
    font-weight: 600;
  }
  .mode-seg {
    display: inline-flex;
    border: 1px solid var(--line-strong);
    border-radius: 6px;
    overflow: hidden;
  }
  .mode-btn {
    border: none;
    background: var(--surface);
    padding: 2px 9px;
    font-size: 10.5px;
    color: var(--ink-2);
  }
  .mode-btn + .mode-btn {
    border-left: 1px solid var(--line-strong);
  }
  .mode-btn.active {
    background: var(--ink);
    color: var(--on-solid);
  }
  .bar {
    flex: 1;
    height: 5px;
    border-radius: 99px;
    background: var(--slate-soft);
    overflow: hidden;
  }
  .fill {
    height: 100%;
    border-radius: 99px;
    background: var(--manila);
    transition: width 0.2s ease;
  }
  .items {
    list-style: none;
    margin: 0 0 8px;
    padding: 0;
  }
  .items li {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 0;
    font-size: 12.5px;
  }
  .items li.done .item-text {
    color: var(--ink-3);
    text-decoration: line-through;
  }
  /* 見た目は本文のまま。編集できることはホバーの下線で示す */
  .item-text {
    flex: 1;
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    color: inherit;
    text-align: left;
    word-break: break-all;
    cursor: text;
  }
  .item-text:hover {
    text-decoration: underline;
  }
  .items li.done .item-text:hover {
    text-decoration: line-through underline;
  }
  .item-edit {
    flex: 1;
    min-width: 0;
    padding: 1px 4px;
    border: 1px solid var(--focus);
    border-radius: 4px;
    background: var(--surface);
    font: inherit;
    color: inherit;
  }
  .item-edit:focus {
    outline: none;
  }
  .status-body {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 10px;
  }
  .hold {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 12px;
    color: var(--ink-2);
    cursor: pointer;
  }
  .hold-since {
    margin-left: 4px;
    font-size: 11px;
    color: var(--ink-3);
  }
  .est-wrap {
    display: inline-flex;
    align-items: stretch;
    flex: none;
  }
  .est {
    width: 62px;
    padding: 2px 6px;
    border: 1px solid var(--line);
    border-radius: 5px 0 0 5px;
    border-right: none;
    font-size: 11px;
    color: var(--ink-2);
    text-align: right;
  }
  .steppers {
    display: flex;
    flex-direction: column;
    border: 1px solid var(--line);
    border-radius: 0 5px 5px 0;
    overflow: hidden;
  }
  .step {
    border: none;
    background: var(--surface-2);
    color: var(--ink-2);
    font-size: 7px;
    line-height: 1;
    padding: 2px 4px;
    flex: 1;
  }
  .step:hover {
    background: var(--slate-soft);
    color: var(--ink);
  }
  .step + .step {
    border-top: 1px solid var(--line);
  }
  .hint {
    margin: 2px 0 8px;
    font-size: 10.5px;
    color: var(--ink-3);
  }
  .add-row {
    display: flex;
    gap: 6px;
  }
  .add-row .field {
    flex: 1;
    padding: 5px 10px;
    font-size: 12px;
  }
  .add-row .btn {
    padding: 5px 12px;
    font-size: 12px;
  }

  .files {
    padding: 12px 16px 16px;
    flex: 1;
  }
  .files h3 {
    margin: 0 0 8px;
    font-size: 12px;
    color: var(--ink-2);
    font-weight: 600;
  }
  .count {
    font-weight: 400;
    color: var(--ink-3);
  }
  .empty {
    color: var(--ink-3);
    font-size: 12px;
  }
  .files ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .files li {
    border-bottom: 1px solid var(--surface-2);
  }
  .frow {
    display: flex;
    align-items: center;
    gap: 7px;
    width: 100%;
    /* --depth はサブフォルダの深さ。字下げで階層を示す */
    padding: 4px 2px 4px calc(2px + var(--depth, 0) * 12px);
    border: 0;
    border-radius: 4px;
    background: none;
    font: inherit;
    font-size: 12px;
    color: inherit;
    text-align: left;
    cursor: pointer;
  }
  .frow:hover {
    background: var(--surface-2);
  }
  .frow:hover .fname {
    text-decoration: underline;
  }
  .frow:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
  .ficon {
    color: var(--manila);
    width: 16px;
    flex: none;
    text-align: center;
  }
  /* 32px で取り出したものを縮めて描くので、拡大率が高い画面でも粗くならない */
  img.ficon {
    height: 16px;
    object-fit: contain;
  }
  .fname {
    flex: 1;
    min-width: 0;
    white-space: nowrap;
    /* 名前が長いとき、はみ出した文字がサイズ・日付の上に描かれるのを防ぐ */
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .omitted {
    margin: 6px 2px 0;
    color: var(--ink-3);
    font-size: 11px;
    line-height: 1.5;
  }
  .fmeta {
    color: var(--ink-3);
    font-size: 10.5px;
    flex: none;
  }
</style>
