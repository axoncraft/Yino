/**
 * 行尾槽静止态容器的显示类名。
 *
 * 静止态（时间、计数、图钉）与 `RowActions` 操作区必须互斥显隐：
 * `hidden` 与 `inline-flex` 同为单类优先级且 `.hidden` 在构建样式表更靠前，
 * 若把两者写进同一个类串，`inline-flex` 会覆盖 `hidden`，导致菜单展开时
 * 静止态溢出 88px 固定槽并叠在标题上（双图钉与时间叠字）。
 */
export function idleTrailingClass(menuOpen: boolean, layout: string): string {
  return (menuOpen ? 'hidden' : `inline-flex items-center ${layout}`).trim();
}
