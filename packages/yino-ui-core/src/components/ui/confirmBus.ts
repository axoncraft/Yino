/*
 * 全局主题确认弹窗调度总线。
 *
 * 桌面端短文本确认不再弹出割裂双主题的 Win32 MessageBox，而是经由单槽挂载的
 * `ConfirmHost` 渲染统一的素宣 / 曜石 `ConfirmDialog`。无宿主挂载时返回 null，
 * 以便单测或无界面环境安全回退。
 */

export type ConfirmTone = 'danger' | 'warning' | 'info';

export interface ThemedConfirmOptions {
  title: string;
  message: string;
  subject?: string | null;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: ConfirmTone;
  danger?: boolean;
  hint?: string;
}

export interface PendingConfirmRequest extends ThemedConfirmOptions {
  id: number;
  tone: ConfirmTone;
  nested: boolean;
  resolve: (confirmed: boolean) => void;
}

type ConfirmPresenter = (request: PendingConfirmRequest | null) => void;

let presenter: ConfirmPresenter | null = null;
let current: PendingConfirmRequest | null = null;
const queue: PendingConfirmRequest[] = [];
let nextId = 1;

function flush(): void {
  if (presenter === null) return;
  if (current === null && queue.length > 0) {
    current = queue.shift() ?? null;
  }
  presenter(current);
}

/** 注册唯一的 ConfirmHost 呈现器；返回卸载清理函数。 */
export function registerConfirmPresenter(next: ConfirmPresenter): () => void {
  presenter = next;
  flush();
  return () => {
    if (presenter === next) {
      presenter = null;
    }
  };
}

/** 结束当前正在展示的确认请求并推进队列。 */
export function settleThemedConfirm(id: number, confirmed: boolean): void {
  if (current === null || current.id !== id) return;
  const active = current;
  current = null;
  active.resolve(confirmed);
  flush();
}

/** 弹出统一主题确认框；未挂载 ConfirmHost 时返回 null。 */
export function presentThemedConfirm(options: ThemedConfirmOptions): Promise<boolean | null> {
  if (presenter === null) {
    return Promise.resolve(null);
  }
  const tone: ConfirmTone = options.tone ?? (options.danger === true ? 'danger' : 'info');
  const nested =
    typeof document !== 'undefined' &&
    document.querySelector('[role="dialog"][aria-modal="true"]') !== null;
  return new Promise<boolean>((resolve) => {
    queue.push({
      ...options,
      id: nextId++,
      tone,
      nested,
      resolve,
    });
    flush();
  });
}
