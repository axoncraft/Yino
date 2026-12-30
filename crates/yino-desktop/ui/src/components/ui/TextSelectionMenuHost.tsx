import React from 'react';
import { ContextMenu, useContextMenu } from '@yino/ui-core/components/ui/ContextMenu';
import { editableHostMenu, findEditableHost, readonlySelectionMenu } from '@yino/ui-core/components/ui/textSelection';
import {
  DOWNLOAD_KIND_ATTR,
  DOWNLOAD_NAME_ATTR,
  DOWNLOAD_SOURCE_ATTR,
  triggerMediaDownload,
} from '@yino/ui-core/components/conversation/mediaDownload';

/*
 * 全局文本与媒体右键菜单宿主：
 * - 命中 `[data-yino-download-source]`（正文图片、音视频、附件、灯箱大图）时优先提供「下载」；
 * - 否则按可编辑宿主或只读选区给出编辑/复制菜单；
 * - 系统自带的 webview 菜单在此统一压掉。
 */

export const TextSelectionMenuHost: React.FC = () => {
  const menu = useContextMenu();

  React.useEffect(() => {
    const handleContextMenu = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      event.preventDefault();

      const downloadable = target.closest<HTMLElement>(`[${DOWNLOAD_SOURCE_ATTR}]`);
      if (downloadable !== null) {
        const source = downloadable.getAttribute(DOWNLOAD_SOURCE_ATTR)?.trim() ?? '';
        if (source.length > 0) {
          const kind = downloadable.getAttribute(DOWNLOAD_KIND_ATTR)?.trim() || '文件';
          const fileName = downloadable.getAttribute(DOWNLOAD_NAME_ATTR)?.trim() || undefined;
          menu.openAt(event.clientX, event.clientY, [
            {
              label: `下载${kind}`,
              action: () => {
                void triggerMediaDownload({ source, fileName }).catch(() => undefined);
              },
            },
          ]);
          return;
        }
      }

      const editable = findEditableHost(target);
      const items = editable === null ? readonlySelectionMenu() : editableHostMenu(editable);
      if (items === null) return;
      menu.openAt(event.clientX, event.clientY, items);
    };
    document.addEventListener('contextmenu', handleContextMenu);
    return () => document.removeEventListener('contextmenu', handleContextMenu);
  }, [menu]);

  if (menu.menu === null) return null;
  return (
    <ContextMenu
      items={menu.menu.items}
      position={menu.menu.position}
      onClose={menu.close}
    />
  );
};
