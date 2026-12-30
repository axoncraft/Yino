import React, { useEffect, useState } from 'react';
import * as ipc from '@yino/ui-core/ipc';
import { Text } from '@yino/ui-core/components/ui/surfaces';
import {
  CameraIcon,
  CopyIcon,
  ImageIcon,
  PaperclipIcon,
  PhoneCallIcon,
} from '@yino/ui-core/icons';
import { registerBackHandler, triggerHaptic } from '../layout/nativeBridge';

/*
 * 移动端输入坞原地展开的附件功能托盘（豆包风格 4 列圆角卡片栅格）。
 *
 * 这里采用 WebView 原地托盘而非原生模态 BottomSheetDialog，原因在于该面板需紧贴输入坞下方
 * 原地展开并与「+ / ×」图标旋转态实时联动，不遮挡对话与输入区；实际拍照、选相册、选文件、
 * 读取剪贴板与触觉反馈仍全部走系统原生桥接，并接入 registerBackHandler 响应系统返回键。
 */

export interface MobileAttachTrayProps {
  open: boolean;
  onClose: () => void;
  onCamera: () => void;
  onAlbum: () => void;
  onFile: () => void;
  onStartVoice: () => void;
  onClipboardText?: (text: string) => void;
}

export const MobileAttachTray: React.FC<MobileAttachTrayProps> = ({
  open,
  onClose,
  onCamera,
  onAlbum,
  onFile,
  onStartVoice,
  onClipboardText,
}) => {
  const [clipboardNotice, setClipboardNotice] = useState<string | null>(null);
  const [readingClipboard, setReadingClipboard] = useState(false);

  useEffect(() => {
    if (!open) {
      setClipboardNotice(null);
      setReadingClipboard(false);
      return undefined;
    }
    return registerBackHandler(() => {
      onClose();
      return true;
    });
  }, [open, onClose]);

  if (!open) return null;

  const handleReadClipboard = async (): Promise<void> => {
    if (readingClipboard) return;
    setReadingClipboard(true);
    setClipboardNotice(null);
    try {
      const raw = await ipc.clipboardReadText();
      const trimmed = raw.trim();
      if (trimmed.length === 0) {
        setClipboardNotice('剪贴板暂无文本内容');
        return;
      }
      onClose();
      onClipboardText?.(trimmed);
    } catch {
      setClipboardNotice('无法读取系统剪贴板，请直接在输入框长按粘贴');
    } finally {
      setReadingClipboard(false);
    }
  };

  const items: Array<{ key: string; label: string; action: () => void; stayOpen?: boolean }> = [
    { key: 'camera', label: '相机', action: onCamera },
    { key: 'album', label: '相册', action: onAlbum },
    { key: 'file', label: '文件', action: onFile },
    {
      key: 'call',
      label: '打电话',
      action: () => {
        onClose();
        onStartVoice();
      },
      stayOpen: true,
    },
    ...(onClipboardText !== undefined
      ? [
          {
            key: 'clipboard',
            label: readingClipboard ? '读取中…' : '剪贴板',
            action: () => {
              void handleReadClipboard();
            },
            stayOpen: true,
          },
        ]
      : []),
  ];

  return (
    <div
      role="region"
      aria-label="更多输入功能"
      className="popover-up-in px-2.5 pt-1 pb-2.5"
    >
      <div className="grid grid-cols-4 sm:grid-cols-5 gap-2.5">
        {items.map((item) => (
          <button
            key={item.key}
            type="button"
            disabled={item.key === 'clipboard' && readingClipboard}
            className="flex flex-col items-center justify-center gap-2 rounded-[16px] bg-surface hairline border-border-hairline shadow-card py-3.5 min-h-[82px] text-meta font-medium text-text-secondary mobile-pressable active:scale-95 disabled:opacity-50"
            onClick={() => {
              triggerHaptic('selection');
              if (!item.stayOpen) onClose();
              item.action();
            }}
          >
            <span className="flex h-7 w-7 items-center justify-center text-text-primary">
              {item.key === 'camera' && <CameraIcon size={22} />}
              {item.key === 'album' && <ImageIcon size={22} />}
              {item.key === 'file' && <PaperclipIcon size={21} />}
              {item.key === 'call' && <PhoneCallIcon size={21} />}
              {item.key === 'clipboard' && <CopyIcon size={21} />}
            </span>
            <span>{item.label}</span>
          </button>
        ))}
      </div>
      {clipboardNotice !== null && (
        <Text tone="secondary" size="micro" className="block pt-2 px-1">
          {clipboardNotice}
        </Text>
      )}
    </div>
  );
};
