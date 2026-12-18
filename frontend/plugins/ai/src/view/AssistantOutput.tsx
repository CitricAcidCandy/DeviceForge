import type { AiObservedItem } from '../model/cli-stream/types/index.ts';

const itemNames = {
  agent_message: '回答',
  reasoning: '推理摘要',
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

function Answer({ text }: { text: string }) {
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
}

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

export function AssistantOutput({ items, text }: { items: readonly AiObservedItem[]; text: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {items.map(({ item, completed }) => {
        if (item.type === 'agent_message' && completed && text) return null;
        const failed = item.status === 'failed';
        const done = completed || item.status === 'completed';
        const label = (
          <span className="flex min-w-0 flex-1 items-center gap-3 text-studio-note">
            <span className="shrink-0 font-medium">{itemNames[item.type]}</span>
            <span className="truncate font-mono text-studio-legend">{item.text || item.id}</span>
            <span className={`ml-auto shrink-0 ${failed ? 'text-destructive' : done ? 'text-success' : 'text-warning'}`}>
              {failed ? '失败' : done ? '完成' : '进行中'}
            </span>
          </span>
        );
        if (!item.text) return <div key={item.id} className="bg-studio-scope px-3 py-2">{label}</div>;
        return (
          <details key={item.id} className="group min-w-0 bg-studio-scope">
            <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 hover:bg-studio-action-soft">
              <span aria-hidden="true" className="group-open:rotate-90">›</span>
              {label}
            </summary>
            {item.type === 'command_execution' || item.type === 'mcp_tool_call'
              ? <CodeBlock text={item.text} />
              : <div className="flex flex-col gap-2 px-3 pb-3"><Answer text={item.text} /></div>}
          </details>
        );
      })}
      {text && <Answer text={text} />}
    </div>
  );
}
