import type { ApiResult, JobDto } from '../api/types.ts';

export type MigrationPhase = 'idle' | 'checking' | 'ready' | 'blocked' | 'submitting'
  | 'running' | 'succeeded' | 'failed' | 'unknown';

export interface MigrationDiagnostic {
  readonly phase: MigrationPhase;
  readonly jobId: string | null;
  readonly planLogId: string | null;
  readonly submitLogId: string | null;
  readonly queryLogId: string | null;
  readonly error: unknown;
}

export interface MigrationState<Plan> {
  readonly phase: MigrationPhase;
  readonly plan: Plan | null;
  readonly job: JobDto | null;
  readonly planLogId: string | null;
  readonly submitLogId: string | null;
  readonly queryLogId: string | null;
  readonly error: unknown;
  readonly querying: boolean;
  readonly history: readonly MigrationDiagnostic[];
}

export interface MigrationGateway<Source, Plan> {
  preflight(source: Source, signal: AbortSignal): Promise<ApiResult<Plan>>;
  canConfirm(plan: Plan): boolean;
  submit(plan: Plan, signal: AbortSignal): Promise<ApiResult<JobDto>>;
  query(jobId: string, signal: AbortSignal): Promise<ApiResult<JobDto>>;
}

function immutableCopy<Value>(value: Value): Value {
  const copied = structuredClone(value);
  function freeze(item: unknown): void {
    if (item === null || typeof item !== 'object') return;
    for (const child of Object.values(item)) freeze(child);
    Object.freeze(item);
  }
  freeze(copied);
  return copied;
}

function phaseFor(job: JobDto): MigrationPhase {
  return job.status === 'succeeded' ? 'succeeded'
    : job.status === 'failed' || job.status === 'cancelled' ? 'failed' : 'running';
}

function errorLogId(error: unknown): string | null {
  if (error === null || typeof error !== 'object' || !('logId' in error)) return null;
  return typeof error.logId === 'string' && error.logId.trim() ? error.logId : null;
}

export async function waitForMigration<Value>(pending: Promise<Value>, signal: AbortSignal): Promise<Value> {
  let stop: () => void = () => {};
  const interrupted = new Promise<never>((_resolve, reject) => {
    stop = () => { reject(signal.reason); };
    signal.addEventListener('abort', stop, { once: true });
    if (signal.aborted) stop();
  });
  try { return await Promise.race([pending, interrupted]); }
  finally { signal.removeEventListener('abort', stop); }
}

