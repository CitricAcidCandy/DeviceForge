import { ServerServices } from '../../../DeviceForge_plugin/DBPilot/frontend/src/generated/contracts.ts';

const reply = data => ({ data, logId: null });
const data = {
  capabilities: { interface_version: '1', host_adapter: 'protocol4', credential_public_key: null,
    databases: ['sqlite','mysql','mariadb','postgresql','cockroachdb','sqlserver'].map(engine => ({ engine, implemented: false })),
    implemented_operations: [], limits: { default_page_rows: 100, max_page_rows: 100, max_result_bytes: 65536 } },
  connection_list: { connections: [], has_more: false },
  workspace_read: { workspace_id: 'personal', revision: null, value: { tabs: [], active_tab_id: null } },
};
const job = (operation, result) => reply({ id: crypto.randomUUID(), status: 'succeeded', operation, result, error: null });

export function services(packages) {
  const startup = [], violations = [];
  let mounting = null;
  const inventory = {
    '/api/v2/plugin-installations': packages.map(p => p.installation),
    '/api/v2/plugin-packages/browser': packages.map(({ id, version }) => ({ id, version })),
    '/api/v2/plugin-packages/server': [], '/api/v2/plugins': [],
  };
  function blocked() {
    violations.push('unexpected request');
    throw Error('拒绝业务调用');
  }
  function record(pluginId, name) {
    if (mounting !== pluginId || (name !== 'diagnostics' && startup.includes(name))) return blocked();
    startup.push(name);
  }
  const host = {
    apiVersion: 2, signal: new AbortController().signal, onDispose: fn => fn,
    listOperations: async () => reply([]), subscribeOperations: () => () => {},
    getJob: blocked, cancelJob: blocked,
    async submit(operation) {
      if (operation !== 'plugin.data_manager.server.connection_list') return blocked();
      record('sku_tool', 'sku.connections');
      return job(operation, { connections: [{ connection_id: crypto.randomUUID(), engine: 'cockroachdb',
        name: '探针连接', revision: 'mock', read_only: true }], has_more: false });
    },
    transport: { async request({ method, path }) {
      if (method !== 'GET') return blocked();
      if (Object.hasOwn(inventory, path)) return reply(inventory[path]);
      if (path !== '/api/v2/plugin-configurations/server/sku_tool.api') return blocked();
      record('sku_tool', 'sku.settings');
      return reply({ compatible: true, revision: 1, values: {} });
    } },
    services: { server: {
      async list() {
        record('data_manager.browser', 'server.list');
        return reply(ServerServices.map(({ service, operation, providerId, contract }) => ({
          service, operation, provider: { id: providerId, version: packages.find(p => p.id === 'data_manager.browser').version, generation: 'mock' },
          available: true, reason: null,
          contract: { inputSchema: contract.input_schema, outputSchema: contract.output_schema },
        })));
      },
      async submit({ id }, input, signal, generation) {
        signal.throwIfAborted();
        const name = id.split('.').at(-1);
        const diagnostic = name === 'diagnostics' && input.action === 'record';
        if (id !== 'data_manager.server.' + name ||
          (!diagnostic && (generation !== 'mock' || !Object.hasOwn(data, name)))) return blocked();
        record('data_manager.browser', name);
        return job('plugin.' + id, diagnostic ? {} : structuredClone(data[name]));
      },
    } },
  };
  function install(manager) {
    manager.extensions.register({ pluginId: 'host', generation: 0, context: host }, { services: [{
      id: 'host.browser-plugins', version: '1',
      async invoke(input) {
        if (input.action === 'snapshot') return reply({});
        if (input.action !== 'configuration' || input.operation !== 'get' || input.id !== 'sku_tool') return blocked();
        record('sku_tool', 'sku.accounts');
        return reply({ completed: true, result: { compatible: true, revision: 'mock', values: { accounts: [] } } });
      },
    }] });
  }
  return { host, startup, violations, install, mounting(id) { mounting = id; } };
}
