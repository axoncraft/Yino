import React, { useEffect, useRef, useState } from 'react';
import { AlertCircleIcon, CloseIcon, InfoCircleIcon } from '../../icons';
import { isMobileNativeHost, mobileShowConfirmDialog } from '../../ipcMobileNative';
import { Button, IconButton } from './controls';
import { Modal } from './modal';
import { Banner } from './surfaces';
import {
  registerConfirmPresenter,
  settleThemedConfirm,
  type ConfirmTone,
  type PendingConfirmRequest,
} from './confirmBus';

export type { ConfirmTone, ThemedConfirmOptions } from './confirmBus';

const TONE_BADGE: Record<ConfirmTone, string> = {
  danger: 'bg-danger-soft text-danger',
  warning: 'bg-gold-soft text-gold-ink',
  info: 'bg-focus-soft text-text-link',
};

function defaultToneIcon(tone: ConfirmTone): React.ReactNode {
  if (tone === 'info') return <InfoCircleIcon size={17} />;
  return <AlertCircleIcon size={17} />;
}

export interface ConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  description?: React.ReactNode;
  /** 突出展示的操作对象（名称或路径），以凹槽等宽块呈现。 */
  subject?: string | null;
  tone?: ConfirmTone;
  icon?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  busy?: boolean;
  busyLabel?: string;
  hint?: string;
  error?: string | null;
  nested?: boolean;
  zIndexClassName?: string;
  children?: React.ReactNode;
}

/**
 * 全站统一主题确认弹窗。
 *
 * 与双主题（素宣 / 曜石）令牌完全一致：404px 无头 Modal、左侧 36x36 语义色图标槽、
 * 凹槽对象块、描边取消（左）+ 实底危险或主操作（右）。危险操作打开时默认聚焦取消键，
 * 避免误按 Enter 直接删除数据。
 */
export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  onClose,
  onConfirm,
  title,
  description,
  subject,
  tone = 'danger',
  icon,
  confirmLabel = '确定',
  cancelLabel = '取消',
  busy = false,
  busyLabel,
  hint,
  error,
  nested,
  zIndexClassName = 'z-[1050]',
  children,
}) => {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const nativeOpenedRef = useRef(false);
  const cleanSubject = subject?.trim() ?? '';
  const canDelegateNative =
    isMobileNativeHost() &&
    children === undefined &&
    (description === undefined || typeof description === 'string') &&
    !error;

  useEffect(() => {
    if (!open || !canDelegateNative) {
      nativeOpenedRef.current = false;
      return;
    }
    if (nativeOpenedRef.current) return;
    nativeOpenedRef.current = true;
    const message = [typeof description === 'string' ? description : '', cleanSubject]
      .filter((part) => part.trim().length > 0)
      .join('\n\n');
    void mobileShowConfirmDialog({
      title,
      message,
      confirmLabel,
      cancelLabel,
      danger: tone === 'danger',
    })
      .then((confirmed) => {
        if (confirmed) onConfirm();
        else onClose();
      })
      .catch(() => onClose());
  }, [open, canDelegateNative, title, description, cleanSubject, confirmLabel, cancelLabel, tone, onConfirm, onClose]);

  useEffect(() => {
    if (!open || canDelegateNative) return undefined;
    const frame = window.requestAnimationFrame(() => {
      if (tone === 'danger') {
        cancelRef.current?.focus({ preventScroll: true });
      } else {
        confirmRef.current?.focus({ preventScroll: true });
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, tone, canDelegateNative]);

  if (canDelegateNative) return null;

  const isCompactMobile =
    typeof document !== 'undefined' &&
    document.documentElement.dataset.layoutClass === 'compact';

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      title={title}
      variant="headless"
      nested={nested}
      zIndexClassName={zIndexClassName}
      panelClassName="w-full max-w-[404px]"
    >
      <div className="w-full min-h-0 flex flex-col">
        <div className="px-5 pt-5 pb-4">
          <div className="flex items-start gap-3.5">
            <span
              aria-hidden="true"
              className={`shrink-0 w-9 h-9 rounded-md inline-flex items-center justify-center ${TONE_BADGE[tone]}`}
            >
              {icon ?? defaultToneIcon(tone)}
            </span>
            <div className="flex-1 min-w-0 pt-0.5">
              <h2 className="text-heading-4 font-semibold text-text-primary leading-snug">
                {title}
              </h2>
              {description !== undefined && (
                <div className="mt-1.5 text-row text-text-secondary leading-relaxed whitespace-pre-line [overflow-wrap:anywhere]">
                  {description}
                </div>
              )}
              {cleanSubject.length > 0 && (
                <div className="mt-2.5 rounded-sm bg-surface-sunken px-3 py-2 text-code font-mono text-text-primary break-all select-text">
                  {cleanSubject}
                </div>
              )}
              {children !== undefined && <div className="mt-2.5">{children}</div>}
              {error !== null && error !== undefined && error.length > 0 && (
                <div className="mt-3">
                  <Banner
                    tone="danger"
                    icon={<AlertCircleIcon size={14} />}
                    title={error}
                  />
                </div>
              )}
            </div>
            <IconButton
              label="关闭"
              disabled={busy}
              onClick={onClose}
              className="-mt-1 -mr-1.5"
            >
              <CloseIcon size={14} />
            </IconButton>
          </div>
        </div>
        <div
          className={`shrink-0 flex items-center gap-2 hairline-t border-border-hairline ${
            isCompactMobile ? 'px-4 py-3 bg-surface' : 'px-5 py-3 bg-surface-sunken/35'
          }`}
        >
          {!isCompactMobile && hint !== undefined && hint.length > 0 && (
            <span className="flex-1 min-w-0 truncate text-meta text-text-tertiary" title={hint}>
              {hint}
            </span>
          )}
          <div className={isCompactMobile ? 'flex items-center gap-2.5 w-full' : 'ml-auto shrink-0 flex items-center gap-2'}>
            <Button
              ref={cancelRef}
              variant="outline"
              size="md"
              className={isCompactMobile ? 'flex-1 min-h-[44px] rounded-[12px]' : undefined}
              disabled={busy}
              onClick={onClose}
            >
              {cancelLabel}
            </Button>
            <Button
              ref={confirmRef}
              variant={tone === 'danger' ? 'danger-solid' : 'primary'}
              size="md"
              className={isCompactMobile ? 'flex-1 min-h-[44px] rounded-[12px]' : undefined}
              disabled={busy}
              onClick={onConfirm}
            >
              {busy && busyLabel !== undefined ? busyLabel : confirmLabel}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
};

/** 挂载在桌面应用根部的命令式确认弹窗宿主。 */
export const ConfirmHost: React.FC = () => {
  const [request, setRequest] = useState<PendingConfirmRequest | null>(null);

  useEffect(() => registerConfirmPresenter(setRequest), []);

  return (
    <ConfirmDialog
      open={request !== null}
      title={request?.title ?? ''}
      description={request?.message}
      subject={request?.subject}
      tone={request?.tone ?? 'info'}
      confirmLabel={request?.confirmLabel ?? '确定'}
      cancelLabel={request?.cancelLabel ?? '取消'}
      hint={request?.hint}
      nested={request?.nested}
      zIndexClassName="z-[1050]"
      onClose={() => {
        if (request !== null) settleThemedConfirm(request.id, false);
      }}
      onConfirm={() => {
        if (request !== null) settleThemedConfirm(request.id, true);
      }}
    />
  );
};
