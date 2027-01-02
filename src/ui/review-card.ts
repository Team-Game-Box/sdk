// The invitation to rate: a card on the page ("How do you like the game?"). It only invites:
// the form of the rating is always drawn by TGB's own widget, the game and the kit never see it.

import { h } from "./dom.ts";
import { createHost, type Look } from "./host.ts";
import { REVIEW_CSS, SIGNIN_CSS } from "./styles.ts";
import type { ReviewKind } from "../review.ts";

export type CardStage = "invite" | "rate";

export interface CardOptions {
  kind: ReviewKind | null;
  /** `"invite"`: the person is anonymous, the tap starts the sign-in. `"rate"`: they are signed in, the tap opens the widget. */
  stage: CardStage;
  /** Draw inside this element instead of over the bottom of the page. */
  container?: HTMLElement | null;
}

export interface CardHandle {
  /** `true` after a tap on the main button, `false` after "Not now", Esc or `close()`. */
  readonly answer: Promise<boolean>;
  close(): void;
}

let counter = 0;

export function openReviewCard(look: Look, options: CardOptions): CardHandle {
  const place = options.container ?? look.container;
  const host = createHost({ ...look, container: place }, SIGNIN_CSS + REVIEW_CSS);
  const t = look.strings;
  const feedback = options.kind === "feedback";
  const titleId = `tgb-card-${++counter}`;
  let finish!: (value: boolean) => void;
  const answer = new Promise<boolean>((resolve) => (finish = resolve));
  const done = (value: boolean) => {
    finish(value);
    handle.close();
  };

  const title = options.stage === "rate" ? t.reviewSignedTitle : feedback ? t.reviewTitleFeedback : t.reviewTitle;
  const lead = options.stage === "rate" ? t.reviewSignedLead : feedback ? t.reviewLeadFeedback : t.reviewLead;
  const main = feedback ? t.reviewWrite : t.reviewRate;
  const card = h("section", { class: "card", role: "region", "aria-labelledby": titleId },
    h("p", { class: "tag", text: "TGB" }),
    h("h2", { id: titleId, text: title }),
    h("p", { class: "lead", text: lead }),
    h("div", { class: "row" },
      h("button", { class: "btn primary", type: "button", "data-key": "rate", on: { click: () => done(true) }, text: main }),
      options.stage === "invite" ? h("button", { class: "btn quiet", type: "button", "data-key": "later", on: { click: () => done(false) }, text: t.reviewLater }) : null,
    ),
  );
  card.addEventListener("keydown", (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      done(false);
    }
  });
  host.root.append(h("div", { class: `card-wrap${place ? " inline" : ""}` }, card));
  // A status message for screen readers: the card itself is not focused (the game goes on).
  host.root.append(h("div", { class: "sr", role: "status", "aria-live": "polite", text: `${title}. ${lead}` }));
  // After a tap the focus was on the old card: the next card (stage "rate") has the button ready, and a keyboard person lands on it.
  if (options.stage === "rate") host.root.querySelector<HTMLElement>("[data-key=rate]")?.focus();

  let closed = false;
  const handle: CardHandle = {
    answer,
    close() {
      if (closed) return;
      closed = true;
      finish(false);
      host.destroy();
    },
  };
  return handle;
}
