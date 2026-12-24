// OpenHarmony KeyCode。保留浏览器快捷键、Tab 和 Escape，不转发系统按键。
const keys: Readonly<Record<string, number>> = {
  ArrowUp: 2012, ArrowDown: 2013, ArrowLeft: 2014, ArrowRight: 2015,
  Comma: 2043, Period: 2044, Space: 2050, Enter: 2054, Backspace: 2055,
  Backquote: 2056, Minus: 2057, Equal: 2058, BracketLeft: 2059, BracketRight: 2060,
  Backslash: 2061, Semicolon: 2062, Quote: 2063, Slash: 2064, PageUp: 2068,
  PageDown: 2069, Delete: 2071, Home: 2081, End: 2082, Insert: 2083,
  NumpadDivide: 2113, NumpadMultiply: 2114, NumpadSubtract: 2115, NumpadAdd: 2116,
  NumpadDecimal: 2117, NumpadComma: 2118, NumpadEnter: 2119,
};

function keyCode(event: KeyboardEvent) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing || event.keyCode === 229 || event.defaultPrevented) return;
  if (event.key === 'Dead' || event.key === 'Process' || event.key === 'Unidentified') return;
  const code = event.code;
  const letter = /^Key[A-Z]$/.test(code);
  const value = letter ? 2017 + code.charCodeAt(3) - 65 : /^Digit[0-9]$/.test(code) ? 2000 + Number(code[5])
    : /^Numpad[0-9]$/.test(code) ? 2103 + Number(code[6]) : Object.hasOwn(keys, code) ? keys[code] : undefined;
  if (!value) return;
  const shift = letter && /^[A-Za-z]$/.test(event.key) ? event.key === event.key.toUpperCase() : event.shiftKey;
  return value | (shift ? 0x8000 : 0);
}

// 一次只允许一组已发送、未回执的按键。持续输入时合并后续按键，禁止重发。
export function createKeyboard(send: (bytes: number[]) => Promise<void>, signal: AbortSignal) {
  type Entry = { key: number; resolve(): void; reject(error: unknown): void };
  const queue: Entry[] = [];
  let batch: Entry[] = [], sequence = 0, timer: ReturnType<typeof setTimeout> | undefined;
  function release() { for (const item of queue.splice(0)) item.resolve(); }
  function finish(id: number, error?: unknown) {
    if (!batch.length || sequence !== id) return;
    clearTimeout(timer);
    for (const item of batch) error ? item.reject(error) : item.resolve();
    batch = [];
    if (error) release(); else drain();
  }
  function drain() {
    if (signal.aborted || batch.length || !queue.length) return;
    batch = queue.splice(0, 8);
    const id = sequence = (sequence + 1) & 255;
    timer = setTimeout(() => finish(id, new Error('键盘回执超时，请核对手机画面')), 5500);
    void send([255, id, ...batch.flatMap(({ key }) => [key >>> 8, key & 255])]).catch(error => finish(id, error));
  }
  signal.addEventListener('abort', () => { release(); finish(sequence); }, { once: true });
  return {
    press(event: KeyboardEvent) {
      const key = keyCode(event);
      if (!key || signal.aborted) return null;
      if (event.repeat && (queue.length || event.code === 'Enter' || event.code === 'NumpadEnter')) return Promise.resolve();
      if (queue.length >= 16) return Promise.reject(new Error('手机响应较慢，键盘输入队列已满'));
      return new Promise<void>((resolve, reject) => { queue.push({ key, resolve, reject }); drain(); });
    },
    release,
    receipt(bytes: number[]) {
      if (bytes.length !== 3 || bytes[0] !== 255 || (bytes[2] !== 0 && bytes[2] !== 1)) throw new Error('键盘回执无效');
      finish(bytes[1]!, bytes[2] ? undefined : new Error('手机未确认按键，请检查 uinput 支持或使用上方文字推送'));
    },
  };
}
