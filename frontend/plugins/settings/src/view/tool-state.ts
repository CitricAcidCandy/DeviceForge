import type { SettingsOwner, SettingsResult } from '../model/index.ts';

export interface ToolSnapshot { readonly text: string; readonly revision: string }
export interface ToolDraft {
  readonly text: string;
  readonly baseline: string;
  readonly revision: string | null;
  readonly latest: ToolSnapshot | null;
}
export interface ToolOwnerState {
  readonly configuration: SettingsResult | null;
  readonly sections: readonly string[];
  readonly drafts: Readonly<Record<string, ToolDraft>>;
}
export function toolOwnerKey(owner: SettingsOwner): string { return JSON.stringify([owner.scope, owner.owner_id]); }
export function emptyToolOwner(): ToolOwnerState { return { configuration: null, sections: [], drafts: {} }; }
export function emptyToolDraft(): ToolDraft { return { text: '', baseline: '', revision: null, latest: null }; }
export function readToolDraft(previous: ToolDraft, result: SettingsResult): ToolDraft {
  const next = { text: JSON.stringify(result.value ?? null, null, 2), revision: result.revision };
  // 新快照先供核对，未提交的输入始终保留在编辑器中。
  return previous.text !== previous.baseline
    ? { ...previous, latest: next }
    : { text: next.text, baseline: next.text, revision: next.revision, latest: null };
}
export function toolDraftWritable(draft: ToolDraft, configuration: SettingsResult | null): boolean {
  return draft.revision !== null && draft.revision.trim().length > 0 && draft.revision === configuration?.revision && draft.latest === null;
}
