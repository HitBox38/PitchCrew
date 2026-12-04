import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// A daemon started by the login service gets no Electron environment; use the bundled Chromium.
const browsers = fileURLToPath(new URL('../browsers', import.meta.url));
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && existsSync(browsers))
  process.env.PLAYWRIGHT_BROWSERS_PATH = browsers;
