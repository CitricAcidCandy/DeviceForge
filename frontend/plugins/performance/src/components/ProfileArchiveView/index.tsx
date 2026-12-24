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
const { JsonResult } = hostUi();
import { ProfileFlamegraphView } from '../ProfileFlamegraph/index.tsx';
import { closedFlameInterval } from '../ProfileFlamegraph/interval.ts';
import { ProfileFrameView } from '../ProfileFrameView/index.tsx';
import { ProfileStackList } from '../ProfileStackList/index.tsx';
import type { OpenedProfileArchive } from '../../android-profile/index.ts';

import { Metric, metricText } from '../Metric.tsx';
const { BlobDownload } = hostUi();

export function ProfileArchiveView({ archive }: { archive: OpenedProfileArchive }) {
  const [showGraph, setShowGraph] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [association, setAssociation] = useState<
    'metric' | 'frame' | 'unassociated' | 'without-frame'
  >('metric');
  const selected =
    archive.timeline.samples.find((item) => item.sample.index === selectedIndex) ??
    archive.timeline.samples[0];
  useEffect(() => {
    setSelectedIndex(null);
    setAssociation('metric');
  }, [archive]);
  const associations =
    association === 'unassociated'
      ? archive.timeline.unassociated
      : association === 'without-frame'
        ? archive.timeline.withoutFrame
        : association === 'frame'
          ? selected?.frameStacks
          : selected?.stacks;
  return (
    <section className="profile-archive min-w-0 space-y-4 text-sm" data-feedback="panel" aria-label="已验证性能归档">
      <h3 className="break-all font-semibold">{archive.index.package}</h3>
      <p className="text-muted-foreground">
        {archive.timeline.stackStatus === 'captured' ? archive.stacks.length + ' 条调用栈' : '未采集到调用栈'} · {' '}
        {archive.timeline.frameStatus === 'disabled' ? '未开启截图' : archive.frames.length + ' 张截图'}
      </p>
      {archive.timeline.stackReason && <p>调用栈　{archive.timeline.stackReason}</p>}
      {archive.timeline.frameReason && <p>截图　{archive.timeline.frameReason}</p>}
      <details className="text-xs leading-5 text-muted-foreground">
        <summary className="cursor-pointer">设备与指标说明</summary>
        <div data-feedback="popup" className="space-y-1 break-words pt-2">
          <p>设备 {archive.index.device_id} · PID {archive.index.pid} · Root {archive.timeline.rootAccess}</p>
          <p>进程启动标识 {archive.index.process_start_ticks} · 丢失 {archive.index.lost_count} 个样本</p>
          <p>CPU 和内存取自应用主进程。整机电池功率为正表示充电，为负表示放电。</p>
          <p>截图和指标按设备启动后的时间匹配，无法精确到每一帧。函数名来自采集工具，可能不完整。</p>
        </div>
      </details>
      <div className="table-scroll">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>采样点</TableHead>
              <TableHead>CPU 总占比</TableHead>
              <TableHead>CPU 核心占比</TableHead>
              <TableHead>FPS</TableHead>
              <TableHead>PSS / RSS</TableHead>
              <TableHead>整机电池功率</TableHead>
              <TableHead>画面 / 栈</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {archive.timeline.samples.map((item) => (
              <TableRow
                key={item.sample.index}
                data-state={selected === item ? 'selected' : undefined}
              >
                <TableCell>
                  <Button
                    size="sm"
                    variant={selected === item ? 'default' : 'ghost'}
                    title={item.sample.begin_ns + '–' + item.sample.end_ns + ' ns'}
                    aria-pressed={selected === item}
                    onClick={() => setSelectedIndex(item.sample.index)}
                  >
                    采样点 {item.sample.index}
                  </Button>
                </TableCell>
                <TableCell>
                  <Metric
                    value={item.sample.derived?.cpu_share_percent}
                    unit="%"
                    reason={
                      item.sample.derived?.cpu_reason ??
                      item.sample.metrics.metric_missing?.cpu?.reason
                    }
                  />
                </TableCell>
                <TableCell>
                  <Metric
                    value={item.sample.derived?.cpu_core_percent}
                    unit="%"
                    reason={
                      item.sample.derived?.cpu_reason ??
                      item.sample.metrics.metric_missing?.cpu?.reason
                    }
                  />
                </TableCell>
                <TableCell>
                  <Metric
                    value={item.sample.derived?.fps}
                    unit="帧/秒"
                    reason={item.sample.derived?.fps_reason}
                  />
                </TableCell>
                <TableCell>
                  <Metric
                    value={item.sample.metrics.pss_kib}
                    unit="KiB"
                    reason={item.sample.metrics.metric_missing?.memory?.reason}
                  />
                  <small className="block text-[13px]">
                    RSS {metricText(item.sample.metrics.rss_kib, 'KiB')}
                  </small>
                </TableCell>
                <TableCell>
                  <Metric
                    value={item.sample.derived?.battery_net_power_mw}
                    unit="mW"
                    reason={item.sample.derived?.battery_reason}
                  />
                </TableCell>
                <TableCell>
                  {item.sample.frame ? item.sample.frame.filename : '没有画面'}
                  <small className="block text-[13px]">
                    指标区间 {item.stacks.length} 栈 · 画面区间 {item.frameStacks.length} 栈
                  </small>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {selected && (
        <>
          <h4>采样点 {selected.sample.index}</h4>
          <ProfileFrameView archive={archive} sample={selected.sample} />
          <JsonResult value={selected.sample} />
        </>
      )}
      <div className="flex flex-wrap gap-2" aria-label="调用栈关联范围">
        <Button
          size="sm" variant="outline" className="aria-pressed:bg-studio-selected"
          aria-pressed={association === 'metric'}
          onClick={() => setAssociation('metric')}
        >
          当前指标区间
        </Button>
        <Button
          size="sm" variant="outline" className="aria-pressed:bg-studio-selected"
          aria-pressed={association === 'frame'}
          onClick={() => setAssociation('frame')}
        >
          当前画面区间
        </Button>
        <Button
          size="sm" variant="outline" className="aria-pressed:bg-studio-selected"
          aria-pressed={association === 'unassociated'}
          onClick={() => setAssociation('unassociated')}
        >
          未关联指标（{archive.timeline.unassociated.length}）
        </Button>
        <Button
          size="sm" variant="outline" className="aria-pressed:bg-studio-selected"
          aria-pressed={association === 'without-frame'}
          onClick={() => setAssociation('without-frame')}
        >
          未关联画面（{archive.timeline.withoutFrame.length}）
        </Button>
      </div>
      <ProfileStackList associations={associations ?? []} />
      {archive.stacks.length > 0 && <Button variant="outline" aria-expanded={showGraph} onClick={() => setShowGraph(!showGraph)}>
        {showGraph ? '收起火焰图' : '查看火焰图'}
      </Button>}
      {showGraph && <ProfileFlamegraphView
        stacks={archive.stacks}
        intervals={archive.timeline.samples.map((item) =>
          closedFlameInterval(
            '指标点 ' + item.sample.index,
            item.sample.begin_ns,
            item.sample.end_ns,
          ),
        )}
      />}
      {archive.quality && (
        <details className="result-details">
          <summary>
            调用栈解析详情 · 已解析 {archive.quality.counts.parsed_sample_count} 栈 · 最大深度{' '}
            {archive.quality.counts.max_callchain_depth}
          </summary>
          <p>{archive.quality.symbolication.reason}</p>
          <p>
            缺符号帧 {archive.quality.counts.missing_symbol_frame_count} · 展开错误样本{' '}
            {archive.quality.counts.unwinding_error_sample_count}
          </p>
          <JsonResult value={archive.quality} />
        </details>
      )}
      {archive.folded && (
        <BlobDownload
          blob={archive.folded}
          filename="flamegraph.folded"
          label="下载折叠栈（样本数权重）"
        />
      )}
      {archive.perf && (
        <BlobDownload blob={archive.perf} filename="perf.bin" label="下载 perf.bin" />
      )}
    </section>
  );
}
