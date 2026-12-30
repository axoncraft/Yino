import React from 'react';
import {
  ChartIcon,
  CompanionOrbIcon,
  CompassRuleIcon,
  GaugeIcon,
  InfoCircleIcon,
  MapPinIcon,
  MemoryBookIcon,
  ModelCubeIcon,
  PriceTagIcon,
  ServerLinkIcon,
  SettingsIcon,
  SkillIcon,
  SlidersIcon,
  ToolIcon,
  TunnelIcon,
  WaveformIcon,
} from '../../icons';
import type { ConfigKeySpec, SettingsSection } from '../../types';

export interface SettingsSectionSpec {
  id: SettingsSection;
  label: string;
  /** 分区说明：一句话讲清这一屏管什么。 */
  description: string;
  /** 分区底部的状态行文案。 */
  footer: string;
  icon: React.FC<{ size?: number; className?: string }>;
  prefixes: string[];
}

export const SETTINGS_SECTIONS: SettingsSectionSpec[] = [
  {
    id: 'connection',
    label: '连接',
    description: '主机与服务状态',
    footer: '',
    icon: ServerLinkIcon,
    prefixes: [],
  },
  {
    id: 'general',
    label: '通用',
    description: '模型、推理与并发',
    footer: '改动即时保存',
    icon: SlidersIcon,
    prefixes: ['agent.'],
  },
  {
    id: 'voice',
    label: '语音',
    description: '设备与语音供应商',
    footer: '改动即时保存',
    icon: WaveformIcon,
    prefixes: [],
  },
  {
    id: 'location',
    label: '位置',
    description: '定位开关与地图服务',
    footer: '改动即时保存',
    icon: MapPinIcon,
    prefixes: [],
  },
  {
    id: 'models',
    label: '模型',
    description: '供应商与模型清单',
    footer: '改动即时保存',
    icon: ModelCubeIcon,
    prefixes: [],
  },
  {
    id: 'pricing',
    label: '定价',
    description: '按模型配置单价',
    footer: '',
    icon: PriceTagIcon,
    prefixes: [],
  },
  {
    id: 'balancer',
    label: '均衡',
    description: '通道熔断与亲和时长',
    footer: '改动即时保存',
    icon: GaugeIcon,
    prefixes: ['channel_balancer.'],
  },
  {
    id: 'remote',
    label: '远控',
    description: '监听、穿透与推送',
    footer: '改动即时保存',
    icon: TunnelIcon,
    prefixes: ['remote.'],
  },
  {
    id: 'memory',
    label: '记忆',
    description: '向量召回与模型',
    footer: '改动即时保存',
    icon: MemoryBookIcon,
    prefixes: ['memory.'],
  },
  {
    id: 'mcp',
    label: 'MCP',
    description: '本地与远端服务器',
    footer: '每一项改动即时写入 .mcp.json',
    icon: ToolIcon,
    prefixes: [],
  },
  {
    id: 'skills',
    label: '技能',
    description: '已安装技能清单',
    footer: '',
    icon: SkillIcon,
    prefixes: [],
  },
  {
    id: 'agents',
    label: '行为',
    description: '全局行为约束',
    footer: '改动后点击右上角「保存修改」生效',
    icon: CompassRuleIcon,
    prefixes: [],
  },
  {
    id: 'usage',
    label: '用量',
    description: '请求、Token 与成本',
    footer: '',
    icon: ChartIcon,
    prefixes: [],
  },
  {
    id: 'companion',
    label: '悬浮球',
    description: '常驻悬浮球、快捷键与语音唤醒',
    footer: '',
    icon: CompanionOrbIcon,
    prefixes: [],
  },
  {
    id: 'system',
    label: '系统',
    description: '客户端偏好',
    footer: '',
    icon: SettingsIcon,
    prefixes: [],
  },
  {
    id: 'about',
    label: '关于',
    description: '版本与发布渠道',
    footer: '',
    icon: InfoCircleIcon,
    prefixes: [],
  },
];

/** 桌面端与移动端共用的四大设置分组。 */
export const SETTINGS_SECTION_GROUPS: ReadonlyArray<{
  title: string;
  ids: ReadonlyArray<SettingsSection>;
}> = [
  { title: '外观与常规', ids: ['system', 'general', 'companion', 'usage'] },
  { title: '智能与语音', ids: ['models', 'pricing', 'voice', 'agents'] },
  { title: '扩展与知识', ids: ['memory', 'mcp', 'skills', 'location'] },
  { title: '连接与系统', ids: ['connection', 'remote', 'balancer', 'about'] },
];

/** 逐项配置的分区：这些分区的正文来自 config.specs。 */
export const PREFIX_SETTINGS_SECTIONS = new Set<SettingsSection>([
  'general',
  'balancer',
  'remote',
  'memory',
]);

/** 暂不在图形设置页展示的配置键（底层 config.toml 与服务端逻辑仍保留）。 */
export const HIDDEN_SETTINGS_KEYS: ReadonlySet<string> = new Set([
  'remote.push.relay_url',
]);

/** 按分区前缀筛选可见配置项，并过滤已隐藏键（桌面端与移动端共用）。 */
export function filterSectionConfigSpecs(
  specs: readonly ConfigKeySpec[],
  section: SettingsSectionSpec,
): ConfigKeySpec[] {
  return specs.filter(
    (item) =>
      !HIDDEN_SETTINGS_KEYS.has(item.key) &&
      section.prefixes.some((prefix) => item.key.startsWith(prefix)),
  );
}

/** 把任意配置值转成界面可编辑的字符串。 */
export function toEditableConfigString(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return value.map((item) => String(item)).join(',');
  return JSON.stringify(value);
}
