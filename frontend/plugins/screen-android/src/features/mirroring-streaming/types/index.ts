import type { SessionInfo, SessionOutputQuery } from '../../../session/index.ts';
import type { MirroringVideoConfig, MirroringAudioConfig, MirroringStreamStatus } from '@deviceforge/business-kit/media';
export type {
  MirroringStreamInput,
  MirroringControl,
  MirroringVideoConfig,
  MirroringAudioConfig,
  MirroringStreamStatus,
  MirroringClipboard,
  MirroringOwnershipRequest,
  MirroringOwnership,
  MirroringStreamAction,
  MirroringDefinitionsView,
  MirroringStreamingSnapshot,
} from '@deviceforge/business-kit/media';

interface PacketIdentity {
  readonly epoch: number;
  readonly timestampUs: number;
}
export type MirroringPacket = PacketIdentity &
  (
    | { readonly kind: 'video_config'; readonly configuration: MirroringVideoConfig }
    | {
        readonly kind: 'video';
        readonly keyFrame: boolean;
        readonly configuration: boolean;
        readonly bytes: Uint8Array;
      }
    | { readonly kind: 'audio_config'; readonly configuration: MirroringAudioConfig }
    | { readonly kind: 'audio'; readonly bytes: Uint8Array }
    | { readonly kind: 'status'; readonly status: MirroringStreamStatus }
      | { readonly kind: 'clipboard'; readonly text: string }
  );
export interface MirroringStreamSink {
  readonly packet: (packet: MirroringPacket, signal: AbortSignal) => void | Promise<void>;
  readonly reset?: () => void;
  readonly dispose?: () => void;
}
export interface MirroringStreamingOptions {
  readonly pollIntervalMs?: number;
  readonly sink?: MirroringStreamSink;
}
export type MirroringOutputOptions = Pick<SessionOutputQuery, 'limit'>;
export interface MirroringOutputResult {
  readonly session: Readonly<SessionInfo>;
  readonly cursor: number;
  readonly packets: number;
}
export interface MirroringPacketOutputResult extends MirroringOutputResult {
  readonly mediaPackets: readonly MirroringPacket[];
}
