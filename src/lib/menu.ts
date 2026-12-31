/** 区切り線。項目の並びの中に挟む */
export const SEPARATOR = 'separator' as const;

export interface MenuAction {
  label: string;
  action: () => void;
  /** 取り消しにくい操作。赤で描く */
  danger?: boolean;
  /** マウスを乗せたときに出す文。長い名前を詰めて描くときに、全体をここで読ませる */
  title?: string;
  /**
   * 入り切りを選ぶ項目。値を返す関数を渡すとチェック欄を出し、押してもメニューを閉じない。
   * いくつか続けて選べるようにするため
   */
  checked?: () => boolean;
}

export type MenuItem = MenuAction | typeof SEPARATOR;

export interface OpenMenu {
  x: number;
  y: number;
  items: MenuItem[];
  /** 開いたボタン。その下に出し、もう一度押したら閉じる */
  anchor?: HTMLElement;
}

export function isAction(item: MenuItem): item is MenuAction {
  return item !== SEPARATOR;
}

/**
 * 入力欄と選択中のテキストの上では OS 標準のメニューを残す。
 * コピー・貼り付けと変換候補は、独自メニューでは代われない。
 */
export function wantsNativeMenu(target: EventTarget | null): boolean {
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return true;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  return !window.getSelection()?.isCollapsed;
}
