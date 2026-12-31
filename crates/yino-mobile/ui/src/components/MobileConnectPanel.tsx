import React, { useEffect, useState } from 'react';
import {
  AlertCircleIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  KeyIcon,
  QrScanIcon,
  ServerLinkIcon,
  YinoLogo,
} from '@yino/ui-core/icons';
import * as ipc from '@yino/ui-core/ipc';
import { isMobileNativeHost, mobileScanQrCode } from '@yino/ui-core/ipcMobileNative';
import type { ConnectionTestResult } from '@yino/ui-core/connectionTypes';
import {
  completeOnboarding,
  mobileDeviceFacts,
  pairFromQr,
  saveProfile,
  skipOnboarding,
  testConnection,
} from '@yino/ui-core/connectionState';
import { Banner, Text } from '@yino/ui-core/components/ui/surfaces';
import { registerBackHandler, triggerHaptic } from '../layout/nativeBridge';
import { MobileQrScannerSheet } from './MobileQrScannerSheet';

type ConnectTab = 'pair' | 'direct';

export interface MobileConnectPanelProps {
  /** 首次无档案独占引导模式（支持跳过）或工作台内新增档案模式（支持返回）。 */
  onboardingMode: boolean;
  /** 连接完成或取消后的回调。 */
  onDone: () => void;
  /** 非引导态点击返回的回调。 */
  onCancel?: () => void;
}

const errorMessage = (caught: unknown, fallback: string): string =>
  caught instanceof Error ? caught.message : fallback;

