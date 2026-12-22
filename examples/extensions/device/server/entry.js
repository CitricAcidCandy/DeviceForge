// @ts-check
export {};
const LIMIT = 256 * 1024;
async function readRequest() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > LIMIT) throw new Error('request too large');
    chunks.push(chunk);
  }
  const request = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (request?.protocol_version !== 1 || typeof request.request_id !== 'string' ||
      request.request_id.length < 1 || request.request_id.length > 128) throw new Error('invalid request identity');
  return request;
}

/** @param {{operation: string, input: any}} request */
function execute(request) {
  if (request.operation === 'discover') {
    return [{
      id: 'demo-terminal-1', state: 'online', model: 'DeviceForge 模拟终端',
      raw_state: '模拟设备（不代表真实硬件）',
      capabilities: [{ id: 'echo', version: 1, available: true, reason: null }],
    }];
  }
  if (request.operation === 'probe') {
    const input = request.input;
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        typeof input.device_id !== 'string' || input.device_id !== 'demo-terminal-1' ||
        !input.input || typeof input.input !== 'object' || Array.isArray(input.input) ||
        typeof input.input.message !== 'string' || input.input.message.length < 1 || input.input.message.length > 120) {
      throw new Error('invalid device input');
    }
    return {
      ok: true, platform: 'demo', device_id: input.device_id,
      echo: input.input.message, simulated: true,
    };
  }
  throw new Error('unknown operation');
}

try {
  const request = await readRequest();
  /** @type {any} */
  const response = { protocol_version: 1, request_id: request.request_id };
  try { response.result = execute(request); }
  catch { response.error = '操作或输入不符合设备扩展示例契约'; }
  process.stdout.write(`${JSON.stringify(response)}\n`);
} catch {
  process.stderr.write('设备扩展示例请求解析失败\n');
  process.exitCode = 1;
}
