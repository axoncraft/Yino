import React from 'react';
import type { AttachmentRef } from '../../conversation/transcript';
import { YinoLogo } from '../../icons';
import { BRAND_DISPLAY_NAME, BRAND_SLOGAN } from '../../brand';
import { Button } from '../ui/controls';
import { HeroClipboardBar } from './HeroClipboardBar';

/*
 * 首屏迎候台：统一呈现纯矢量 Cradled Y 品牌标识与标语。
 */

export interface ConversationHeroProps {
  /** 当前工作区名称（展示在副文案中）。 */
  workspaceName?: string | null;
  /** 当前存在待确认问题时的计数，非零时呈现直达按钮。 */
  pendingQuestionCount?: number;
  /** 触发首屏剪贴板意图快捷提交（可选附带剪贴板图片附件）。 */
  onQuickPrompt?: (prompt: string, attachments?: AttachmentRef[]) => void;
  /** 跳转或展开待确认问题。 */
  onOpenPendingQuestion?: () => void;
  /** 当前正在创建会话或提交首轮，禁用快捷按钮防连点重复建会话。 */
  busy?: boolean;
  /** 首屏当前是否真正可见可交互；退场态（cover === 'none'）必须关闭指针与活态动效。 */
  interactive?: boolean;
}

export const ConversationHero: React.FC<ConversationHeroProps> = ({
  workspaceName = null,
  pendingQuestionCount = 0,
  onQuickPrompt,
  onOpenPendingQuestion,
  busy = false,
  interactive = true,
}) => {
  const cleanWorkspace = (workspaceName ?? '').trim();
  const subline =
    cleanWorkspace.length > 0
      ? `${cleanWorkspace} 已就位，随时可以开始。`
      : '融入你的工作区与工作节奏，在每一次交互中持续深化认知的专属助理。';

  const pendingAction =
    pendingQuestionCount > 0 && onOpenPendingQuestion !== undefined ? (
      <Button
        variant="outline"
        size="sm"
        className="yino-touch-target"
        onClick={onOpenPendingQuestion}
      >
        <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-gold" />
        待确认 {pendingQuestionCount}
      </Button>
    ) : null;

  return (
    <div className="w-full max-w-chat mx-auto flex flex-col items-center gap-5 px-4 sm:px-6 text-center select-none">
      <div className="flex items-center gap-3">
        <span className="p-1.5 rounded-[12px] bg-surface shadow-lift hairline border-border inline-flex items-center justify-center">
          <YinoLogo size={34} aria-hidden="true" className="shrink-0" />
        </span>
        <span className="text-display font-semibold tracking-[-0.025em] text-text-primary">
          {BRAND_DISPLAY_NAME}
        </span>
      </div>
      <div className="flex flex-col items-center gap-2">
        <p className="text-heading-1 font-semibold tracking-[-0.02em] text-text-primary">
          {BRAND_SLOGAN}
        </p>
        <p className="max-w-full sm:whitespace-nowrap text-balance text-body text-text-secondary leading-6">
          {subline}
        </p>
      </div>
      <HeroClipboardBar
        interactive={interactive}
        busy={busy}
        onApplyPrompt={onQuickPrompt}
        extraAction={pendingAction}
      />
    </div>
  );
};
