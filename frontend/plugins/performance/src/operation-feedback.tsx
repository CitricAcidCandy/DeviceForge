import { ActionFeedback, useAction } from '@deviceforge/business-kit/react';
import { useState } from 'react';

export function usePerformanceAction() {
  const action = useAction();
  const [step, setStep] = useState('');
  return {
    ...action, step, setStep,
    start(label: string, task: Parameters<typeof action.run>[0]) {
      setStep(label);
      return action.run(task);
    },
  };
}

export function OperationFeedback({ action, readOnly = false }: {
  action: ReturnType<typeof usePerformanceAction>;
  readOnly?: boolean;
}) {
  return <>
    {!!action.error && <p role="alert" className="text-sm text-destructive">{action.step.replace(/^正在/, '')}失败</p>}
    <ActionFeedback {...action} pendingLabel={action.step + '…'} readOnly={readOnly} />
  </>;
}
