import React from 'react';
import type { IconProps } from './types';

export const SpinnerIcon: React.FC<IconProps> = ({ size = 14, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1" aria-hidden="true" className={className} {...props}>
    <path d="M12.596 12.596C11.687 13.5049 10.5288 14.1239 9.26798 14.3747C8.00716 14.6255 6.70028 14.4968 5.51261 14.0048C4.32494 13.5129 3.30981 12.6798 2.59557 11.611C1.88134 10.5421 1.50008 9.2855 1.5 7.99998C1.50008 6.71446 1.88134 5.45783 2.59557 4.38898C3.30981 3.32013 4.32494 2.48707 5.51261 1.99513C6.70028 1.50319 8.00716 1.37447 9.26798 1.62524C10.5288 1.87602 11.687 2.49502 12.596 3.40398" stroke="currentColor" />
  </svg>
);

export const CheckIcon: React.FC<IconProps> = ({ size = 16, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1" aria-hidden="true" className={className} {...props}>
    <path d="M2.25 8.5L5.49732 11.7473C5.90519 12.1552 6.57263 12.1344 6.95426 11.7018L13.75 4" stroke="currentColor" />
  </svg>
);

export const AlertCircleIcon: React.FC<IconProps> = ({ size = 16, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1" aria-hidden="true" className={className} {...props}>
    <path d="M8 14.5C11.5899 14.5 14.5 11.5899 14.5 8C14.5 4.41015 11.5899 1.5 8 1.5C4.41015 1.5 1.5 4.41015 1.5 8C1.5 11.5899 4.41015 14.5 8 14.5Z" stroke="currentColor" />
    <path d="M8 4.29199V9.79199" stroke="currentColor" />
    <path d="M8 10.708V11.708" stroke="currentColor" />
  </svg>
);

export const BellIcon: React.FC<IconProps> = ({ size = 16, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1" aria-hidden="true" className={className} {...props}>
    <path
      d="M8 1.8C5.83 1.8 4.2 3.43 4.2 5.6V8.35L3.15 10.2C2.99 10.48 3.18 10.82 3.5 10.82H12.5C12.82 10.82 13.01 10.48 12.85 10.2L11.8 8.35V5.6C11.8 3.43 10.17 1.8 8 1.8Z"
      stroke="currentColor"
    />
    <path d="M6.5 12.2C6.72 13.05 7.32 13.6 8 13.6C8.68 13.6 9.28 13.05 9.5 12.2" stroke="currentColor" />
  </svg>
);

export const PulseIcon: React.FC<IconProps> = ({ size = 14, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
    <path d="M2 8H4.5L6 4.5L8.5 11.5L10 8H14" stroke="currentColor" />
  </svg>
);

export const SpeakerIcon: React.FC<IconProps> = ({ size = 14, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
    <path d="M8.5 2.5L5 5.5H2.5C2.22386 5.5 2 5.72386 2 6V10C2 10.2761 2.22386 10.5 2.5 10.5H5L8.5 13.5V2.5Z" stroke="currentColor" />
    <path d="M11 5.6C11.7 6.3 12.1 7.1 12.1 8C12.1 8.9 11.7 9.7 11 10.4" stroke="currentColor" />
    <path d="M13 3.6C14.3 4.8 15 6.3 15 8C15 9.7 14.3 11.2 13 12.4" stroke="currentColor" />
  </svg>
);

export const MicrophoneIcon: React.FC<IconProps> = ({ size = 14, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
    <path d="M8 12.667V14.667" stroke="currentColor" />
    <path d="M12.667 6.667V8A4.667 4.667 0 0 1 3.333 8V6.667" stroke="currentColor" />
    <rect x="6" y="1.333" width="4" height="8.667" rx="2" stroke="currentColor" />
  </svg>
);

export const SpeakerOffIcon: React.FC<IconProps> = ({ size = 14, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
    <path d="M8.5 2.5L5 5.5H2.5C2.22386 5.5 2 5.72386 2 6V10C2 10.2761 2.22386 10.5 2.5 10.5H5L8.5 13.5V2.5Z" stroke="currentColor" />
    <path d="M11.2 6.2L14.2 9.2" stroke="currentColor" />
    <path d="M14.2 6.2L11.2 9.2" stroke="currentColor" />
  </svg>
);

export const CameraIcon: React.FC<IconProps> = ({ size = 16, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
    <path d="M6.2 4.6L6.9 3C7.03 2.72 7.31 2.55 7.62 2.55H8.38C8.69 2.55 8.97 2.72 9.1 3L9.8 4.6" stroke="currentColor" />
    <rect x="1.6" y="4.6" width="12.8" height="9" rx="2.2" stroke="currentColor" />
    <circle cx="8" cy="9.1" r="2.5" stroke="currentColor" />
  </svg>
);

export const ImageIcon: React.FC<IconProps> = ({ size = 16, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
    <rect x="1.6" y="2.6" width="12.8" height="10.8" rx="2.2" stroke="currentColor" />
    <circle cx="5.4" cy="6.2" r="1.2" stroke="currentColor" />
    <path d="M2.4 12.2L6.6 8C6.95 7.67 7.5 7.67 7.85 8L11.2 11.2" stroke="currentColor" />
    <path d="M9.6 9.8L11.4 8C11.75 7.67 12.3 7.67 12.65 8L13.6 8.9" stroke="currentColor" />
  </svg>
);

export const PlayIcon: React.FC<IconProps> = ({ size = 16, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" className={className} {...props}>
    <path d="M4.5 3.1C4.5 2.45 5.22 2.06 5.77 2.41L12.7 6.81C13.21 7.13 13.21 7.87 12.7 8.19L5.77 12.59C5.22 12.94 4.5 12.55 4.5 11.9V3.1Z" fill="currentColor" />
  </svg>
);

export const PauseIcon: React.FC<IconProps> = ({ size = 16, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" className={className} {...props}>
    <rect x="3.5" y="2.5" width="3" height="11" rx="1" fill="currentColor" />
    <rect x="9.5" y="2.5" width="3" height="11" rx="1" fill="currentColor" />
  </svg>
);
