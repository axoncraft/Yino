import React from 'react';

/** 品牌标识属性。 */
export interface BrandLogoProps extends React.SVGProps<SVGSVGElement> {
  /** 边长像素。 */
  size?: number;
  /** 是否渲染超椭圆圆角底板（默认 true）；false 时仅渲染纯矢量图形并继承 currentColor。 */
  plate?: boolean;
  /** 附加类名。 */
  className?: string;
}

/**
 * Yino 品牌标识：纯矢量 Cradled Y（承托之 Y + 在场圆点）。
 *
 * 取代旧版 99.7KB Base64 PNG，支持 16px 小尺寸光学加粗与双主题令牌自适应。
 */
export const YinoLogo: React.FC<BrandLogoProps> = ({
  size = 20,
  plate = true,
  className = '',
  ...props
}) => {
  const strokeWidth = size <= 20 ? 44 : 40;
  const dotRadius = size <= 20 ? 26 : 24;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 256 256"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
      {...props}
    >
      {plate ? (
        <>
          <rect
            x="2"
            y="2"
            width="252"
            height="252"
            rx="58"
            fill="var(--color-brand-plate)"
            stroke="var(--color-border-hairline)"
            strokeWidth="4"
          />
          <g transform="translate(26 26) scale(0.8)">
            <path
              d="M 54 52 L 106 104 C 121 119 128 134 128 154 L 128 204"
              stroke="var(--color-brand-ink)"
              strokeWidth={strokeWidth}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="196" cy="60" r={dotRadius} fill="var(--color-brand-ink)" />
          </g>
        </>
      ) : (
        <>
          <path
            d="M 54 52 L 106 104 C 121 119 128 134 128 154 L 128 204"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="196" cy="60" r={dotRadius} fill="currentColor" />
        </>
      )}
    </svg>
  );
};
