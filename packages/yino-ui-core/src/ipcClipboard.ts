import { callRaw, isDesktopHost, isNativeHost } from './backend';
import { backendError } from './errors';
import { getHostBridge } from './hostBridge';

/*
 * 剪贴板跨端读写入口。
 *
 * 1. 优先走原生宿主 IPC（桌面走 arboard，移动 Android 走 ClipboardManager），
 *    使用 callRaw 避免本地剪贴板异常误触发远端网关断连探测。
 * 2. 桌面宿主失败时直接上抛，维持既有桌面契约（不回退网页剪贴板）。
 * 3. iOS（WKWebView）、移动浏览器与已探测不支持原生桥接的非桌面宿主，直接在当前用户手势
 *    同步执行期内优先触发网页剪贴板（navigator.clipboard / 隐藏只读 textarea），避免跨两次
 *    await/IPC 往返后丢失瞬时用户激活（Transient User Activation）。
 */

const unsupportedNativeBridges = new WeakSet<object>();

function isIosLikeUserAgent(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent ?? '';
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  // iPadOS 桌面模式 UA 会伪装为 Macintosh，但 maxTouchPoints > 1
  return /Macintosh/i.test(ua) && (navigator.maxTouchPoints ?? 0) > 1;
}

function currentBridgeKey(): object | null {
  const bridge = getHostBridge();
  if (bridge !== null && typeof bridge === 'object') return bridge;
  if (typeof window !== 'undefined' && typeof window === 'object') return window;
  return null;
}

function hasUnsupportedNativeBridge(): boolean {
  const key = currentBridgeKey();
  return key !== null && unsupportedNativeBridges.has(key);
}

function markBridgeUnsupportedIfMissing(failure: unknown): void {
  const key = currentBridgeKey();
  if (key === null) return;
  const message = failure instanceof Error ? failure.message : String(failure ?? '');
  if (message.includes('未启用') || message.includes('unsupported') || message.includes('not found')) {
    unsupportedNativeBridges.add(key);
  }
}

function shouldPreferWebClipboardFirst(): boolean {
  if (isDesktopHost()) return false;
  return !isNativeHost() || isIosLikeUserAgent() || hasUnsupportedNativeBridge();
}

function copyViaHiddenTextarea(text: string): boolean {
  if (typeof document === 'undefined' || document.body === null) return false;

  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const selection = typeof window !== 'undefined' ? window.getSelection() : null;
  const savedRanges: Range[] = [];
  if (selection !== null) {
    for (let i = 0; i < selection.rangeCount; i += 1) {
      savedRanges.push(selection.getRangeAt(i).cloneRange());
    }
  }

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.readOnly = true;
  textarea.inputMode = 'none';
  textarea.setAttribute('aria-hidden', 'true');
  textarea.tabIndex = -1;
  textarea.style.position = 'fixed';
  textarea.style.top = '0';
  textarea.style.left = '0';
  textarea.style.width = '1px';
  textarea.style.height = '1px';
  textarea.style.padding = '0';
  textarea.style.border = '0';
  textarea.style.opacity = '0';
  textarea.style.pointerEvents = 'none';

  document.body.appendChild(textarea);
  let copied = false;
  try {
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    copied = typeof document.execCommand === 'function' && document.execCommand('copy');
  } catch {
    copied = false;
  } finally {
    textarea.remove();
    if (selection !== null) {
      selection.removeAllRanges();
      for (const range of savedRanges) {
        selection.addRange(range);
      }
    }
    if (active !== null && active.isConnected) {
      active.focus({ preventScroll: true });
    }
  }
  return copied;
}

async function writeClipboardWebFallback(text: string): Promise<boolean> {
  const canUseAsyncClipboard =
    typeof navigator !== 'undefined' &&
    navigator.clipboard !== undefined &&
    typeof navigator.clipboard.writeText === 'function' &&
    (typeof window === 'undefined' || window.isSecureContext !== false);

  if (canUseAsyncClipboard) {
    // 在发起任何 await 之前同步触发 writeText，确保保留 iOS WebKit 的瞬时用户手势上下文。
    const writePromise = navigator.clipboard.writeText(text);
    try {
      await writePromise;
      return true;
    } catch {
      // 网页剪贴板在未获焦点或权限受限时继续回退只读选区复制。
    }
  }
  return copyViaHiddenTextarea(text);
}

