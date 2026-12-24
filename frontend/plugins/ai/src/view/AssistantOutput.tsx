import { memo, useState } from 'react';
import type { AiObservedItem } from '../model/cli-stream/types/index.ts';

const itemNames = {
  agent_message: '回答',
  reasoning: '思路摘要',
  command_execution: '命令执行',
  file_change: '文件改动',
  mcp_tool_call: 'MCP 调用',
  web_search: '搜索',
  todo_list: '任务计划',
};

function CodeBlock({ text, language }: { text: string; language?: string }) {
  return (
    <div className="min-w-0 bg-studio-black font-mono text-studio-note text-studio-white">
      {language && (
        <div className="truncate border-b border-studio-divider px-4 py-2 text-studio-meta text-studio-muted">
          {language}
        </div>
      )}
      <pre className="max-h-80 overflow-auto p-4" tabIndex={0}><code>{text}</code></pre>
    </div>
  );
}

const Answer = memo(function Answer({ text }: { text: string }) {
  const blocks = [];
  const lines = text.split(/\r?\n/);
  let start = 0;
  let language: string | undefined;
  for (const [index, line] of lines.entries()) {
    if (language !== undefined) {
      if (!/^\s*```\s*$/.test(line)) continue;
      blocks.push(<CodeBlock key={start} language={language} text={lines.slice(start, index).join('\n')} />);
      language = undefined;
      start = index + 1;
      continue;
    }
    const fence = /^\s*```([^`]*)$/.exec(line);
    if (!fence) continue;
    blocks.push(<Prose key={start} text={lines.slice(start, index).join('\n')} />);
    language = fence[1]?.trim() ?? '';
    start = index + 1;
  }
  const rest = lines.slice(start).join('\n');
  blocks.push(language === undefined
    ? <Prose key={start} text={rest} />
    : <CodeBlock key={start} language={language} text={rest} />);
  return blocks;
});

function Prose({ text }: { text: string }) {
  if (!text.trim()) return null;
  return (
    <p className="wrap-anywhere whitespace-pre-wrap text-studio-label leading-7 text-body">
      {text.trimEnd().split(/(`[^`\n]+`)/g).map((part, index) => index % 2
        ? <code key={index} className="bg-studio-action-soft px-1 font-mono text-studio-action">{part.slice(1, -1)}</code>
        : part)}
    </p>
  );
}

function Steps({ items }: { items: readonly AiObservedItem[] }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {items.map(({ item, completed }) => {
        const failed = item.status === 'failed';
        const done = completed || item.status === 'completed';
        const label = (
          <span className="flex min-w-0 flex-1 items-center gap-3 text-studio-note">
            <span className="shrink-0 font-medium">{itemNames[item.type]}</span>
            <span className="truncate text-studio-legend">{item.text}</span>
            <span className={`ml-auto shrink-0 ${failed ? 'text-destructive' : done ? 'text-success' : 'text-warning'}`}>
              {failed ? '失败' : done ? '完成' : '进行中'}
            </span>
          </span>
        );
        if (!item.text) return <div key={item.id} data-feedback="panel" className="rounded-lg bg-studio-scope px-3 py-2">{label}</div>;
        return (
          <details key={item.id} className="group min-w-0 rounded-lg bg-studio-scope">
            <summary data-feedback="press" className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 hover:bg-studio-action-soft">
              <span aria-hidden="true" className="motion-safe:transition-transform group-open:rotate-90">›</span>
              {label}
            </summary>
            <div data-feedback="popup">
              {item.type === 'command_execution' || item.type === 'mcp_tool_call'
                ? <CodeBlock text={item.text} />
                : <div className="flex flex-col gap-2 px-3 pb-3"><Answer text={item.text} /></div>}
            </div>
          </details>
        );
      })}
    </div>
  );
}

export const AssistantOutput = memo(function AssistantOutput({ items, text }: { items: readonly AiObservedItem[]; text: string }) {
  const [expanded, setExpanded] = useState(false);
  const steps = items.filter(({ item, completed }) => !(item.type === 'agent_message' && completed && text));
  const done = ({ item, completed }: AiObservedItem) => item.status !== 'failed' && (completed || item.status === 'completed');
  const finished = steps.filter(done);
  const fold = finished.length > 3;
  const visible = fold ? steps.filter((step) => !done(step)) : steps;
  return (
    <div className="flex min-w-0 flex-col gap-3" data-feedback="panel">
      {fold && <details className="text-studio-note text-studio-legend" onToggle={(event) => setExpanded(event.currentTarget.open)}>
        <summary data-feedback="press" className="cursor-pointer py-1.5">已完成 {finished.length} 步</summary>
        {expanded && <div data-feedback="popup"><Steps items={finished} /></div>}
      </details>}
      {visible.length > 0 && <Steps items={visible} />}
      {text && <Answer text={text} />}
    </div>
  );
});
