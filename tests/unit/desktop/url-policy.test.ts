import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createUrlPolicy } from '../../../apps/desktop/src/main/url-policy';

const rendererDir = process.platform === 'win32' ? 'C:\\App\\out\\renderer' : '/app/out/renderer';
const rendererUrl = pathToFileURL(rendererDir).href;

describe('URL policy, packaged', () => {
  const policy = createUrlPolicy({
    rendererDir,
    devServerUrl: 'http://localhost:5173',
    packaged: true,
  });

  it('allows the built renderer and its assets', () => {
    expect(policy.isAppUrl(`${rendererUrl}/index.html`)).toBe(true);
    expect(policy.isAllowedRequest(`${rendererUrl}/assets/index.js`)).toBe(true);
  });

  it('refuses files outside the renderer folder, including through ..', () => {
    expect(policy.isAppUrl(pathToFileURL(`${rendererDir}/../main/index.js`).href)).toBe(false);
    expect(policy.isAppUrl(`${rendererUrl}/../../secret.txt`)).toBe(false);
    expect(policy.isAppUrl(`${rendererUrl}-evil/index.html`)).toBe(false);
  });

  it('ignores the dev server in packaged builds', () => {
    expect(policy.isAppUrl('http://localhost:5173/')).toBe(false);
  });

  it('refuses every remote request', () => {
    for (const url of ['https://example.com/', 'http://127.0.0.1/', 'ws://localhost:5173/']) {
      expect(policy.isAllowedRequest(url)).toBe(false);
    }
  });

  it('allows in-memory resources', () => {
    expect(policy.isAllowedRequest('data:image/png;base64,AAAA')).toBe(true);
    expect(policy.isAllowedRequest('blob:file:///1234')).toBe(true);
  });

  it('rejects malformed URLs', () => {
    expect(policy.isAppUrl('not a url')).toBe(false);
  });
});

describe('URL policy, development', () => {
  const policy = createUrlPolicy({
    rendererDir,
    devServerUrl: 'http://localhost:5173',
    packaged: false,
  });

  it('allows the dev server origin and its hot-reload socket only', () => {
    expect(policy.isAppUrl('http://localhost:5173/src/main.tsx')).toBe(true);
    expect(policy.isAllowedRequest('ws://localhost:5173/')).toBe(true);
    expect(policy.isAppUrl('http://localhost:5174/')).toBe(false);
    expect(policy.isAllowedRequest('ws://localhost:9999/')).toBe(false);
  });
});
