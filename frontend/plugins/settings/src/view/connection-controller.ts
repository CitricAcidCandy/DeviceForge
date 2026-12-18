import { useCallback, useEffect, useState } from 'react';
import type { HostContext } from '@deviceforge/plugin-sdk';
import { connectionState, platformCall, SETTINGS_CONNECTION_SERVICE } from '../platform.ts';
import type { ConnectionState } from '../platform.ts';
import { useAction } from '../view-support.tsx';
import { usePlatformFeature } from './platform-feature.ts';

/** 已确认地址与编辑草稿分离；停止等待后只读核对，不重放切换。 */
export function useConnectionController(context: HostContext) {
  const feature = usePlatformFeature(context, SETTINGS_CONNECTION_SERVICE);
  const action = useAction(context);
  const [confirmed, setConfirmed] = useState<ConnectionState | null>(null);
  const [draft, setDraft] = useState('');
  const [token, setToken] = useState('');
  const [phase, setPhase] = useState<'loading' | 'ready' | 'applying' | 'uncertain'>('loading');
  const [notice, setNotice] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [addressChanged, setAddressChanged] = useState(false);
  const read = useCallback((preserveDraft: boolean, previous?: string) => {
    if (!feature) return;
    setNotice(null);
    setChecking(preserveDraft);
    setPhase('loading');
    void action.run(async (signal) => {
      try {
        const result = await platformCall(feature, SETTINGS_CONNECTION_SERVICE, { action: 'status' }, signal);
        if (!signal.aborted) {
          const value = connectionState(result.data);
          setAddressChanged(previous !== value.baseUrl);
          setConfirmed(value);
          if (!preserveDraft) setDraft(value.baseUrl);
          setPhase('ready');
          setNotice(preserveDraft ? '当前地址已核对，编辑草稿已保留' : null);
        }
        return result;
      } catch (error) {
        if (!signal.aborted) setPhase('uncertain');
        throw error;
      }
    }, { success: preserveDraft ? '实际地址已核对' : null });
  }, [feature, action.run]);
  useEffect(() => {
    setConfirmed(null); setToken(''); setNotice(null);
    read(false);
    return action.cancel;
  }, [read, action.cancel]);
  function apply() {
    if (!feature || !confirmed?.canReconnect || phase !== 'ready' || action.pending) return;
    let address: URL;
    try {
      address = new URL(draft.trim());
      if (!['http:', 'https:'].includes(address.protocol) || address.username || address.password)
        throw new Error();
    } catch {
      setNotice('请输入不含凭据的完整 HTTP 或 HTTPS 服务地址');
      return;
    }
    setNotice(null); setPhase('applying');
    void action.run(async (signal) => {
      try {
        const result = await platformCall(feature, SETTINGS_CONNECTION_SERVICE,
          { action: 'reconnect', baseUrl: address.origin, token }, signal);
        if (!signal.aborted) {
          const next = connectionState(result.data);
          setConfirmed(next); setDraft(next.baseUrl); setToken('');
          setPhase('ready'); setNotice('服务地址已应用');
        }
        return result;
      } catch (error) {
        if (!signal.aborted) setPhase('uncertain');
        throw error;
      }
    }, { success: '服务器地址已应用' });
  }
  function cancel() {
    action.stopWaiting(); setPhase('uncertain');
    setNotice('已停止等待，请读取当前地址核对；不会再次提交切换');
  }
  return { confirmed, draft, setDraft, token, setToken, phase, notice, action,
    available: feature !== null, apply, cancel, checking, addressChanged, check: () => read(true, confirmed?.baseUrl) };
}