/** 移动端远端主机连接页面：原生安全区顶栏、扫码主卡与 Inset Grouped 无框表单。 */
export const MobileConnectPanel: React.FC<MobileConnectPanelProps> = ({
  onboardingMode,
  onDone,
  onCancel,
}) => {
  const [tab, setTab] = useState<ConnectTab>('pair');
  const [label, setLabel] = useState('');
  const [address, setAddress] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);

  const [manualPairOpen, setManualPairOpen] = useState(false);
  const [qrInput, setQrInput] = useState('');
  const [pairLabel, setPairLabel] = useState('');
  const [pairing, setPairing] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (onboardingMode || onCancel === undefined || scannerOpen) return undefined;
    return registerBackHandler(() => {
      onCancel();
      return true;
    });
  }, [onCancel, onboardingMode, scannerOpen]);

  const canSaveDirect =
    testResult !== null &&
    testResult.conclusion === 'ok' &&
    testResult.wsConclusion === 'ok';

  const handleTest = async (): Promise<ConnectionTestResult | null> => {
    const trimmedAddress = address.trim();
    if (trimmedAddress.length === 0) return null;
    setError(null);
    setNotice(null);
    setTesting(true);
    try {
      const result = await testConnection({
        address: trimmedAddress,
        apiKey: apiKey.trim().length > 0 ? apiKey : undefined,
      });
      setTestResult(result);
      return result;
    } catch (caught: unknown) {
      setError(errorMessage(caught, '探测远端主机失败'));
      return null;
    } finally {
      setTesting(false);
    }
  };

  const handleSaveDirect = async (): Promise<void> => {
    const trimmedAddress = address.trim();
    if (trimmedAddress.length === 0) return;
    setError(null);
    setNotice(null);

    if (!canSaveDirect) {
      const result = await handleTest();
      if (result === null || result.conclusion !== 'ok' || result.wsConclusion !== 'ok') {
        return;
      }
    }

    setSaving(true);
    try {
      await saveProfile(label.trim(), trimmedAddress);
      if (onboardingMode) {
        await completeOnboarding();
      }
      setNotice('已保存远端主机并完成连接。');
      onDone();
    } catch (caught: unknown) {
      setError(errorMessage(caught, '保存连接档案失败'));
    } finally {
      setSaving(false);
    }
  };

  const handleRedeemPair = async (overrideRaw?: string): Promise<void> => {
    const payload = (overrideRaw ?? qrInput).trim();
    if (payload.length === 0) return;
    setError(null);
    setNotice(null);
    setPairing(true);
    try {
      const facts = await mobileDeviceFacts().catch(() => null);
      await pairFromQr(
        payload,
        facts?.name ?? undefined,
        pairLabel.trim().length > 0 ? pairLabel.trim() : undefined,
        facts?.tag ?? undefined,
        facts?.model ?? undefined,
      );
      if (onboardingMode) {
        await completeOnboarding();
      }
      setNotice('配对成功，已自动建立远端档案。');
      onDone();
    } catch (caught: unknown) {
      setError(errorMessage(caught, '兑换配对码失败'));
    } finally {
      setPairing(false);
    }
  };

  const handlePastePairLink = async (): Promise<void> => {
    try {
      const text = await ipc.clipboardReadText();
      if (text.trim().length > 0) {
        triggerHaptic('selection');
        setQrInput(text.trim());
        setError(null);
      }
    } catch {
      setError('无法读取剪贴板，请手动粘贴。');
    }
  };

  const handleSkip = async (): Promise<void> => {
    setError(null);
    try {
      await skipOnboarding();
      onDone();
    } catch (caught: unknown) {
      setError(errorMessage(caught, '跳过引导失败'));
    }
  };

  return (
    <div
      className="flex-1 min-h-0 flex flex-col bg-sidebar overflow-clip"
      style={{
        paddingTop: 'var(--safe-top)',
        paddingLeft: 'var(--safe-left)',
        paddingRight: 'var(--safe-right)',
      }}
    >
      {/* 原生安全区顶栏 */}
      <header className="shrink-0 h-[52px] px-3 flex items-center justify-between bg-sidebar">
        {!onboardingMode && onCancel !== undefined ? (
          <button
            type="button"
            aria-label="返回"
            onClick={() => {
              triggerHaptic('selection');
              onCancel();
            }}
            className="w-11 h-11 -ml-1.5 inline-flex items-center justify-center rounded-full text-text-primary mobile-pressable"
          >
            <ChevronLeftIcon size={20} />
          </button>
        ) : (
          <span className="w-11" aria-hidden="true" />
        )}

        <h1 className="text-body font-semibold text-text-primary truncate">
          {onboardingMode ? '' : '添加主机'}
        </h1>

        {onboardingMode ? (
          <button
            type="button"
            onClick={() => void handleSkip()}
            className="h-11 px-2.5 inline-flex items-center justify-center text-row text-text-secondary mobile-pressable"
          >
            跳过
          </button>
        ) : (
          <span className="w-11" aria-hidden="true" />
        )}
      </header>

      <div
        className="flex-1 min-h-0 overflow-y-auto scroll-visible px-4 pt-2"
        style={{ paddingBottom: 'calc(var(--effective-safe-bottom, var(--safe-bottom)) + 24px)' }}
      >
        <div className="mx-auto w-full max-w-md space-y-4">
          {onboardingMode && (
            <div className="flex flex-col items-center text-center pt-4 pb-2 space-y-3">
              <div className="w-14 h-14 rounded-[16px] bg-surface shadow-card hairline border-border-hairline flex items-center justify-center">
                <YinoLogo size={34} />
              </div>
              <div className="space-y-1">
                <div className="text-[20px] leading-[28px] font-semibold text-text-primary">
                  连接你的 Yino
                </div>
                <Text tone="secondary" size="meta" className="block">
                  扫码或直连，随时在手机上使用 Yino
                </Text>
              </div>
            </div>
          )}

          {/* 原生两段式胶囊切换器 */}
          <div
            role="tablist"
            aria-label="连接方式"
            className="p-1 rounded-[12px] bg-surface-sunken hairline border-border-hairline grid grid-cols-2 gap-1"
          >
            {(
              [
                { value: 'pair', label: '扫码配对' },
                { value: 'direct', label: '直连地址' },
              ] as const
            ).map((option) => {
              const selected = tab === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => {
                    if (selected) return;
                    triggerHaptic('selection');
                    setTab(option.value);
                    setError(null);
                    setNotice(null);
                  }}
                  className={`h-[38px] rounded-[9px] text-row transition-[transform,opacity] duration-150 mobile-pressable ${
                    selected
                      ? 'bg-surface shadow-card font-semibold text-text-primary'
                      : 'text-text-secondary font-medium'
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>

          {error !== null && (
            <Banner tone="danger" icon={<AlertCircleIcon size={14} />} title={error} />
          )}

          {notice !== null && (
            <Banner tone="success" icon={<CheckIcon size={14} />} title={notice} />
          )}

          {tab === 'pair' ? (
            <div className="space-y-3">
              {/* 主扫码视觉卡片 */}
              <div className="rounded-[20px] bg-surface hairline border-border-hairline px-5 py-6 flex flex-col items-center text-center">
                <div className="w-14 h-14 rounded-[16px] bg-surface-sunken flex items-center justify-center text-text-primary">
                  <QrScanIcon size={26} />
                </div>
                <div className="mt-4 space-y-1.5">
                  <div className="text-body font-semibold text-text-primary">
                    扫描电脑端配对码
                  </div>
                  <Text tone="secondary" size="meta" className="block">
                    电脑端打开「设置 › 连接」，生成配对二维码后扫一扫即可完成连接
                  </Text>
                </div>
                <button
                  type="button"
                  disabled={pairing}
                  onClick={() => {
                    triggerHaptic('selection');
                    if (isMobileNativeHost()) {
                      void mobileScanQrCode()
                        .then((raw) => {
                          if (raw !== null && raw.trim().length > 0) {
                            setTab('pair');
                            setQrInput(raw);
                            void handleRedeemPair(raw);
                          }
                        })
                        .catch(() => setScannerOpen(true));
                      return;
                    }
                    setScannerOpen(true);
                  }}
                  className="mt-5 w-full h-[48px] rounded-[14px] bg-primary text-primary-foreground text-body font-medium inline-flex items-center justify-center gap-2 mobile-pressable disabled:opacity-50"
                >
                  <QrScanIcon size={16} />
                  <span>{pairing ? '正在配对连接…' : '立即扫码配对'}</span>
                </button>
              </div>

              {/* 次级折叠卡片：配对链接导入 */}
              <div className="rounded-[16px] bg-surface hairline border-border-hairline overflow-clip">
                <button
                  type="button"
                  aria-expanded={manualPairOpen}
                  onClick={() => {
                    triggerHaptic('selection');
                    setManualPairOpen((prev) => !prev);
                  }}
                  className="w-full min-h-[52px] px-4 flex items-center justify-between gap-2 text-left mobile-pressable"
                >
                  <span className="text-row font-medium text-text-primary">
                    使用配对链接导入
                  </span>
                  <ChevronRightIcon
                    size={16}
                    className={`shrink-0 text-text-tertiary transition-transform duration-150 ${
                      manualPairOpen ? 'rotate-90' : ''
                    }`}
                  />
                </button>

                {manualPairOpen && (
                  <div className="hairline-t border-border-hairline divide-hairline divide-border-hairline">
                    <div className="px-4 py-3 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="mobile-pair-link-input"
                          className="text-meta font-medium text-text-secondary"
                        >
                          配对链接
                        </label>
                        <button
                          type="button"
                          onClick={() => void handlePastePairLink()}
                          className="h-7 px-2.5 rounded-full bg-surface-sunken hairline border-border-hairline text-micro font-medium text-text-primary mobile-pressable"
                        >
                          粘贴
                        </button>
                      </div>
                      <input
                        id="mobile-pair-link-input"
                        type="text"
                        value={qrInput}
                        onChange={(event) => setQrInput(event.target.value)}
                        placeholder="yino://pair/v1?payload=..."
                        className="w-full bg-transparent border-0 outline-none text-row text-text-primary placeholder:text-text-placeholder"
                      />
                    </div>

                    <div className="px-4 py-3 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="mobile-pair-label-input"
                          className="text-meta font-medium text-text-secondary"
                        >
                          档案名称
                        </label>
                        <span className="text-micro text-text-tertiary">可选</span>
                      </div>
                      <input
                        id="mobile-pair-label-input"
                        type="text"
                        value={pairLabel}
                        onChange={(event) => setPairLabel(event.target.value)}
                        placeholder="留空则使用主机名称"
                        className="w-full bg-transparent border-0 outline-none text-row text-text-primary placeholder:text-text-placeholder"
                      />
                    </div>

                    <div className="p-3.5">
                      <button
                        type="button"
                        disabled={pairing || qrInput.trim().length === 0}
                        onClick={() => void handleRedeemPair()}
                        className="w-full h-[46px] rounded-[12px] bg-surface-sunken hairline border-border-hairline text-row font-medium text-text-primary mobile-pressable disabled:opacity-45"
                      >
                        {pairing ? '正在兑换并连接…' : '兑换配对码并连接'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {/* 原生 Inset Grouped 无框表单卡 */}
              <div className="rounded-[16px] bg-surface hairline border-border-hairline divide-hairline divide-border-hairline overflow-clip">
                <div className="px-4 py-3 space-y-1.5">
                  <label
                    htmlFor="mobile-direct-address"
                    className="flex items-center gap-1.5 text-meta font-medium text-text-secondary"
                  >
                    <ServerLinkIcon size={13} className="text-text-tertiary" />
                    <span>网关地址</span>
                  </label>
                  <input
                    id="mobile-direct-address"
                    type="text"
                    inputMode="url"
                    autoCapitalize="none"
                    autoCorrect="off"
                    value={address}
                    onChange={(event) => {
                      setAddress(event.target.value);
                      setTestResult(null);
                    }}
                    placeholder="http://192.168.x.x:3143"
                    className="w-full bg-transparent border-0 outline-none text-row text-text-primary placeholder:text-text-placeholder"
                  />
                </div>

                <div className="px-4 py-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="mobile-direct-key"
                      className="flex items-center gap-1.5 text-meta font-medium text-text-secondary"
                    >
                      <KeyIcon size={13} className="text-text-tertiary" />
                      <span>访问密钥</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowKey((prev) => !prev)}
                      className="h-6 px-2 text-micro text-text-secondary mobile-pressable"
                    >
                      {showKey ? '隐藏' : '显示'}
                    </button>
                  </div>
                  <input
                    id="mobile-direct-key"
                    type={showKey ? 'text' : 'password'}
                    autoCapitalize="none"
                    autoCorrect="off"
                    value={apiKey}
                    onChange={(event) => {
                      setApiKey(event.target.value);
                      setTestResult(null);
                    }}
                    placeholder="设备 Key 或网关访问密钥"
                    className="w-full bg-transparent border-0 outline-none text-row text-text-primary placeholder:text-text-placeholder"
                  />
                </div>

                <div className="px-4 py-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="mobile-direct-label"
                      className="text-meta font-medium text-text-secondary"
                    >
                      档案名称
                    </label>
                    <span className="text-micro text-text-tertiary">可选</span>
                  </div>
                  <input
                    id="mobile-direct-label"
                    type="text"
                    value={label}
                    onChange={(event) => setLabel(event.target.value)}
                    placeholder="例如：家里主机"
                    className="w-full bg-transparent border-0 outline-none text-row text-text-primary placeholder:text-text-placeholder"
                  />
                </div>
              </div>

              <Text tone="tertiary" size="xs" className="block px-1">
                支持局域网地址或公网 HTTPS 域名，凭据仅保存在本机。
              </Text>

              {testResult !== null && (
                <div
                  className={`rounded-[14px] px-3.5 py-2.5 flex items-start gap-2.5 ${
                    canSaveDirect
                      ? 'bg-ok-soft text-ok-ink'
                      : 'bg-danger-soft text-danger'
                  }`}
                >
                  <span className="shrink-0 mt-0.5">
                    {canSaveDirect ? (
                      <CheckIcon size={15} />
                    ) : (
                      <AlertCircleIcon size={15} />
                    )}
                  </span>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="text-row font-medium tabular-nums">
                      {canSaveDirect
                        ? `已连通 · 延迟 ${testResult.latencyMs ?? 0} 毫秒`
                        : testResult.message}
                    </div>
                    <div className="text-xs opacity-90">{testResult.wsMessage}</div>
                  </div>
                </div>
              )}

              {/* 一步式原生底部动作区 */}
              <div className="space-y-2.5 pt-1">
                <button
                  type="button"
                  disabled={saving || testing || address.trim().length === 0}
                  onClick={() => void handleSaveDirect()}
                  className="w-full h-[48px] rounded-[14px] bg-primary text-primary-foreground text-body font-medium inline-flex items-center justify-center mobile-pressable disabled:opacity-45"
                >
                  {saving ? '正在保存…' : testing ? '正在验证连接…' : '保存并连接'}
                </button>
                <button
                  type="button"
                  disabled={testing || saving || address.trim().length === 0}
                  onClick={() => void handleTest()}
                  className="w-full h-[44px] rounded-[14px] bg-surface hairline border-border-hairline text-row font-medium text-text-primary inline-flex items-center justify-center mobile-pressable disabled:opacity-45"
                >
                  {testing ? '正在检测…' : '仅测试连接'}
                </button>
              </div>
            </div>
          )}

          <MobileQrScannerSheet
            open={scannerOpen}
            onClose={() => setScannerOpen(false)}
            onDetected={(raw) => {
              setTab('pair');
              setQrInput(raw);
              setManualPairOpen(true);
              void handleRedeemPair(raw);
            }}
          />
        </div>
      </div>
    </div>
  );
};