async function readClipboardWebFallback(): Promise<string | null> {
  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard !== undefined &&
    typeof navigator.clipboard.readText === 'function'
  ) {
    try {
      return await navigator.clipboard.readText();
    } catch {
      return null;
    }
  }
  return null;
}

/** 读取剪贴板文本；剪贴板为空时返回空串。 */
export async function clipboardReadText(): Promise<string> {
  if (shouldPreferWebClipboardFirst()) {
    const fallback = await readClipboardWebFallback();
    if (fallback !== null) return fallback;
    if (!isNativeHost()) {
      throw new Error('当前环境不支持读取剪贴板');
    }
  }
  try {
    return await callRaw<string>('clipboard_read_text');
  } catch (failure) {
    if (!isDesktopHost()) {
      markBridgeUnsupportedIfMissing(failure);
      const fallback = await readClipboardWebFallback();
      if (fallback !== null) return fallback;
    }
    throw backendError(failure);
  }
}

/** 写入剪贴板文本。 */
export async function clipboardWriteText(text: string): Promise<void> {
  if (shouldPreferWebClipboardFirst()) {
    const copied = await writeClipboardWebFallback(text);
    if (copied) return;
    if (!isNativeHost()) {
      throw new Error('当前环境不支持写入剪贴板');
    }
  }
  try {
    await callRaw<void>('clipboard_write_text', { text });
    return;
  } catch (failure) {
    if (!isDesktopHost()) {
      markBridgeUnsupportedIfMissing(failure);
      const copied = await writeClipboardWebFallback(text);
      if (copied) return;
    }
    throw backendError(failure);
  }
}

/** 桌面与移动剪贴板轻量摘要（按需触发，不轮询、不自动上传）。 */
export interface ClipboardSummary {
  kind: 'empty' | 'text' | 'image';
  fingerprint: string;
  preview: string;
  /** 保留原始换行的采样文本（前 2048 字符），供准确分类多行代码/堆栈。 */
  sample?: string;
  lineCount: number;
  charCount: number;
  width: number | null;
  height: number | null;
  /** 轻量图片缩略图 data URL（仅 `image` 类型且编码成功时有值）。 */
  thumbnailDataUrl?: string | null;
}

const EMPTY_CLIPBOARD_SUMMARY: ClipboardSummary = {
  kind: 'empty',
  fingerprint: '',
  preview: '',
  sample: '',
  lineCount: 0,
  charCount: 0,
  width: null,
  height: null,
};

let pendingWebClipboardImage: { blob: Blob; mime: string; fingerprint: string } | null = null;

function imageExtensionFromMime(mime: string): string {
  const lower = mime.toLowerCase();
  if (lower.includes('png')) return 'png';
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('gif')) return 'gif';
  return 'jpg';
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function readWebImageThumbnail(
  blob: Blob,
): Promise<{ width: number | null; height: number | null; thumbnailDataUrl: string | null }> {
  if (typeof createImageBitmap === 'function' && typeof document !== 'undefined') {
    try {
      const bitmap = await createImageBitmap(blob);
      const width = bitmap.width;
      const height = bitmap.height;
      const maxDim = Math.max(width, height, 1);
      const scale = maxDim > 72 ? 72 / maxDim : 1;
      const tw = Math.max(1, Math.round(width * scale));
      const th = Math.max(1, Math.round(height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = tw;
      canvas.height = th;
      const ctx = canvas.getContext('2d');
      let thumbnailDataUrl: string | null = null;
      if (ctx !== null) {
        ctx.drawImage(bitmap, 0, 0, tw, th);
        thumbnailDataUrl = canvas.toDataURL('image/jpeg', 0.78);
      }
      bitmap.close?.();
      return { width, height, thumbnailDataUrl };
    } catch {
      // 无图形上下文或解码失败时退回小图 data URL。
    }
  }
  if (blob.size > 0 && blob.size <= 131_072) {
    try {
      const base64 = await blobToBase64(blob);
      return {
        width: null,
        height: null,
        thumbnailDataUrl: `data:${blob.type || 'image/png'};base64,${base64}`,
      };
    } catch {
      return { width: null, height: null, thumbnailDataUrl: null };
    }
  }
  return { width: null, height: null, thumbnailDataUrl: null };
}

async function inspectClipboardWebFallback(): Promise<ClipboardSummary | null> {
  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard !== undefined &&
    typeof navigator.clipboard.read === 'function'
  ) {
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imageType = item.types.find((type) =>
          /^image\/(png|jpeg|webp|gif)$/i.test(type),
        );
        if (imageType !== undefined) {
          const blob = await item.getType(imageType);
          const fp = `img:${imageType}:${blob.size}`;
          pendingWebClipboardImage = { blob, mime: imageType, fingerprint: fp };
          const meta = await readWebImageThumbnail(blob);
          return {
            kind: 'image',
            fingerprint: fp,
            preview:
              meta.width !== null && meta.height !== null
                ? `图片 ${meta.width}×${meta.height}`
                : '剪贴板图片',
            sample: '',
            lineCount: 0,
            charCount: 0,
            width: meta.width,
            height: meta.height,
            thumbnailDataUrl: meta.thumbnailDataUrl,
          };
        }
      }
      for (const item of items) {
        if (item.types.includes('text/plain')) {
          const textBlob = await item.getType('text/plain');
          const trimmed = (await textBlob.text()).trim();
          if (trimmed.length > 0) {
            pendingWebClipboardImage = null;
            return {
              kind: 'text',
              fingerprint: `text:${trimmed.length}:${trimmed.slice(0, 64)}`,
              preview: trimmed.replace(/\s+/g, ' ').slice(0, 160),
              sample: trimmed.slice(0, 2048),
              lineCount: trimmed.split('\n').length,
              charCount: trimmed.length,
              width: null,
              height: null,
            };
          }
        }
      }
      pendingWebClipboardImage = null;
      return EMPTY_CLIPBOARD_SUMMARY;
    } catch {
      // 回退 readText。
    }
  }
  const text = await readClipboardWebFallback();
  if (text === null) return null;
  const trimmed = text.trim();
  if (trimmed.length === 0) return EMPTY_CLIPBOARD_SUMMARY;
  return {
    kind: 'text',
    fingerprint: `text:${trimmed.length}:${trimmed.slice(0, 64)}`,
    preview: trimmed.replace(/\s+/g, ' ').slice(0, 160),
    sample: trimmed.slice(0, 2048),
    lineCount: trimmed.split('\n').length,
    charCount: trimmed.length,
    width: null,
    height: null,
  };
}

