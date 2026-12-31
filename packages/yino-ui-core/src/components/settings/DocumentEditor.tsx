import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircleIcon, CheckIcon } from '../../icons';
import * as ipc from '../../ipc';
import { Button, SegmentedControl } from '../ui/controls';
import { Markdown } from '../conversation/Markdown';
import { Banner, Text } from '../ui/surfaces';
import { SettingsHeaderAction, SettingsHeaderStatus } from './SettingsHeaderSlot';

/*
 * 人设与行为准则：直接编辑源文件并原子保存。
 * 两个文档共用同一套读写交互，只按标识区分，避免重复实现。
 *
 * 保存是这一屏唯一的主动作，放在分区标题行右端；已保存状态是说明，
 * 放在说明行右端。两者不再挤成正文里的一枚黑色药丸。
 */

interface DocumentEditorProps {
  /** 文档标识：agents。 */
  documentId: string;
  /** 编辑区占位文案。 */
  placeholder: string;
  /** 保存成功后的联动回调（如刷新人格画像与通知独立灵动岛）。 */
  onSaved?: () => void;
  /** 移动端紧凑模式：去嵌套子顶栏，顶部全宽分段切换。 */
  compact?: boolean;
}

export const DocumentEditor: React.FC<DocumentEditorProps> = ({
  documentId,
  placeholder,
  onSaved,
  compact = false,
}) => {
  const [content, setContent] = useState('');
  const [saved, setSaved] = useState('');
  const [path, setPath] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'preview' | 'source'>('preview');

  const load = useCallback(async () => {
    try {
      const document = await ipc.documentRead(documentId);
      setContent(document.content);
      setSaved(document.content);
      setPath(document.path);
      setError(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '读取文档失败');
    }
  }, [documentId]);

  useEffect(() => {
    void load();
  }, [load]);

  const dirty = content !== saved;
  /** 行数：空内容按一行计。 */
  const lineCount = content.length === 0 ? 1 : content.split('\n').length;

  const save = async () => {
    setBusy(true);
    try {
      await ipc.documentWrite(documentId, content);
      setSaved(content);
      setError(null);
      onSaved?.();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '写入文档失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    /*
     * 整屏铺满：这一屏只有一件东西要写，编辑框因此吃满余下的高度。
     * 根节点是 `flex-1 min-h-0` 的纵向 flex（父级本身就是 flex 容器），
     * 面板与文本框各自再 `flex-1 min-h-0`；父级没有 flex 上下文时退回自然高度。
     */
    <div className="flex flex-1 min-h-0 flex-col gap-3">
      <SettingsHeaderAction>
        <Button
          variant="primary"
          size="sm"
          disabled={busy || !dirty}
          onClick={() => void save()}
        >
          <CheckIcon size={13} />
          {busy ? '写入中' : '保存修改'}
        </Button>
      </SettingsHeaderAction>

      {/*
        只在有未保存内容时给一句提示。保存成功不再回一句「已保存」：
        按钮自身会因为 dirty 变空而禁用，那已经是「没有待保存」的证据，
        再挂一个状态标签反而在标题行右下角多出一块要读的字。
      */}
      <SettingsHeaderStatus>
        {dirty ? (
          <Text tone="tertiary" size="xs">
            有未保存的修改
          </Text>
        ) : null}
      </SettingsHeaderStatus>

      {error !== null && <Banner tone="danger" icon={<AlertCircleIcon size={13} />} title={error} />}

      {compact ? (
        <>
          <SegmentedControl
            label="行为文档视图模式"
            value={mode}
            onChange={setMode}
            className="w-full"
            options={[
              { value: 'preview', label: '预览' },
              { value: 'source', label: '源码' },
            ]}
          />
          <div className="flex-1 min-h-[340px] flex flex-col rounded-[14px] hairline border-border-hairline bg-surface overflow-clip">
            {mode === 'preview' ? (
              <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3.5 select-text">
                {content.trim().length === 0 ? (
                  <Text tone="tertiary" size="row">
                    暂无内容，切换到「源码」即可编写。
                  </Text>
                ) : (
                  <Markdown source={content} />
                )}
              </div>
            ) : (
              <textarea
                value={content}
                spellCheck={false}
                placeholder={placeholder}
                onChange={(event) => setContent(event.target.value)}
                className="flex-1 min-h-0 w-full resize-none bg-transparent px-4 py-3.5 text-row font-mono leading-relaxed text-text-primary placeholder:text-text-placeholder outline-none select-text"
              />
            )}
          </div>
        </>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col rounded-md hairline border-border bg-surface overflow-hidden">
          <div className="shrink-0 flex items-center justify-between gap-2 px-3 py-1.5 bg-surface-sunken/30 hairline-b border-border-hairline">
            <Text tone="tertiary" size="meta">
              {mode === 'preview' ? 'Markdown 预览' : 'Markdown 源码'}
            </Text>
            <SegmentedControl
              label="行为文档视图模式"
              value={mode}
              onChange={setMode}
              options={[
                { value: 'preview', label: '预览' },
                { value: 'source', label: '源码' },
              ]}
            />
          </div>
          <div className="flex-1 min-h-[320px] flex flex-col min-h-0">
            {mode === 'preview' ? (
              <div className="flex-1 min-h-0 overflow-y-auto scroll-visible px-4 py-3.5 select-text">
                {content.trim().length === 0 ? (
                  <Text tone="tertiary" size="row">
                    暂无内容，切换到右上角「源码」即可编写。
                  </Text>
                ) : (
                  <Markdown source={content} />
                )}
              </div>
            ) : (
              <textarea
                value={content}
                spellCheck={false}
                placeholder={placeholder}
                onChange={(event) => setContent(event.target.value)}
                className="flex-1 min-h-0 w-full resize-none bg-transparent px-4 py-3.5 text-row font-mono leading-relaxed text-text-primary placeholder:text-text-placeholder outline-none scroll-visible select-text"
              />
            )}
          </div>
        </div>
      )}

      {/* 计数与源文件单独一行，不覆盖正文 */}
      <div className="flex items-center justify-between gap-3">
        <Text tone="tertiary" size="2xs" className="shrink-0 tabular-nums">
          {content.length} 字符 · {lineCount} 行
        </Text>
        <Text
          tone="tertiary"
          size="2xs"
          mono
          truncate
          className="min-w-0 flex-1 text-right"
          title={path}
        >
          {path}
        </Text>
      </div>
    </div>
  );
};
