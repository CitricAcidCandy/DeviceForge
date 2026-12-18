import { createMigrationModel, waitForMigration } from './model.ts';
import type { MigrationGateway } from './model.ts';

export interface MigrationFeedback {
  readonly level: 'success' | 'info' | 'warning' | 'error';
  readonly title: string;
  readonly logId: string | null;
}

export function createMigrationController<Source, Plan>(options: {
  readonly gateway: MigrationGateway<Source, Plan>;
  readonly source: Source;
  readonly signal: AbortSignal;
  readonly refresh: (signal: AbortSignal) => Promise<void>;
  readonly feedback: (value: MigrationFeedback, signal: AbortSignal) => Promise<void>;
}) {
  const model = createMigrationModel(options.gateway, options.signal);
  let current: AbortController | null = null;
  let visible = true;
  let disposed = false;
  const notify = (value: MigrationFeedback, signal: AbortSignal) => waitForMigration(
    Promise.resolve().then(() => { signal.throwIfAborted(); return options.feedback(value, signal); }), signal,
  ).catch(() => undefined);
  async function perform(operation: 'preflight' | 'confirm' | 'query' | 'directory') {
    if (current || disposed || !visible || options.signal.aborted) return;
    const controller = new AbortController();
    current = controller;
    const signal = AbortSignal.any([controller.signal, options.signal, AbortSignal.timeout(30_000)]);
    const live = () => visible && !disposed && !signal.aborted && current === controller;
    try {
      if (operation === 'preflight') await model.preflight(options.source, signal);
      else if (operation === 'confirm') await model.confirm(signal);
      else if (operation === 'query') await model.query(signal);
      else await waitForMigration(options.refresh(signal), signal);
      if (!live()) return;
      const state = model.snapshot();
      if (operation === 'directory') {
        await notify({ level: 'info', title: '安装目录已刷新；目录状态不能确认原提交结果', logId: null }, signal);
      } else if (state.phase === 'succeeded' || state.phase === 'failed') {
        await waitForMigration(options.refresh(signal), signal);
        if (!live()) return;
        await notify({ level: state.phase === 'succeeded' ? 'success' : 'error',
          title: state.phase === 'succeeded' ? '插件合并任务已完成' : '插件合并任务未成功，请核对原任务',
          logId: state.queryLogId ?? state.submitLogId }, signal);
      }
    } catch {
      if (!live()) return;
      const state = model.snapshot();
      await notify({ level: state.phase === 'unknown' || state.phase === 'succeeded' ? 'warning' : 'error',
        title: state.phase === 'succeeded' ? '合并任务已完成，安装目录尚未同步，请刷新核对'
          : state.phase === 'unknown' ? '迁移结果待确认，请沿原身份核对'
          : operation === 'directory' ? '安装目录读取失败' : '迁移操作未完成，请核对后重新预检',
        logId: state.queryLogId ?? state.submitLogId ?? state.planLogId }, signal);
    } finally {
      if (current === controller) current = null;
    }
  }
  return {
    model,
    preflight: () => perform('preflight'),
    confirm: () => perform('confirm'),
    query: () => perform('query'),
    checkDirectory: () => perform('directory'),
    setVisible(value: boolean) {
      visible = value;
      if (!value) { current?.abort(); current = null; }
    },
    dispose() {
      disposed = true; current?.abort(); current = null; model.dispose();
    },
  };
}
