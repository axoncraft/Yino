import { externalLinkScheme } from './openWebLink';

/** 外部应用确认弹窗的结构化展示模型（不暴露原始链接与协议串）。 */
export interface ExternalLinkView {
  /** 归一化协议名；未识别时为 unknown。 */
  scheme: string;
  /** 目标应用或系统能力中文名。 */
  appName: string;
  /** 应用徽标内的单字或短标识；null 时由通用图标兜底。 */
  badgeText: string | null;
  /** 目标类别，决定徽标图标与提示文案。 */
  kind: 'app' | 'web' | 'mail' | 'tel' | 'other';
  /** 主标题：优先使用可读链接名称，否则生成简洁动作标题。 */
  title: string;
  /** 副信息：应用名与关键目标摘要（如商品编号、搜索词、邮箱、号码），不含原始链接。 */
  subtitle: string | null;
  /** 弹窗底部安静的安全提示。 */
  notice: string;
  /** 主操作按钮文案。 */
  actionLabel: string;
}

interface SchemeProfile {
  appName: string;
  badgeText: string | null;
  kind: 'app' | 'web' | 'mail' | 'tel' | 'other';
  actionLabel: string;
  defaultTitle: string;
}

const SCHEME_PROFILES: Readonly<Record<string, SchemeProfile>> = {
  'openapp.jdmobile': {
    appName: '京东',
    badgeText: '京',
    kind: 'app',
    actionLabel: '打开京东',
    defaultTitle: '前往京东',
  },
  taobao: {
    appName: '淘宝',
    badgeText: '淘',
    kind: 'app',
    actionLabel: '打开淘宝',
    defaultTitle: '前往淘宝',
  },
  tmall: {
    appName: '天猫',
    badgeText: '猫',
    kind: 'app',
    actionLabel: '打开天猫',
    defaultTitle: '前往天猫',
  },
  tbopen: {
    appName: '淘宝',
    badgeText: '淘',
    kind: 'app',
    actionLabel: '打开淘宝',
    defaultTitle: '前往淘宝',
  },
  pinduoduo: {
    appName: '拼多多',
    badgeText: '拼',
    kind: 'app',
    actionLabel: '打开拼多多',
    defaultTitle: '前往拼多多',
  },
  weixin: {
    appName: '微信',
    badgeText: '微',
    kind: 'app',
    actionLabel: '打开微信',
    defaultTitle: '前往微信',
  },
  alipays: {
    appName: '支付宝',
    badgeText: '支',
    kind: 'app',
    actionLabel: '打开支付宝',
    defaultTitle: '前往支付宝',
  },
  dingtalk: {
    appName: '钉钉',
    badgeText: '钉',
    kind: 'app',
    actionLabel: '打开钉钉',
    defaultTitle: '前往钉钉',
  },
  qq: {
    appName: 'QQ',
    badgeText: 'Q',
    kind: 'app',
    actionLabel: '打开 QQ',
    defaultTitle: '前往 QQ',
  },
  mailto: {
    appName: '邮件',
    badgeText: '邮',
    kind: 'mail',
    actionLabel: '写邮件',
    defaultTitle: '发送邮件',
  },
  tel: {
    appName: '电话',
    badgeText: null,
    kind: 'tel',
    actionLabel: '拨打电话',
    defaultTitle: '拨打电话',
  },
  http: {
    appName: '浏览器',
    badgeText: null,
    kind: 'web',
    actionLabel: '打开网页',
    defaultTitle: '打开网页',
  },
  https: {
    appName: '浏览器',
    badgeText: null,
    kind: 'web',
    actionLabel: '打开网页',
    defaultTitle: '打开网页',
  },
};

/** 剥离控制字符与双向文本控制符，防止恶意链接或二维码借此伪造显示文案。 */
const UNSAFE_DISPLAY_CHARS = new RegExp(
  '[\\u0000-\\u001f\\u007f\\u202a-\\u202e\\u2066-\\u2069]',
  'g',
);

