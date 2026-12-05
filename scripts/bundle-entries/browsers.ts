import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// A daemon started by the login service gets no Electron environment; use the bundled Chromium:
// beside the runtime, or shared by every version of a versioned Windows installation.
const browsers = [
  new URL('../browsers', import.meta.url),
  new URL('../../../../browsers', import.meta.url),
].map((url) => fileURLToPath(url));
const found = browsers.find((folder) => existsSync(folder));
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && found) process.env.PLAYWRIGHT_BROWSERS_PATH = found;
