import { hostUi } from '@deviceforge/plugin-sdk';
import { ActionFeedback, useAction } from '@deviceforge/business-kit/react';

const { JsonResult } = hostUi();

// useAction 保留上次结果。只在本次操作成功后展示对应的详情。
export function useAiAction() {
  const action = useAction();
  return {
    ...action,
    result: action.completed ? action.result : null,
    run(pending: string, work: (signal: AbortSignal) => Promise<unknown>, success = '') {
      void action.run(work, { pending, success });
    },
  };
}

export function ActionStatus({ action }: { action: ReturnType<typeof useAiAction> }) {
  return <ActionFeedback {...action} />;
}

export function ResultDetails({ answer, operation }: { answer: unknown; operation: unknown }) {
  const value = answer != null && operation != null ? { answer, operation } : answer ?? operation;
  return value == null ? null : (
    <div className="max-h-60 overflow-auto text-studio-note text-studio-legend">
      <JsonResult value={value} />
    </div>
  );
}
