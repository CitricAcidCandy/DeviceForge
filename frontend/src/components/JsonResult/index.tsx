import { memo, useState } from 'react';

export function JsonResult({ value }: { value: unknown }) {
  return value == null ? null : <ResultDisclosure value={value} />;
}

const JsonBody = memo(function JsonBody({ value }: { value: unknown }) {
  return (
    <pre data-df-search="off" data-feedback="popup" className="my-3 min-w-0 max-w-full max-h-[360px] overflow-auto rounded-[4px] bg-muted px-4 py-[14px] font-[Consolas,monospace] text-[13px] leading-[1.65]">
      {JSON.stringify(value, null, 2)}
    </pre>
  );
});

function ResultDisclosure({ value }: { value: unknown }) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)} className="result-details min-w-0 max-w-full">
      <summary data-feedback="press">查看完整结果</summary>
      {open && <JsonBody value={value} />}
    </details>
  );
}
