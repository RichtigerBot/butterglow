// The extension ID Chrome gives ButterGlow. The public key in the manifest keeps it the same in every folder, so
// Smart Overlay only has to allow it once (it admits extensions by their ID). Only the public key is known; nothing
// is signed with it.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export function extensionIdFor(key) {
  const hash = createHash('sha256').update(Buffer.from(key, 'base64')).digest('hex').slice(0, 32);
  return [...hash].map((digit) => String.fromCharCode(97 + Number.parseInt(digit, 16))).join('');
}

const manifest = JSON.parse(readFileSync(new URL('../src/manifest.template.json', import.meta.url), 'utf8'));
export const EXTENSION_ID = extensionIdFor(manifest.key);
