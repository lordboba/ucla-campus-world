// CSS of the quest UI, injected once as a <style> element (no edits to client/src/ui/styles.css). It reuses the
// game's custom properties (--blue, --gold, --ink, --panel, --txt) with fallbacks so it also works on a bare
// page. Every class is prefixed "qs-". Nothing here is positioned in the document flow of the HUD: the tracker
// and toasts are absolutely positioned layers, so the existing HUD never shifts.
//
// Integrator knobs (set on the UI root or any ancestor):
//   --qs-tracker-top / --qs-tracker-left   where the tracker chip sits (defaults: 148px / 12px; phone: 258px)
//   --qs-toast-bottom                      bottom offset of the undo toast layer (default 150px; touch: 290px)

export const QUEST_STYLE_ID = 'qs-quest-styles';

export const QUEST_CSS = `
.qs-root { --qs-blue: var(--blue, #2774ae); --qs-gold: var(--gold, #ffd100); --qs-ink: var(--ink, #0f1c2c);
  --qs-panel: var(--panel, rgba(15, 28, 44, 0.78)); --qs-txt: var(--txt, #f3f6fa); --qs-line: rgba(255, 255, 255, 0.14);
  --qs-solid: rgba(15, 28, 44, 0.975); --qs-dim: rgba(243, 246, 250, 0.72);
  position: absolute; inset: 0; pointer-events: none !important; font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  color: var(--qs-txt); font-size: 14px; line-height: 1.4; }
.qs-root *, .qs-root *::before, .qs-root *::after { box-sizing: border-box; }
.qs-root button { font: inherit; cursor: pointer; color: inherit; }
.qs-root button:disabled { cursor: default; }
.qs-root :focus-visible { outline: 2px solid var(--qs-gold); outline-offset: 2px; }
.qs-hidden { display: none !important; }
.qs-root .qs-panel:focus-visible, .qs-root .qs-panel:focus { outline: none; }
.qs-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }

/* ---------- HUD button (lives inside the game's .hud-buttons) ---------- */
.qs-hud-btn { position: relative; display: inline-flex; align-items: center; gap: 5px; background: var(--panel, rgba(15, 28, 44, 0.78)); color: var(--txt, #f3f6fa);
  border: 1px solid rgba(255, 255, 255, 0.18); border-radius: 8px; padding: 4px 9px; font-size: 12px; font-family: inherit; cursor: pointer; }
.qs-hud-btn:hover { background: rgba(39, 116, 174, 0.9); }
.qs-hud-btn kbd { font: inherit; opacity: 0.6; }
.qs-hud-btn .qs-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--gold, #ffd100); }

/* ---------- buttons ---------- */
.qs-btn { background: rgba(255, 255, 255, 0.09); border: 1px solid rgba(255, 255, 255, 0.24); border-radius: 10px; padding: 7px 14px; font-size: 13px; font-weight: 600; min-height: 36px; white-space: nowrap; }
.qs-btn:hover:not(:disabled) { background: rgba(39, 116, 174, 0.75); }
.qs-btn:disabled, .qs-btn[aria-disabled="true"] { opacity: 0.45; }
.qs-btn.qs-primary { background: var(--qs-gold); color: #1b1b1b; border-color: transparent; font-weight: 800; }
.qs-btn.qs-primary:hover:not(:disabled) { background: var(--qs-gold); filter: brightness(1.08); }
.qs-btn.qs-quiet { background: none; border-color: transparent; color: var(--qs-dim); font-weight: 500; padding-left: 8px; padding-right: 8px; }
.qs-btn.qs-quiet:hover:not(:disabled) { background: rgba(255, 255, 255, 0.1); color: var(--qs-txt); }
.qs-btn.qs-small { min-height: 30px; padding: 4px 10px; font-size: 12px; border-radius: 8px; }
.qs-iconbtn { width: 36px; height: 36px; border-radius: 50%; border: none; background: rgba(255, 255, 255, 0.08); display: inline-flex; align-items: center; justify-content: center; flex: none; padding: 0; }
.qs-iconbtn:hover { background: rgba(255, 255, 255, 0.2); }

/* ---------- modal shell ---------- */
.qs-layer { position: absolute; inset: 0; pointer-events: auto; display: flex; align-items: center; justify-content: center; padding: 3vh 3vw;
  background: radial-gradient(ellipse at center, rgba(10, 18, 30, 0.5), rgba(10, 18, 30, 0.8)); z-index: 30; animation: qs-fade 0.16s ease-out; }
@keyframes qs-fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes qs-rise { from { opacity: 0; transform: translateY(10px) scale(0.985); } to { opacity: 1; transform: none; } }
.qs-panel { width: min(1040px, 100%); max-height: 100%; display: flex; flex-direction: column; background: var(--qs-solid); border: 1px solid var(--qs-line);
  border-radius: 18px; box-shadow: 0 18px 60px rgba(0, 0, 0, 0.55); overflow: hidden; animation: qs-rise 0.2s cubic-bezier(0.2, 0.9, 0.3, 1.1); outline: none; }
.qs-panel.qs-narrow { width: min(560px, 100%); }
.qs-panel.qs-mid { width: min(760px, 100%); }
.qs-head { display: flex; align-items: center; gap: 10px; padding: 14px 16px 12px 20px; border-bottom: 1px solid var(--qs-line); flex: none; }
.qs-head h2 { margin: 0; font-size: 20px; font-weight: 800; letter-spacing: 0.2px; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.qs-head h2 span { color: var(--qs-gold); }
.qs-sub { padding: 10px 20px 0; color: var(--qs-dim); font-size: 13px; flex: none; }
.qs-body { padding: 14px 20px 20px; overflow-y: auto; overscroll-behavior: contain; flex: 1; min-height: 0; -webkit-overflow-scrolling: touch; }
.qs-foot { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; justify-content: flex-end; padding: 12px 20px; border-top: 1px solid var(--qs-line); flex: none; }
.qs-foot .qs-grow { flex: 1; min-width: 0; color: var(--qs-dim); font-size: 12.5px; }
.qs-tabs { display: flex; gap: 4px; background: rgba(255, 255, 255, 0.06); border-radius: 10px; padding: 3px; flex: none; }
.qs-tab { border: none; background: none; border-radius: 8px; padding: 5px 12px; font-size: 13px; font-weight: 600; color: var(--qs-dim); min-height: 30px; }
.qs-tab[aria-pressed="true"] { background: var(--qs-blue); color: #fff; }
.qs-tab:hover:not([aria-pressed="true"]) { background: rgba(255, 255, 255, 0.1); }

/* ---------- quest board ---------- */
.qs-freeroam { display: flex; align-items: center; gap: 10px; margin-bottom: 14px; padding: 9px 12px; border-radius: 12px; background: rgba(39, 116, 174, 0.2); border: 1px solid rgba(139, 184, 232, 0.3); font-size: 13px; }
.qs-freeroam b { color: var(--qs-gold); }
.qs-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(290px, 1fr)); gap: 12px; }
.qs-card { --qs-accent: var(--qs-gold); position: relative; display: flex; flex-direction: column; gap: 8px; background: rgba(255, 255, 255, 0.045); border: 1px solid var(--qs-line);
  border-radius: 14px; padding: 13px 14px 12px; min-width: 0; transition: border-color 0.15s, background 0.15s; }
.qs-card::before { content: ''; position: absolute; left: 14px; right: 14px; top: -1px; height: 3px; border-radius: 0 0 3px 3px; background: var(--qs-accent); opacity: 0.85; }
.qs-card:hover { background: rgba(255, 255, 255, 0.07); border-color: rgba(255, 255, 255, 0.24); }
.qs-card.qs-live { border-color: var(--qs-accent); background: rgba(255, 255, 255, 0.075); }
.qs-card.qs-off { opacity: 0.62; }
.qs-card-top { display: flex; align-items: flex-start; gap: 10px; }
.qs-tile { width: 40px; height: 40px; border-radius: 11px; background: color-mix(in srgb, var(--qs-accent) 22%, transparent); color: var(--qs-accent); display: flex; align-items: center; justify-content: center; flex: none; }
.qs-card h3 { margin: 0; font-size: 16px; font-weight: 800; line-height: 1.2; overflow-wrap: anywhere; }
.qs-meta { margin-top: 3px; font-size: 12px; color: var(--qs-dim); display: flex; flex-wrap: wrap; gap: 2px 8px; }
.qs-meta span:not(:last-child)::after { content: '·'; margin-left: 8px; opacity: 0.6; }
.qs-pill { margin-left: auto; flex: none; border-radius: 999px; padding: 2px 9px; font-size: 11px; font-weight: 700; letter-spacing: 0.3px; text-transform: uppercase; white-space: nowrap; }
.qs-pill.qs-solo { background: rgba(139, 184, 232, 0.2); color: #b9d6f2; }
.qs-pill.qs-multi { background: rgba(183, 156, 240, 0.22); color: #d6c8fa; }
.qs-pill.qs-always { background: rgba(143, 227, 143, 0.16); color: #a9eaa9; }
.qs-blurb { margin: 0; font-size: 13.5px; line-height: 1.42; color: rgba(243, 246, 250, 0.9); overflow-wrap: anywhere; }
.qs-rewards { display: flex; flex-direction: column; gap: 4px; margin-top: 1px; }
.qs-reward { display: flex; align-items: flex-start; gap: 7px; font-size: 12.5px; min-width: 0; line-height: 1.35; }
.qs-reward-text { min-width: 0; flex: 1; overflow-wrap: anywhere; }
.qs-swatch { width: 16px; height: 16px; margin-top: 1px; border-radius: 5px; flex: none; border: 1px solid rgba(255, 255, 255, 0.35); background: repeating-linear-gradient(45deg, rgba(255,255,255,0.28) 0 3px, rgba(255,255,255,0.1) 3px 6px); }
.qs-reward-name { font-weight: 700; }
.qs-reward-how { color: var(--qs-dim); }
.qs-owned { color: #9be7a5; display: inline-flex; flex: none; }
.qs-note { font-size: 12.5px; color: var(--qs-dim); overflow-wrap: anywhere; }
.qs-card.qs-live .qs-note { color: #ffe08a; }
.qs-card-foot { display: flex; align-items: center; gap: 8px; margin-top: auto; padding-top: 4px; }
.qs-best { flex: 1; min-width: 0; font-size: 12px; color: var(--qs-dim); font-variant-numeric: tabular-nums; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* ---------- lobby ---------- */
.qs-lobby-head { display: flex; align-items: center; gap: 12px; margin-bottom: 12px; }
.qs-headline { font-size: 15px; font-weight: 600; flex: 1; min-width: 0; }
.qs-timer { text-align: right; flex: none; }
.qs-timer b { display: block; font-size: 30px; line-height: 1; font-variant-numeric: tabular-nums; color: var(--qs-gold); }
.qs-timer small { font-size: 11px; color: var(--qs-dim); text-transform: uppercase; letter-spacing: 0.6px; }
.qs-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.qs-row { display: flex; align-items: center; gap: 10px; padding: 8px 12px; background: rgba(255, 255, 255, 0.05); border: 1px solid var(--qs-line); border-radius: 11px; min-height: 46px; }
.qs-row.qs-me { border-color: rgba(255, 209, 0, 0.55); }
.qs-avatar { width: 28px; height: 28px; border-radius: 50%; background: var(--qs-blue); color: #fff; font-weight: 800; font-size: 13px; display: flex; align-items: center; justify-content: center; flex: none; }
.qs-row-name { font-weight: 700; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.qs-row-sub { color: var(--qs-dim); font-size: 12px; margin-left: auto; white-space: nowrap; font-variant-numeric: tabular-nums; }
.qs-chip { border-radius: 999px; padding: 1px 8px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.3px; white-space: nowrap; flex: none; background: rgba(255, 255, 255, 0.12); }
.qs-chip.qs-hot { background: #c0392b; color: #fff; }
.qs-chip.qs-good { background: rgba(143, 227, 143, 0.2); color: #a9eaa9; }
.qs-chip.qs-dim { opacity: 0.6; }
.qs-chip.qs-host { background: rgba(255, 209, 0, 0.2); color: var(--qs-gold); }
.qs-empty { padding: 22px 14px; text-align: center; color: var(--qs-dim); border: 1px dashed var(--qs-line); border-radius: 12px; }
.qs-feed { margin: 12px 0 0; padding: 0; list-style: none; font-size: 12.5px; color: var(--qs-dim); display: flex; flex-direction: column; gap: 2px; }
.qs-error { margin-bottom: 10px; padding: 8px 12px; border-radius: 10px; background: rgba(192, 57, 43, 0.25); border: 1px solid rgba(255, 150, 130, 0.5); font-size: 13px; }
.qs-section-title { margin: 16px 0 8px; font-size: 12px; text-transform: uppercase; letter-spacing: 1px; color: var(--qs-dim); display: flex; align-items: center; gap: 8px; }
.qs-section-title:first-child { margin-top: 0; }
.qs-section-title b { color: var(--qs-txt); text-transform: none; letter-spacing: 0; font-size: 12.5px; font-weight: 600; margin-left: auto; }
.qs-rank { width: 26px; height: 26px; border-radius: 8px; background: rgba(255, 255, 255, 0.1); display: flex; align-items: center; justify-content: center; font-weight: 800; flex: none; font-size: 13px; }
.qs-row:first-child .qs-rank.qs-win { background: var(--qs-gold); color: #1b1b1b; }

/* ---------- wardrobe ---------- */
.qs-wgrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(215px, 1fr)); gap: 8px; }
.qs-item { display: flex; align-items: flex-start; gap: 10px; text-align: left; padding: 10px 11px; border-radius: 12px; border: 1px solid var(--qs-line); background: rgba(255, 255, 255, 0.045); min-height: 64px; width: 100%; }
.qs-item:hover:not(:disabled) { background: rgba(255, 255, 255, 0.09); }
.qs-item[aria-pressed="true"] { border-color: var(--qs-gold); background: rgba(255, 209, 0, 0.1); }
.qs-item:disabled { opacity: 0.55; }
.qs-item .qs-swatch { width: 28px; height: 28px; border-radius: 8px; margin-top: 1px; display: flex; align-items: center; justify-content: center; color: rgba(255, 255, 255, 0.85); }
.qs-item-text { min-width: 0; flex: 1; }
.qs-item-name { font-weight: 700; font-size: 13.5px; display: flex; gap: 6px; align-items: center; }
.qs-item-desc { font-size: 12px; color: var(--qs-dim); line-height: 1.35; margin-top: 1px; }
.qs-item-on { font-size: 10.5px; font-weight: 800; letter-spacing: 0.4px; text-transform: uppercase; color: var(--qs-gold); margin-left: auto; flex: none; }

/* ---------- tracker chip ---------- */
.qs-tracker { position: absolute; left: var(--qs-tracker-left, 12px); top: var(--qs-tracker-top, 148px); width: min(318px, calc(100vw - 24px)); pointer-events: auto;
  display: flex; flex-direction: column; gap: 6px; z-index: 3; }
.qs-track { --qs-accent: var(--qs-gold); background: var(--qs-panel); border-radius: 12px; border-left: 3px solid var(--qs-accent); padding: 8px 10px 9px 11px; backdrop-filter: blur(3px); }
.qs-track-top { display: flex; align-items: center; gap: 7px; min-height: 24px; }
.qs-track-top .qs-ico { color: var(--qs-accent); display: flex; flex: none; }
.qs-track-title { font-weight: 800; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; flex: 1; }
.qs-track-step { font-size: 11.5px; color: var(--qs-dim); flex: none; font-variant-numeric: tabular-nums; }
.qs-track-time { font-size: 13px; font-weight: 800; font-variant-numeric: tabular-nums; color: var(--qs-gold); flex: none; }
.qs-track-time small { font-size: 10.5px; font-weight: 500; color: var(--qs-dim); margin-left: 3px; }
.qs-track-time.qs-warn { color: #ffb37a; } .qs-track-time.qs-late { color: #ff9c8c; }
.qs-track-x { width: 24px; height: 24px; border-radius: 50%; border: none; background: none; padding: 0; display: flex; align-items: center; justify-content: center; flex: none; opacity: 0.7; }
.qs-track-x:hover { background: rgba(255, 255, 255, 0.16); opacity: 1; }
.qs-track-obj { margin-top: 4px; font-size: 13px; line-height: 1.35; overflow-wrap: anywhere; }
.qs-track-detail { margin-top: 2px; font-size: 12px; color: var(--qs-dim); }
.qs-bar { margin-top: 7px; height: 4px; border-radius: 2px; background: rgba(255, 255, 255, 0.14); overflow: hidden; }
.qs-bar i { display: block; height: 100%; width: 100%; background: var(--qs-accent); transform-origin: left center; transition: transform 0.3s ease-out; }
.qs-track-actions { margin-top: 8px; display: flex; flex-wrap: wrap; gap: 6px; }
.qs-thumb { margin-top: 7px; display: block; width: 100%; border: 1px solid var(--qs-line); border-radius: 9px; padding: 0; overflow: hidden; background: #0b1420; aspect-ratio: 16 / 9; position: relative; }
.qs-thumb canvas { width: 100%; height: 100%; display: block; }
.qs-thumb span { position: absolute; right: 6px; bottom: 6px; background: rgba(15, 28, 44, 0.85); border-radius: 6px; padding: 1px 7px; font-size: 11px; }
.qs-track.qs-min { padding: 5px 8px 5px 10px; border-radius: 999px; border-left-width: 3px; cursor: pointer; }
.qs-track.qs-min .qs-track-obj, .qs-track.qs-min .qs-track-detail, .qs-track.qs-min .qs-bar, .qs-track.qs-min .qs-track-actions, .qs-track.qs-min .qs-thumb { display: none; }
.qs-tracker.qs-all-min { width: auto; max-width: min(318px, calc(100vw - 24px)); align-items: flex-start; }
.qs-tracker.qs-all-min .qs-track { max-width: 100%; }
/* placed by trackerLayout.ts: capped to the free gap when the screen is full (the card scrolls), gone while a panel is up */
.qs-tracker { overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; }
.qs-tracker.qs-away { display: none !important; }
.qs-tracker .qs-track { flex: none; }
/* touch: 44 px targets - the whole pill expands; the round buttons get a larger hit area than their glyph */
.qs-touch .qs-track.qs-min { min-height: 44px; display: flex; align-items: center; }
.qs-touch .qs-track.qs-min .qs-track-top { flex: 1; min-width: 0; }
.qs-touch .qs-track-x { position: relative; width: 32px; height: 32px; }
.qs-touch .qs-track-x::after { content: ''; position: absolute; inset: -6px; }
.qs-touch .qs-btn.qs-small { min-height: 44px; padding: 4px 14px; }
.qs-touch .qs-hud-btn kbd { display: none; }

/* ---------- photo viewer ---------- */
.qs-photo { position: relative; background: #0b1420; border-radius: 12px; overflow: hidden; border: 1px solid var(--qs-line); aspect-ratio: 3 / 2; display: flex; align-items: center; justify-content: center; }
.qs-photo canvas { width: 100%; height: 100%; display: block; }
.qs-photo-msg { position: absolute; color: var(--qs-dim); font-size: 13px; padding: 12px; text-align: center; }
.qs-photo-cols { display: grid; grid-template-columns: minmax(0, 1.55fr) minmax(0, 1fr); gap: 16px; align-items: start; }
.qs-rungs { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 7px; }
.qs-rung { border: 1px solid var(--qs-line); border-radius: 11px; padding: 8px 11px; background: rgba(255, 255, 255, 0.045); }
.qs-rung.qs-open { border-color: rgba(255, 209, 0, 0.5); background: rgba(255, 209, 0, 0.08); }
.qs-rung-top { display: flex; align-items: center; gap: 7px; font-size: 11.5px; text-transform: uppercase; letter-spacing: 0.7px; color: var(--qs-dim); }
.qs-rung-top span:last-child { margin-left: auto; text-transform: none; letter-spacing: 0; font-variant-numeric: tabular-nums; }
.qs-rung-text { margin-top: 3px; font-size: 13.5px; }
.qs-worth { margin: 10px 0 0; font-size: 12.5px; color: var(--qs-dim); }
.qs-worth b { color: var(--qs-gold); }

/* ---------- field-goal overlay ---------- */
.qs-kick-info { display: flex; flex-wrap: wrap; gap: 6px 14px; align-items: baseline; margin-bottom: 10px; font-size: 13px; }
.qs-kick-info b { font-size: 15px; }
.qs-kick-info .qs-wind { color: #b9d6f2; }
.qs-kick-info .qs-tally { margin-left: auto; display: flex; gap: 5px; align-items: center; }
.qs-pip { width: 13px; height: 13px; border-radius: 50%; border: 2px solid rgba(255, 255, 255, 0.4); }
.qs-pip.qs-yes { background: #6fdc8c; border-color: #6fdc8c; } .qs-pip.qs-no { background: #e2705f; border-color: #e2705f; } .qs-pip.qs-now { border-color: var(--qs-gold); }
.qs-field { position: relative; border-radius: 12px; overflow: hidden; border: 1px solid var(--qs-line); background: #10233a; touch-action: manipulation; cursor: pointer; }
.qs-field canvas { display: block; width: 100%; height: 300px; }
.qs-verdict { position: absolute; left: 50%; top: 14px; transform: translateX(-50%); padding: 5px 16px; border-radius: 999px; font-weight: 800; font-size: 16px; background: rgba(15, 28, 44, 0.9); border: 1px solid var(--qs-line); white-space: nowrap; animation: qs-rise 0.2s ease-out; }
.qs-verdict.qs-yes { color: #1b1b1b; background: var(--qs-gold); border-color: transparent; }
.qs-meters { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; margin-top: 12px; }
.qs-meter { border: 1px solid var(--qs-line); border-radius: 11px; padding: 7px 10px 9px; background: rgba(255, 255, 255, 0.04); }
.qs-meter.qs-now { border-color: var(--qs-gold); background: rgba(255, 209, 0, 0.08); }
.qs-meter-top { display: flex; justify-content: space-between; gap: 6px; font-size: 11.5px; text-transform: uppercase; letter-spacing: 0.6px; color: var(--qs-dim); }
.qs-meter-top b { color: var(--qs-txt); text-transform: none; letter-spacing: 0; font-variant-numeric: tabular-nums; }
.qs-meter-track { position: relative; height: 12px; margin-top: 7px; border-radius: 6px; background: linear-gradient(90deg, rgba(255,255,255,0.1), rgba(255,255,255,0.22)); }
.qs-meter.qs-aim .qs-meter-track { background: linear-gradient(90deg, rgba(255,255,255,0.22), rgba(255,255,255,0.08) 50%, rgba(255,255,255,0.22)); }
.qs-meter.qs-aim .qs-meter-track::after { content: ''; position: absolute; left: 50%; top: -2px; bottom: -2px; width: 1px; background: rgba(255, 255, 255, 0.5); }
.qs-meter-mark { position: absolute; top: -3px; left: 0; width: 6px; height: 18px; margin-left: -3px; border-radius: 3px; background: var(--qs-txt); box-shadow: 0 0 0 2px rgba(15, 28, 44, 0.9); will-change: transform; }
.qs-meter.qs-now .qs-meter-mark { background: var(--qs-gold); }
.qs-meter input[type="range"] { width: 100%; margin: 6px 0 0; accent-color: var(--qs-gold); }
.qs-kick-go { width: 100%; margin-top: 12px; min-height: 52px; font-size: 18px; border-radius: 13px; }
.qs-kick-help { margin: 8px 0 0; font-size: 12px; color: var(--qs-dim); text-align: center; }

/* ---------- results card (non-modal) ---------- */
.qs-result-layer { position: absolute; left: 50%; top: max(204px, 26vh); transform: translateX(-50%); width: min(430px, calc(100vw - 24px)); pointer-events: none !important; z-index: 12; }
.qs-result { pointer-events: auto; background: var(--qs-solid); border: 1px solid rgba(255, 209, 0, 0.6); border-radius: 18px; padding: 18px 18px 14px; box-shadow: 0 16px 50px rgba(0, 0, 0, 0.5); animation: qs-rise 0.3s cubic-bezier(0.2, 0.9, 0.3, 1.2); text-align: center; position: relative; overflow: hidden; }
.qs-result::before { content: ''; position: absolute; inset: 0 0 auto 0; height: 78px; background: radial-gradient(ellipse at 50% -30%, rgba(255, 209, 0, 0.33), transparent 70%); pointer-events: none; }
.qs-result-kicker { font-size: 11.5px; text-transform: uppercase; letter-spacing: 1.4px; color: var(--qs-gold); font-weight: 800; }
.qs-result h3 { margin: 3px 0 0; font-size: 21px; line-height: 1.2; overflow-wrap: anywhere; }
.qs-stats { display: flex; justify-content: center; gap: 22px; margin: 12px 0 4px; }
.qs-stat b { display: block; font-size: 24px; line-height: 1.1; font-variant-numeric: tabular-nums; }
.qs-stat small { font-size: 11px; color: var(--qs-dim); text-transform: uppercase; letter-spacing: 0.7px; }
.qs-medal { display: inline-flex; align-items: center; gap: 7px; margin-top: 8px; padding: 3px 12px 3px 5px; border-radius: 999px; background: rgba(255, 255, 255, 0.08); font-weight: 700; font-size: 13px; }
.qs-medal i { width: 20px; height: 20px; border-radius: 50%; display: block; box-shadow: inset 0 -3px 0 rgba(0, 0, 0, 0.22), inset 0 2px 0 rgba(255, 255, 255, 0.5); }
.qs-result .qs-rewards { margin: 12px 0 0; gap: 6px; text-align: left; }
.qs-result .qs-reward { background: rgba(255, 255, 255, 0.06); border-radius: 10px; padding: 7px 9px; gap: 9px; }
.qs-result .qs-reward .qs-swatch { width: 24px; height: 24px; border-radius: 7px; }
.qs-new { font-size: 10px; font-weight: 800; letter-spacing: 0.5px; background: var(--qs-gold); color: #1b1b1b; border-radius: 5px; padding: 1px 5px; flex: none; }
.qs-result-foot { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; margin-top: 14px; }
.qs-result .qs-iconbtn { position: absolute; right: 8px; top: 8px; width: 30px; height: 30px; }

/* ---------- toasts with an action (undo) ---------- */
.qs-toasts { position: absolute; left: 50%; bottom: var(--qs-toast-bottom, 150px); transform: translateX(-50%); display: flex; flex-direction: column; gap: 6px; align-items: center; pointer-events: none !important; z-index: 14; width: max-content; max-width: calc(100vw - 24px); }
.qs-toast { pointer-events: auto; display: flex; align-items: center; gap: 10px; background: var(--qs-solid); border: 1px solid var(--qs-line); border-radius: 12px; padding: 7px 8px 7px 14px; font-size: 14px; box-shadow: 0 6px 22px rgba(0, 0, 0, 0.4); animation: qs-rise 0.2s ease-out; max-width: 100%; }
.qs-toast.qs-good { border-color: rgba(143, 227, 143, 0.55); } .qs-toast.qs-warn { border-color: rgba(255, 179, 122, 0.6); }
.qs-toast span { min-width: 0; overflow-wrap: anywhere; padding: 3px 6px 3px 0; }
.qs-root.qs-touch .qs-toasts { bottom: var(--qs-toast-bottom, 290px); }

/* ---------- phone ---------- */
@media (max-width: 700px) {
  .qs-layer { padding: 0; align-items: stretch; }
  .qs-panel, .qs-panel.qs-narrow, .qs-panel.qs-mid { width: 100%; border-radius: 0; border: none; max-height: none; height: 100%; background: #0f1c2c; }
  .qs-head { padding: 10px 10px 10px 14px; padding-top: max(10px, env(safe-area-inset-top)); flex-wrap: wrap; }
  .qs-head h2 { font-size: 18px; }
  .qs-head .qs-tabs { order: 3; width: 100%; }
  .qs-head .qs-tabs .qs-tab { flex: 1; }
  .qs-body { padding: 12px 12px 18px; }
  .qs-sub { padding: 8px 14px 0; }
  .qs-foot { padding: 10px 12px; padding-bottom: max(10px, env(safe-area-inset-bottom)); }
  .qs-grid { grid-template-columns: minmax(0, 1fr); gap: 10px; }
  .qs-wgrid { grid-template-columns: minmax(0, 1fr); }
  .qs-tracker { top: var(--qs-tracker-top, 258px); }
  .qs-photo-cols { grid-template-columns: minmax(0, 1fr); gap: 12px; }
  .qs-field canvas { height: 250px; }
  .qs-meters { gap: 6px; }
  .qs-meter { padding: 6px 7px 8px; }
  .qs-meter-top { flex-direction: column; gap: 0; }
  .qs-result-layer { top: 262px; }
  .qs-timer b { font-size: 26px; }
  .qs-btn { min-height: 40px; }
  .qs-btn.qs-small { min-height: 34px; }
}
@media (prefers-reduced-motion: reduce) {
  .qs-layer, .qs-panel, .qs-result, .qs-toast, .qs-verdict { animation: none; }
  .qs-bar i { transition: none; }
}
`;

/** Injects the stylesheet once per document. */
export function ensureQuestStyles(doc: Document = document): void {
  if (doc.getElementById(QUEST_STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = QUEST_STYLE_ID;
  style.textContent = QUEST_CSS;
  doc.head.append(style);
}
