import type { RemoteSettingsResult } from '../model/index.ts';

export interface RemoteDraft {
  readonly text: string;
  readonly baseline: string;
  readonly latest: string | null;
  readonly result: RemoteSettingsResult | null;
}
export interface TransferState {
  readonly sections: string;
  readonly files: readonly File[];
  readonly remoteSection: string;
  readonly backup: boolean;
  readonly remotes: Readonly<Record<string, RemoteDraft>>;
}
export function emptyTransfer(): TransferState {
  return { sections: '{}', files: [], remoteSection: 'deviceInfo', backup: true, remotes: {} };
}
export function emptyRemote(): RemoteDraft { return { text: '', baseline: '', latest: null, result: null }; }
export function readRemoteDraft(previous: RemoteDraft, result: RemoteSettingsResult): RemoteDraft {
  const text = JSON.stringify(result.value, null, 2);
  return previous.text !== previous.baseline
    ? { ...previous, latest: text, result }
    : { text, baseline: text, latest: null, result };
}