const MAX_LABEL_CHARS = 80;
const MAX_VALUE_CHARS = 48;

function stripUnsafeChars(value: string): string {
  return value.replace(UNSAFE_DISPLAY_CHARS, '').trim();
}

function truncateText(value: string, maxChars: number): string {
  return value.length > maxChars ? `${value.slice(0, maxChars)}…` : value;
}

function safeDecodeComponent(raw: string): string {
  let current = raw;
  for (let pass = 0; pass < 2; pass += 1) {
    if (!/%[0-9a-f]{2}/i.test(current)) break;
    try {
      const decoded = decodeURIComponent(current);
      if (decoded === current) break;
      current = decoded;
    } catch {
      break;
    }
  }
  return current;
}

function sanitizeLabel(label: string | undefined, rawUrl: string): string | null {
  if (label === undefined) return null;
  const cleaned = stripUnsafeChars(label);
  if (cleaned.length === 0) return null;
  if (cleaned === rawUrl) return null;
  if (cleaned.includes('://') || /^(?:mailto|tel):/i.test(cleaned)) return null;
  return truncateText(cleaned, MAX_LABEL_CHARS);
}

function parseQueryMap(rawUrl: string): Map<string, string> {
  const params = new Map<string, string>();
  const qIndex = rawUrl.indexOf('?');
  if (qIndex < 0) return params;
  const hashIndex = rawUrl.indexOf('#', qIndex + 1);
  const query = hashIndex >= 0 ? rawUrl.slice(qIndex + 1, hashIndex) : rawUrl.slice(qIndex + 1);
  for (const part of query.split('&')) {
    if (part.length === 0) continue;
    const eqIndex = part.indexOf('=');
    const rawKey = eqIndex >= 0 ? part.slice(0, eqIndex) : part;
    const rawVal = eqIndex >= 0 ? part.slice(eqIndex + 1) : '';
    const key = safeDecodeComponent(rawKey.replace(/\+/g, ' ')).toLowerCase();
    if (key.length === 0 || params.has(key)) continue;
    const val = safeDecodeComponent(rawVal.replace(/\+/g, ' '));
    params.set(key, val);
  }
  return params;
}

function parseJsonObject(raw: string | undefined): Record<string, unknown> | null {
  if (raw === undefined) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

function pickObjectString(
  obj: Record<string, unknown>,
  keys: readonly string[],
): string | null {
  const lowered = new Map<string, unknown>();
  for (const [k, v] of Object.entries(obj)) {
    lowered.set(k.toLowerCase(), v);
  }
  for (const key of keys) {
    const candidate = lowered.get(key.toLowerCase());
    if (typeof candidate === 'string' || typeof candidate === 'number') {
      const cleaned = stripUnsafeChars(String(candidate));
      if (cleaned.length > 0) return cleaned;
    }
  }
  return null;
}

function formatProductId(id: string | null): string | null {
  if (id === null || id.length > 32) return null;
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) return null;
  return `商品编号 ${id}`;
}

function extractSchemeBody(rawUrl: string): string {
  const colon = rawUrl.indexOf(':');
  if (colon < 0) return '';
  const afterColon = rawUrl.slice(colon + 1);
  const qIndex = afterColon.indexOf('?');
  const hashIndex = afterColon.indexOf('#');
  let end = afterColon.length;
  if (qIndex >= 0 && qIndex < end) end = qIndex;
  if (hashIndex >= 0 && hashIndex < end) end = hashIndex;
  return stripUnsafeChars(safeDecodeComponent(afterColon.slice(0, end)));
}

interface ExtractedTarget {
  defaultTitle: string;
  detail: string | null;
}

