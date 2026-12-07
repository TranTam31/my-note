import { describe, expect, it } from 'vitest';
import { assetHeaders, assetIdFromUrl } from '../../../apps/desktop/src/main/asset-urls';
import { validateRequest } from '../../../apps/desktop/src/main/bridge-validation';
import {
  decodeEntities,
  isPublicAddress,
  parseHtmlPreview,
} from '../../../apps/desktop/src/main/previews';
import { createUrlPolicy } from '../../../apps/desktop/src/main/url-policy';

const id = '0f8fad5b-d9cb-469f-a165-70867728950e';

describe('addresses a preview may connect to (§10)', () => {
  it('refuses loopback, private, link-local, CGNAT, multicast and reserved IPv4', () => {
    for (const address of [
      '127.0.0.1',
      '127.255.0.9',
      '10.1.2.3',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '224.0.0.1',
      '255.255.255.255',
      '192.0.2.10',
      '198.18.0.1',
    ]) {
      expect(isPublicAddress(address), address).toBe(false);
    }
  });

  it('refuses the same in IPv6 and IPv4-mapped forms', () => {
    for (const address of [
      '::1',
      '::',
      '::ffff:127.0.0.1',
      '::ffff:7f00:1',
      '::ffff:8.8.8.8',
      'fe80::1',
      'fc00::1',
      'fd12:3456::1',
      'ff02::1',
      '2001:db8::1',
      '64:ff9b::7f00:1',
      '2002:7f00:1::1',
    ]) {
      expect(isPublicAddress(address), address).toBe(false);
    }
  });

  it('accepts public addresses and nothing that is not an address', () => {
    expect(isPublicAddress('8.8.8.8')).toBe(true);
    expect(isPublicAddress('172.32.0.1')).toBe(true);
    expect(isPublicAddress('2606:4700:4700::1111')).toBe(true);
    expect(isPublicAddress('localhost')).toBe(false);
    expect(isPublicAddress('')).toBe(false);
  });
});

describe('reading a page head', () => {
  const base = new URL('https://example.com/posts/1');

  it('prefers Open Graph, resolves the image against the page and decodes entities', () => {
    const html = `<!doctype html><html><head>
      <title>Fallback title</title>
      <meta property="og:title" content="Tiêu đề &amp; more">
      <meta name="description" content="Plain description">
      <meta property='og:description' content='OG &quot;description&quot;'>
      <meta content="Example Site" property="og:site_name">
      <meta property="og:image" content="/img/cover.png">
      </head><body><meta property="og:title" content="ignored"></body></html>`;
    expect(parseHtmlPreview(html, base)).toEqual({
      title: 'Tiêu đề & more',
      description: 'OG "description"',
      siteName: 'Example Site',
      image: 'https://example.com/img/cover.png',
    });
  });

  it('falls back to the title tag and drops images that are not web addresses', () => {
    const html = `<head><title>  Only
      a title </title><meta property="og:image" content="javascript:alert(1)"></head>`;
    expect(parseHtmlPreview(html, base)).toEqual({ title: 'Only a title' });
    expect(parseHtmlPreview('', base)).toEqual({});
  });

  it('decodes numeric and named entities, leaving unknown ones', () => {
    expect(decodeEntities('&#7871;&#x1EBF; &lt;b&gt; &bogus; &#0;')).toBe('ếế <b> &bogus; &#0;');
  });
});

describe('asset URLs (§6.9)', () => {
  it('name an asset by ID only', () => {
    expect(assetIdFromUrl(`mynote-asset://asset/${id}`)).toBe(id);
    expect(assetIdFromUrl(`mynote-asset://asset/${id.toUpperCase()}`)).toBe(id);
    for (const bad of [
      `mynote-asset://asset/%2e%2e%2f${id}`,
      `mynote-asset://asset/${id}/x`,
      `mynote-asset://asset/${id}?download=1`,
      `mynote-asset://other/${id}`,
      `mynote-asset://asset/C:/Windows/win.ini`,
      `https://asset/${id}`,
      'not a url',
    ]) {
      expect(assetIdFromUrl(bad), bad).toBeNull();
    }
  });

  it('serve non-images as opaque bytes that are never sniffed or run', () => {
    expect(assetHeaders('image/png', 10)).toMatchObject({
      'Content-Type': 'image/png',
      'Content-Length': '10',
      'X-Content-Type-Options': 'nosniff',
    });
    const pdf = assetHeaders('application/pdf', 5);
    expect(pdf['Content-Type']).toBe('application/octet-stream');
    expect(pdf['Content-Security-Policy']).toContain('sandbox');
  });

  it('are the only extra requests the renderer may make', () => {
    const policy = createUrlPolicy({ rendererDir: 'C:\\app\\out\\renderer', packaged: true });
    expect(policy.isAllowedRequest(`mynote-asset://asset/${id}`)).toBe(true);
    expect(policy.isAllowedRequest('https://example.com/image.png')).toBe(false);
    expect(policy.isAppUrl(`mynote-asset://asset/${id}`)).toBe(false);
  });
});

describe('media payloads', () => {
  it('accept bytes up to the size limit from pastes and drops only', () => {
    const bytes = new Uint8Array([1, 2, 3]);
    expect(validateRequest('assets.add', { bytes, source: 'paste' }).ok).toBe(true);
    expect(validateRequest('assets.add', { bytes, source: 'preview' }).ok).toBe(false);
    expect(validateRequest('assets.add', { bytes: new Uint8Array(), source: 'drop' }).ok).toBe(
      false,
    );
    expect(validateRequest('assets.add', { bytes: [1, 2, 3], source: 'drop' }).ok).toBe(false);
  });

  it('accept web addresses only for previews, the player and links', () => {
    for (const op of ['previews.fetch', 'player.open', 'links.open'] as const) {
      const extra = op === 'previews.fetch' ? { kind: 'bookmark' } : {};
      expect(validateRequest(op, { url: 'https://example.com', ...extra }).ok, op).toBe(true);
      expect(validateRequest(op, { url: 'file:///C:/x', ...extra }).ok, op).toBe(false);
      expect(validateRequest(op, { url: 'javascript:alert(1)', ...extra }).ok, op).toBe(false);
    }
    expect(validateRequest('previews.fetch', { url: 'https://e.com', kind: 'x' }).ok).toBe(false);
  });

  it('never accept the worker operations only the main process uses', () => {
    expect(validateRequest('assets.locate', { id }).ok).toBe(false);
    expect(validateRequest('assets.import', { path: 'C:\\x', source: 'file' }).ok).toBe(false);
    expect(validateRequest('assets.store', { bytes: new Uint8Array([1]) }).ok).toBe(false);
  });
});
