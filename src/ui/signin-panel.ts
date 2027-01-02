// The sign-in panel: a dialog (or a sheet from the bottom, on a phone) over the game.
// Fingerprint / Face ID in one button, email with a code below it. It draws `SignInFlow`.

import { fill } from "./strings.ts";
import { h, initials, trapFocus } from "./dom.ts";
import { createHost, panelShape, type Look, type UiHost } from "./host.ts";
import { SIGNIN_CSS } from "./styles.ts";
import type { SignInFlow } from "./signin-flow.ts";

export interface PanelHandle {
  /** Remove the panel and give the focus back. */
  close(): void;
}

let counter = 0;

/** Draw the panel for a flow. The caller closes it (`close()`) when the sign-in ends. */
export function openSignInPanel(flow: SignInFlow, look: Look): PanelHandle {
  const host = createHost(look, SIGNIN_CSS);
  const before = document.activeElement as HTMLElement | null;
  const shape = panelShape(look);
  const titleId = `tgb-title-${++counter}`;
  const layer = h("div", { class: `layer ${shape}` });
  const panel = h("div", { class: "panel", role: "dialog", "aria-modal": shape === "inline" ? false : "true", "aria-labelledby": titleId });
  layer.append(panel);
  host.root.append(layer);

  let focusKey = "";
  const render = () => {
    // Keep the typed text and the focus when the state changes under the fields.
    const typed = new Map<string, string>();
    panel.querySelectorAll<HTMLInputElement>("input").forEach((input) => typed.set(input.name, input.value));
    const had = host.shadow.activeElement instanceof HTMLElement ? host.shadow.activeElement.getAttribute("data-key") : null;
    panel.replaceChildren(...view(flow, look, titleId, typed, () => flow.cancel()));
    const target = (had && panel.querySelector<HTMLElement>(`[data-key="${had}"]`)) || panel.querySelector<HTMLElement>("[data-first]");
    const key = target?.getAttribute("data-key") ?? "";
    if (target && (had || key !== focusKey)) target.focus();
    focusKey = key;
  };
  let tick: ReturnType<typeof setTimeout> | null = null;
  const draw = () => {
    render();
    // The "send again in 0:42" counts down.
    if (tick) clearTimeout(tick);
    tick = flow.state.step === "code" && flow.state.resendAt > Date.now() ? setTimeout(draw, 1000) : null;
  };
  const off = flow.on("change", draw);
  draw();

  const stopTrap = trapFocus(panel, host.shadow);
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      flow.cancel();
    }
  };
  layer.addEventListener("keydown", onKey);
  layer.addEventListener("click", (event) => {
    if (event.target === layer && shape !== "inline") flow.cancel();
  });
  void flow.start();

  return {
    close() {
      off();
      if (tick) clearTimeout(tick);
      stopTrap();
      flow.dispose();
      host.destroy();
      if (before && document.contains(before)) before.focus();
    },
  };
}