function extractJdTarget(params: Map<string, string>): ExtractedTarget | null {
  const obj = parseJsonObject(params.get('params'));
  if (obj !== null) {
    const productDetail = formatProductId(
      pickObjectString(obj, ['skuId', 'skuid', 'sku_id', 'wareId']),
    );
    if (productDetail !== null) {
      return { defaultTitle: '查看京东商品', detail: productDetail };
    }
    const keyword = pickObjectString(obj, ['keyword', 'keyWord', 'searchKey']);
    if (keyword !== null) {
      return {
        defaultTitle: '在京东搜索',
        detail: `搜索「${truncateText(keyword, MAX_VALUE_CHARS)}」`,
      };
    }
  }
  const directProduct = formatProductId(params.get('skuid') ?? null);
  if (directProduct !== null) {
    return { defaultTitle: '查看京东商品', detail: directProduct };
  }
  return null;
}

function extractTaobaoTarget(
  appName: string,
  params: Map<string, string>,
): ExtractedTarget | null {
  const productDetail = formatProductId(
    params.get('id') ?? params.get('itemid') ?? params.get('item_id') ?? null,
  );
  if (productDetail !== null) {
    return { defaultTitle: `查看${appName}商品`, detail: productDetail };
  }
  const keyword = params.get('q') ?? params.get('keyword') ?? null;
  if (keyword !== null) {
    const cleaned = stripUnsafeChars(keyword);
    if (cleaned.length > 0) {
      return {
        defaultTitle: `在${appName}搜索`,
        detail: `搜索「${truncateText(cleaned, MAX_VALUE_CHARS)}」`,
      };
    }
  }
  return null;
}

function extractPddTarget(params: Map<string, string>): ExtractedTarget | null {
  const productDetail = formatProductId(params.get('goods_id') ?? params.get('goodsid') ?? null);
  if (productDetail !== null) {
    return { defaultTitle: '查看拼多多商品', detail: productDetail };
  }
  const keyword = params.get('search_key') ?? params.get('keyword') ?? null;
  if (keyword !== null) {
    const cleaned = stripUnsafeChars(keyword);
    if (cleaned.length > 0) {
      return {
        defaultTitle: '在拼多多搜索',
        detail: `搜索「${truncateText(cleaned, MAX_VALUE_CHARS)}」`,
      };
    }
  }
  return null;
}

function extractTarget(
  scheme: string,
  profile: SchemeProfile,
  rawUrl: string,
): ExtractedTarget {
  const params = parseQueryMap(rawUrl);
  if (scheme === 'openapp.jdmobile') {
    return extractJdTarget(params) ?? { defaultTitle: profile.defaultTitle, detail: null };
  }
  if (scheme === 'taobao' || scheme === 'tmall' || scheme === 'tbopen') {
    return (
      extractTaobaoTarget(profile.appName, params) ?? {
        defaultTitle: profile.defaultTitle,
        detail: null,
      }
    );
  }
  if (scheme === 'pinduoduo') {
    return extractPddTarget(params) ?? { defaultTitle: profile.defaultTitle, detail: null };
  }
  if (scheme === 'mailto') {
    const address = truncateText(extractSchemeBody(rawUrl), MAX_VALUE_CHARS);
    const subjectRaw = params.get('subject');
    const subject = subjectRaw !== undefined ? stripUnsafeChars(subjectRaw) : '';
    const detail =
      address.length > 0 && subject.length > 0
        ? `${address} · ${truncateText(subject, 28)}`
        : address.length > 0
          ? address
          : subject.length > 0
            ? truncateText(subject, 36)
            : null;
    return { defaultTitle: profile.defaultTitle, detail };
  }
  if (scheme === 'tel') {
    const phone = truncateText(extractSchemeBody(rawUrl), MAX_VALUE_CHARS);
    return { defaultTitle: profile.defaultTitle, detail: phone.length > 0 ? phone : null };
  }
  return { defaultTitle: profile.defaultTitle, detail: null };
}

