import { scanInstalledControls } from './scan-installed-controls.ts';

self.onmessage = async (event: MessageEvent<string>) => {
  try {
    self.postMessage(await scanInstalledControls(event.data, self.location.origin, fetch, true));
  } catch {
    self.postMessage(null);
  }
};
