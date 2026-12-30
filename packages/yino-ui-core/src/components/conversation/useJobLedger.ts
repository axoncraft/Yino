import React from 'react';
import * as ipc from '../../ipc';
import type { JobRow } from '../../conversation/transcript';
import {
  activeJobCount,
  isActiveJob,
  JOB_ROSTER_REFRESH_MS,
} from '../../conversation/runtimeFacts';

/*
 * 后台作业台账。
 *
 * 桌面端与移动端只展示活动中的后台任务，共用同一条活作业名册对账链：
 * 仅当存在进行中快照行时请求后端活名册，作业离开名册后立即退场并停止轮询。
 */

export interface JobLedgerInput {
  /** 当前会话的作业台账行。 */
  jobs: readonly JobRow[];
  /** 当前会话标识；换会话时清空上一条车道的名册与收口事实。 */
  sessionId: string | null;
  /**
   * 是否开启后端对账。
   *
   * 对账是定期请求（名册 + 收口事实），只在真正展示作业列表时才有意义：
   * 面板关闭、下拉收起时置 false，避免后台空转打接口。关闭期间只读启动快照。
   */
  /**
   * 外部传入的活作业标识集合；传入后直接复用该集合，跳过内部重复轮询。
   */
  externalLiveJobIds?: ReadonlySet<string> | null;
  enabled?: boolean;
}

export interface JobLedger {
  /** 台账行，保持会话投影给出的顺序。 */
  ordered: readonly JobRow[];
  /** 这一行是否仍是后端持有的活作业。 */
  isLive: (job: JobRow) => boolean;
  /** 这一行是否确实在跑：后端仍持有、状态为进行中，且不是被重用的旧行。 */
  running: (job: JobRow) => boolean;
  /** 确实在跑的台账行，按原台账顺序排列。 */
  active: readonly JobRow[];
  /** 后端此刻真正持有的作业标识；`null` 表示还没对过账。 */
  liveJobIds: ReadonlySet<string> | null;
}

export function useJobLedger({
  jobs,
  sessionId,
  externalLiveJobIds,
  enabled = true,
}: JobLedgerInput): JobLedger {
  const usesExternal = externalLiveJobIds !== undefined;
  /**
   * 后端此刻真正持有的作业标识。
   *
   * `null` 表示还没对过账（例如刚打开面板）：此时不把任何行判成失效，
   * 免得网络慢一拍就把正在跑的作业显示成已结束。
   */
  const [internalLiveJobIds, setInternalLiveJobIds] = React.useState<Set<string> | null>(null);
  const liveJobIds = usesExternal ? (externalLiveJobIds ?? null) : internalLiveJobIds;
  /** 作业行的最新快照：对账回调里要按当前台账点名，不能读挂载时那一份。 */
  const jobsRef = React.useRef<readonly JobRow[]>(jobs);

  React.useEffect(() => {
    jobsRef.current = jobs;
  }, [jobs]);

  // 换车道即重置活名册，避免上一条车道的名册短暂污染当前会话。
  React.useEffect(() => {
    if (!usesExternal) setInternalLiveJobIds(null);
  }, [sessionId, usesExternal]);

  const hasActiveSnapshot = React.useMemo(
    () => jobs.some((job) => isActiveJob(job.status)),
    [jobs],
  );

  // 只有存在进行中快照行且未传入外部名册时才拉取并轮询活名册；名册确认无活跃作业后立即停表。
  React.useEffect(() => {
    if (usesExternal || !enabled || sessionId === null || !hasActiveSnapshot) {
      if (!usesExternal) setInternalLiveJobIds(null);
      return undefined;
    }
    let cancelled = false;
    let timer: number | null = null;
    const stopTimer = () => {
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
    };
    const refresh = () => {
      void ipc
        .conversationSessionJobs(sessionId)
        .then((roster) => {
          if (cancelled) return;
          const live = new Set(roster.jobIds);
          setInternalLiveJobIds(live);
          if (activeJobCount(jobsRef.current, live) === 0) {
            stopTimer();
          }
        })
        .catch(() => {
          // 对账失败保持上一次结论：宁可短暂显示旧状态，也不要误判成已结束。
        });
    };
    refresh();
    timer = window.setInterval(refresh, JOB_ROSTER_REFRESH_MS);
    return () => {
      cancelled = true;
      stopTimer();
    };
  }, [usesExternal, enabled, sessionId, hasActiveSnapshot]);

  /**
   * 同一个作业标识可能对应多行：作业 ID 在进程内单调，但**重启后会从 1 重新计数**，
   * 于是「上一代的死作业」和「这一代的活作业」可以撞同一个 ID。
   * 按出现顺序只认最后一行，旧行一律按失效处理，停止键因此永远指向活的那个。
   */
  const lastRowByJobId = React.useMemo(() => {
    const last = new Map<string, string>();
    for (const job of jobs) {
      if (job.jobId !== null) last.set(job.jobId, job.id);
    }
    return last;
  }, [jobs]);

  /** 这一行是否仍是后端持有的活作业。 */
  const isLive = React.useCallback(
    (job: JobRow): boolean => {
      if (job.jobId === null) return false;
      if (lastRowByJobId.get(job.jobId) !== job.id) return false;
      if (liveJobIds === null) return true;
      return liveJobIds.has(job.jobId);
    },
    [lastRowByJobId, liveJobIds],
  );

  /** 确实在跑的行：后端仍持有，且当前状态属于进行中。 */
  const running = React.useCallback(
    (job: JobRow): boolean => isLive(job) && isActiveJob(job.status),
    [isLive],
  );

  const active = React.useMemo(() => jobs.filter((job) => running(job)), [jobs, running]);

  return {
    ordered: jobs,
    isLive,
    running,
    active,
    liveJobIds,
  };
}
