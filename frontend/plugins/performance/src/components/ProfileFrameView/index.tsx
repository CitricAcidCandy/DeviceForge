import { hostUi } from '@deviceforge/plugin-sdk';
import { useEffect, useState } from 'react';
const { EmptyState } = hostUi();
import type { OpenedProfileArchive } from '../../android-profile/index.ts';
import type { ProfileSample } from '../../android-profile/index.ts';

function useBlobUrl(blob: Blob | null): string | null {
  const [current, setCurrent] = useState<{ blob: Blob; url: string } | null>(null);
  useEffect(() => {
    if (!blob) {
      setCurrent(null);
      return;
    }
    const url = URL.createObjectURL(blob);
    setCurrent({ blob, url });
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return current?.blob === blob ? current.url : null;
}

export function ProfileFrameView({
  archive,
  sample,
}: {
  archive: OpenedProfileArchive;
  sample: ProfileSample;
}) {
  const reference = sample.frame;
  const frame = reference
    ? archive.frames.find((item) => item.reference.filename === reference.filename)
    : null;
  const url = useBlobUrl(frame?.content ?? null);
  if (!reference || !frame)
    return (
      <EmptyState
        title="该采样点没有截图"
        description={
          archive.timeline.frameReason ??
          (archive.timeline.frameStatus === 'disabled'
            ? '录制时未开启截图'
            : '可选择其他采样点查看')
        }
      />
    );
  return (
    <figure className="profile-frame">
      {url && (
        <img
          src={url}
          width={frame.width}
          height={frame.height}
          alt={`${archive.index.package} 第 ${sample.index} 个指标点的采样画面`}
          className="h-auto max-h-[440px] w-auto max-w-full object-contain"
        />
      )}
      <figcaption className="text-xs text-muted-foreground">
        <details>
          <summary className="cursor-pointer py-2">查看截图时间与尺寸</summary>
          <div data-feedback="popup" className="break-all">
            <p>
              {reference.filename} · {frame.width}×{frame.height} ·{' '}
              {archive.index.frame_kind === 'scrcpy_sampled_frame' ? 'scrcpy 采样帧' : '采样截图'}
            </p>
            <p>
              画面区间：{reference.begin_ns}–{reference.end_ns} ns（boottime）
            </p>
            {reference.device_time_ns !== undefined && (
              <p>
                帧设备时间：{reference.device_time_ns} ns · 选择偏移：
                {reference.selection_delta_ns ?? '未提供'} ns · 时钟误差：
                {reference.clock_error_ns ?? '未提供'} ns
              </p>
            )}
          </div>
        </details>
      </figcaption>
    </figure>
  );
}
