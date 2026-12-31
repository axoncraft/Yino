/**
 * 正文只识别明确的本地路径，避免把性能分位数与 I/O 当成文件。
 *
 * 判定要求「路径形状」而不是「结尾像扩展名」：裸词 `C`、`go`、`ts`、`rs`、`h` 都是
 * 扩展名本身，正文里常作普通词使用（「方案 C」「用 Go 重写」），只看后缀会把它们
 * 渲染成文件芯片。
 */
const FILE_EXTENSIONS = new Set([
    'rs', 'ts', 'tsx', 'js', 'jsx', 'json', 'md', 'toml', 'yaml', 'yml', 'py',
    'go', 'java', 'kt', 'css', 'html', 'sh', 'ps1', 'sql', 'lock', 'txt',
    'csv', 'xml', 'svg', 'png', 'jpg', 'jpeg', 'pdf', 'vue', 'svelte', 'c', 'h',
    'cpp', 'hpp', 'cs', 'rb', 'php', 'ini', 'conf', 'log', 'jsonl',
    'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'rtf', 'webp', 'gif', 'bmp',
]);
const FILE_NAMES = new Set(['Dockerfile', 'Makefile', '.env', '.gitignore']);
const PATH_TOKEN = /(?:https?:\/\/|www\.)[^\s<>"`]+|(?:[A-Za-z]:[\\/]|\\\\|\.{1,2}[\\/]|\/)?[\p{L}\p{N}_@.~-]+(?:[\\/][\p{L}\p{N}_@~.-]+)*/gu;

/** 明确的路径形状：盘符、UNC、以 / ~/ ./ ../ 开头。 */
const EXPLICIT_PATH = /^(?:[A-Za-z]:[\\/]|\\\\|~?[\\/]|\.{1,2}[\\/])/;

/** Markdown 本地文件链接解析后的目标。 */
export interface LocalFileLinkTarget {
    path: string;
    line?: number;
}

function safeDecodeUri(value: string): string {
    try {
        return decodeURIComponent(value);
    } catch {
        return value;
    }
}

function stripLinkDestination(rawUrl: string): string {
    const trimmed = rawUrl.trim();
    if (trimmed.length === 0) return '';
    if (trimmed.startsWith('<')) {
        const close = trimmed.indexOf('>');
        if (close > 1) return trimmed.slice(1, close).trim();
    }
    return trimmed.replace(/\s+(?:"[^"]*"|'[^']*')\s*$/, '').trim();
}

function extractLineHash(raw: string): { text: string; line?: number } {
    const hashIndex = raw.indexOf('#');
    if (hashIndex < 0) return { text: raw };
    const text = raw.slice(0, hashIndex);
    const fragment = raw.slice(hashIndex + 1);
    const lineMatch = /^L(\d+)(?:-L?\d+)?$/i.exec(fragment);
    if (lineMatch === null) return { text };
    const line = Number.parseInt(lineMatch[1], 10);
    return Number.isSafeInteger(line) && line > 0 ? { text, line } : { text };
}

function extractTrailingLineColon(raw: string): { text: string; line?: number } {
    const match = /:(\d+)$/.exec(raw);
    if (match === null) return { text: raw };
    const prefix = raw.slice(0, match.index);
    // 不误切 Windows 盘符冒号（例如 `C:1`）。
    if (prefix.length <= 1) return { text: raw };
    const line = Number.parseInt(match[1], 10);
    if (!Number.isSafeInteger(line) || line <= 0) return { text: raw };
    return { text: prefix, line };
}

/**
 * 判定 Markdown 链接 `[label](url)` 的目标是否为本地文件引用。
 *
 * - 支持 `file://` URL、Windows 盘符路径（含全角冒号容错）、`~/`、POSIX 绝对路径、
 *   UNC 反斜杠路径、显式相对路径（`./`、`../`）以及带目录或已知后缀的相对路径。
 * - 支持 `#L12` / `#L12-L30` 与末尾 `:12` 行号。
 * - 拒绝纯锚点、协议相对 URL（`//host/...`）、`www.` 以及除 `file:` 与单字母盘符外的 URI scheme。
 */
export function parseLocalFileLink(rawUrl: string): LocalFileLinkTarget | null {
    const stripped = stripLinkDestination(rawUrl);
    if (stripped.length === 0) return null;
    if (stripped.startsWith('#') || stripped.startsWith('//') || /^www\./i.test(stripped)) {
        return null;
    }

    const fromHash = extractLineHash(stripped);
    let candidate = fromHash.text.trim();
    let line = fromHash.line;
    if (candidate.length === 0) return null;

    if (/^file:\/\//i.test(candidate)) {
        let rest = candidate.slice('file://'.length);
        if (/^localhost\//i.test(rest)) {
            rest = rest.slice('localhost'.length);
        }
        rest = safeDecodeUri(rest);
        // `file:///C:/...` -> `C:/...`
        if (/^\/[A-Za-z]:[\\/]/.test(rest)) {
            rest = rest.slice(1);
        } else if (rest.length > 0 && !rest.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(rest)) {
            // `file://server/share/...` -> `//server/share/...`
            rest = `//${rest}`;
        }
        const trimmedPath = rest.trim();
        if (trimmedPath.length === 0) return null;
        return line !== undefined ? { path: trimmedPath, line } : { path: trimmedPath };
    }

    // 容错全角盘符冒号：`C：/foo/bar.md` -> `C:/foo/bar.md`
    candidate = candidate.replace(/^([A-Za-z])：/, '$1:');

    // 拒绝非 file 的显式 URI scheme（`http:`、`mailto:`、`javascript:`、`data:`、`taobao:` 等）。
    if (/^[a-z][a-z0-9+.-]*:/i.test(candidate) && !/^[A-Za-z]:[\\/]/.test(candidate)) {
        return null;
    }

    if (line === undefined) {
        const colon = extractTrailingLineColon(candidate);
        candidate = colon.text.trim();
        line = colon.line;
    }
    if (candidate.length === 0) return null;

    const decoded = safeDecodeUri(candidate);
    if (EXPLICIT_PATH.test(decoded) || isFilePath(decoded) || decoded.includes('/') || decoded.includes('\\')) {
        return line !== undefined ? { path: decoded, line } : { path: decoded };
    }
    return null;
}

/** 末段是否为「名字.后缀」，且后缀在已知清单里。 */
function hasKnownExtension(filename: string): boolean {
    const dot = filename.lastIndexOf('.');
    if (dot <= 0 || dot === filename.length - 1) return false;
    return FILE_EXTENSIONS.has(filename.slice(dot + 1).toLowerCase());
}

export function isFilePath(value: string): boolean {
    if (/^(?:https?:\/\/|www\.)/i.test(value)) return false;
    if (EXPLICIT_PATH.test(value)) return true;
    const segments = value.split(/[\\/]/);
    const filename = segments[segments.length - 1] ?? '';
    return FILE_NAMES.has(filename) || hasKnownExtension(filename);
}

export function filePathsIn(text: string): { path: string; index: number }[] {
    return Array.from(text.matchAll(PATH_TOKEN))
        .map((match) => ({ path: match[0].replace(/\.+$/, ''), index: match.index }))
        .filter(({ path }) => isFilePath(path));
}

/**
 * 网关读取接口要求非空 `root`：无工作区打开绝对路径时取其父目录作为兜底根。
 */
export function fallbackPreviewRoot(workspaceRoot: string | null, targetPath: string): string {
    const trimmedRoot = workspaceRoot?.trim() ?? '';
    if (trimmedRoot.length > 0) return trimmedRoot;
    const normalized = targetPath.trim().replace(/\\/g, '/');
    const isWinAbs = /^[A-Za-z]:\//.test(normalized);
    const isPosixAbs = normalized.startsWith('/') && !normalized.startsWith('//');
    if (!isWinAbs && !isPosixAbs) return '';
    const lastSlash = normalized.lastIndexOf('/');
    if (isWinAbs) {
        if (lastSlash <= 2) return normalized.slice(0, 3);
        return normalized.slice(0, lastSlash);
    }
    return lastSlash <= 0 ? '/' : normalized.slice(0, lastSlash);
}
