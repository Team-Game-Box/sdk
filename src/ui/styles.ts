// The look of the kit. Everything is inside a Shadow DOM, so the game's CSS does not touch it
// and it does not touch the game. The game changes it with CSS variables on the host element
// (`tgb-ui { --tgb-accent: #c00 }`) or with `ui.style`; the variables fall back to the values
// below. Light and dark values are separate so that one variable can still set both.

export const BASE_CSS = `
:host { all: initial; }
*, *::before, *::after { box-sizing: border-box; }
.root {
  --_bg: var(--tgb-bg, #ffffff);
  --_fg: var(--tgb-fg, #1d1d20);
  --_muted: var(--tgb-muted, #62626b);
  --_line: var(--tgb-border, #dcdce2);
  --_soft: var(--tgb-soft, #f3f3f6);
  --_accent: var(--tgb-accent, #2f5bd8);
  --_on-accent: var(--tgb-on-accent, #ffffff);
  --_danger: var(--tgb-danger, #b3261e);
  --_radius: var(--tgb-radius, 14px);
  --_shadow: var(--tgb-shadow, 0 12px 40px rgba(0,0,0,.22));
  font: 15px/1.4 var(--tgb-font, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif);
  color: var(--_fg);
}
.root[data-theme="dark"] {
  --_bg: var(--tgb-bg, #1f1f24);
  --_fg: var(--tgb-fg, #f1f1f4);
  --_muted: var(--tgb-muted, #a6a6b0);
  --_line: var(--tgb-border, #3a3a42);
  --_soft: var(--tgb-soft, #2a2a31);
  --_accent: var(--tgb-accent, #7c9bff);
  --_on-accent: var(--tgb-on-accent, #10131f);
  --_danger: var(--tgb-danger, #ff8a80);
  --_shadow: var(--tgb-shadow, 0 12px 40px rgba(0,0,0,.6));
}
button { font: inherit; color: inherit; cursor: pointer; }
button:disabled, input:disabled { cursor: default; opacity: .6; }
:focus-visible { outline: 3px solid var(--_accent); outline-offset: 2px; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }

.btn {
  display: flex; align-items: center; justify-content: center; gap: 8px;
  width: 100%; min-height: 48px; padding: 10px 16px;
  border: 1px solid var(--_line); border-radius: calc(var(--_radius) - 2px);
  background: var(--_soft); font-weight: 600; text-align: center;
}
.btn.primary { background: var(--_accent); border-color: var(--_accent); color: var(--_on-accent); }
.btn.quiet { background: transparent; border-color: transparent; color: var(--_accent); font-weight: 500; min-height: 44px; }
.field { display: block; margin: 0 0 10px; }
.field > span { display: block; margin-bottom: 4px; font-size: 13px; color: var(--_muted); }
.field input {
  width: 100%; min-height: 48px; padding: 10px 12px; font: inherit; color: inherit;
  background: var(--_bg); border: 1px solid var(--_line); border-radius: calc(var(--_radius) - 2px);
}
.field input.code { font-size: 24px; letter-spacing: .3em; text-align: center; font-variant-numeric: tabular-nums; }
`;

export const SIGNIN_CSS = `
.layer { position: fixed; inset: 0; z-index: var(--tgb-z, 2147482000); display: flex; justify-content: center; align-items: center; background: rgba(8,8,12,.5); padding: 16px; }
.layer.sheet { align-items: flex-end; padding: 0; }
.layer.inline { position: static; inset: auto; z-index: auto; background: none; padding: 0; display: block; }
.panel {
  width: 100%; max-width: 420px; max-height: 100%; overflow: auto; position: relative;
  background: var(--_bg); color: var(--_fg); border-radius: var(--_radius); box-shadow: var(--_shadow);
  padding: 22px 20px 20px;
}
.layer.sheet .panel { max-width: none; border-radius: var(--_radius) var(--_radius) 0 0; padding-bottom: calc(20px + env(safe-area-inset-bottom, 0px)); }
.layer.inline .panel { box-shadow: none; border: 1px solid var(--_line); margin: 0 auto; }
.close {
  position: absolute; top: 8px; right: 8px; width: 44px; height: 44px; border: 0; border-radius: 50%;
  background: transparent; color: var(--_muted); font-size: 22px; line-height: 1;
}
.panel h2 { margin: 0 44px 6px 0; font-size: 20px; line-height: 1.25; }
.lead { margin: 0 0 16px; color: var(--_muted); }
.who { display: flex; align-items: center; gap: 12px; padding: 10px 12px; margin-bottom: 14px; background: var(--_soft); border-radius: calc(var(--_radius) - 2px); }
.avatar { flex: none; width: 40px; height: 40px; border-radius: 50%; background: var(--_accent); color: var(--_on-accent); display: flex; align-items: center; justify-content: center; font-weight: 700; }
.who small { display: block; font-size: 12px; color: var(--_muted); }
.who b { display: block; overflow-wrap: anywhere; }
.or { display: flex; align-items: center; gap: 12px; margin: 14px 0; color: var(--_muted); font-size: 13px; }
.or::before, .or::after { content: ""; flex: 1; height: 1px; background: var(--_line); }
.note { margin: 10px 0 0; padding: 10px 12px; border-radius: calc(var(--_radius) - 2px); background: var(--_soft); font-size: 14px; }
.note.error { color: var(--_danger); }
.fine { margin: 14px 0 0; font-size: 12.5px; color: var(--_muted); }
.stack > * + * { margin-top: 8px; }
@media (prefers-reduced-motion: no-preference) {
  .layer.sheet .panel { animation: tgb-rise .18s ease-out; }
  .layer.dialog .panel { animation: tgb-pop .16s ease-out; }
}
@keyframes tgb-rise { from { transform: translateY(24px); opacity: .4; } }
@keyframes tgb-pop { from { transform: scale(.97); opacity: .4; } }
`;

