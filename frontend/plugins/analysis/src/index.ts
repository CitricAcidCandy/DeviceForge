import type { WebPlugin } from '@deviceforge/plugin-sdk';
import { registerBusinessWorkspace } from '@deviceforge/business-kit/workspace';

export default function createAnalysisPlugin(identity: Pick<WebPlugin, 'id' | 'version' | 'apiVersion'>): WebPlugin {
  return {
    ...identity, panels: [],
    async activate(context) {
      registerBusinessWorkspace(context, {
        pluginId: identity.id, title: 'DEX / MessagePack', route: '/analysis',
        navigation: { group: '文件与分析', order: 80, icon: 'scan', description: '检查 Android DEX 文件中的类和 SDK，转换或查询 MessagePack 数据' },
        operations: ['plugin.dex-analysis.inspect', 'plugin.dex-analysis.scan_sdks',
          'plugin.msgpack.encode', 'plugin.msgpack.decode', 'plugin.msgpack.query'],
        provides: ['analysis.workspace'],
        async mount(target, current) {
          const view = await import('./view.tsx');
          current.signal.throwIfAborted();
          return view.mountAnalysis(target, current);
        },
      });
    },
  };
}
