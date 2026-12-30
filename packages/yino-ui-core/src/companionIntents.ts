/*
 * 双端共享的伴侣意图分类器（纯函数，无宿主或 React 依赖）。
 *
 * 用于剪贴板上下文感知、拖拽文件意图托盘与移动端按需读取剪贴板意图芯片。
 */

export interface CompanionIntentAction {
  id: string;
  label: string;
  prompt: string;
}

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp']);
const DOC_EXTENSIONS = new Set(['.pdf', '.docx', '.doc', '.xlsx', '.xls', '.pptx', '.ppt', '.md', '.txt', '.csv']);
const CODE_EXTENSIONS = new Set([
  '.rs', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.py', '.go', '.java', '.c', '.cpp', '.h',
  '.json', '.toml', '.yaml', '.yml', '.sql', '.sh', '.ps1', '.log',
]);

function extensionOf(filename: string): string {
  const clean = filename.trim().toLowerCase();
  const dot = clean.lastIndexOf('.');
  return dot >= 0 ? clean.slice(dot) : '';
}

function isErrorLikeText(text: string): boolean {
  return /(error:|exception|traceback|panic|failed|stack trace|cannot find|undefined is not|errno|status\s+[45]\d\d)/i.test(
    text,
  );
}

function isCodeLikeText(text: string): boolean {
  const lines = text.split(/\r?\n/);
  if (lines.length < 2) return /(?:=>|\{\s*\}|;\s*$)/.test(text.trim());
  return /(^\s*(?:fn |pub |const |let |var |function |class |import |export |def |return |if\s*\(|for\s*\(|SELECT |FROM ))/m.test(
    text,
  );
}

function isUrlOnlyText(text: string): boolean {
  const trimmed = text.trim();
  return /^https?:\/\/\S+$/i.test(trimmed);
}

function isLocalPathText(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.includes('\n') || trimmed.includes('\r')) return false;
  return (
    /^[A-Za-z]:[\\/][^\r\n]+$/.test(trimmed) ||
    /^\\\\[^\\\r\n]+\\[^\r\n]+$/.test(trimmed) ||
    /^(?:~\/|\/(?:Users|home|etc|var|opt|tmp|usr|mnt|srv|root|Volumes|Applications)\/)[^\r\n]+$/.test(
      trimmed,
    )
  );
}

function isForeignText(text: string): boolean {
  const latin = (text.match(/[A-Za-z]/g) ?? []).length;
  const cjk = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  return latin >= 18 && latin > cjk * 3;
}

/** 识别剪贴板或分享文本的快捷意图（最多 3 枚）。 */
export function classifyTextIntents(text: string): CompanionIntentAction[] {
  const trimmed = text.trim();
  if (trimmed.length === 0) return [];

  if (isUrlOnlyText(trimmed)) {
    return [
      { id: 'url-summarize', label: '总结链接', prompt: `请总结这个链接的核心内容：\n${trimmed}` },
      { id: 'url-points', label: '提取要点', prompt: `请提取这个链接的关键要点和可执行建议：\n${trimmed}` },
      { id: 'url-save', label: '存记忆', prompt: `请整理并提炼以下链接的参考信息，便于后续检索：\n${trimmed}` },
    ];
  }

  if (isErrorLikeText(trimmed)) {
    return [
      { id: 'err-explain', label: '解释报错', prompt: `请用中文解释这段报错的含义：\n\n${trimmed}` },
      { id: 'err-root', label: '排查根因', prompt: `请分析这段报错最可能的根因并给出排查与修复步骤：\n\n${trimmed}` },
      { id: 'err-todo', label: '转成待办', prompt: `请把这段报错对应的修复动作拆成精简待办清单：\n\n${trimmed}` },
    ];
  }

  if (isCodeLikeText(trimmed)) {
    return [
      { id: 'code-explain', label: '解释代码', prompt: `请解释这段代码的作用与关键逻辑：\n\n${trimmed}` },
      { id: 'code-review', label: '优化重构', prompt: `请审查这段代码并指出可改进之处或潜在 bug：\n\n${trimmed}` },
      { id: 'code-save', label: '存记忆', prompt: `请总结这段代码的核心思路，以便我存为笔记：\n\n${trimmed}` },
    ];
  }

  if (isLocalPathText(trimmed)) {
    return [
      { id: 'path-inspect', label: '查看路径', prompt: `请检查这个本地路径下的内容：\n${trimmed}` },
      { id: 'path-explain', label: '解释结构', prompt: `请说明这个路径的结构与主要用途：\n${trimmed}` },
      { id: 'path-save', label: '存记忆', prompt: `请记录这个常用路径及其用途，方便后续定位：\n${trimmed}` },
    ];
  }

  if (isForeignText(trimmed)) {
    return [
      { id: 'text-translate', label: '翻译成中文', prompt: `请将以下内容翻译成自然地道的中文：\n\n${trimmed}` },
      { id: 'text-summary', label: '总结要点', prompt: `请用中文总结以下内容的核心要点：\n\n${trimmed}` },
      { id: 'text-save', label: '存记忆', prompt: `请提炼以下内容的中文摘要：\n\n${trimmed}` },
    ];
  }

  return [
    { id: 'txt-summary', label: '总结要点', prompt: `请总结以下内容的核心要点：\n\n${trimmed}` },
    { id: 'txt-polish', label: '润色表达', prompt: `请帮我润色以下文字，使其更清晰简洁：\n\n${trimmed}` },
    { id: 'txt-todo', label: '提炼待办', prompt: `请从以下内容中提炼可执行待办项：\n\n${trimmed}` },
  ];
}

/** 按意图 ID 与完整剪贴板文本生成提示词（确保绝不发送被截断的预览残文）。 */
export function buildPromptForIntentId(intentId: string, fullText: string): string {
  const trimmed = fullText.trim();
  switch (intentId) {
    case 'url-summarize':
      return `请总结这个链接的核心内容：\n${trimmed}`;
    case 'url-points':
      return `请提取这个链接的关键要点和可执行建议：\n${trimmed}`;
    case 'url-save':
      return `请整理并提炼以下链接的参考信息，便于后续检索：\n${trimmed}`;
    case 'err-explain':
      return `请用中文解释这段报错的含义：\n\n${trimmed}`;
    case 'err-root':
      return `请分析这段报错最可能的根因并给出排查与修复步骤：\n\n${trimmed}`;
    case 'err-todo':
      return `请把这段报错对应的修复动作拆成精简待办清单：\n\n${trimmed}`;
    case 'code-explain':
      return `请解释这段代码的作用与关键逻辑：\n\n${trimmed}`;
    case 'code-review':
      return `请审查这段代码并指出可改进之处或潜在 bug：\n\n${trimmed}`;
    case 'code-save':
      return `请总结这段代码的核心思路，以便我存为笔记：\n\n${trimmed}`;
    case 'path-inspect':
      return `请检查这个本地路径下的内容：\n${trimmed}`;
    case 'path-explain':
      return `请说明这个路径的结构与主要用途：\n${trimmed}`;
    case 'path-save':
      return `请记录这个常用路径及其用途，方便后续定位：\n${trimmed}`;
    case 'text-translate':
      return `请将以下内容翻译成自然地道的中文：\n\n${trimmed}`;
    case 'text-summary':
      return `请用中文总结以下内容的核心要点：\n\n${trimmed}`;
    case 'text-save':
      return `请提炼以下内容的中文摘要：\n\n${trimmed}`;
    case 'txt-polish':
      return `请帮我润色以下文字，使其更清晰简洁：\n\n${trimmed}`;
    case 'txt-todo':
      return `请从以下内容中提炼可执行待办项：\n\n${trimmed}`;
    case 'txt-summary':
    default:
      return `请总结以下内容的核心要点：\n\n${trimmed}`;
  }
}

/** 按文件名后缀识别拖放/暂存文件的快捷意图（最多 3 枚）。 */
export function classifyFileIntents(filenames: readonly string[]): CompanionIntentAction[] {
  if (filenames.length === 0) return [];
  const exts = filenames.map(extensionOf);
  const allImages = exts.every((ext) => IMAGE_EXTENSIONS.has(ext));
  if (allImages) {
    return [
      { id: 'img-describe', label: '识图解读', prompt: '请仔细解读这张图片的内容与关键信息。' },
      { id: 'img-ocr', label: '提取文字', prompt: '请准确提取图片中的全部文字并保持结构。' },
      { id: 'img-table', label: '转成表格', prompt: '请识别图片中的数据并整理为 Markdown 表格。' },
    ];
  }

  const hasDoc = exts.some((ext) => DOC_EXTENSIONS.has(ext));
  if (hasDoc) {
    return [
      { id: 'doc-summary', label: '总结要点', prompt: '请阅读附加文件并总结核心要点与结论。' },
      { id: 'doc-todo', label: '提炼待办', prompt: '请从附加文件中提炼关键待办事项和风险点。' },
      { id: 'doc-qa', label: '问答检索', prompt: '请先通读附加文件并简述结构，等我继续提问。' },
    ];
  }

  const hasCode = exts.some((ext) => CODE_EXTENSIONS.has(ext));
  if (hasCode) {
    return [
      { id: 'file-debug', label: '排查问题', prompt: '请分析附加文件并排查可能的问题或报错原因。' },
      { id: 'file-review', label: '代码评审', prompt: '请对附加文件做一次简洁的代码评审，指出关键改进项。' },
      { id: 'file-explain', label: '解释逻辑', prompt: '请梳理附加文件的核心职责与调用关系。' },
    ];
  }

  return [
    { id: 'misc-inspect', label: '查看内容', prompt: '请检查附加文件并说明其主要内容。' },
    { id: 'misc-analyze', label: '分析说明', prompt: '请分析附加文件的关键信息并给出建议。' },
    { id: 'misc-save', label: '存记忆', prompt: '请总结附加文件的核心内容，方便归档。' },
  ];
}

/** 生成单行紧凑的剪贴板文本预览与行数。 */
export function summarizeClipboardPreview(text: string): { preview: string; lineCount: number } {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (normalized.length === 0) return { preview: '', lineCount: 0 };
  const lineCount = normalized.split('\n').length;
  const singleLine = normalized.replace(/\s+/g, ' ');
  const preview = singleLine.length > 96 ? `${singleLine.slice(0, 96)}…` : singleLine;
  return { preview, lineCount };
}
