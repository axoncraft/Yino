import React, { useEffect, useRef, useState } from 'react';
import {
  ensureConnectionLoaded,
  retryProbe,
  useConnectionFact,
} from '@axon/ui-core/connectionState';
import { currentTheme } from '@axon/ui-core/theme';
import { LoadingState } from '@axon/ui-core/components/ui/surfaces';
import { openWebLink, setExternalLinkConfirm } from '@axon/ui-core/conversation/openWebLink';
import {
  decodeQrFromImage,
  exceededLongPressMove,
  findSaveableImage,
  IMAGE_LONG_PRESS_MS,
  registerBackHandler,
  shouldSuppressContextMenu,
  saveImageToAlbum,
  snapshotSaveableImage,
  type SaveableImageSnapshot,
  syncSystemBars,
  triggerHaptic,
} from './layout/nativeBridge';
import { MobileConnectPanel } from './components/MobileConnectPanel';
import { MobileImageDownloadSheet } from './components/MobileImageDownloadSheet';
import { MobileOpenLinkSheet } from './components/MobileOpenLinkSheet';
import { MobileWorkspaceHome } from './components/MobileWorkspaceHome';
import { useViewportInsets } from './layout/useViewportInsets';
import { useViewportState } from './layout/windowClass';

/** Axon 移动端根视图：屏蔽非正文 Web 右键菜单、同步系统栏极性、拦截返回键。 */
export const App: React.FC = () => {
  const fact = useConnectionFact();
  const viewportState = useViewportState();
  const viewportInsets = useViewportInsets();
  const windowClass = viewportState.windowClass;
  const [connectViewOpen, setConnectViewOpen] = useState(false);
  const [imageMenu, setImageMenu] = useState<SaveableImageSnapshot | null>(null);
  const [qrPayload, setQrPayload] = useState<string | null>(null);
  const [pendingLink, setPendingLink] = useState<{ url: string; label?: string } | null>(null);
  const linkConfirmRef = useRef<((approved: boolean) => void) | null>(null);
  const qrDecodeTokenRef = useRef(0);
  const autoProbedRef = useRef(false);
  const imageLongPressRef = useRef<{
    timer: ReturnType<typeof setTimeout>;
    startX: number;
    startY: number;
  } | null>(null);
  const suppressImageClickRef = useRef(false);

  const cancelImageLongPress = (): void => {
    const pending = imageLongPressRef.current;
    if (pending === null) return;
    clearTimeout(pending.timer);
    imageLongPressRef.current = null;
  };

  useEffect(() => cancelImageLongPress, []);

  /* 运行时会覆盖原生 window.confirm，外部应用跳转一律走应用内底部表单确认。 */
  useEffect(() => {
    setExternalLinkConfirm(
      (url, label) =>
        new Promise<boolean>((resolve) => {
          linkConfirmRef.current = resolve;
          setPendingLink({ url, label });
        }),
    );
    return () => {
      setExternalLinkConfirm(null);
      linkConfirmRef.current?.(false);
      linkConfirmRef.current = null;
    };
  }, []);

  useEffect(() => {
    ensureConnectionLoaded();
    syncSystemBars(currentTheme() === 'obsidian');
  }, []);

  useEffect(() => {
    if (
      fact.snapshot !== null &&
      fact.snapshot.profiles.length > 0 &&
      fact.snapshot.activeId !== null &&
      fact.snapshot.health.dot === 'idle' &&
      !fact.busy &&
      !autoProbedRef.current
    ) {
      autoProbedRef.current = true;
      void retryProbe();
    }
  }, [fact.snapshot, fact.busy]);

  useEffect(() => {
    if (!connectViewOpen) {
      return;
    }
    return registerBackHandler(() => {
      setConnectViewOpen(false);
      return true;
    });
  }, [connectViewOpen]);

  const handleRootContextMenu = (event: React.MouseEvent<HTMLDivElement>): void => {
    const target = event.target;
    const tag = target instanceof HTMLElement ? target.tagName : '';
    const hasTextSelection = (window.getSelection()?.toString() ?? '').trim().length > 0;
    const style = target instanceof HTMLElement ? window.getComputedStyle(target) : null;
    const insideSelectable =
      style !== null &&
      style.userSelect !== 'none' &&
      style.getPropertyValue('-webkit-user-select') !== 'none';
    if (shouldSuppressContextMenu(tag, insideSelectable, hasTextSelection)) {
      event.preventDefault();
    }
  };

  const handleRootPointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    suppressImageClickRef.current = false;
    if (event.pointerType === 'mouse' || event.isPrimary === false) return;
    const image = findSaveableImage(event.target);
    if (image === null) return;
    cancelImageLongPress();
    const startX = event.clientX;
    const startY = event.clientY;
      const timer = setTimeout(() => {
        imageLongPressRef.current = null;
        suppressImageClickRef.current = true;
        triggerHaptic('long_press');
        const snapshot = snapshotSaveableImage(image);
        setImageMenu(snapshot);
        const token = ++qrDecodeTokenRef.current;
        setQrPayload(null);
        void decodeQrFromImage(snapshot.src).then(
          (payload) => {
            if (qrDecodeTokenRef.current === token) setQrPayload(payload);
          },
          () => undefined,
        );
      }, IMAGE_LONG_PRESS_MS);
    imageLongPressRef.current = { timer, startX, startY };
  };

  const handleRootPointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    const pending = imageLongPressRef.current;
    if (pending === null) return;
    if (exceededLongPressMove(event.clientX - pending.startX, event.clientY - pending.startY)) {
      cancelImageLongPress();
    }
  };

  const handleRootClickCapture = (event: React.MouseEvent<HTMLDivElement>): void => {
    if (!suppressImageClickRef.current) return;
    suppressImageClickRef.current = false;
    event.preventDefault();
    event.stopPropagation();
  };

  const closeImageMenu = (): void => {
    qrDecodeTokenRef.current += 1;
    setImageMenu(null);
    setQrPayload(null);
  };

  const handleImageDownload = (): void => {
    const target = imageMenu;
    if (target === null) return;
    closeImageMenu();
    void saveImageToAlbum(target).catch(() => undefined);
  };

  const resolvePendingLink = (approved: boolean): void => {
    linkConfirmRef.current?.(approved);
    linkConfirmRef.current = null;
    setPendingLink(null);
  };

  if (fact.snapshot === null && fact.busy) {
    return (
      <div
        onContextMenu={handleRootContextMenu}
        className="flex-1 min-h-0 flex items-center justify-center bg-canvas"
      >
        <LoadingState label="正在初始化移动端运行态" />
      </div>
    );
  }

  const needsOnboarding =
    fact.snapshot !== null &&
    fact.snapshot.needsOnboarding &&
    fact.snapshot.profiles.length === 0;

  return (
    <div
      onContextMenu={handleRootContextMenu}
      onPointerDown={handleRootPointerDown}
      onPointerMove={handleRootPointerMove}
      onPointerUp={cancelImageLongPress}
      onPointerCancel={cancelImageLongPress}
      onClickCapture={handleRootClickCapture}
      className="flex-1 min-h-0 flex flex-col"
    >
      {needsOnboarding || connectViewOpen ? (
        <MobileConnectPanel
          onboardingMode={needsOnboarding}
          onDone={() => {
            setConnectViewOpen(false);
            void retryProbe();
          }}
          onCancel={
            needsOnboarding
              ? undefined
              : () => {
                  setConnectViewOpen(false);
                }
          }
        />
      ) : (
        <MobileWorkspaceHome
          fact={fact}
          windowClass={windowClass}
          viewportState={viewportState}
          viewportInsets={viewportInsets}
          onOpenConnect={() => setConnectViewOpen(true)}
        />
      )}
      <MobileImageDownloadSheet
        open={imageMenu !== null}
        onClose={closeImageMenu}
        onDownload={handleImageDownload}
        qrPayload={qrPayload}
        onOpenQr={(url) => {
          void openWebLink(url);
        }}
      />
      <MobileOpenLinkSheet
        url={pendingLink?.url ?? null}
        label={pendingLink?.label}
        onApprove={() => resolvePendingLink(true)}
        onCancel={() => resolvePendingLink(false)}
      />
    </div>
  );
};
