import type { IslandRuntimeSyncState } from '@yino/ui-core/ipcPreferences';
import type { BrandOrbMood } from '@yino/ui-core/components/ui/BrandOrb';
import type { VoicePhase } from '@yino/ui-core/speech/voiceProtocol';
import type { WakeListenerStatus } from '@yino/ui-core/speech/wakeWord';
import type { IslandPreferences, WorkspaceItem } from '@yino/ui-core/types';
import type { IslandRecentNotice, StagedIslandFile } from './IslandDrawer';

/*
 * 独立系统级悬浮球的纯模型与派生辅助。
 *
 * 从 CompanionIslandApp.tsx 拆出，使容器组件专注于状态协调与事件桥接，
 * 纯函数可直接被单测锁定且无需加载 React DOM。
 */

/** 悬浮球单个拖放/粘贴附件的体积上限（64 MiB，与网关 `/meta.uploadLimitBytes` 同源）。 */
export const MAX_ISLAND_ATTACHMENT_BYTES = 64 * 1024 * 1024;

export const DEFAULT_ISLAND_PREFS: IslandPreferences = {
  enabled: true,
  draggable: true,
  notificationSound: 'bubble',
  wakeWordEnabled: false,
  wakeWords: ['Yino'],
  quickShortcut: 'alt-shift-space',
  autoSleep: false,
  monitorId: null,
  assistantPosition: null,
  drawerPinned: false,
  dndUntilMs: null,
};

export const EMPTY_ISLAND_SYNC_STATE: IslandRuntimeSyncState = {
  workspaceId: null,
  workspaceName: null,
  sessionId: null,
  sessionTitle: null,
  destination: null,
  working: false,
  runningSessionCount: 0,
  workingText: null,
  workingDetail: null,
  workingStartedAtMs: null,
  canInterrupt: false,
  lastReplyPreview: null,
  mainFocused: false,
  pendingQuestion: null,
  gatewayAvailable: true,
};

export interface ResolvedSessionTarget {
  workspaceId: string;
  sessionId: string;
  destination: string;
}

/** 从主窗同步态与本地兜底目标中原子解析当前可用会话，绝不拼出跨工作区的错配组合。 */
export function resolveActiveIslandTarget(
  syncState: Pick<IslandRuntimeSyncState, 'workspaceId' | 'sessionId' | 'destination'>,
  fallbackTarget: ResolvedSessionTarget | null,
): ResolvedSessionTarget | null {
  if (syncState.workspaceId && syncState.sessionId && syncState.destination) {
    return {
      workspaceId: syncState.workspaceId,
      sessionId: syncState.sessionId,
      destination: syncState.destination,
    };
  }
  if (
    fallbackTarget !== null &&
    (syncState.workspaceId === null || fallbackTarget.workspaceId === syncState.workspaceId)
  ) {
    return fallbackTarget;
  }
  return null;
}

/** 按优先级从工作区清单中挑选目标工作区及最新一条未归档正式会话（纯函数，绝不新建会话）。 */
export function pickWorkspaceSessionTarget(
  workspaces: readonly WorkspaceItem[],
  preferredWorkspaceId: string | null,
): { workspace: WorkspaceItem | null; existing: ResolvedSessionTarget | null } {
  const workspace =
    (preferredWorkspaceId !== null
      ? workspaces.find((item) => item.id === preferredWorkspaceId)
      : undefined) ??
    workspaces.find((item) => item.active) ??
    workspaces[0] ??
    null;
  if (workspace === null) {
    return { workspace: null, existing: null };
  }
  const latest = workspace.sessions.find((session) => !session.archived && !session.draft);
  if (latest !== undefined) {
    return {
      workspace,
      existing: {
        workspaceId: workspace.id,
        sessionId: latest.id,
        destination: latest.destination,
      },
    };
  }
  // 当前工作区尚无正式会话时，安全兜底查找其余工作区的最新正式会话（供语音唤醒 ASR 校验使用）。
  for (const fallbackWs of workspaces) {
    const candidate = fallbackWs.sessions.find((session) => !session.archived && !session.draft);
    if (candidate !== undefined) {
      return {
        workspace,
        existing: {
          workspaceId: fallbackWs.id,
          sessionId: candidate.id,
          destination: candidate.destination,
        },
      };
    }
  }
  return { workspace, existing: null };
}

/** 按路径去重追加暂存附件清单（纯函数）。 */
export function mergeStagedFiles(
  existing: readonly StagedIslandFile[],
  incoming: readonly StagedIslandFile[],
): StagedIslandFile[] {
  const next = [...existing];
  for (const item of incoming) {
    if (!next.some((entry) => entry.path === item.path)) {
      next.push({ name: item.name, path: item.path });
    }
  }
  return next;
}

/** 读取拖入的浏览器 File 对象为纯 Base64 字符串。 */
export function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('读取文件失败'));
    reader.readAsDataURL(file);
  });
}

/** 超过上限的附件提示文案。 */
export function formatIslandFileTooLarge(name: string): string {
  return `「${name}」超过 64 MiB 上限，请改用更小的文件`;
}

/** 按语音相位、待确认问题、运行态与连接健康推导品牌球表达相位。 */
export function deriveIslandMood(
  voicePhase: VoicePhase,
  syncState: Pick<IslandRuntimeSyncState, 'pendingQuestion' | 'working' | 'runningSessionCount' | 'gatewayAvailable'>,
): BrandOrbMood {
  if (voicePhase === 'speaking') return 'speaking';
  if (voicePhase === 'listening') return 'listening';
  if (voicePhase === 'interrupted' || syncState.pendingQuestion !== null) return 'attention';
  if (
    syncState.working ||
    (syncState.runningSessionCount ?? 0) > 0 ||
    voicePhase === 'thinking' ||
    voicePhase === 'arming'
  ) {
    return 'thinking';
  }
  return syncState.gatewayAvailable ? 'idle' : 'offline';
}

/** 按语音相位、运行态、最近轮次回执推导折叠态胶囊副文案（唤醒态由头像微标承担，不占文字位）。 */
export function derivePillStatusLine(
  voicePhase: VoicePhase,
  syncState: Pick<IslandRuntimeSyncState, 'pendingQuestion' | 'working' | 'workingText' | 'gatewayAvailable'>,
  recentNotice: IslandRecentNotice | null,
  _wakeStatus?: WakeListenerStatus,
): string {
  if (voicePhase === 'speaking') return '语音回复中';
  if (voicePhase === 'listening') return '正在聆听…';
  if (voicePhase === 'arming') return '正在接通通话…';
  if (voicePhase === 'thinking') return '语音思考中…';
  if (voicePhase === 'interrupted') return '已打断，请继续';
  if (syncState.pendingQuestion !== null) return '等待确认';
  if (syncState.working) return syncState.workingText || '处理中…';
  if (!syncState.gatewayAvailable) return '服务未连接';
  if (recentNotice !== null) {
    const prefix =
      recentNotice.status === 'failed'
        ? '失败'
        : recentNotice.status === 'interrupted'
          ? '已中断'
          : '完成';
    return `${prefix} · ${recentNotice.title}`;
  }
  return '随时待命';
}

export { resolveTuckSide, shouldTuckAssistant } from './assistantTuckModel';
