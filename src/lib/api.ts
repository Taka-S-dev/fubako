import { invoke } from '@tauri-apps/api/core';
import type { AppConfig, DeepArchiveListing, FolderListing, Locker, MetaPatch, PendingLink, Task } from './types';

/** 保存がほかの書き換えとぶつかって断られたかどうか */
export function isConflict(e: unknown): boolean {
  return String(e) === 'CONFLICT';
}

/** フォルダや中のファイルが開かれていて、移動や名前の変更を断られたかどうか */
export function isInUse(e: unknown): boolean {
  return String(e) === 'IN_USE';
}

/** 保存や移動の失敗を、利用者に見せる文に直す */
export function saveErrorText(e: unknown): string {
  if (isConflict(e)) {
    return 'ほかで書き換えられていたため保存しませんでした。最新の内容を読み込んだので、もう一度操作してください';
  }
  if (isInUse(e)) {
    return 'フォルダを使っているアプリがあります。カードの右クリックの「使っているアプリを調べる」で確かめられます';
  }
  return String(e);
}

export const api = {
  getConfig: () => invoke<AppConfig>('get_config'),
  /** 保存は成功しても伝えることがあれば文言が返る（ホットキーを取られていた等） */
  setConfig: (config: AppConfig) => invoke<string | null>('set_config', { config }),
  takeStartupWarning: () => invoke<string | null>('take_startup_warning'),
  /** fubako:// で届いたリンクのうち、まだ受け取っていない最後の1件。読んだら消える */
  /** 窓を小さくして付箋にする／元の大きさと位置に戻す */
  enterCompact: () => invoke<void>('enter_compact'),
  leaveCompact: () => invoke<void>('leave_compact'),
  takePendingLink: () => invoke<PendingLink | null>('take_pending_link'),
  listTasks: () => invoke<Task[]>('list_tasks'),
  /** 検索中に頼まれたときだけ呼ぶ。普段の一覧には入れない */
  listDeepArchive: () => invoke<DeepArchiveListing>('list_deep_archive'),
  createTask: (name: string, useTemplate: boolean) =>
    invoke<Task>('create_task', { name, useTemplate }),
  /**
   * 保存した中身の指紋を返す。続けて保存するときは、これを baseRev に渡す。
   * 渡さなかった項目は送られない（undefined は JSON にならない）ので、ファイルの値のまま残る
   */
  setTaskMeta: (path: string, patch: MetaPatch) =>
    invoke<string>('set_task_meta', {
      path,
      patch: {
        status: patch.status,
        tags: patch.tags,
        due: patch.due,
        memo: patch.memo,
        checklist: patch.checklist,
        manual_progress: patch.manualProgress,
        progress_mode: patch.progressMode,
        on_hold: patch.onHold,
        priority: patch.priority,
        links: patch.links,
        summary: patch.summary,
        related: patch.related,
        base_rev: patch.baseRev,
      },
    }),
  renameTask: (path: string, name: string) => invoke<string>('rename_task', { path, name }),
  completeTask: (path: string) => invoke<string>('complete_task', { path }),
  importTask: (path: string) => invoke<Task>('import_task', { path }),
  deepArchiveTask: (path: string) => invoke<string>('deep_archive_task', { path }),
  reopenTask: (path: string) => invoke<string>('reopen_task', { path }),
  /**
   * 参照リンクを既定のアプリで開く。開ける形かは Rust 側で絞る。
   * プログラムを起動する見込みがある場合、confirmed を渡すまで 'EXECUTABLE' で拒否される
   */
  openLink: (url: string, confirmed = false) =>
    invoke<void>('open_link', { url, confirmed }),
  openInExplorer: (path: string) => invoke<void>('open_in_explorer', { path }),
  openEntry: (path: string) => invoke<void>('open_entry', { path }),
  listFolder: (path: string) => invoke<FolderListing>('list_folder', { path }),
  /** フォルダとその中を開いているアプリ。管理者として動いているアプリは見えない */
  findLockers: (path: string) => invoke<Locker[]>('find_lockers', { path }),
  getAutostart: () => invoke<boolean>('get_autostart'),
  setAutostart: (enabled: boolean) => invoke<void>('set_autostart', { enabled }),
};
