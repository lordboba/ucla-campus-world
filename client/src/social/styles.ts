// CSS of the social UI, injected once as a <style> element (the module stays self-contained: no edits to
// client/src/ui/styles.css). Uses the game's custom properties with fallbacks. All classes are prefixed "so-".

export const SOCIAL_STYLE_ID = 'so-social-styles';

export const SOCIAL_CSS = `
.so-root { --so-blue: var(--blue, #2774ae); --so-gold: var(--gold, #ffd100); --so-ink: var(--ink, #0f1c2c);
  --so-panel: var(--panel, rgba(15, 28, 44, 0.86)); --so-txt: var(--txt, #f3f6fa);
  font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; color: var(--so-txt); }
.so-root *, .so-root *::before, .so-root *::after { box-sizing: border-box; }
.so-hidden { display: none !important; }

/* ---------- radial wheel ---------- */
.so-wheel { position: fixed; left: 0; top: 0; width: 0; height: 0; z-index: 30; pointer-events: none; }
.so-wheel-disc { position: absolute; left: 0; top: 0; border-radius: 50%; transform: translate(-50%, -50%) scale(0.85); opacity: 0;
  background: radial-gradient(circle, rgba(15, 28, 44, 0) 30%, rgba(15, 28, 44, 0.72) 31%, rgba(15, 28, 44, 0.72) 100%);
  border: 2px solid rgba(255, 255, 255, 0.16); transition: transform 0.12s ease-out, opacity 0.12s ease-out; }
.so-wheel.so-open .so-wheel-disc { transform: translate(-50%, -50%) scale(1); opacity: 1; }
.so-wheel.so-open.so-sticky { pointer-events: auto; }
.so-wheel-item { position: absolute; width: 62px; height: 62px; margin: -31px 0 0 -31px; border-radius: 50%; border: 2px solid rgba(255, 255, 255, 0.22);
  background: rgba(20, 38, 60, 0.94); color: var(--so-txt); display: flex; flex-direction: column; align-items: center; justify-content: center;
  font: inherit; padding: 0; cursor: pointer; opacity: 0; transition: transform 0.1s ease-out, background 0.1s, opacity 0.12s; pointer-events: none; }
.so-wheel.so-open .so-wheel-item { opacity: 1; }
.so-wheel.so-open.so-sticky .so-wheel-item { pointer-events: auto; }
.so-wheel-item b { font-size: 15px; font-weight: 800; line-height: 1; letter-spacing: 0.2px; }
.so-wheel-item span { font-size: 9.5px; line-height: 1.1; margin-top: 3px; opacity: 0.85; max-width: 56px; text-align: center; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.so-wheel-item.so-on { background: var(--so-blue); border-color: var(--so-gold); transform: scale(1.16); }
.so-wheel-item.so-on b { color: var(--so-gold); }
.so-wheel-item[disabled] { opacity: 0.35 !important; }
.so-wheel-hub { position: absolute; transform: translate(-50%, -50%); min-width: 96px; max-width: 130px; text-align: center; font-size: 13px; font-weight: 700;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.8); opacity: 0; transition: opacity 0.12s; white-space: nowrap; }
.so-wheel-hub small { display: block; font-weight: 500; font-size: 10.5px; opacity: 0.75; }
.so-wheel.so-open .so-wheel-hub { opacity: 1; }

/* ---------- touch / HUD buttons ---------- */
.so-btn { appearance: none; border: 1px solid rgba(255, 255, 255, 0.22); background: var(--so-panel); color: var(--so-txt); border-radius: 12px;
  font: inherit; font-size: 13px; font-weight: 700; padding: 9px 12px; min-height: 40px; cursor: pointer; touch-action: none; user-select: none; -webkit-user-select: none; }
.so-btn:hover { background: rgba(39, 116, 174, 0.75); }
.so-btn.so-primary { background: var(--so-blue); border-color: var(--so-gold); }
.so-btn.so-round { border-radius: 50%; width: 52px; height: 52px; padding: 0; }
.so-btn[disabled] { opacity: 0.45; cursor: default; }

/* ---------- quick chat row ---------- */
.so-quick { display: flex; flex-wrap: wrap; gap: 6px; max-width: min(520px, calc(100vw - 16px)); }
.so-quick .so-btn { font-size: 12px; padding: 6px 10px; min-height: 34px; border-radius: 999px; }

/* ---------- chat bubbles ---------- */
.so-bubbles { position: absolute; inset: 0; overflow: hidden; pointer-events: none; z-index: 2; }
.so-bubble { position: absolute; left: 0; top: 0; max-width: 220px; padding: 6px 10px; border-radius: 12px; background: rgba(250, 252, 255, 0.95); color: #13202f;
  font-size: 13.5px; line-height: 17px; font-weight: 600; text-align: center; white-space: pre; box-shadow: 0 2px 8px rgba(0, 0, 0, 0.3);
  transform-origin: 50% 100%; will-change: transform, opacity; }
.so-bubble::after { content: ''; position: absolute; left: 50%; bottom: -5px; width: 10px; height: 10px; margin-left: -5px; background: inherit; transform: rotate(45deg); border-radius: 2px; }
.so-bubble.so-quickchat { background: rgba(255, 221, 64, 0.97); color: #1b1600; }
.so-bubble.so-emote { background: rgba(39, 116, 174, 0.95); color: #fff; }

/* ---------- appearance editor ---------- */
.so-editor { position: fixed; inset: 0; z-index: 40; display: flex; align-items: center; justify-content: center; background: rgba(6, 12, 20, 0.55); }
.so-editor-card { display: grid; grid-template-columns: 250px minmax(0, 1fr); width: min(760px, calc(100vw - 20px)); max-height: min(620px, calc(100vh - 20px));
  background: rgba(15, 28, 44, 0.97); border: 1px solid rgba(255, 255, 255, 0.16); border-radius: 16px; overflow: hidden; box-shadow: 0 16px 48px rgba(0, 0, 0, 0.5); }
.so-editor-preview { position: relative; background: linear-gradient(#9fc4e8, #dfeaf2 62%, #9fb58a 62.2%, #7f9a6c); min-height: 220px; touch-action: none; cursor: grab; }
.so-editor-preview canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.so-editor-preview .so-hint { position: absolute; left: 0; right: 0; bottom: 6px; text-align: center; font-size: 11px; color: #13202f; opacity: 0.7; pointer-events: none; }
.so-editor-body { display: flex; flex-direction: column; min-height: 0; }
.so-editor-head { display: flex; align-items: center; justify-content: space-between; padding: 10px 14px 6px; }
.so-editor-head h2 { margin: 0; font-size: 17px; color: var(--so-gold); }
.so-editor-scroll { overflow-y: auto; padding: 2px 14px 8px; flex: 1; min-height: 0; -webkit-overflow-scrolling: touch; }
.so-editor-foot { display: flex; gap: 8px; justify-content: flex-end; padding: 8px 14px 12px; border-top: 1px solid rgba(255, 255, 255, 0.1); }
.so-field { margin: 8px 0 2px; }
.so-field > label { display: block; font-size: 11px; font-weight: 700; letter-spacing: 0.5px; text-transform: uppercase; opacity: 0.75; margin-bottom: 5px; }
.so-swatches, .so-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.so-swatch { width: 30px; height: 30px; border-radius: 50%; border: 2px solid rgba(255, 255, 255, 0.3); padding: 0; cursor: pointer; }
.so-swatch.so-on { border-color: #fff; box-shadow: 0 0 0 2px var(--so-gold); }
.so-swatch-custom { width: 34px; height: 30px; padding: 0; border: none; background: none; cursor: pointer; }
.so-chip { appearance: none; border: 1px solid rgba(255, 255, 255, 0.22); background: rgba(255, 255, 255, 0.06); color: var(--so-txt); border-radius: 999px;
  font: inherit; font-size: 12.5px; padding: 6px 11px; min-height: 32px; cursor: pointer; }
.so-chip.so-on { background: var(--so-blue); border-color: var(--so-gold); font-weight: 700; }
.so-chip[disabled] { opacity: 0.45; cursor: default; border-style: dashed; }
.so-chip small { opacity: 0.8; font-size: 10px; margin-left: 4px; }
@media (max-width: 640px), (max-height: 520px) {
  .so-editor { align-items: stretch; }
  .so-editor-card { grid-template-columns: 1fr; grid-template-rows: 34vh minmax(0, 1fr); width: 100vw; max-height: none; height: 100%; border-radius: 0; border: none; }
  .so-swatch { width: 34px; height: 34px; }
  .so-chip { min-height: 38px; padding: 8px 13px; }
}
@media (max-height: 520px) and (min-width: 560px) {
  .so-editor-card { grid-template-columns: 38vw minmax(0, 1fr); grid-template-rows: 1fr; }
}

/* ---------- photo mode ---------- */
.so-photo { position: fixed; inset: 0; z-index: 35; pointer-events: none; }
.so-photo-grid { position: absolute; inset: 0; width: 100%; height: 100%; }
.so-photo-grid line { stroke: rgba(255, 255, 255, 0.55); stroke-width: 1; vector-effect: non-scaling-stroke; }
.so-photo-vignette { position: absolute; inset: 0; }
.so-photo-dof { position: absolute; left: 0; right: 0; height: 36%; backdrop-filter: blur(3px); -webkit-backdrop-filter: blur(3px); }
.so-photo-dof.so-top { top: 0; -webkit-mask-image: linear-gradient(#000, transparent); mask-image: linear-gradient(#000, transparent); }
.so-photo-dof.so-bottom { bottom: 0; -webkit-mask-image: linear-gradient(transparent, #000); mask-image: linear-gradient(transparent, #000); }
.so-photo-caption { position: absolute; left: 16px; bottom: 92px; padding: 8px 12px; border-left: 3px solid var(--so-gold); background: rgba(10, 18, 30, 0.55);
  font-size: 12px; line-height: 1.35; text-shadow: 0 1px 2px rgba(0, 0, 0, 0.6); }
.so-photo-caption b { display: block; font-size: 14px; color: var(--so-gold); }
.so-photo-flash { position: absolute; inset: 0; background: #fff; opacity: 0; transition: opacity 0.35s ease-out; }
.so-photo-flash.so-on { opacity: 0.85; transition: none; }
.so-photo-bar { position: absolute; left: 50%; bottom: 10px; transform: translateX(-50%); pointer-events: auto; display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
  justify-content: center; width: max-content; max-width: calc(100vw - 16px); padding: 8px 12px; border-radius: 16px; background: var(--so-panel); border: 1px solid rgba(255, 255, 255, 0.16); }
.so-photo-bar label { display: flex; align-items: center; gap: 5px; font-size: 11.5px; font-weight: 600; white-space: nowrap; }
.so-photo-bar input[type=range] { width: 92px; accent-color: var(--so-gold); }
.so-photo-bar select { font: inherit; font-size: 12px; background: rgba(255, 255, 255, 0.08); color: var(--so-txt); border: 1px solid rgba(255, 255, 255, 0.22); border-radius: 8px; padding: 5px 6px; min-height: 30px; }
.so-photo-bar select option { color: #111; }
.so-photo-bar .so-btn { min-height: 34px; padding: 6px 10px; font-size: 12px; }
.so-photo-bar .so-btn.so-on { background: var(--so-blue); border-color: var(--so-gold); }
.so-photo-shutter { width: 54px; height: 54px; border-radius: 50%; border: 4px solid #fff; background: #e4572e; cursor: pointer; padding: 0; flex: none; box-shadow: 0 2px 8px rgba(0, 0, 0, 0.4); }
.so-photo-shutter:active { transform: scale(0.93); }
.so-photo-top { position: absolute; right: 10px; top: 10px; display: flex; gap: 8px; pointer-events: auto; }
.so-photo-help { position: absolute; left: 12px; top: 10px; font-size: 11.5px; line-height: 1.5; padding: 6px 10px; border-radius: 10px; background: rgba(10, 18, 30, 0.5); }
.so-photo-pads { position: absolute; inset: 0; display: none; }
.so-photo-pad { position: absolute; bottom: 150px; width: 120px; height: 120px; border-radius: 50%; border: 2px solid rgba(255, 255, 255, 0.35); background: rgba(15, 28, 44, 0.35); pointer-events: auto; touch-action: none; }
.so-photo-pad.so-move { left: 18px; }
.so-photo-pad i { position: absolute; left: 50%; top: 50%; width: 46px; height: 46px; margin: -23px 0 0 -23px; border-radius: 50%; background: rgba(255, 255, 255, 0.55); }
.so-photo-updown { position: absolute; right: 18px; bottom: 150px; display: flex; flex-direction: column; gap: 8px; pointer-events: auto; }
.so-photo.so-hide-ui .so-photo-caption { bottom: 16px; top: auto; left: 16px; }
.so-photo.so-hide-ui .so-photo-bar, .so-photo.so-hide-ui .so-photo-top, .so-photo.so-hide-ui .so-photo-help, .so-photo.so-hide-ui .so-photo-pads { display: none !important; }
@media (pointer: coarse), (max-width: 640px) {
  .so-photo-pads { display: block; }
  .so-photo-help { display: none; }
  .so-photo-bar { gap: 6px 8px; padding: 6px 8px; bottom: 6px; }
  .so-photo-bar input[type=range] { width: 74px; }
  .so-photo-caption { bottom: auto; top: 54px; left: 10px; }
}
@media (max-height: 480px) {
  .so-photo-pad, .so-photo-updown { bottom: 122px; }
  .so-photo-pad { width: 92px; height: 92px; }
  .so-photo-updown { flex-direction: row; }
  .so-photo-bar { gap: 4px 8px; padding: 5px 8px; }
  .so-photo-shutter { width: 46px; height: 46px; }
}

/* ---------- social panel (quick chat, people, look / photo shortcuts) ---------- */
.so-panel { position: fixed; right: 10px; top: 56px; z-index: 28; width: min(340px, calc(100vw - 16px)); max-height: calc(100vh - 72px); overflow-y: auto; pointer-events: auto;
  background: rgba(15, 28, 44, 0.97); /* opaque: name tags of players behind it used to read through the text */ border: 1px solid rgba(255, 255, 255, 0.16); border-radius: 14px; padding: 10px; box-shadow: 0 10px 30px rgba(0, 0, 0, 0.4); }
/* phones: the panel never covers the minimap (top right), Menu or Activities (top left) */
@media (max-width: 700px) { .so-panel { left: 8px; right: 8px; top: 150px; width: auto; max-height: calc(100vh - 160px); } }
@media (max-height: 480px) and (min-width: 701px) { .so-panel { left: 186px; right: auto; top: 8px; width: min(340px, calc(100vw - 400px)); max-height: calc(100vh - 16px); } }
.so-panel h3 { margin: 8px 2px 6px; font-size: 12px; letter-spacing: 0.4px; text-transform: uppercase; color: var(--so-gold); }
.so-panel h3:first-child { margin-top: 0; }
.so-panel-head { display: flex; align-items: center; justify-content: space-between; }
.so-panel-head b { font-size: 15px; }
.so-panel-row { display: flex; flex-wrap: wrap; gap: 6px; }
.so-panel-row .so-btn { min-height: 36px; padding: 6px 11px; font-size: 12.5px; }
.so-panel .so-friends { width: auto; background: none; border: none; padding: 0; }
.so-panel .so-friends h3 { display: none; }
.so-panel-note { font-size: 11px; opacity: 0.7; margin: 6px 2px 0; }

/* ---------- friends list ---------- */
.so-friends { width: min(320px, calc(100vw - 16px)); background: var(--so-panel); border: 1px solid rgba(255, 255, 255, 0.16); border-radius: 14px; padding: 8px; }
.so-friends h3 { margin: 2px 6px 6px; font-size: 13px; color: var(--so-gold); }
.so-friend { display: grid; grid-template-columns: 14px minmax(0, 1fr) auto auto; gap: 8px; align-items: center; padding: 5px 6px; border-radius: 9px; }
.so-friend:hover { background: rgba(255, 255, 255, 0.06); }
.so-friend i { width: 12px; height: 12px; border-radius: 50%; border: 1px solid rgba(255, 255, 255, 0.6); }
.so-friend div b { display: block; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.so-friend div span { display: block; font-size: 11px; opacity: 0.75; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.so-friend .so-btn { min-height: 30px; padding: 4px 9px; font-size: 11.5px; }
.so-friends-empty { font-size: 12px; opacity: 0.7; padding: 6px; }
`;

/** Inject the stylesheet once (no-op without a DOM). */
export function ensureSocialStyles(doc: Document | undefined = typeof document !== 'undefined' ? document : undefined): void {
  if (!doc || doc.getElementById(SOCIAL_STYLE_ID)) return;
  const el = doc.createElement('style');
  el.id = SOCIAL_STYLE_ID;
  el.textContent = SOCIAL_CSS;
  doc.head.appendChild(el);
}

/** Tiny DOM helper: element with class and optional text (always textContent, never innerHTML). */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
