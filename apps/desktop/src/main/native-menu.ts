// Native menus for the renderer (`menu.popup`, PLAN.md P12.2). A web tab's page is a native view
// drawn above the window's HTML, so an HTML menu over it would need the page hidden and a picture
// shown in its place, which freezes a playing video. The system draws these menus above everything.
// Test builds (hidden windows) show nothing: they record each menu and answer from a queue.
import { Menu, nativeImage, type BrowserWindow, type MenuItemConstructorOptions } from 'electron';
import type { NativeMenuItem } from '../shared/bridge';

/** What test builds record, and the answers they give in order (null: closed without a choice). */
export interface NativeMenuRecords {
  shown: NativeMenuItem[][];
  answers: (string | null)[];
}

const ICON_SIZE = 16;

/** A round dot of one colour, for a browser profile without a picture. */
function dot(color: string): Electron.NativeImage {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16)) as [
    number,
    number,
    number,
  ];
  const pixels = Buffer.alloc(ICON_SIZE * ICON_SIZE * 4);
  const middle = (ICON_SIZE - 1) / 2;
  for (let y = 0; y < ICON_SIZE; y += 1) {
    for (let x = 0; x < ICON_SIZE; x += 1) {
      const distance = Math.hypot(x - middle, y - middle);
      // Softened edge: full inside the radius, fading over one pixel.
      const cover = Math.max(0, Math.min(1, ICON_SIZE / 2 - 1 - distance + 0.5));
      const at = (y * ICON_SIZE + x) * 4;
      // BGRA, premultiplied.
      pixels[at] = Math.round(b * cover);
      pixels[at + 1] = Math.round(g * cover);
      pixels[at + 2] = Math.round(r * cover);
      pixels[at + 3] = Math.round(255 * cover);
    }
  }
  return nativeImage.createFromBitmap(pixels, { width: ICON_SIZE, height: ICON_SIZE });
}

function icon(item: NativeMenuItem): Electron.NativeImage | undefined {
  if (item.picture) {
    const image = nativeImage.createFromDataURL(item.picture);
    if (!image.isEmpty()) return image.resize({ width: ICON_SIZE, height: ICON_SIZE });
  }
  return item.color ? dot(item.color) : undefined;
}

export class NativeMenus {
  constructor(
    private readonly deps: {
      window(): BrowserWindow | null;
      /** Test builds: record instead of showing. */
      test: NativeMenuRecords | null;
    },
  ) {}

  popup(x: number, y: number, items: NativeMenuItem[]): Promise<string | null> {
    if (this.deps.test) {
      this.deps.test.shown.push(items);
      return Promise.resolve(this.deps.test.answers.shift() ?? null);
    }
    const window = this.deps.window();
    if (!window || window.isDestroyed()) return Promise.resolve(null);
    return new Promise((resolve) => {
      let done = false;
      const finish = (id: string | null) => {
        if (done) return;
        done = true;
        resolve(id);
      };
      const template: MenuItemConstructorOptions[] = [];
      for (const item of items) {
        if (item.separated && template.length > 0) template.push({ type: 'separator' });
        if (item.heading) template.push({ label: item.heading, enabled: false });
        const image = icon(item);
        template.push({
          label: item.label,
          enabled: item.disabled !== true,
          ...(image ? { icon: image } : {}),
          click: () => finish(item.id),
        });
      }
      Menu.buildFromTemplate(template).popup({
        window,
        x: Math.round(x),
        y: Math.round(y),
        // The close callback may come just before the click: give the click a moment to land.
        callback: () => setTimeout(() => finish(null), 100),
      });
    });
  }
}
