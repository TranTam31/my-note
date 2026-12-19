// The page of the web tab's translation card (ARCHITECTURE.md §14.6): shipped with the app as a
// data URL, drawn in MyNote's colours (light or dark, from the system theme MyNote sets). It shows
// what the main process sends through its preload, with `textContent` only: a translation is
// remote data. Its only actions are Copy, Close and telling its height.

/** Room around the card for its shadow, in CSS pixels; the view's bounds include it. */
export const CARD_MARGIN = 12;
/** The card's width, without the margin. */
export const CARD_WIDTH = 360;

const STYLE = `
:root {
  color-scheme: light;
  --bg: #ffffff; --text: #37352f; --text-2: #6b6a66; --text-3: #9b9a97;
  --hover: rgba(55, 53, 47, 0.06); --border: rgba(55, 53, 47, 0.18); --red: #b13a35;
  --shadow: 0 0 0 1px rgba(15, 15, 15, 0.06), 0 4px 12px rgba(15, 15, 15, 0.14);
}
@media (prefers-color-scheme: dark) {
  :root {
    color-scheme: dark;
    --bg: #252525; --text: #e6e6e4; --text-2: #a3a29e; --text-3: #6f6e6a;
    --hover: rgba(255, 255, 255, 0.055); --border: rgba(255, 255, 255, 0.15); --red: #f08a84;
    --shadow: 0 0 0 1px rgba(255, 255, 255, 0.07), 0 4px 12px rgba(0, 0, 0, 0.45);
  }
}
html, body { margin: 0; background: transparent; overflow: hidden; }
body { font: 14px "Segoe UI", system-ui, sans-serif; color: var(--text); }
.card {
  margin: ${CARD_MARGIN}px; padding: 10px 12px; width: ${CARD_WIDTH}px; box-sizing: border-box;
  display: flex; flex-direction: column; gap: 8px;
  background: var(--bg); border-radius: 8px; box-shadow: var(--shadow);
}
.head { display: flex; align-items: center; gap: 6px; color: var(--text-3); font-size: 12px; }
.head span { flex: 1; }
.text { max-height: 260px; overflow: auto; line-height: 1.5; white-space: pre-wrap;
  overflow-wrap: anywhere; user-select: text; font-size: 14.5px; }
[data-status="loading"] .text { color: var(--text-3); }
[data-status="error"] .text { color: var(--red); font-size: 13px; }
.actions { display: flex; justify-content: flex-end; }
.actions[hidden] { display: none; }
button { font: inherit; color: var(--text-2); background: transparent; border: 1px solid var(--border);
  border-radius: 6px; padding: 2px 10px; font-size: 13px; cursor: default; }
button:hover { background: var(--hover); }
.close { border: 0; padding: 0 4px; font-size: 16px; line-height: 1; }
`;

const SCRIPT = `
const card = document.getElementById('card');
const languages = document.getElementById('languages');
const text = document.getElementById('text');
const actions = document.getElementById('actions');
const copy = document.getElementById('copy');
const bridge = window.mynoteCard;
const report = () => bridge.act({ kind: 'height', height: Math.ceil(card.getBoundingClientRect().height) });
bridge.onShow((content) => {
  card.dataset.status = content.status;
  languages.textContent = content.languages;
  text.textContent = content.text;
  actions.hidden = content.copy === 'none';
  copy.textContent = content.copy === 'copied' ? 'Copied' : 'Copy';
  text.scrollTop = 0;
  report();
});
copy.addEventListener('click', () => bridge.act({ kind: 'copy' }));
document.getElementById('close').addEventListener('click', () => bridge.act({ kind: 'close' }));
addEventListener('keydown', (event) => { if (event.key === 'Escape') bridge.act({ kind: 'close' }); });
new ResizeObserver(report).observe(card);
`;

/** The card's page as a data URL. Nothing in it is loaded from anywhere. */
export function cardPageUrl(): string {
  const html = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style>${STYLE}</style></head><body>
<div class="card" id="card" data-status="loading">
  <div class="head"><span id="languages">Translate</span><button class="close" id="close" title="Close (Esc)" aria-label="Close">×</button></div>
  <div class="text" id="text" data-testid="translation-text"></div>
  <div class="actions" id="actions" hidden><button id="copy">Copy</button></div>
</div>
<script>${SCRIPT}</script></body></html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}
