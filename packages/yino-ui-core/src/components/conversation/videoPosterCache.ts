import {
  isMobileNativeHost,
  mobileVideoPoster,
  type NativeVideoPoster,
} from '../../ipcMobileNative';

const MAX_CACHE_ENTRIES = 150;

const posterCache = new Map<string, NativeVideoPoster | null>();
const inflightRequests = new Map<string, Promise<NativeVideoPoster | null>>();

/** 计算前端视频封面会话级缓存键：优先规范化远端路径，其次去 `#fragment` 的 URL。 */
export function posterCacheKey(src: string, remotePath?: string): string {
  const trimmedRemote = remotePath?.trim();
  if (trimmedRemote) {
    return `remote:${trimmedRemote.replace(/\\/g, '/').toLowerCase()}`;
  }
  const hashIndex = src.indexOf('#');
  const cleanUrl = (hashIndex >= 0 ? src.slice(0, hashIndex) : src).trim();
  return `url:${cleanUrl}`;
}

function setCacheEntry(key: string, value: NativeVideoPoster | null): void {
  if (posterCache.has(key)) {
    posterCache.delete(key);
  } else if (posterCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = posterCache.keys().next().value;
    if (oldest !== undefined) {
      posterCache.delete(oldest);
    }
  }
  posterCache.set(key, value);
}

/** 同步读取已缓存的视频封面（`undefined` 表示尚未请求，`null` 表示已确认不可用）。 */
export function getCachedVideoPoster(key: string): NativeVideoPoster | null | undefined {
  return posterCache.get(key);
}

/** 当 `<img onError>` 触发时失效指定缓存项，避免后续重复渲染坏图地址。 */
export function invalidateVideoPoster(key: string): void {
  posterCache.set(key, null);
}

/** 仅用于单元测试重置模块级缓存。 */
export function clearVideoPosterCacheForTest(): void {
  posterCache.clear();
  inflightRequests.clear();
}

/** 异步拉取或抽取视频首帧封面，自动合并同键并发请求。 */
export function loadVideoPoster(
  src: string,
  remotePath?: string,
): Promise<NativeVideoPoster | null> {
  if (!isMobileNativeHost()) {
    return Promise.resolve(null);
  }
  const key = posterCacheKey(src, remotePath);
  if (posterCache.has(key)) {
    return Promise.resolve(posterCache.get(key) ?? null);
  }
  const pending = inflightRequests.get(key);
  if (pending !== undefined) {
    return pending;
  }
  const promise = mobileVideoPoster(src, remotePath)
    .then((result) => {
      setCacheEntry(key, result ?? null);
      return result ?? null;
    })
    .catch(() => {
      setCacheEntry(key, null);
      return null;
    })
    .finally(() => {
      inflightRequests.delete(key);
    });
  inflightRequests.set(key, promise);
  return promise;
}
