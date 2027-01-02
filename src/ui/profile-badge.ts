// The profile badge: a quiet pill with the player's name in the corner. A tap opens a small menu:
// the name (change it), "Save name and progress" for a guest, "Sign out" for an account.

import { h, initials } from "./dom.ts";
import { createHost, type Look, type UiHost } from "./host.ts";
import { fill } from "./strings.ts";
import { PROFILE_CSS, SIGNIN_CSS } from "./styles.ts";

/** Who is playing, as the badge needs it. */
export interface BadgePlayer {
  name: string;
  avatar: string | null;
  signedIn: boolean;
}

export interface BadgeActions {
  player(): BadgePlayer | null;
  /** The person wants to keep the name and progress (`reason: "save"`) or to sign in to an old account (`"login"`). */
  signIn(reason: "save" | "login"): void;
  rename(name: string): Promise<unknown>;
  signOut(): void;
  /** Whether the name can be changed from here (an account is renamed on the TGB origin only). */
  canRename(): boolean;
  /** Whether signing in by email works (the lead mentions the code from the letter only then). */
  emailAvailable(): boolean;
}

export interface BadgeHandle {
  /** Draw again (the player or the words changed). */
  refresh(look?: Look): void;
  destroy: () => void;
}

let counter = 0;

export function mountProfileBadge(look: Look, place: HTMLElement | null, actions: BadgeActions): BadgeHandle {
  let current = look;
  let host: UiHost = createHost({ ...current, container: place }, SIGNIN_CSS + PROFILE_CSS);
  const menuId = `tgb-menu-${++counter}`;
  let open = false;
  let editing = false;
  let failed = false;
  let busy = false;
  /** After opening the menu or the name field the focus goes inside (a keyboard person would not find it otherwise). */
  let focusFirst = false;

  const wrap = h("div", { class: `badge-wrap${place ? " inline" : ""}` });
  host.root.append(wrap);

  const close = (focusBadge: boolean) => {
    if (!open) return;
    open = editing = failed = false;
    draw();
    if (focusBadge) host.shadow.querySelector<HTMLElement>(".badge")?.focus();
  };
  const onDocument = (event: Event) => {
    if (open && !event.composedPath().includes(host.element)) close(false);
  };
  document.addEventListener("pointerdown", onDocument, true);

  const avatar = (player: BadgePlayer, small: boolean) => {
    const box = h("span", { class: `avatar${small ? " small" : ""}`, "aria-hidden": "true", text: player.avatar ? "" : initials(player.name) });
    if (player.avatar) {
      const img = h("img", { src: player.avatar, alt: "" });
      img.addEventListener("error", () => void (box.textContent = initials(player.name)));
      box.append(img);
    }
    return box;
  };

  function draw(): void {
    const t = current.strings;
    const player = actions.player();
    const hadFocus = host.shadow.activeElement?.getAttribute("data-key") ?? null;
    wrap.replaceChildren();
    if (!player) return;
    const badge = h("button", { class: "badge", type: "button", "data-key": "badge", "aria-haspopup": "dialog", "aria-expanded": String(open), "aria-controls": open ? menuId : false, "aria-label": fill(t.profileMenu, { name: player.name }), on: { click: () => { open = !open; editing = failed = false; focusFirst = open; draw(); } } },
      avatar(player, true),
      h("span", { class: "name", text: player.name }),
      player.signedIn ? h("span", { class: "check", "aria-hidden": "true", text: "✓" }) : null,
      h("span", { class: "caret", "aria-hidden": "true", text: "▾" }),
    );
    wrap.append(badge);
    if (open) wrap.append(menu(player));
    const target = !focusFirst && hadFocus && wrap.querySelector<HTMLElement>(`[data-key="${hadFocus}"]`);
    if (target) target.focus();
    else if (open && (focusFirst || hadFocus)) wrap.querySelector<HTMLElement>("[data-first]")?.focus();
    focusFirst = false;
  }

  function menu(player: BadgePlayer): HTMLElement {
    const t = current.strings;
    const box = h("div", { class: "menu", id: menuId, role: "dialog", "aria-label": fill(t.profileMenu, { name: player.name }) });
    box.addEventListener("keydown", (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        close(true);
      }
    });

    if (editing) {
      const input = h("input", { name: "name", type: "text", maxlength: "32", autocomplete: "nickname", "data-key": "name", "data-first": true, value: player.name, disabled: busy });
      box.append(
        h("form", { on: { submit: async (event: Event) => {
          event.preventDefault();
          const value = input.value.trim();
          if (!value || busy) return;
          busy = true;
          failed = false;
          draw();
          try {
            await actions.rename(value);
            editing = false;
          } catch {
            failed = true;
          }
          busy = false;
          draw();
        } } },
          h("label", { class: "field" }, h("span", { text: t.nameLabel }), input),
          h("div", { class: "row" },
            h("button", { class: "btn primary", type: "submit", disabled: busy, "data-key": "name-save", text: t.nameSave }),
            h("button", { class: "btn", type: "button", "data-key": "name-cancel", on: { click: () => { editing = failed = false; draw(); } }, text: t.nameCancel }),
          ),
          failed ? h("p", { class: "note error", role: "alert", text: t.nameFailed }) : null,
        ),
      );
      return box;
    }

    box.append(
      h("div", { class: "who" },
        avatar(player, false),
        h("div", null, h("small", { text: player.signedIn ? t.profileAccount : t.profileGuest }), h("b", { text: player.name })),
        actions.canRename() ? h("button", { class: "btn quiet link", type: "button", "data-key": "change", "data-first": true, on: { click: () => { editing = true; focusFirst = true; draw(); } }, text: t.profileChange }) : null,
      ),
    );
    if (player.signedIn) {
      box.append(h("div", { class: "stack" }, h("button", { class: "btn", type: "button", "data-key": "signout", "data-first": !actions.canRename() ? true : false, on: { click: () => { close(false); actions.signOut(); } }, text: t.profileSignOut })));
    } else {
      box.append(
        h("div", { class: "stack" }, h("button", { class: "btn primary", type: "button", "data-key": "save", "data-first": !actions.canRename() ? true : false, on: { click: () => { close(false); actions.signIn("save"); } }, text: t.profileSave })),
        h("p", { class: "lead", text: actions.emailAvailable() ? t.profileSaveLeadEmail : t.profileSaveLead }),
        h("div", { class: "have" }, h("span", { text: t.profileHaveAccount }), h("button", { class: "btn quiet", type: "button", "data-key": "login", on: { click: () => { close(false); actions.signIn("login"); } }, text: t.profileSignIn })),
      );
    }
    return box;
  }

  draw();
  return {
    refresh(next) {
      if (next) current = next;
      draw();
    },
    destroy: () => {
      document.removeEventListener("pointerdown", onDocument, true);
      host.destroy();
    },
  };
}
