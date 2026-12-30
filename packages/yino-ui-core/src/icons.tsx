/*
 * 图标统一聚合入口。
 *
 * 按职责拆分为 nav / actions / media / domain 与 semantic 子模块，保持全部既有导出名零破坏。
 */

export type { IconProps } from './icons/types';
export { YinoLogo } from './brandLogo';
export { MapPinIcon } from './locationIcon';
export {
  ServerLinkIcon,
  WaveformIcon,
  PhoneCallIcon,
  TunnelIcon,
  MemoryBookIcon,
  ModelCubeIcon,
  CompassRuleIcon,
  CompanionOrbIcon,
  QrScanIcon,
  QrCodeIcon,
  InfoCircleIcon,
  ScreenCaptureIcon,
  KeyboardIcon,
} from './icons/semantic';
export * from './icons/nav';
export * from './icons/actions';
export * from './icons/media';
export * from './icons/domain';
export { IconPanelLeft as SidebarIcon } from './icons/nav';