export const REVIEW_CSS = `
.card-wrap { position: fixed; left: 0; right: 0; bottom: 0; z-index: var(--tgb-z, 2147481000); display: flex; justify-content: center; padding: 12px; pointer-events: none; }
.card-wrap.inline { position: static; padding: 0; display: block; pointer-events: auto; }
.card {
  pointer-events: auto; width: 100%; max-width: 440px; position: relative;
  background: var(--_bg); color: var(--_fg); border: 1px solid var(--_line); border-radius: var(--_radius);
  box-shadow: var(--_shadow); padding: 16px 16px 14px;
}
.card-wrap.inline .card { box-shadow: none; max-width: none; }
.card .tag { font-size: 12px; color: var(--_muted); margin: 0 0 4px; }
.card h2 { margin: 0 0 4px; font-size: 18px; line-height: 1.25; }
.card .lead { margin: 0 0 12px; font-size: 14px; }
.card .row { display: flex; gap: 8px; }
.card .row .btn { width: auto; flex: 1; }
.card .row .btn.quiet { flex: 0 0 auto; padding-left: 12px; padding-right: 12px; }
@media (prefers-reduced-motion: no-preference) { .card { animation: tgb-rise .18s ease-out; } }
`;

export const PROFILE_CSS = `
.badge-wrap { position: fixed; top: 8px; right: 8px; z-index: var(--tgb-z, 2147480000); display: flex; flex-direction: column; align-items: flex-end; gap: 6px; }
.badge-wrap.inline { position: static; align-items: flex-start; }
.badge {
  display: inline-flex; align-items: center; gap: 8px; min-height: 40px; max-width: min(260px, 70vw);
  padding: 4px 10px 4px 5px; border: 1px solid var(--_line); border-radius: 999px;
  background: var(--_bg); color: var(--_fg); box-shadow: 0 1px 4px rgba(0,0,0,.12); font-size: 14px;
}
.badge .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
.badge .check { color: var(--_accent); font-weight: 700; }
.badge .caret { font-size: 10px; color: var(--_muted); }
.avatar.small { width: 30px; height: 30px; font-size: 12px; overflow: hidden; }
.avatar img { width: 100%; height: 100%; object-fit: cover; display: block; }
.menu {
  width: min(320px, calc(100vw - 16px)); padding: 14px; background: var(--_bg); color: var(--_fg);
  border: 1px solid var(--_line); border-radius: var(--_radius); box-shadow: var(--_shadow);
}
.menu .who { margin-bottom: 10px; }
.menu .who { flex-wrap: wrap; }
.menu .who > div { flex: 1 1 130px; min-width: 0; }
.menu .who .link { flex: none; width: auto; min-height: 40px; padding: 4px 8px; }
.menu .stack { margin-top: 6px; }
.menu .lead { font-size: 13px; margin: 8px 0 0; }
.menu .have { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 2px 4px; margin-top: 4px; font-size: 13px; color: var(--_muted); }
.menu .have .btn { width: auto; min-height: 40px; padding: 4px 6px; }
.menu form .row { display: flex; gap: 8px; }
.menu form .row .btn { flex: 1; }
`;
