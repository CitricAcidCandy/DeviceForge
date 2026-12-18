import { useState } from 'react';
import { Download } from 'lucide-react';
import { useBlobUrl } from '../../../components/BlobDownload/index.tsx';
import { Dialog, DialogContent, DialogTitle } from '../../../components/Dialog/index.tsx';

export type Capture = { blob: Blob; name: string; id: string; device: string };

function Thumbnail({ shot }: { shot: Capture }) {
  const url = useBlobUrl(shot.blob);
  return url ? <img src={url} alt="" className="size-full rounded-[inherit] object-cover object-top" /> : null;
}

export function CaptureStack({ shots }: { shots: Capture[] }) {
  const [selected, select] = useState<Capture | null>(null);
  const url = useBlobUrl(selected?.blob ?? null);
  if (!shots.length) return null;
  return <div className="col-span-2">
    <button type="button" aria-label={`查看最近 ${shots.length} 张截图`} onClick={() => select(shots[0]!)}
      className="group flex items-center gap-4 rounded-xl py-1 text-xs font-medium">
      <span className="relative block h-16 w-12">
        {shots.slice(0, 3).map((shot, index) => <span key={shot.id}
          style={{ zIndex: 3 - index, transform: `translateX(${index * 5}px) rotate(${index * 6}deg)` }}
          className="absolute inset-0 rounded-lg border-2 border-card bg-card shadow-md transition-transform">
          <Thumbnail shot={shot} />
        </span>)}
      </span>
      <span className="group-hover:underline">最近截图 · {shots.length}</span>
    </button>
    <Dialog open={!!selected} onOpenChange={(open) => { if (!open) select(null); }}>
      <DialogContent className="max-h-[90vh] overflow-auto">
        <DialogTitle>最近截图</DialogTitle>
        {url && selected && <>
          <img className="mx-auto max-h-[58vh] rounded-lg object-contain" src={url} alt="设备截图预览" />
          <a className="flex items-center justify-center gap-2 text-sm" href={url} download={selected.name}>
            <Download className="size-4" />下载截图
          </a>
        </>}
        <div className="flex gap-2 overflow-x-auto p-1">
          {shots.map((shot, index) => <button key={shot.id} type="button" aria-label={`截图 ${index + 1}`}
            aria-pressed={shot === selected} onClick={() => select(shot)}
            className="h-16 w-12 shrink-0 rounded-md aria-pressed:ring-2 aria-pressed:ring-primary">
            <Thumbnail shot={shot} />
          </button>)}
        </div>
      </DialogContent>
    </Dialog>
  </div>;
}