export function createMigrationModel<Source, Plan>(gateway: MigrationGateway<Source, Plan>, parent: AbortSignal) {
  const lifetime = new AbortController();
  const listeners = new Set<(value: MigrationState<Plan>) => void>();
  let generation = 0;
  let active: AbortController | null = null;
  let state: MigrationState<Plan> = Object.freeze({
    phase: 'idle', plan: null, job: null, planLogId: null, submitLogId: null,
    queryLogId: null, error: null, querying: false, history: Object.freeze([]),
  });
  const live = () => { parent.throwIfAborted(); lifetime.signal.throwIfAborted(); };
  function publish(patch: Partial<MigrationState<Plan>>) {
    if (lifetime.signal.aborted || parent.aborted) return;
    const next = { ...state, ...patch };
    const failure = patch.error ?? (patch.phase === 'failed' ? patch.job?.error ?? '迁移任务未成功' : null);
    if (failure !== null) {
      next.history = Object.freeze([...state.history, Object.freeze({
        phase: next.phase, jobId: next.job?.id ?? null, planLogId: next.planLogId,
        submitLogId: next.submitLogId, queryLogId: next.queryLogId, error: failure,
      })].slice(-16));
    }
    state = Object.freeze(next);
    for (const listener of listeners) {
      try { listener(state); } catch {}
    }
  }
  function begin(caller: AbortSignal) {
    live(); caller.throwIfAborted();
    active?.abort();
    active = new AbortController();
    return { expected: ++generation, signal: AbortSignal.any([
      caller, parent, lifetime.signal, active.signal, AbortSignal.timeout(30_000),
    ]) };
  }
  function requireJob(job: JobDto, expectedId?: string) {
    if (!job.id.trim() || job.operation !== 'installation.migrate' || (expectedId !== undefined && job.id !== expectedId))
      throw new Error('迁移任务身份与原受理回执不一致');
  }
  return {
    snapshot: () => state,
    subscribe(listener: (value: MigrationState<Plan>) => void) {
      live(); listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    async preflight(source: Source, caller: AbortSignal) {
      if (state.phase === 'submitting' || state.phase === 'running' || state.phase === 'unknown')
        throw new Error('当前迁移需先查询原结果');
      const { expected, signal } = begin(caller);
      publish({ phase: 'checking', plan: null, job: null, planLogId: null, submitLogId: null,
        queryLogId: null, error: null, querying: false });
      try {
        const result = await waitForMigration(Promise.resolve().then(() => {
          signal.throwIfAborted(); return gateway.preflight(source, signal);
        }), signal);
        signal.throwIfAborted();
        if (expected !== generation) return;
        const plan = immutableCopy(result.data);
        publish({ phase: gateway.canConfirm(plan) ? 'ready' : 'blocked', plan, planLogId: result.logId });
      } catch (error) {
        if (expected === generation) publish({ phase: 'idle', error, planLogId: errorLogId(error) });
        throw error;
      }
    },
    async confirm(caller: AbortSignal) {
      if (state.phase !== 'ready' || state.plan === null) throw new Error('请先完成预检并确认当前计划');
      const { expected, signal } = begin(caller);
      const plan = state.plan;
      let dispatched = false;
      let responseLogId: string | null = null;
      publish({ phase: 'submitting', error: null });
      try {
        const result = await waitForMigration(Promise.resolve().then(() => {
          signal.throwIfAborted(); dispatched = true; return gateway.submit(plan, signal);
        }), signal);
        responseLogId = result.logId;
        signal.throwIfAborted();
        if (expected !== generation) return;
        requireJob(result.data);
        publish({ phase: phaseFor(result.data), job: immutableCopy(result.data), submitLogId: result.logId });
      } catch (error) {
        if (expected === generation) publish({ phase: dispatched ? 'unknown' : 'ready',
          submitLogId: responseLogId ?? errorLogId(error), error });
        throw error;
      }
    },
    async query(caller: AbortSignal) {
      if (!state.job) throw new Error('未收到原任务ID；只能核对安装目录，不可猜测任务或重新提交');
      if (state.phase === 'submitting') throw new Error('当前迁移尚未返回受理身份');
      const jobId = state.job.id;
      const terminal = state.phase === 'succeeded' || state.phase === 'failed' ? state.phase : null;
      const terminalStatus = terminal === null ? null : state.job.status;
      const { expected, signal } = begin(caller);
      let responseLogId: string | null = null;
      publish({ querying: true, error: null });
      try {
        const result = await waitForMigration(Promise.resolve().then(() => {
          signal.throwIfAborted(); return gateway.query(jobId, signal);
        }), signal);
        responseLogId = result.logId;
        signal.throwIfAborted();
        if (expected !== generation) return;
        requireJob(result.data, jobId);
        if (terminalStatus !== null && result.data.status !== terminalStatus)
          throw new Error('迁移任务终态与已确认事实不一致');
        publish({ phase: phaseFor(result.data), job: immutableCopy(result.data), queryLogId: result.logId, querying: false });
      } catch (error) {
        if (expected === generation) publish({ phase: terminal ?? 'unknown',
          queryLogId: responseLogId ?? errorLogId(error), error, querying: false });
        throw error;
      }
    },
    dispose() {
      lifetime.abort(); active?.abort(); active = null; generation++; listeners.clear();
    },
  };
}
