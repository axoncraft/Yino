import React from 'react';
import type { IconProps } from './types';

export const ChartIcon: React.FC<IconProps> = ({ size = 14, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1" aria-hidden="true" className={className} {...props}>
    <path d="M2.5 2V13.5H14" stroke="currentColor" strokeLinecap="square" />
    <path d="M5.5 13.5V8.75" stroke="currentColor" strokeLinecap="square" />
    <path d="M8.5 13.5V4.5" stroke="currentColor" strokeLinecap="square" />
    <path d="M11.5 13.5V10.5" stroke="currentColor" strokeLinecap="square" />
  </svg>
);

export const PriceTagIcon: React.FC<IconProps> = ({ size = 14, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1" aria-hidden="true" className={className} {...props}>
    <path d="M7.9 1.9H13.1C13.65 1.9 14.1 2.35 14.1 2.9V8.1C14.1 8.37 14.0 8.63 13.81 8.82L8.82 13.81C8.43 14.2 7.8 14.2 7.41 13.81L2.19 8.59C1.8 8.2 1.8 7.57 2.19 7.18L7.18 2.19C7.37 2.0 7.63 1.9 7.9 1.9Z" stroke="currentColor" />
    <path d="M10.9 5.9C11.35 5.9 11.72 5.53 11.72 5.08C11.72 4.63 11.35 4.26 10.9 4.26C10.45 4.26 10.08 4.63 10.08 5.08C10.08 5.53 10.45 5.9 10.9 5.9Z" stroke="currentColor" />
  </svg>
);

export const SettingsIcon: React.FC<IconProps> = ({ size = 16, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1" aria-hidden="true" className={className} {...props}>
    <path d="M8 9.75012C8.9665 9.75012 9.75 8.96662 9.75 8.00012C9.75 7.03362 8.9665 6.25012 8 6.25012C7.0335 6.25012 6.25 7.03362 6.25 8.00012C6.25 8.96662 7.0335 9.75012 8 9.75012Z" stroke="currentColor" />
    <path d="M13.0107 7.79377C12.9505 7.89401 12.9205 7.94413 12.9205 7.99951C12.9205 8.0549 12.9505 8.10502 13.0106 8.20528L13.9849 9.83006C14.045 9.93029 14.0751 9.9804 14.0751 10.0358C14.0751 10.0911 14.045 10.1413 13.9849 10.2415L13.0037 11.8777C12.9468 11.9726 12.9184 12.0201 12.8725 12.0461C12.8267 12.072 12.7713 12.072 12.6607 12.072H10.6704C10.5598 12.072 10.5045 12.072 10.4586 12.098C10.4128 12.1239 10.3843 12.1714 10.3274 12.2662L9.33825 13.9142C9.28133 14.009 9.25287 14.0564 9.20703 14.0823C9.16118 14.1083 9.10588 14.1083 8.99529 14.1083H7.00486C6.89426 14.1083 6.83896 14.1083 6.79312 14.0823C6.74727 14.0564 6.71881 14.009 6.6619 13.9142L5.67273 12.2662C5.61581 12.1714 5.58735 12.1239 5.54151 12.098C5.49566 12.072 5.44036 12.072 5.32977 12.072H3.33945C3.2288 12.072 3.17347 12.072 3.12761 12.0461C3.08176 12.0201 3.0533 11.9726 2.9964 11.8777L2.0152 10.2415C1.9551 10.1413 1.92505 10.0911 1.92505 10.0358C1.92505 9.9804 1.9551 9.93029 2.0152 9.83006L2.98951 8.20528C3.04963 8.10502 3.07969 8.0549 3.07969 7.99951C3.07968 7.94413 3.04961 7.89401 2.98946 7.79377L2.01529 6.17011C1.95514 6.06987 1.92507 6.01975 1.92507 5.96437C1.92506 5.90899 1.95512 5.85886 2.01524 5.7586L2.9964 4.1224C3.0533 4.0275 3.08176 3.98005 3.12761 3.95408C3.17347 3.92811 3.2288 3.92811 3.33945 3.92811H5.32977C5.44036 3.92811 5.49566 3.92811 5.54151 3.90216C5.58735 3.87621 5.61581 3.82879 5.67273 3.73397L6.6619 2.08599C6.71881 1.99116 6.74727 1.94375 6.79312 1.9178C6.83896 1.89185 6.89426 1.89185 7.00486 1.89185H8.99529C9.10588 1.89185 9.16118 1.89185 9.20703 1.9178C9.25287 1.94375 9.28133 1.99116 9.33825 2.08599L10.3274 3.73397C10.3843 3.82879 10.4128 3.87621 10.4586 3.90216C10.5045 3.92811 10.5598 3.92811 10.6704 3.92811H12.6607C12.7713 3.92811 12.8267 3.92811 12.8725 3.95408C12.9184 3.98005 12.9468 4.0275 13.0037 4.1224L13.9849 5.7586C14.045 5.85886 14.0751 5.90899 14.0751 5.96437C14.0751 6.01975 14.045 6.06987 13.9849 6.17011L13.0107 7.79377Z" stroke="currentColor" />
  </svg>
);

export const KeyIcon: React.FC<IconProps> = ({ size = 14, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
    <circle cx="5.2" cy="8" r="3" />
    <path d="M8.2 8H14M12 8V10.5M14 8V10" />
  </svg>
);

export const GlobeIcon: React.FC<IconProps> = ({ size = 14, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1" aria-hidden="true" className={className} {...props}>
    <path d="M7.99986 14.0887C11.3626 14.0887 14.0886 11.3627 14.0886 7.99998C14.0886 4.63727 11.3626 1.91125 7.99986 1.91125C4.63715 1.91125 1.91113 4.63727 1.91113 7.99998C1.91113 11.3627 4.63715 14.0887 7.99986 14.0887Z" stroke="currentColor" />
    <path d="M2.34619 8H13.6538" stroke="currentColor" strokeLinecap="square" />
    <path d="M7.99976 14.0889C9.23509 14.0889 10.1743 11.3629 10.1743 8.00006C10.1743 4.63739 9.23509 1.91138 7.99976 1.91138" stroke="currentColor" />
    <path d="M7.99973 14.0889C6.76445 14.0889 5.8252 11.3629 5.8252 8.00006C5.8252 4.63739 6.76445 1.91138 7.99973 1.91138" stroke="currentColor" />
  </svg>
);

export const ApiIcon: React.FC<IconProps> = ({ size = 14, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1" aria-hidden="true" className={className} {...props}>
    <path d="M3 4L7 8L3 12" stroke="currentColor" />
    <path d="M9 12H13" stroke="currentColor" />
  </svg>
);

export const ChecklistIcon: React.FC<IconProps> = ({ size = 14, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1" aria-hidden="true" className={className} {...props}>
    <path d="M3.75 6.25C4.7165 6.25 5.5 5.4665 5.5 4.5C5.5 3.5335 4.7165 2.75 3.75 2.75C2.7835 2.75 2 3.5335 2 4.5C2 5.4665 2.7835 6.25 3.75 6.25Z" stroke="currentColor" />
    <path d="M7.5 4.5H13.5" stroke="currentColor" />
    <path d="M3.75 13.25C4.7165 13.25 5.5 12.4665 5.5 11.5C5.5 10.5335 4.7165 9.75 3.75 9.75C2.7835 9.75 2 10.5335 2 11.5C2 12.4665 2.7835 13.25 3.75 13.25Z" stroke="currentColor" />
    <path d="M7.5 11.5H13.5" stroke="currentColor" />
  </svg>
);

export const SkillIcon: React.FC<IconProps> = ({ size = 14, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
    <path d="M4.5 5.25H9.5" stroke="currentColor" />
    <path d="M4.5 8H7.5" stroke="currentColor" />
    <path d="M12.25 7.25V3C12.25 2.30964 11.6904 1.75 11 1.75H3.5C2.80964 1.75 2.25 2.30964 2.25 3V13C2.25 13.6904 2.80964 14.25 3.5 14.25H8.25" stroke="currentColor" />
    <path d="M11.75 9.25L12.55 11.45L14.75 12.25L12.55 13.05L11.75 15.25L10.95 13.05L8.75 12.25L10.95 11.45L11.75 9.25Z" stroke="currentColor" />
  </svg>
);

export const UserIcon: React.FC<IconProps> = ({ size = 14, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1" aria-hidden="true" className={className} {...props}>
    <path d="M8 8.25C9.51878 8.25 10.75 7.01878 10.75 5.5C10.75 3.98122 9.51878 2.75 8 2.75C6.48122 2.75 5.25 3.98122 5.25 5.5C5.25 7.01878 6.48122 8.25 8 8.25Z" stroke="currentColor" />
    <path d="M2.5 14.5C2.5 11.5 5.25 10.25 8 10.25C10.75 10.25 13.5 11.5 13.5 14.5" stroke="currentColor" />
  </svg>
);

export const TerminalIcon: React.FC<IconProps> = ({ size = 14, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
    <path d="M2.5 3.5H13.5V12.5H2.5V3.5Z" stroke="currentColor" />
    <path d="M4.75 6.5L6.5 8L4.75 9.5" stroke="currentColor" />
    <path d="M8 9.75H11" stroke="currentColor" />
  </svg>
);

export const FileIcon: React.FC<IconProps> = ({ size = 16, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
    <path d="M9.5 1.75H4.25C3.55964 1.75 3 2.30964 3 3V13C3 13.6904 3.55964 14.25 4.25 14.25H11.75C12.4404 14.25 13 13.6904 13 13V5.25L9.5 1.75Z" stroke="currentColor" />
    <path d="M9.25 1.75V5.5H13" stroke="currentColor" />
    <path d="M5.5 8.5H10.5" stroke="currentColor" />
    <path d="M5.5 11H8.75" stroke="currentColor" />
  </svg>
);

export const ToolIcon: React.FC<IconProps> = ({ size = 16, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1" aria-hidden="true" className={className} {...props}>
    <path d="M4.67398 4.25061L1.36094 7.86484C1.29085 7.9413 1.29085 8.05866 1.36094 8.13513L4.67398 11.7494" stroke="currentColor" />
    <path d="M11.3262 4.25061L14.6392 7.86484C14.7093 7.9413 14.7093 8.05866 14.6392 8.13513L11.3262 11.7494" stroke="currentColor" />
    <path d="M9.56222 3.62573L6.43774 12.3743" stroke="currentColor" />
  </svg>
);

export const AgentIcon: React.FC<IconProps> = ({ size = 16, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1" aria-hidden="true" className={className} {...props}>
    <path d="M1.01503 8.0001L5.6964 8.0001C6.41913 8.0001 6.78049 8.0001 7.12115 7.91951C7.4232 7.84804 7.71233 7.73014 7.97821 7.57C8.27809 7.38939 8.5364 7.13669 9.05303 6.63129L11.3281 4.40564" stroke="currentColor" />
    <path d="M1.01221 7.9999L5.6964 7.9999C6.41913 7.9999 6.78049 7.9999 7.12115 8.08049C7.4232 8.15196 7.71233 8.26986 7.97821 8.43C8.27809 8.61061 8.5364 8.86331 9.05303 9.36871L11.3281 11.5944" stroke="currentColor" />
    <circle cx="12.4502" cy="3.3079" r="1.56962" stroke="currentColor" />
    <circle cx="12.4502" cy="12.6921" r="1.56962" stroke="currentColor" />
  </svg>
);

export const BrainIcon: React.FC<IconProps> = ({ size = 16, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1" aria-hidden="true" className={className} {...props}>
    <path d="M10.2854 5.71481C12.9673 8.39663 14.1182 11.5938 12.8562 12.8559C11.5942 14.1179 8.39706 12.9669 5.71518 10.2851C3.03333 7.60323 1.88236 4.40608 3.14441 3.14403C4.40644 1.882 7.6036 3.03297 10.2854 5.71481Z" stroke="currentColor" />
    <path d="M10.2854 10.2851C7.6036 12.9669 4.40644 14.1179 3.14441 12.8559C1.88236 11.5938 3.03333 8.39663 5.71518 5.71481C8.39706 3.03297 11.5942 1.882 12.8562 3.14403C14.1182 4.40608 12.9673 7.60323 10.2854 10.2851Z" stroke="currentColor" />
    <path d="M8.86291 8.0002C8.86291 8.47549 8.47762 8.86087 8.00224 8.86087C7.52694 8.86087 7.1416 8.47549 7.1416 8.0002C7.1416 7.52485 7.52694 7.13953 8.00224 7.13953C8.47762 7.13953 8.86291 7.52485 8.86291 8.0002Z" fill="currentColor" />
  </svg>
);

export const GaugeIcon: React.FC<IconProps> = ({ size = 14, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1" aria-hidden="true" className={className} {...props}>
    <path d="M3.4041 13.096C2.49514 12.187 1.87614 11.0288 1.62537 9.76798C1.37459 8.50716 1.50331 7.20028 1.99525 6.01261C2.48719 4.82494 3.32025 3.80981 4.3891 3.09557C5.45795 2.38134 6.71458 2.00008 8.0001 2C9.28563 2.00008 10.5423 2.38134 11.6111 3.09557C12.68 3.80981 13.513 4.82494 14.005 6.01261C14.4969 7.20028 14.6256 8.50716 14.3748 9.76798C14.1241 11.0288 13.5051 12.187 12.5961 13.096" stroke="currentColor" />
    <path d="M8 8.49994L11.6114 4.88855" stroke="currentColor" />
    <path d="M8 9.75C8.69036 9.75 9.25 9.19036 9.25 8.5C9.25 7.80964 8.69036 7.25 8 7.25C7.30964 7.25 6.75 7.80964 6.75 8.5C6.75 9.19036 7.30964 9.75 8 9.75Z" fill="currentColor" />
  </svg>
);

export const DatabaseIcon: React.FC<IconProps> = ({ size = 14, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1" aria-hidden="true" className={className} {...props}>
    <path d="M13.1967 5.1869C13.7232 4.77378 14.0003 4.30517 14.0001 3.82819C14.0003 3.3512 13.7232 2.88259 13.1967 2.46947C12.6702 2.05635 11.9128 1.71328 11.0006 1.47475C10.0885 1.23621 9.05371 1.11062 8.00039 1.1106C6.94707 1.11057 5.9123 1.23612 5.00009 1.47461C4.08742 1.71301 3.32948 2.05604 2.80249 2.46919C2.2755 2.88235 1.99805 3.35106 1.99805 3.82819C1.99805 4.30531 2.2755 4.77402 2.80249 5.18718C3.32948 5.60033 4.08742 5.94336 5.00009 6.18176C5.9123 6.42025 6.94707 6.5458 8.00039 6.54578C9.05371 6.54575 10.0885 6.42016 11.0006 6.18163C11.9128 5.94309 12.6702 5.60002 13.1967 5.1869Z" stroke="currentColor" />
    <path d="M2 3.80371V11.7848" stroke="currentColor" />
    <path d="M14 3.80371V11.7848" stroke="currentColor" />
    <path d="M2 7.81396C2 8.60524 2.63214 9.36411 3.75736 9.92363C4.88258 10.4832 6.4087 10.7975 8 10.7975C9.5913 10.7975 11.1174 10.4832 12.2426 9.92363C13.3679 9.36411 14 8.60524 14 7.81396" stroke="currentColor" />
    <path d="M2 11.7847C2 12.6081 2.63214 13.3977 3.75736 13.98C4.88258 14.5622 6.4087 14.8893 8 14.8893C9.5913 14.8893 11.1174 14.5622 12.2426 13.98C13.3679 13.3977 14 12.6081 14 11.7847" stroke="currentColor" />
  </svg>
);

export const ClockIcon: React.FC<IconProps> = ({ size = 14, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1" aria-hidden="true" className={className} {...props}>
    <path d="M8 14C11.3137 14 14 11.3137 14 8C14 4.68629 11.3137 2 8 2C4.68629 2 2 4.68629 2 8C2 11.3137 4.68629 14 8 14Z" stroke="currentColor" />
    <path d="M8 4.31V8.46L11 10.08" stroke="currentColor" />
  </svg>
);

export const RingIcon: React.FC<IconProps & { ratio?: number }> = ({
  size = 14,
  className = '',
  ratio = 0,
  ...props
}) => {
  const clamped = Math.max(0, Math.min(1, ratio));
  const radius = 5.5;
  const circumference = 2 * Math.PI * radius;
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" className={className} {...props}>
      <circle cx="8" cy="8" r={radius} stroke="currentColor" strokeOpacity="0.25" strokeWidth="1.5" />
      <circle
        cx="8"
        cy="8"
        r={radius}
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeDasharray={`${circumference * clamped} ${circumference}`}
        transform="rotate(-90 8 8)"
      />
    </svg>
  );
};

export const ListIcon: React.FC<IconProps> = ({ size = 16, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1" aria-hidden="true" className={className} {...props}>
    <path d="M3.75 6.25C4.7165 6.25 5.5 5.4665 5.5 4.5C5.5 3.5335 4.7165 2.75 3.75 2.75C2.7835 2.75 2 3.5335 2 4.5C2 5.4665 2.7835 6.25 3.75 6.25Z" stroke="currentColor" />
    <path d="M7.5 4.5H13.5" stroke="currentColor" />
    <path d="M3.75 13.25C4.7165 13.25 5.5 12.4665 5.5 11.5C5.5 10.5335 4.7165 9.75 3.75 9.75C2.7835 9.75 2 10.5335 2 11.5C2 12.4665 2.7835 13.25 3.75 13.25Z" stroke="currentColor" />
    <path d="M7.5 11.5H13.5" stroke="currentColor" />
  </svg>
);

export const CodeIcon: React.FC<IconProps> = ({ size = 16, className = '', ...props }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
    <path d="M5.2 4.5L1.8 8L5.2 11.5M10.8 4.5L14.2 8L10.8 11.5M9.1 3.2L6.9 12.8" />
  </svg>
);
