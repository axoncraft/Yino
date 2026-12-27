import * as ipc from '../ipc';

/*
 * 会话内唯一外链分发器：网页走系统浏览器，已登记的应用深链唤起对应 App。
 *
 * 打开失败时把地址复制到剪贴板再回话：桌面端没有浏览器地址栏这一层，
 * 只报一句「打不开」等于把地址丢了。返回值是可读的失败原因，成功时为 null。
 * 自定义 scheme 属外部输入，宿主可注册确认器，在唤起前请用户过目。
 */
/** 允许从会话唤起的外部应用协议；移动端 Rust 命令持有同一份白名单。 */
export const EXTERNAL_APP_SCHEMES = [
  'taobao',
  'tmall',
  'tbopen',
  'openapp.jdmobile',
  'weixin',
  'alipays',
  'pinduoduo',
  'dingtalk',
  'qq',
  'mailto',
  'tel',
] as const;

/** 解析链接协议；不在白名单内返回 null。 */
export function externalLinkScheme(url: string): string | null {
  const match = /^([a-z][a-z0-9+.-]*):/i.exec(url.trim());
  if (match === null) return null;
  const scheme = match[1].toLowerCase();
  if (scheme === 'http' || scheme === 'https') return scheme;
  return (EXTERNAL_APP_SCHEMES as readonly string[]).includes(scheme) ? scheme : null;
}

/** 唤起外部应用前需要用户确认的链接：非 http(s) 且协议在白名单内。 */
export function needsExternalAppConfirm(url: string): boolean {
  const scheme = externalLinkScheme(url);
  return scheme !== null && scheme !== 'http' && scheme !== 'https';
}

type ExternalLinkConfirm = (url: string, label?: string) => Promise<boolean>;
let confirmExternalLink: ExternalLinkConfirm | null = null;

/** 注册或注销外链确认器；移动端以应用内底部表单实现，桌面端不注册。 */
export function setExternalLinkConfirm(confirm: ExternalLinkConfirm | null): void {
  confirmExternalLink = confirm;
}

export async function openWebLink(url: string, label?: string): Promise<string | null> {
  const target = url.trim();
  const trimmedLabel = label?.trim();
  if (needsExternalAppConfirm(target) && confirmExternalLink !== null) {
    const approved = await confirmExternalLink(
      target,
      trimmedLabel && trimmedLabel.length > 0 ? trimmedLabel : undefined,
    );
    if (!approved) return '已取消打开外部应用';
  }
  try {
    await ipc.openExternalUrl(target);
    return null;
  } catch (failure) {
    const reason = failure instanceof Error ? failure.message : `无法打开 ${target}`;
    // 协议被安全策略拒绝时不复制地址，也不提示手动打开。
    if (externalLinkScheme(target) === null) return reason;
    const copied = await ipc.clipboardWriteText(target).then(
      () => true,
      () => false,
    );
    return copied ? `${reason}；地址已复制，可手动打开` : reason;
  }
}
