import React from 'react';
import type { IconProps } from './types';

/*
 * 零撞车语义图标：统一 16x16 画布、1.35px 描边、圆头圆角。
 * 专门用于收口设置分区、导航与双端高频交互中的语义碰撞。
 */

/** 主机 / 连接（替代 GlobeIcon）。 */
export const ServerLinkIcon: React.FC<IconProps> = ({ size = 16, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
    <rect x="2" y="2.5" width="12" height="4.2" rx="1.2" />
    <rect x="2" y="9.3" width="12" height="4.2" rx="1.2" />
    <circle cx="4.7" cy="4.6" r="0.6" fill="currentColor" stroke="none" />
    <circle cx="4.7" cy="11.4" r="0.6" fill="currentColor" stroke="none" />
    <path d="M7.5 4.6H11.5M7.5 11.4H11.5" />
  </svg>
);

/** 声波 / 语音设置（替代 PulseIcon）。 */
export const WaveformIcon: React.FC<IconProps> = ({ size = 16, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
    <path d="M2 8V8.01M5 5V11M8 2.5V13.5M11 5.5V10.5M14 8V8.01" />
  </svg>
);

/** 语音通话话筒（双端统一 1.35px 线框，替代实心黑块与麦克风图标）。 */
export const PhoneCallIcon: React.FC<IconProps> = ({ size = 16, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
    <path d="M13.6 10.9V12.7C13.6 13.3 13.1 13.8 12.5 13.8C6.8 13.5 2.5 9.2 2.2 3.5C2.2 2.9 2.7 2.4 3.3 2.4H5.1C5.6 2.4 6.0 2.8 6.1 3.3C6.2 4.1 6.4 4.8 6.7 5.5C6.8 5.9 6.7 6.3 6.4 6.6L5.5 7.5C6.4 9.0 7.0 9.6 8.5 10.5L9.4 9.6C9.7 9.3 10.1 9.2 10.5 9.3C11.2 9.6 11.9 9.8 12.7 9.9C13.2 10.0 13.6 10.4 13.6 10.9Z" />
  </svg>
);

/** 安全隧道 / 远控（替代 PulseIcon）。 */
export const TunnelIcon: React.FC<IconProps> = ({ size = 16, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
    <path d="M2.2 12.5V8A5.8 5.8 0 0 1 13.8 8V12.5" />
    <path d="M5 12.5V8A3 3 0 0 1 11 8V12.5" />
    <path d="M8 10V12.5" />
  </svg>
);

/** 记忆档案（双端统一替代 DatabaseIcon 与 BrainIcon）。 */
export const MemoryBookIcon: React.FC<IconProps> = ({ size = 16, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
    <path d="M3 2.5H11.5C12.3 2.5 13 3.2 13 4V13.5H4.2C3.5 13.5 3 13 3 12.3V2.5Z" />
    <path d="M3 11.2H13" />
    <path d="M5.8 5.8H10.2M5.8 8.3H8.8" />
  </svg>
);

/** 大模型晶体（替代终端 >_ 与圆柱）。 */
export const ModelCubeIcon: React.FC<IconProps> = ({ size = 16, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
    <path d="M8 1.8L13.4 4.9V11.1L8 14.2L2.6 11.1V4.9L8 1.8Z" />
    <path d="M2.6 4.9L8 8L13.4 4.9" />
    <path d="M8 8V14.2" />
  </svg>
);

/** 行为准则罗盘（替代 ChecklistIcon）。 */
export const CompassRuleIcon: React.FC<IconProps> = ({ size = 16, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
    <circle cx="8" cy="8" r="6" />
    <path d="M10.4 5.6L8.9 8.9L5.6 10.4L7.1 7.1L10.4 5.6Z" />
  </svg>
);

/** 桌面悬浮球 / 应用内浮窗（替代分享三节点）。 */
export const CompanionOrbIcon: React.FC<IconProps> = ({ size = 16, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
    <circle cx="8" cy="8" r="5.8" />
    <circle cx="8" cy="8" r="2.2" />
  </svg>
);

/** 扫一扫二维码（替代放大镜）。 */
export const QrScanIcon: React.FC<IconProps> = ({ size = 16, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
    <path d="M2.2 5.2V3.2A1 1 0 0 1 3.2 2.2H5.2" />
    <path d="M10.8 2.2H12.8A1 1 0 0 1 13.8 3.2V5.2" />
    <path d="M13.8 10.8V12.8A1 1 0 0 1 12.8 13.8H10.8" />
    <path d="M5.2 13.8H3.2A1 1 0 0 1 2.2 12.8V10.8" />
    <path d="M2.5 8H13.5" />
  </svg>
);

/** 生成配对二维码（替代地球）。 */
export const QrCodeIcon: React.FC<IconProps> = ({ size = 16, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
    <rect x="2.2" y="2.2" width="4.4" height="4.4" rx="0.8" />
    <rect x="9.4" y="2.2" width="4.4" height="4.4" rx="0.8" />
    <rect x="2.2" y="9.4" width="4.4" height="4.4" rx="0.8" />
    <path d="M9.6 9.6H11.4V11.4M13.6 9.6V9.61M9.6 13.6H13.6V11.8" />
  </svg>
);

/** 信息圆标 / 关于（替代地球）。 */
export const InfoCircleIcon: React.FC<IconProps> = ({ size = 16, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
    <circle cx="8" cy="8" r="6" />
    <path d="M8 7.2V11.2" />
    <circle cx="8" cy="4.9" r="0.65" fill="currentColor" stroke="none" />
  </svg>
);

/** 区域截屏剪刀图标。 */
export const ScreenCaptureIcon: React.FC<IconProps> = ({ size = 16, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
    <circle cx="4.4" cy="4.4" r="2.1" />
    <circle cx="4.4" cy="11.6" r="2.1" />
    <path d="M6.0 5.9L13.6 12.6" />
    <path d="M6.0 10.1L13.6 3.4" />
  </svg>
);

/** 键盘模式切换图标（移动端语音按住说话态切回文字输入）。 */
export const KeyboardIcon: React.FC<IconProps> = ({ size = 16, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
    <rect x="1.6" y="3.2" width="12.8" height="9.6" rx="2" />
    <path d="M4.4 6.2H4.41M7.0 6.2H7.01M9.6 6.2H9.61M11.6 6.2H11.61M4.4 8.5H4.41M7.0 8.5H7.01M9.6 8.5H9.61M11.6 8.5H11.61" strokeWidth="1.5" />
    <path d="M5.4 10.6H10.6" />
  </svg>
);
