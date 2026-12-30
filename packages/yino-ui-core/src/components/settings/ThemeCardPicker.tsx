import React from 'react';
import { CheckIcon } from '../../icons';
import type { ThemeId } from '../../types';
import { Text } from '../ui/surfaces';

/** 主题选择卡：缩略图使用 design tokens 描述「素宣 / 曜石 / 跟随系统」形态。 */
const THEME_CARDS: ReadonlyArray<{
  value: ThemeId;
  label: string;
  subtitle: string;
  sidebar: string;
  canvas: string;
  card: string;
  accent: string;
  split?: boolean;
}> = [
  {
    value: 'paper',
    label: '素宣',
    subtitle: '温润宣纸亮色',
    sidebar: 'bg-swatch-paper-sidebar',
    canvas: 'bg-swatch-paper-canvas',
    card: 'bg-swatch-paper-card',
    accent: 'bg-swatch-paper-accent',
  },
  {
    value: 'obsidian',
    label: '曜石',
    subtitle: '深邃暖墨暗色',
    sidebar: 'bg-swatch-obsidian-sidebar',
    canvas: 'bg-swatch-obsidian-canvas',
    card: 'bg-swatch-obsidian-card',
    accent: 'bg-swatch-obsidian-accent',
  },
  {
    value: 'system',
    label: '跟随系统',
    subtitle: '随系统自动切换',
    sidebar: 'bg-swatch-paper-sidebar',
    canvas: 'bg-swatch-paper-canvas',
    card: 'bg-swatch-paper-card',
    accent: 'bg-swatch-obsidian-accent',
    split: true,
  },
];

export interface ThemeCardPickerProps {
  /** 当前主题偏好；尚未加载完成时传 null。 */
  value: ThemeId | null;
  /** 选择新主题回调。 */
  onChange: (next: ThemeId) => void;
  /** 卡片布局：desktop 紧凑横排，mobile 三列自适应。 */
  layout?: 'compact' | 'grid';
}

/** 素宣 / 曜石 / 跟随系统 缩略预览选择器，桌面端与移动端共用。 */
export const ThemeCardPicker: React.FC<ThemeCardPickerProps> = ({
  value,
  onChange,
  layout = 'compact',
}) => (
  <div
    role="radiogroup"
    aria-label="界面主题"
    className={layout === 'grid' ? 'grid grid-cols-3 gap-2.5 w-full' : 'flex shrink-0 gap-2'}
  >
    {THEME_CARDS.map((item) => {
      const active = value === item.value;
      return (
        <button
          key={item.value}
          type="button"
          role="radio"
          aria-checked={active}
          disabled={value === null}
          onClick={() => onChange(item.value)}
          className={`${
            layout === 'grid' ? 'w-full p-2 rounded-lg' : 'w-[104px] p-1.5 rounded-md'
          } border text-left transition-colors duration-100 disabled:cursor-not-allowed disabled:opacity-50 ${
            active
              ? 'border-primary bg-hover/60 shadow-lift'
              : 'border-border hover:border-border-strong'
          }`}
        >
          {item.split ? (
            <span
              className={`relative grid grid-cols-2 ${
                layout === 'grid' ? 'h-14' : 'h-11'
              } overflow-hidden rounded-xs hairline border-border-hairline`}
            >
              <span className="flex flex-col gap-1 p-1 bg-swatch-paper-canvas">
                <span className="h-1.5 w-full rounded-[1.5px] bg-swatch-paper-card" />
                <span className="mt-auto h-2 w-full rounded-[1.5px] bg-swatch-paper-sidebar" />
              </span>
              <span className="flex flex-col gap-1 p-1 bg-swatch-obsidian-canvas">
                <span className="h-1.5 w-full rounded-[1.5px] bg-swatch-obsidian-card" />
                <span className="mt-auto h-2 w-full rounded-[1.5px] bg-swatch-obsidian-sidebar" />
              </span>
            </span>
          ) : (
            <span
              className={`relative flex ${
                layout === 'grid' ? 'h-14' : 'h-11'
              } overflow-hidden rounded-xs p-1 gap-1 hairline border-border-hairline ${item.sidebar}`}
            >
              <span className="w-3.5 h-full flex flex-col gap-1 pt-0.5 pl-0.5">
                <span className={`w-2 h-1.5 rounded-[1px] ${item.card}`} />
                <span className="w-2 h-1 rounded-[1px] opacity-40 bg-current" />
              </span>
              <span
                className={`relative flex-1 h-full rounded-[3px] overflow-hidden ${item.canvas}`}
              >
                <span
                  className={`absolute left-1 right-1 top-1.5 h-1.5 rounded-[1.5px] ${item.card}`}
                />
                <span
                  className={`absolute left-1 right-1 bottom-1.5 h-2 rounded-[2px] flex items-center justify-end pr-0.5 ${item.card}`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${item.accent}`} />
                </span>
              </span>
            </span>
          )}
          <span className="mt-1.5 flex items-center gap-1 px-0.5">
            <span className="min-w-0 flex-1">
              <Text size="xs" strong={active} truncate className="block">
                {item.label}
              </Text>
              {layout === 'grid' && (
                <Text tone="tertiary" size="micro" truncate className="block">
                  {item.subtitle}
                </Text>
              )}
            </span>
            <span
              className={`ml-auto shrink-0 grid h-4 w-4 place-items-center rounded-full ${
                active ? 'bg-primary text-primary-foreground' : 'border border-border-strong'
              }`}
            >
              {active && <CheckIcon size={9} />}
            </span>
          </span>
        </button>
      );
    })}
  </div>
);
