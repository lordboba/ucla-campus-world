// CSS of the facts UI, injected once as a <style> element (keeps the module self-contained: no edits to
// client/src/ui/styles.css). Uses the game's custom properties (--blue, --gold, --ink, --panel, --txt) with
// fallbacks so it also works on a bare page. All classes are prefixed "fx-".

export const FACTS_STYLE_ID = 'fx-facts-styles';

export const FACTS_CSS = `
.fx-root { --fx-blue: var(--blue, #2774ae); --fx-gold: var(--gold, #ffd100); --fx-ink: var(--ink, #0f1c2c);
  --fx-panel: var(--panel, rgba(15, 28, 44, 0.78)); --fx-txt: var(--txt, #f3f6fa);
  font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; color: var(--fx-txt); }
.fx-root *, .fx-root *::before, .fx-root *::after { box-sizing: border-box; }
.fx-hidden { display: none !important; }

/* ---------- fact card ---------- */
.fx-card-layer { position: absolute; right: 12px; top: 212px; width: min(350px, calc(100vw - 24px)); pointer-events: none !important; z-index: 3; } /* above the HUD, below the full map (4), the menu (5) and modals */
.fx-card { pointer-events: none; position: relative; overflow: hidden; background: rgba(15, 28, 44, 0.93);
  border: 1px solid rgba(255, 209, 0, 0.55); border-radius: 14px; padding: 12px 14px 15px; box-shadow: 0 8px 28px rgba(0, 0, 0, 0.4);
  user-select: text; -webkit-user-select: text; animation: fx-card-in 0.28s cubic-bezier(0.2, 0.9, 0.3, 1.2); }
/* the card never takes a look drag or a click meant for the game: only its buttons / links (and the phone's "Read") do */
.fx-card a, .fx-card button, .fx-card .fx-card-tap { pointer-events: auto; }
.fx-card-layer.fx-wait { display: none; }
.fx-card.fx-legend-card { border-color: rgba(176, 148, 255, 0.75); }
.fx-card.fx-out { animation: fx-card-out 0.18s ease-in forwards; }
@keyframes fx-card-in { from { opacity: 0; transform: translateY(10px) scale(0.97); } to { opacity: 1; transform: none; } }
@keyframes fx-card-out { to { opacity: 0; transform: translateY(-6px); } }
.fx-card-head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding-right: 26px; min-height: 22px; }
.fx-chip { display: inline-block; border-radius: 999px; padding: 2px 9px; font-size: 11px; font-weight: 700; letter-spacing: 0.4px; text-transform: uppercase; white-space: nowrap; }
.fx-legend { display: inline-flex; align-items: center; gap: 4px; border-radius: 999px; padding: 2px 9px 2px 7px; font-size: 11px; font-weight: 700;
  letter-spacing: 0.3px; background: #3a2a66; color: #e6dcff; border: 1px dashed #b094ff; white-space: nowrap; }
.fx-legend::before { content: ''; width: 9px; height: 9px; border-radius: 50%; background: radial-gradient(circle at 35% 35%, #fff, #b094ff 60%, #6a4bb3); }
.fx-card-more { margin-left: auto; font-size: 11px; opacity: 0.75; white-space: nowrap; }
.fx-card-x { position: absolute; right: 6px; top: 6px; width: 28px; height: 28px; border-radius: 50%; border: none; background: rgba(255, 255, 255, 0.08);
  color: var(--fx-txt); font-size: 17px; line-height: 1; cursor: pointer; }
.fx-card-x:hover { background: rgba(255, 255, 255, 0.2); }
.fx-card-place { margin-top: 8px; font-size: 12px; opacity: 0.78; }
.fx-card-title { margin: 2px 0 5px; font-size: 18px; line-height: 1.22; font-weight: 800; color: var(--fx-gold); overflow-wrap: anywhere; }
.fx-legend-card .fx-card-title { color: #d9ccff; }
.fx-card-text { margin: 0; font-size: 14px; line-height: 1.45; overflow-wrap: anywhere; }
.fx-card-tap { display: none; font-size: 12px; opacity: 0.75; }
.fx-card-foot { margin-top: 9px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 12px; font-size: 12px; }
.fx-src { color: #9fd0f5; text-decoration: underline; text-underline-offset: 2px; padding: 4px 0; display: inline-block; overflow-wrap: anywhere; }
.fx-src:hover { color: #fff; }
.fx-added { color: #9be7a5; font-weight: 600; white-space: nowrap; }
.fx-added::before { content: '\\2713\\00a0'; }
.fx-card-timer { position: absolute; left: 0; right: 0; bottom: 0; height: 3px; background: rgba(255, 255, 255, 0.1); }
.fx-card-timer i { display: block; height: 100%; width: 100%; background: var(--fx-gold); transform-origin: left center; transform: scaleX(1); }
.fx-legend-card .fx-card-timer i { background: #b094ff; }
@media (max-width: 700px) {
  /* phones: below the HUD rows / guide bar; a card starts as a two-line banner and opens when tapped
     (or at once when the player pressed Use on a plaque), so it never hides the avatar unasked */
  .fx-card-layer { left: 12px; right: 12px; top: max(calc(var(--gp-top, 192px) + var(--gp-h, 0px) + 40px), calc(var(--qs-tracker-bottom, 0px) + 8px)); width: auto; }
  .fx-card { padding: 8px 10px 10px; border-radius: 12px; }
  .fx-card-title { font-size: 14px; margin: 1px 0 4px; }
  .fx-card-text { font-size: 12.5px; line-height: 1.4; }
  .fx-card-place { font-size: 11px; }
  .fx-card-foot { font-size: 11px; margin-top: 6px; }
  .fx-chip, .fx-legend { font-size: 10px; padding: 1px 7px; }
  /* collapsed: one row (title, Read) under the HUD, about 50 px tall instead of a third of the screen */
  .fx-card:not(.fx-open) { cursor: pointer; display: flex; align-items: center; gap: 8px; padding: 4px 38px 6px 10px; }
  .fx-card:not(.fx-open) .fx-card-head { display: none; } /* the title needs the width; the category shows when opened */
  .fx-card:not(.fx-open) .fx-card-place, .fx-card:not(.fx-open) .fx-card-text, .fx-card:not(.fx-open) .fx-card-foot { display: none; }
  .fx-card:not(.fx-open) .fx-card-title { flex: 1 1 auto; min-width: 0; margin: 0; font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .fx-card:not(.fx-open) .fx-card-tap { display: inline-flex; align-items: center; flex: none; padding: 0 12px; min-height: 34px; font-size: 12px; border-radius: 999px; background: rgba(255, 255, 255, 0.12); border: 1px solid rgba(255, 255, 255, 0.25); font-weight: 700; opacity: 1; cursor: pointer; }
  .fx-card:not(.fx-open) .fx-card-x { top: 50%; margin-top: -14px; }
  .fx-card-place { margin-top: 4px; }
  .fx-hud-btn b { display: none; }
}
/* A card the player asked for (E on a plaque) shows even while a toast is up, and on a phone-width screen the two
   land on the same rows: the toast waits behind the card (it keeps its own timer). */
@media (max-width: 700px) { #ui:has(.fx-card-layer:not(.fx-wait) .fx-card) ui-toast-region.toasts { visibility: hidden; } }
/* Short, wide touch screens have a joystick on the left and action buttons on the right.
   Keep the card between them and let longer facts scroll to their source link. */
@media (min-width: 701px) and (max-height: 460px) and (orientation: landscape) {
  .touch-ui .fx-card-layer { left: 158px; right: auto; top: auto; bottom: 8px; width: min(350px, calc(100vw - 494px)); }
  .touch-ui .fx-card { max-height: min(184px, 45vh); overflow-y: auto; }
}

/* ---------- HUD button ---------- */
.fx-hud-btn { background: var(--fx-panel); color: var(--fx-txt); border: 1px solid rgba(255, 255, 255, 0.18); border-radius: 8px; padding: 4px 9px; font-size: 12px; cursor: pointer; font-family: inherit; }
.fx-hud-btn:hover { background: rgba(39, 116, 174, 0.9); }
.fx-hud-btn b { color: var(--fx-gold); margin-left: 5px; font-variant-numeric: tabular-nums; }

/* ---------- almanac panel ---------- */
.fx-alm { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: rgba(10, 18, 30, 0.66); padding: 3vh 3vw; z-index: 20; }
.fx-alm-card { width: min(920px, 100%); height: min(700px, 100%); display: flex; flex-direction: column; background: rgba(15, 28, 44, 0.97);
  border: 1px solid rgba(255, 255, 255, 0.14); border-radius: 18px; box-shadow: 0 16px 50px rgba(0, 0, 0, 0.5); overflow: hidden; }
.fx-alm-head { display: flex; align-items: center; gap: 14px; padding: 14px 16px 10px 18px; }
.fx-alm-title { font-size: 24px; font-weight: 800; letter-spacing: 0.2px; margin: 0; white-space: nowrap; }
.fx-alm-title span { color: var(--fx-gold); }
.fx-alm-sub { font-size: 12px; opacity: 0.7; margin-top: 1px; }
.fx-alm-overall { margin-left: auto; display: flex; align-items: center; gap: 10px; min-width: 0; }
.fx-alm-pct { font-size: 26px; font-weight: 800; color: var(--fx-gold); font-variant-numeric: tabular-nums; line-height: 1; }
.fx-alm-pct small { font-size: 13px; font-weight: 700; }
.fx-alm-overall-txt { font-size: 12px; opacity: 0.8; line-height: 1.3; }
.fx-alm-overall-bar { width: 150px; }
.fx-bar { height: 8px; border-radius: 999px; background: rgba(255, 255, 255, 0.12); overflow: hidden; }
.fx-bar i { display: block; height: 100%; border-radius: 999px; background: linear-gradient(90deg, var(--fx-blue), var(--fx-gold)); min-width: 0; transition: width 0.3s; }
.fx-alm-close { width: 34px; height: 34px; flex: none; border-radius: 50%; border: 1px solid rgba(255, 255, 255, 0.25); background: rgba(255, 255, 255, 0.08); color: var(--fx-txt); font-size: 18px; cursor: pointer; }
.fx-alm-close:hover { background: rgba(255, 255, 255, 0.2); }
.fx-tabs { display: flex; gap: 4px; padding: 0 14px; border-bottom: 1px solid rgba(255, 255, 255, 0.12); }
.fx-tab { background: none; border: none; color: var(--fx-txt); opacity: 0.7; padding: 9px 14px 10px; font-size: 14px; font-weight: 700; border-bottom: 3px solid transparent; cursor: pointer; font-family: inherit; white-space: nowrap; }
.fx-tab small { font-weight: 600; opacity: 0.8; margin-left: 6px; font-variant-numeric: tabular-nums; }
.fx-tab:hover { opacity: 1; }
.fx-tab.fx-sel { opacity: 1; border-bottom-color: var(--fx-gold); }
.fx-tools { display: flex; gap: 8px; padding: 10px 16px 8px; align-items: center; }
.fx-search { flex: 1; min-width: 0; background: rgba(255, 255, 255, 0.08); border: 1px solid rgba(255, 255, 255, 0.25); border-radius: 9px; color: var(--fx-txt);
  font: inherit; font-size: 14px; padding: 7px 11px; outline: none; user-select: text; -webkit-user-select: text; }
.fx-search:focus { border-color: var(--fx-gold); }
.fx-search::placeholder { color: rgba(243, 246, 250, 0.5); }
.fx-seg { display: flex; border: 1px solid rgba(255, 255, 255, 0.25); border-radius: 9px; overflow: hidden; flex: none; }
.fx-seg button { background: none; border: none; color: var(--fx-txt); padding: 7px 10px; font-size: 12px; cursor: pointer; font-family: inherit; opacity: 0.75; }
.fx-seg button.fx-sel { background: var(--fx-blue); opacity: 1; }
.fx-body { flex: 1; min-height: 0; overflow-y: auto; padding: 4px 16px 14px; -webkit-overflow-scrolling: touch; }
.fx-empty { text-align: center; opacity: 0.7; padding: 36px 10px; font-size: 14px; }
.fx-foot { padding: 8px 16px 10px; border-top: 1px solid rgba(255, 255, 255, 0.12); display: flex; gap: 10px; align-items: center; font-size: 11px; }
.fx-credits { opacity: 0.68; flex: 1; line-height: 1.35; }
.fx-foot button { background: rgba(255, 255, 255, 0.1); border: 1px solid rgba(255, 255, 255, 0.25); color: var(--fx-txt); border-radius: 8px; padding: 5px 10px; font-size: 12px; cursor: pointer; font-family: inherit; flex: none; }
.fx-foot button:hover { background: rgba(255, 255, 255, 0.2); }

/* facts tab */
.fx-group { margin-top: 12px; }
.fx-group-head { display: flex; align-items: baseline; gap: 8px; padding: 0 2px 5px; }
.fx-group-title { font-size: 15px; font-weight: 800; }
.fx-group-sub { font-size: 12px; opacity: 0.65; flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fx-group-count { font-size: 12px; font-weight: 700; color: var(--fx-gold); font-variant-numeric: tabular-nums; white-space: nowrap; }
.fx-group-count.fx-done { color: #9be7a5; }
.fx-fact { background: rgba(255, 255, 255, 0.06); border: 1px solid rgba(255, 255, 255, 0.08); border-radius: 11px; padding: 9px 12px 10px; margin-bottom: 6px; user-select: text; -webkit-user-select: text; }
.fx-fact-top { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin-bottom: 3px; }
.fx-fact-title { font-size: 14.5px; font-weight: 700; margin: 0 6px 0 0; }
.fx-fact-text { font-size: 13.5px; line-height: 1.45; margin: 0; opacity: 0.94; overflow-wrap: anywhere; }
.fx-fact-meta { margin-top: 5px; font-size: 11.5px; display: flex; gap: 4px 12px; flex-wrap: wrap; opacity: 0.85; align-items: center; }
.fx-fact.fx-unknown { background: repeating-linear-gradient(135deg, rgba(255, 255, 255, 0.035) 0 10px, rgba(255, 255, 255, 0.06) 10px 20px); border-style: dashed; border-color: rgba(255, 255, 255, 0.18); display: flex; align-items: center; gap: 10px; }
.fx-unknown .fx-q { font-size: 17px; font-weight: 800; letter-spacing: 2px; color: var(--fx-gold); opacity: 0.9; }
.fx-unknown .fx-teaser { font-size: 12.5px; opacity: 0.72; font-style: italic; }

/* stamps tab */
.fx-stamps { display: grid; grid-template-columns: 250px 1fr; gap: 16px; padding-top: 10px; }
.fx-cats { display: flex; flex-direction: column; gap: 4px; }
.fx-cat { text-align: left; background: rgba(255, 255, 255, 0.05); border: 1px solid transparent; border-radius: 10px; color: var(--fx-txt); padding: 7px 10px 8px; cursor: pointer; font-family: inherit; }
.fx-cat:hover { background: rgba(255, 255, 255, 0.1); }
.fx-cat.fx-sel { border-color: var(--fx-gold); background: rgba(39, 116, 174, 0.35); }
.fx-cat-row { display: flex; justify-content: space-between; gap: 8px; font-size: 13px; font-weight: 700; margin-bottom: 5px; }
.fx-cat-row span:last-child { font-variant-numeric: tabular-nums; font-weight: 600; opacity: 0.85; white-space: nowrap; }
.fx-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(92px, 1fr)); gap: 10px 8px; align-content: start; }
.fx-tile { display: flex; flex-direction: column; align-items: center; gap: 4px; text-align: center; min-width: 0; }
.fx-tile canvas, .fx-tile .fx-lock { width: 76px; height: 76px; display: block; }
.fx-tile canvas { filter: drop-shadow(0 2px 3px rgba(0, 0, 0, 0.35)); }
.fx-lock { border-radius: 50%; border: 2px dashed rgba(255, 255, 255, 0.28); display: flex !important; align-items: center; justify-content: center; font-size: 26px; font-weight: 800; color: rgba(255, 255, 255, 0.3); }
.fx-tile-name { font-size: 11px; line-height: 1.25; max-width: 100%; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow-wrap: anywhere; }
.fx-tile.fx-locked .fx-tile-name { opacity: 0.55; }
.fx-grid-head { grid-column: 1 / -1; font-size: 12px; opacity: 0.7; }
.fx-more { grid-column: 1 / -1; justify-self: center; background: rgba(255, 255, 255, 0.1); border: 1px solid rgba(255, 255, 255, 0.25); color: var(--fx-txt); border-radius: 8px; padding: 7px 16px; font-size: 13px; cursor: pointer; font-family: inherit; margin-top: 4px; }

/* landmarks tab */
.fx-lms { display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 8px; padding-top: 10px; }
.fx-lm { display: flex; gap: 11px; align-items: center; background: rgba(255, 255, 255, 0.06); border: 1px solid rgba(255, 255, 255, 0.08); border-radius: 12px; padding: 9px 11px; min-width: 0; }
.fx-lm canvas, .fx-lm .fx-lock { width: 62px; height: 62px; flex: none; }
.fx-lm .fx-lock { font-size: 22px; }
.fx-lm-txt { min-width: 0; }
.fx-lm-name { font-size: 14.5px; font-weight: 800; overflow-wrap: anywhere; }
.fx-lm-blurb { font-size: 12px; opacity: 0.75; margin-top: 1px; }
.fx-lm-meta { font-size: 11.5px; margin-top: 4px; display: flex; gap: 4px 10px; flex-wrap: wrap; }
.fx-yes { color: #9be7a5; font-weight: 700; }
.fx-no { opacity: 0.6; }

/* backup box */
.fx-backup { position: absolute; inset: 0; background: rgba(10, 18, 30, 0.8); display: flex; align-items: center; justify-content: center; padding: 16px; z-index: 2; }
.fx-backup-card { width: min(460px, 100%); background: #14263b; border: 1px solid rgba(255, 255, 255, 0.2); border-radius: 14px; padding: 14px; }
.fx-backup-card h3 { margin: 0 0 6px; font-size: 16px; }
.fx-backup-card p { margin: 0 0 8px; font-size: 12.5px; opacity: 0.8; line-height: 1.4; }
.fx-backup-card textarea { width: 100%; height: 120px; background: rgba(0, 0, 0, 0.3); color: var(--fx-txt); border: 1px solid rgba(255, 255, 255, 0.25); border-radius: 8px; font: 11px/1.4 ui-monospace, Menlo, Consolas, monospace; padding: 8px; resize: none; user-select: text; -webkit-user-select: text; }
.fx-backup-row { display: flex; gap: 8px; justify-content: flex-end; margin-top: 8px; align-items: center; }
.fx-backup-row span { flex: 1; font-size: 12px; opacity: 0.85; }
.fx-backup-row button { background: rgba(255, 255, 255, 0.1); border: 1px solid rgba(255, 255, 255, 0.25); color: var(--fx-txt); border-radius: 8px; padding: 6px 12px; font-size: 13px; cursor: pointer; font-family: inherit; }
.fx-backup-row button.fx-primary { background: var(--fx-gold); color: #1b1b1b; border-color: transparent; font-weight: 700; }

@media (max-width: 700px) {
  .fx-alm { padding: 0; }
  .fx-alm-card { width: 100%; height: 100%; border-radius: 0; border: none; }
  .fx-alm-head { padding: 12px 12px 8px 14px; gap: 10px; }
  .fx-alm-title { font-size: 20px; }
  .fx-alm-overall-bar, .fx-alm-overall-txt { display: none; }
  .fx-tabs { padding: 0 6px; }
  .fx-tab { padding: 7px 4px 7px; font-size: 13.5px; flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: center; gap: 1px; }
  .fx-tab small { margin-left: 0; font-size: 11px; }
  .fx-tools { padding: 9px 12px 6px; }
  .fx-body { padding: 2px 12px 12px; }
  .fx-stamps { grid-template-columns: 1fr; gap: 10px; }
  .fx-cats { flex-direction: row; overflow-x: auto; gap: 6px; padding-bottom: 4px; scrollbar-width: none; }
  .fx-cats::-webkit-scrollbar { display: none; }
  .fx-cat { flex: none; width: 150px; }
  .fx-grid { grid-template-columns: repeat(auto-fill, minmax(80px, 1fr)); }
  .fx-tile canvas, .fx-tile .fx-lock { width: 68px; height: 68px; }
  .fx-lms { grid-template-columns: 1fr; }
  .fx-foot { padding: 7px 12px 9px; flex-wrap: wrap; }
  .fx-credits { flex-basis: 100%; }
}

/* ---------- info plaque (DOM version) ---------- */
.fx-plaque { width: min(340px, 92vw); background: linear-gradient(135deg, #6b4a26, #4d3418 55%, #5d4020); color: #f6e6bd; border: 3px solid #c9a25a; outline: 1px solid rgba(0, 0, 0, 0.35); outline-offset: -7px;
  border-radius: 6px; padding: 18px 20px 14px; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45); user-select: text; -webkit-user-select: text; }
.fx-plaque h3 { margin: 0; font-size: 21px; font-weight: 800; color: #f1d9a0; text-shadow: 0 1px 0 rgba(0, 0, 0, 0.5); overflow-wrap: anywhere; }
.fx-plaque-sub { font-size: 11.5px; letter-spacing: 1.2px; text-transform: uppercase; color: #d2b47a; margin-top: 2px; padding-bottom: 8px; border-bottom: 1px solid rgba(217, 182, 115, 0.55); }
.fx-plaque dl { margin: 9px 0 0; display: grid; grid-template-columns: auto 1fr; gap: 4px 14px; font-size: 13.5px; }
.fx-plaque dt { color: #c4a468; }
.fx-plaque dd { margin: 0; font-weight: 700; overflow-wrap: anywhere; }
.fx-plaque-note { font-size: 11px; opacity: 0.7; margin-top: 8px; font-style: italic; }
.fx-plaque-src { display: inline-block; margin-top: 8px; font-size: 12px; color: #f1d9a0; opacity: 0.85; padding: 3px 0; }

/* ---------- info plaque pop-up (lobby plaques) ---------- */
.fx-plaque-pop { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); z-index: 6; display: flex; flex-direction: column; gap: 8px; align-items: stretch; pointer-events: auto; }
.fx-plaque-pop-note { font-size: 11.5px; line-height: 1.35; background: rgba(15, 28, 44, 0.9); border-radius: 8px; padding: 6px 10px; max-width: min(340px, 92vw); }
.fx-plaque-actions { display: flex; gap: 8px; justify-content: flex-end; }
.fx-plaque-actions button { background: rgba(15, 28, 44, 0.92); border: 1px solid rgba(255, 255, 255, 0.3); color: var(--fx-txt); border-radius: 9px; padding: 8px 14px; font-size: 13px; cursor: pointer; font-family: inherit; }
.fx-plaque-actions button.fx-primary { background: var(--fx-gold); color: #1b1b1b; border-color: transparent; font-weight: 700; }
@media (max-width: 700px) { .fx-plaque-pop { top: 44%; } }
`;

/** Adds the stylesheet to the document once. */
export function injectFactsStyles(doc: Document = document): void {
  if (doc.getElementById(FACTS_STYLE_ID)) return;
  const el = doc.createElement('style');
  el.id = FACTS_STYLE_ID;
  el.textContent = FACTS_CSS;
  doc.head.appendChild(el);
}