function view(flow: SignInFlow, look: Look, titleId: string, typed: Map<string, string>, cancel: () => void): Node[] {
  const { state, request } = flow;
  const t = look.strings;
  const busy = state.busy !== null;
  const name = request.name;
  const reason = request.reason;
  const title = state.step === "code" ? t.codeTitle : reason === "review" ? t.signInTitleReview : reason === "save" ? t.signInTitleSave : t.signInTitle;
  const mail = state.email;
  const lead = reason === "review" ? t.signInLeadReview : reason === "save" ? (mail ? t.signInLeadSaveEmail : t.signInLeadSave) : mail ? t.signInLeadEmail : t.signInLead;

  const out: Node[] = [
    h("button", { class: "close", type: "button", "aria-label": t.close, "data-key": "close", on: { click: cancel } }, "×"),
    h("h2", { id: titleId, text: title }),
  ];

  // The live region that screen readers hear: notes and the busy state.
  const note = state.note ? h("p", { class: `note ${state.note.kind}`, role: state.note.kind === "error" ? "alert" : "status", text: t[state.note.key] }) : null;
  const status = h("div", { class: "sr", role: "status", "aria-live": "polite", text: busy ? t.working : "" });

  if (state.step === "code") {
    out.push(h("p", { class: "lead", text: fill(t.codeSent, { email: mask(state.address) }) }));
    const input = h("input", { class: "code", name: "code", type: "text", inputmode: "numeric", autocomplete: "one-time-code", maxlength: "12", "aria-label": t.codeLabel, "data-key": "code", "data-first": true, value: typed.get("code") ?? "", disabled: busy });
    const form = h("form", { on: { submit: (event: Event) => { event.preventDefault(); void flow.verifyCode(input.value); } } },
      h("label", { class: "field" }, h("span", { class: "sr", text: t.codeLabel }), input),
      h("button", { class: "btn primary", type: "submit", disabled: busy, "data-key": "verify", text: busy ? t.working : t.codeSubmit }),
    );
    out.push(form);
    if (note) out.push(note);
    const wait = Math.max(0, Math.ceil((state.resendAt - Date.now()) / 1000));
    out.push(
      h("div", { class: "stack" },
        h("button", { class: "btn quiet", type: "button", disabled: busy || wait > 0, "data-key": "resend", on: { click: () => void flow.resend() }, text: wait > 0 ? fill(t.codeResendIn, { time: `0:${String(wait).padStart(2, "0")}` }) : t.codeResend }),
        h("button", { class: "btn quiet", type: "button", "data-key": "other", on: { click: () => flow.back() }, text: t.codeOtherEmail }),
      ),
      status,
    );
    return out;
  }

  out.push(h("p", { class: "lead", text: lead }));
  if (name) {
    out.push(h("div", { class: "who" }, h("span", { class: "avatar", "aria-hidden": "true", text: initials(name) }), h("div", null, h("small", { text: t.yourNameInGame }), h("b", { text: name }))));
  }

  const buttons: Node[] = [];
  let first = true;
  const firstAttr = () => (first ? ((first = false), true) : false);
  if (state.account) {
    buttons.push(h("button", { class: "btn primary", type: "button", disabled: busy, "data-key": "continue", "data-first": firstAttr(), on: { click: () => void flow.continueAs() }, text: fill(t.continueAs, { name: state.account.name }) }));
  }
  if (state.passkey) {
    buttons.push(h("button", { class: `btn${state.account ? "" : " primary"}`, type: "button", disabled: busy, "data-key": "passkey", "data-first": firstAttr(), on: { click: () => void flow.passkeyLogin() }, text: busy && state.busy === "passkey" ? t.working : t.continuePasskey }));
    if (state.offerRegister || state.busy === "register") {
      buttons.push(h("button", { class: "btn quiet", type: "button", disabled: busy, "data-key": "register", on: { click: () => void flow.passkeyRegister() }, text: t.createPasskey }));
    }
  }
  out.push(h("div", { class: "stack" }, ...buttons));

  if (state.email) {
    const input = h("input", { name: "email", type: "email", inputmode: "email", autocomplete: "email", placeholder: t.emailPlaceholder, "data-key": "email", "data-first": buttons.length === 0 ? firstAttr() : false, value: typed.get("email") ?? state.address, disabled: busy });
    if (buttons.length > 0) out.push(h("div", { class: "or", text: t.or }));
    out.push(
      h("form", { on: { submit: (event: Event) => { event.preventDefault(); void flow.sendCode(input.value); } } },
        h("label", { class: "field" }, h("span", { text: t.emailLabel }), input),
        h("button", { class: "btn", type: "submit", disabled: busy, "data-key": "send", text: state.busy === "email" ? t.emailSending : t.emailSend }),
      ),
    );
  }
  if (note) out.push(note);
  out.push(h("p", { class: "fine", text: t.finePrint }), status);
  return out;
}

/** `m•••@mail.ru`: the address without giving it away to a person looking over the shoulder. */
function mask(address: string): string {
  const at = address.indexOf("@");
  if (at < 1) return address;
  return `${address[0]}•••${address.slice(at)}`;
}

export type { UiHost };