/** 把外部应用深链与可选标题整理成不含原始链接的用户友好确认信息。 */
export function describeExternalLink(rawUrl: string, label?: string): ExternalLinkView {
  const url = rawUrl.trim();
  const detected = externalLinkScheme(url);
  const scheme = detected ?? 'unknown';
  const profile: SchemeProfile = SCHEME_PROFILES[scheme] ?? {
    appName: '外部应用',
    badgeText: null,
    kind: 'other',
    actionLabel: '打开应用',
    defaultTitle: '打开外部应用',
  };
  const cleanLabel = sanitizeLabel(label, url);
  const extracted = extractTarget(scheme, profile, url);

  const title = cleanLabel ?? extracted.defaultTitle;
  let subtitle: string | null = null;
  if (profile.kind === 'mail' || profile.kind === 'tel') {
    subtitle = extracted.detail !== null && extracted.detail !== title ? extracted.detail : null;
  } else if (profile.kind === 'web') {
    subtitle =
      cleanLabel !== null && cleanLabel.toLowerCase() !== profile.appName.toLowerCase()
        ? profile.appName
        : null;
  } else if (extracted.detail !== null) {
    subtitle = `${profile.appName} · ${extracted.detail}`;
  } else if (cleanLabel !== null && cleanLabel.toLowerCase() !== profile.appName.toLowerCase()) {
    subtitle = profile.appName;
  }

  const notice =
    profile.kind === 'mail'
      ? '将调用系统邮件应用，请确认收件地址无误。'
      : profile.kind === 'tel'
        ? '将调用系统电话应用，请确认号码无误。'
        : profile.kind === 'web'
          ? '将使用系统浏览器打开该网页，请确认来源可信。'
          : `即将离开 Axon 前往「${profile.appName}」，请确认来源可信。`;

  return {
    scheme,
    appName: profile.appName,
    badgeText: profile.badgeText,
    kind: profile.kind,
    title,
    subtitle,
    notice,
    actionLabel: profile.actionLabel,
  };
}

/** 长按图片识别出二维码后的安全展示模型（绝不暴露原始链接或敏感协议内容）。 */
export type QrPayloadView =
  | {
      kind: 'openable';
      summary: string;
      link: ExternalLinkView;
    }
  | {
      kind: 'restricted';
      title: string;
      summary: string;
    }
  | {
      kind: 'text';
      title: string;
      summary: string;
    };

const RESTRICTED_QR_SCHEME = /^(?:javascript|vbscript|data|file|content|intent|blob|about|axon):/i;
const MAX_QR_TEXT_CHARS = 60;

function formatQrSummary(link: ExternalLinkView): string {
  if (link.kind === 'web') {
    return '使用系统浏览器打开';
  }
  if (link.subtitle === null) {
    return link.title;
  }
  if (link.kind === 'mail' || link.kind === 'tel') {
    return `${link.title} · ${link.subtitle}`;
  }
  const appPrefix = `${link.appName} · `;
  const detail = link.subtitle.startsWith(appPrefix)
    ? link.subtitle.slice(appPrefix.length)
    : link.subtitle;
  return detail.length > 0 ? `${link.title} · ${detail}` : link.title;
}

/** 把二维码解码结果整理为不含原始链接与控制字符的菜单展示信息。 */
export function describeQrPayload(rawPayload: string): QrPayloadView | null {
  const trimmed = rawPayload.trim();
  if (trimmed.length === 0) return null;
  if (externalLinkScheme(trimmed) !== null) {
    const link = describeExternalLink(trimmed);
    return {
      kind: 'openable',
      summary: formatQrSummary(link),
      link,
    };
  }
  if (/^wifi:/i.test(trimmed)) {
    return {
      kind: 'restricted',
      title: '识别到 Wi-Fi 二维码',
      summary: '暂不支持直接连接，已隐藏配置详情',
    };
  }
  if (trimmed.includes('://') || RESTRICTED_QR_SCHEME.test(trimmed)) {
    return {
      kind: 'restricted',
      title: '识别到不支持的二维码',
      summary: '该链接不在受支持的协议范围内，已阻止打开',
    };
  }
  const cleaned = stripUnsafeChars(trimmed);
  if (cleaned.length === 0) return null;
  return {
    kind: 'text',
    title: '识别到文本二维码',
    summary: truncateText(cleaned, MAX_QR_TEXT_CHARS),
  };
}
