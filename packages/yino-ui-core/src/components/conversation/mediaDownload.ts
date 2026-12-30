import { isDesktopHost } from '../../backend';
import { saveAttachmentAs } from '../../ipcAttachment';
import { isAbsoluteMediaPath } from './media';

/*
 * 桌面端内嵌图片、音视频、附件的统一下载属性与触发入口。
 */

export const DOWNLOAD_SOURCE_ATTR = 'data-yino-download-source';
export const DOWNLOAD_NAME_ATTR = 'data-yino-download-name';
export const DOWNLOAD_KIND_ATTR = 'data-yino-download-kind';

export type DownloadMediaKind = '图片' | '视频' | '音频' | '附件';

export interface MediaDownloadTarget {
  source: string;
  fileName?: string;
}

function fileNameFromPath(raw: string): string {
  const clean = raw.split(/[?#]/)[0] ?? raw;
  return clean.split(/[\\/]/).filter(Boolean).pop() ?? '';
}

function hasExtension(name: string): boolean {
  const dot = name.lastIndexOf('.');
  return dot > 0 && dot < name.length - 1;
}

/** 从 Markdown destination 与候选绝对路径解析下载来源与建议文件名。 */
export function resolveDownloadTarget(
  destination: string,
  candidates?: readonly string[],
  alt?: string,
): MediaDownloadTarget | null {
  const absolute = candidates?.find((item) => isAbsoluteMediaPath(item));
  const source = (absolute ?? destination).trim();
  if (source.length === 0) return null;
  const fromPath = fileNameFromPath(source);
  const altTrimmed = alt?.trim() ?? '';
  const fileName =
    altTrimmed.length > 0 && !hasExtension(altTrimmed) && hasExtension(fromPath)
      ? altTrimmed
      : hasExtension(fromPath)
        ? fromPath
        : altTrimmed || fromPath || 'attachment';
  return { source, fileName };
}

let activeSaveDialogs = 0;

/** 当前是否有桌面原生另存为对话框处于打开态（用于阻止悬浮球失焦自动收起）。 */
export function isMediaDownloadActive(): boolean {
  return activeSaveDialogs > 0;
}

/** 触发下载：桌面端走原生另存为对话框，非桌面浏览器预览回退 `<a download>`。 */
export async function triggerMediaDownload(target: MediaDownloadTarget): Promise<string | null> {
  if (isDesktopHost()) {
    activeSaveDialogs += 1;
    try {
      return await saveAttachmentAs(target.source, target.fileName);
    } finally {
      window.setTimeout(() => {
        activeSaveDialogs = Math.max(0, activeSaveDialogs - 1);
      }, 150);
    }
  }
  const anchor = document.createElement('a');
  anchor.href = target.source;
  anchor.download = target.fileName ?? 'attachment';
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  return null;
}