/** 按需检查剪贴板文本或图片摘要。 */
export async function clipboardInspectSummary(): Promise<ClipboardSummary> {
  if (shouldPreferWebClipboardFirst()) {
    const fallback = await inspectClipboardWebFallback();
    if (fallback !== null) return fallback;
    if (!isNativeHost()) {
      return EMPTY_CLIPBOARD_SUMMARY;
    }
  }
  try {
    return await callRaw<ClipboardSummary>('clipboard_inspect_summary');
  } catch (failure) {
    if (!isDesktopHost()) {
      markBridgeUnsupportedIfMissing(failure);
      const fallback = await inspectClipboardWebFallback();
      if (fallback !== null) return fallback;
    }
    throw backendError(failure);
  }
}

/** 将剪贴板图片暂存为附件（桌面、Android 原生与 Web/iOS 兜底共用）。 */
export async function clipboardStageImage(): Promise<{ name: string; path: string; size?: number }> {
  if (isDesktopHost()) {
    return callRaw<{ name: string; path: string; size?: number }>('clipboard_stage_image');
  }
  const stageWebImage = async (): Promise<{ name: string; path: string; size?: number }> => {
    let cached = pendingWebClipboardImage;
    if (
      cached === null &&
      typeof navigator !== 'undefined' &&
      typeof navigator.clipboard?.read === 'function'
    ) {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imageType = item.types.find((type) =>
          /^image\/(png|jpeg|webp|gif)$/i.test(type),
        );
        if (imageType !== undefined) {
          const blob = await item.getType(imageType);
          cached = { blob, mime: imageType, fingerprint: `img:${imageType}:${blob.size}` };
          break;
        }
      }
    }
    if (cached === null) {
      throw new Error('剪贴板中没有可用图片');
    }
    const dataBase64 = await blobToBase64(cached.blob);
    const name = `clipboard.${imageExtensionFromMime(cached.mime)}`;
    const staged = await callRaw<{ name: string; path: string; bytes?: number }>(
      'attachment_stage',
      { name, dataBase64 },
    );
    pendingWebClipboardImage = null;
    return { name: staged.name, path: staged.path, size: staged.bytes ?? cached.blob.size };
  };

  if (shouldPreferWebClipboardFirst()) {
    return stageWebImage();
  }
  try {
    return await callRaw<{ name: string; path: string; size?: number }>('clipboard_stage_image');
  } catch (failure) {
    markBridgeUnsupportedIfMissing(failure);
    return stageWebImage();
  }
}
