import { hostUi } from '@deviceforge/plugin-sdk';
import { useEffect, useState } from 'react';
const { Button } = hostUi();
const {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} = hostUi();
const { EmptyState } = hostUi();
import type { ProfileFrameAssociation } from '../../android-profile/index.ts';

export function ProfileStackList({
  associations,
}: {
  associations: readonly ProfileFrameAssociation[];
}) {
  const [page, setPage] = useState(0);
  useEffect(() => setPage(0), [associations]);
  const offset = page * 25;
  const visible = associations.slice(offset, offset + 25);
  if (associations.length === 0)
    return (
      <EmptyState
        title="当前范围内没有调用栈"
        description="可切换范围或选择其他采样点。"
      />
    );
  return (
    <div className="profile-stacks">
      <p className="text-xs text-muted-foreground">
        {associations.length} 条调用链 · 当前 {offset + 1}–
        {Math.min(offset + 25, associations.length)}
      </p>
      {visible.map(({ index, sample }) => (
        <details key={index} className="result-details">
          <summary className="cursor-pointer py-2">
            #{index} · {sample.thread_name ?? '线程 ' + sample.thread_id} · {sample.callchain.length} 层
          </summary>
          <div data-feedback="popup" className="break-words text-xs">
            <p>TID {sample.thread_id} · PID {sample.process_id ?? '未知'} · {sample.time_ns} ns</p>
            <p>事件 {sample.event_type ?? '未知'} · 计数 {sample.event_count}</p>
            {sample.unwinding && (
              <p>
                展开诊断：{sample.unwinding.error_code ?? '未报告错误码'} · 地址{' '}
                {sample.unwinding.error_address ?? '未报告'} · 原始码{' '}
                {sample.unwinding.raw_error_code ?? '未报告'}
              </p>
            )}
            {sample.callchain.length > 0 ? (
              <div className="table-scroll">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>层级</TableHead>
                      <TableHead>符号 / 地址</TableHead>
                      <TableHead>模块</TableHead>
                      <TableHead>执行类型</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {sample.callchain.map((frame, depth) => (
                      <TableRow key={depth}>
                        <TableCell>{depth}</TableCell>
                        <TableCell>
                          <code>{frame.symbol ?? '未提供符号'}</code>
                          <small className="block text-[13px]">
                            <code>{frame.address}</code>
                          </small>
                        </TableCell>
                        <TableCell>{frame.file ?? '未提供模块'}</TableCell>
                        <TableCell>{frame.execution_type}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">该样本未记录函数调用。</p>
            )}
          </div>
        </details>
      ))}
      {associations.length > 25 && <div className="action-row">
        <Button variant="outline" disabled={page === 0} onClick={() => setPage((old) => old - 1)}>
          上一页调用链
        </Button>
        <Button
          variant="outline"
          disabled={offset + 25 >= associations.length}
          onClick={() => setPage((old) => old + 1)}
        >
          下一页调用链
        </Button>
      </div>}
    </div>
  );
}
