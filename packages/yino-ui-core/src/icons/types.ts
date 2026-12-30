import type React from 'react';

export interface IconProps extends React.SVGProps<SVGSVGElement> {
  /** 边长像素。 */
  size?: number;
  /** 附加类名。 */
  className?: string;
}
