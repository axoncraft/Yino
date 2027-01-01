import React, { useState } from 'react';
import { extractReleaseSummary } from '../../releaseNotes';
import { Markdown } from '../conversation/Markdown';
import { SegmentedControl } from './controls';
import { Text } from './surfaces';

export interface ReleaseNotesViewProps {
  /** 更新说明 Markdown 文本（原始 Release 正文或已提取摘要均可）。 */
  notes: string | null | undefined;
  /** 无具体说明时的兜底文案。 */
  emptyFallback?: string;
  /** 正文滚动区最大高度类名；「预览 / 源码」顶栏固定不滚动。 */
  maxHeightClassName?: string;
}

/**
 * 跨端共用的更新说明视图。
 *
 * 复用「行为」页同一套 Markdown 预览（`<Markdown>`）与「预览 / 源码」切换，
 * 仅使用安全 JSX 渲染、不解析原始 HTML；渲染前统一剥离折叠安装说明与产物表。
 */
export const ReleaseNotesView: React.FC<ReleaseNotesViewProps> = ({
  notes,
  emptyFallback = '本次更新包含稳定性改进与体验优化。',
  maxHeightClassName = 'max-h-72',
}) => {
  const [mode, setMode] = useState<'preview' | 'source'>('preview');
  const summary = React.useMemo(() => extractReleaseSummary(notes), [notes]);

  if (summary.length === 0) {
    return (
      <div className="rounded-md bg-surface-sunken px-3.5 py-3 text-xs leading-5 text-text-secondary">
        {emptyFallback}
      </div>
    );
  }

  return (
    <div className="flex flex-col rounded-md hairline border-border bg-surface overflow-hidden">
      <div className="shrink-0 flex items-center justify-between gap-2 px-3 py-1.5 bg-surface-sunken/30 hairline-b border-border-hairline">
        <Text tone="tertiary" size="meta">
          {mode === 'preview' ? 'Markdown 预览' : 'Markdown 源码'}
        </Text>
        <SegmentedControl
          label="更新说明视图模式"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'preview', label: '预览' },
            { value: 'source', label: '源码' },
          ]}
        />
      </div>
      <div className={`${maxHeightClassName} overflow-y-auto scroll-visible`}>
        {mode === 'preview' ? (
          <div className="px-4 py-3.5 select-text">
            <Markdown source={summary} />
          </div>
        ) : (
          <pre className="m-0 px-4 py-3.5 text-xs font-mono leading-relaxed text-text-secondary whitespace-pre-wrap break-words select-text">
            {summary}
          </pre>
        )}
      </div>
    </div>
  );
};
