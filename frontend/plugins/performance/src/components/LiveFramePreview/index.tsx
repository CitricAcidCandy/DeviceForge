import { useState } from 'react';
import { hostUi } from '@deviceforge/plugin-sdk';
const { Button } = hostUi();
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger,
} from '@deviceforge/business-kit/dialog';

export function LiveFramePreview({ url, note }: {
  readonly url: string | null;
  readonly note: string | null;
}) {
  // 跟随最新样本时，固定用户点开的原图，避免下一次轮询清空弹窗。
  const [image, setImage] = useState<{ url: string; note: string | null } | null>(null);
  return (
    <Dialog onOpenChange={(open) => { if (open && url) setImage({ url, note }); }}>
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost" disabled={!url}>查看当前画面</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] w-[95vw] overflow-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>采样截图</DialogTitle>
          <DialogDescription>{image?.note ?? '截图时间与采样时间可能有偏差。'}</DialogDescription>
        </DialogHeader>
        {image && <img src={image.url} alt="当前采样点设备截图原图" className="max-h-[70vh] w-full object-contain" />}
      </DialogContent>
    </Dialog>
  );
}
