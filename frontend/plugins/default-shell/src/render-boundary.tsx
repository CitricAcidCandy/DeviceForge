import { Component } from 'react';
import type { ReactNode } from 'react';

interface Props { readonly children: ReactNode; readonly onFailure: (error: Error) => void }
interface State { readonly failure: Error | null; readonly history: readonly string[] }

/** 宿主已接纳挂载后的异常也必须可见；显式重试不重建业务挂载池或重放任务。 */
export class ShellRenderBoundary extends Component<Props, State> {
  override state: State = { failure: null, history: [] };
  static getDerivedStateFromError(error: unknown): Pick<State, 'failure'> {
    return { failure: error instanceof Error ? error : new Error('工作区渲染失败') };
  }
  override componentDidCatch(error: Error) {
    this.setState((current) => ({ history: [...current.history, error.message].slice(-20) }));
    this.props.onFailure(error);
  }
  override render() {
    const { failure, history } = this.state;
    if (!failure) return <>
      {this.props.children}
      {history.length > 0 && <span className="sr-only">显示故障历史 {history.length}</span>}
    </>;
    return <section role="alert" className="flex h-full min-h-0 min-w-0 flex-col items-center justify-center gap-3 overflow-auto bg-card p-6 text-center text-ink">
      <h2 className="text-base font-semibold">工作区显示中断</h2>
      <p className="max-w-xl break-words text-sm text-warning">{failure.message}</p>
      <p className="max-w-xl text-xs leading-6 text-body">布局已保留。重新打开工作区不会重复执行任务。</p>
      <button data-feedback="press" type="button" onClick={() => this.setState({ failure: null })}
        className="rounded-md border border-hairline bg-card px-4 py-2 text-sm text-primary hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring">
        重新显示工作区
      </button>
      <span className="text-xs text-muted-foreground">显示故障历史 {history.length}</span>
    </section>;
  }
}
