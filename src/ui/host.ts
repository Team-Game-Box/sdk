// The element the kit draws into: a custom-named element with a Shadow DOM, a theme and a language.

import { BASE_CSS } from "./styles.ts";
import { resolveStrings, type StringOverrides, type UiLang, type UiStrings } from "./strings.ts";

export type ThemeOption = "auto" | "light" | "dark";
export type PanelStyle = "auto" | "sheet" | "dialog";

/** What the game may set for the kit's looks and words (`TGB.connect({ ui })` and `tgb.ui.configure`). */
export interface UiLook {
  /** `"auto"` follows the browser's colours. */
  theme?: ThemeOption;
  /** `"ru"` or `"en"`. The language of the game (`connect({ lang })`), else the browser's. */
  lang?: string;
  /** Replace any label: `{ continuePasskey: "Log in" }` or per language `{ ru: { ... } }`. */
  strings?: StringOverrides;
  /** Draw inside this element instead of over the game. */
  container?: HTMLElement;
  /** The panel and dialog: `"sheet"` (from the bottom), `"dialog"` (in the centre), `"auto"` by screen size. */
  style?: PanelStyle;
  /** Extra CSS for the kit, put inside its Shadow DOM after ours. */
  css?: string;
}

export interface Look {
  theme: ThemeOption;
  lang: UiLang;
  strings: UiStrings;
  container: HTMLElement | null;
  style: PanelStyle;
  css: string;
}

export function resolveLook(options: UiLook, fallbackLang: string): Look {
  const lang = pickLang(options.lang ?? fallbackLang);
  return {
    theme: options.theme ?? "auto",
    lang,
    strings: resolveStrings(lang, options.strings),
    container: options.container ?? null,
    style: options.style ?? "auto",
    css: options.css ?? "",
  };
}

export function pickLang(input: string | undefined | null): UiLang {
  return (input ?? "").toLowerCase().startsWith("ru") ? "ru" : "en";
}

export interface UiHost {
  readonly element: HTMLElement;
  readonly shadow: ShadowRoot;
  /** The element inside the Shadow DOM that holds the widget. */
  readonly root: HTMLElement;
  /** Remove it from the page. */
  destroy(): void;
}

/** Put a host on the page: inside `look.container` or at the end of `<body>`. */
export function createHost(look: Look, extraCss: string): UiHost {
  const element = document.createElement("tgb-ui");
  const shadow = element.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = BASE_CSS + extraCss + look.css;
  const root = document.createElement("div");
  root.className = "root";
  shadow.append(style, root);
  const dark = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
  const apply = () => root.setAttribute("data-theme", look.theme === "auto" ? (dark?.matches ? "dark" : "light") : look.theme);
  apply();
  dark?.addEventListener?.("change", apply);
  (look.container ?? document.body).append(element);
  return {
    element,
    shadow,
    root,
    destroy() {
      dark?.removeEventListener?.("change", apply);
      element.remove();
    },
  };
}

/** `"sheet"` or `"dialog"` for a panel, by the style asked for and the screen. */
export function panelShape(look: Look): "sheet" | "dialog" | "inline" {
  if (look.container) return "inline";
  if (look.style !== "auto") return look.style;
  const narrow = typeof matchMedia === "function" && matchMedia("(max-width: 640px)").matches;
  return narrow ? "sheet" : "dialog";
}

export type { StringOverrides };
