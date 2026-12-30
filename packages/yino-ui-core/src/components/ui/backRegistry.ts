/*
 * 共享 UI 浮层的返回键注册表。
 *
 * `packages/yino-ui-core` 不直接依赖移动端 `nativeBridge`，由移动端启动时注入
 * `registerBackHandler`，桌面端未注入时为空操作。这样所有 WebView 兜底浮层（Modal /
 * ImageLightbox / ComposerPicker）都能在移动端响应系统返回手势。
 */

type UiBackHandler = () => boolean;
type UiBackRegistrar = (handler: UiBackHandler) => () => void;

let activeRegistrar: UiBackRegistrar | null = null;

/** 由移动端宿主在首帧前注入系统返回拦截器。 */
export function installUiBackRegistrar(registrar: UiBackRegistrar | null): void {
  activeRegistrar = registrar;
}

/** 为共享浮层注册系统返回监听；返回注销函数。 */
export function registerUiBackHandler(handler: UiBackHandler): () => void {
  if (activeRegistrar === null) {
    return () => {};
  }
  return activeRegistrar(handler);
}
