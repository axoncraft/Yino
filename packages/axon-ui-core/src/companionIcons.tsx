import React from 'react';
import type { IconProps } from './icons';

/*
 * 悬浮球专用轻量 16px 线性图标集。
 * 独立于 icons.tsx，避免共享图标总表突破 700 行硬限。
 */

export const PinIcon: React.FC<IconProps> = ({ size = 14, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
    <path d="M9.8 2.2L13.8 6.2L12.6 7.4L11.4 6.6L8.4 9.6L9.1 11.4L7.9 12.6L5.4 10.1L2.5 13.5L5.9 10.6L3.4 8.1L4.6 6.9L6.4 7.6L9.4 4.6L8.6 3.4L9.8 2.2Z" stroke="currentColor" />
  </svg>
);

export const ScissorsIcon: React.FC<IconProps> = ({ size = 14, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
    <circle cx="4.5" cy="4.5" r="2" stroke="currentColor" />
    <circle cx="4.5" cy="11.5" r="2" stroke="currentColor" />
    <path d="M6.1 5.9L13.5 12.5" stroke="currentColor" />
    <path d="M6.1 10.1L13.5 3.5" stroke="currentColor" />
  </svg>
);

export const ClipboardIcon: React.FC<IconProps> = ({ size = 14, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
    <rect x="5.2" y="2" width="5.6" height="2.4" rx="0.8" stroke="currentColor" />
    <path d="M5.2 3.2H4C3.3 3.2 2.8 3.7 2.8 4.4V12.8C2.8 13.5 3.3 14 4 14H12C12.7 14 13.2 13.5 13.2 12.8V4.4C13.2 3.7 12.7 3.2 12 3.2H10.8" stroke="currentColor" />
  </svg>
);

export const BellOffIcon: React.FC<IconProps> = ({ size = 14, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
    <path d="M2.2 2.2L13.8 13.8" stroke="currentColor" />
    <path d="M12.2 10.2V7A4.2 4.2 0 0 0 5.6 3.5" stroke="currentColor" />
    <path d="M3.8 5.8V7.2C3.8 9.2 2.8 10.5 2.4 11H10.8" stroke="currentColor" />
    <path d="M6.8 13.2C7.1 13.7 7.5 14 8 14C8.5 14 8.9 13.7 9.2 13.2" stroke="currentColor" />
  </svg>
);

export const ActivityIcon: React.FC<IconProps> = ({ size = 14, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
    <path d="M1.8 8H4.6L6.4 3.2L9.4 12.8L11.4 8H14.2" stroke="currentColor" />
  </svg>
);

export const SparklesIcon: React.FC<IconProps> = ({ size = 14, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
    <path d="M8 2L9.3 6.2L13.5 7.5L9.3 8.8L8 13L6.7 8.8L2.5 7.5L6.7 6.2L8 2Z" stroke="currentColor" />
  </svg>
);

export const MessageSquareIcon: React.FC<IconProps> = ({ size = 14, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
    <path d="M2.5 3.5C2.5 2.95 2.95 2.5 3.5 2.5H12.5C13.05 2.5 13.5 2.95 13.5 3.5V9.5C13.5 10.05 13.05 10.5 12.5 10.5H6L3 13.2V10.5H3.5C2.95 10.5 2.5 10.05 2.5 9.5V3.5Z" stroke="currentColor" />
  </svg>
);
