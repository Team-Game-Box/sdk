// The words of the built-in interface, in Russian and English. A game can replace any of them
// (`ui.strings`), for one language or for both.

export type UiLang = "ru" | "en";

/** Every label of the kit. Keys are stable: they are part of the public API (`ui.strings`). */
export interface UiStrings {
  close: string;
  or: string;
  // The invitation to rate
  reviewTitle: string;
  reviewTitleFeedback: string;
  reviewLead: string;
  reviewLeadFeedback: string;
  reviewRate: string;
  reviewWrite: string;
  reviewLater: string;
  reviewSignedTitle: string;
  reviewSignedLead: string;
  // The profile badge
  profileMenu: string;
  profileGuest: string;
  profileAccount: string;
  profileChange: string;
  profileSave: string;
  profileSaveLead: string;
  /** Used instead of `profileSaveLead` when sign-in by email works. */
  profileSaveLeadEmail: string;
  profileHaveAccount: string;
  profileSignIn: string;
  profileSignOut: string;
  nameLabel: string;
  nameSave: string;
  nameCancel: string;
  nameFailed: string;
  // Sign-in panel
  signInTitle: string;
  signInTitleReview: string;
  signInTitleSave: string;
  signInLead: string;
  signInLeadReview: string;
  signInLeadSave: string;
  /** The leads that mention the email code: used instead of `signInLead` and `signInLeadSave` when sign-in by email works. */
  signInLeadEmail: string;
  signInLeadSaveEmail: string;
  yourNameInGame: string;
  continuePasskey: string;
  createPasskey: string;
  passkeyCancelled: string;
  passkeyUnsupported: string;
  /** Used instead of `passkeyUnsupported` when sign-in by email works. */
  passkeyUnsupportedEmail: string;
  passkeyExists: string;
  continueAs: string;
  emailLabel: string;
  emailPlaceholder: string;
  emailSend: string;
  emailSending: string;
  codeTitle: string;
  codeSent: string;
  codeLabel: string;
  codeSubmit: string;
  codeResend: string;
  codeResendIn: string;
  codeOtherEmail: string;
  finePrint: string;
  working: string;
  failed: string;
  badCode: string;
}

export const STRINGS: Record<UiLang, UiStrings> = {
  en: {
    close: "Close",
    profileMenu: "Profile: {name}",
    profileGuest: "Guest on this device",
    profileAccount: "TGB account",
    profileChange: "Change",
    profileSave: "Save name and progress",
    profileSaveLead: "One step: a fingerprint or Face ID.",
    profileSaveLeadEmail: "One step: a fingerprint, Face ID or a code from an email.",
    profileHaveAccount: "Already have an account?",
    profileSignIn: "Sign in",
    profileSignOut: "Sign out",
    nameLabel: "Your name",
    nameSave: "Save",
    nameCancel: "Cancel",
    nameFailed: "The name was not changed. Check its length and try again.",
    reviewTitle: "How do you like the game?",
    reviewTitleFeedback: "What do you think of the game?",
    reviewLead: "A rating counts in your account: one quick sign-in step.",
    reviewLeadFeedback: "The game is in beta: tell the author what to fix or keep.",
    reviewRate: "Rate",
    reviewWrite: "Write to the author",
    reviewLater: "Not now",
    reviewSignedTitle: "You are signed in",
    reviewSignedLead: "One tap left: rate the game.",
    or: "or",
    signInTitle: "Sign in",
    signInTitleReview: "Save your rating in an account",
    signInTitleSave: "Save your name and progress",
    signInLead: "One step: a fingerprint or Face ID.",
    signInLeadEmail: "One step: a fingerprint, Face ID or a code from an email.",
    signInLeadReview: "To count your rating you need an account: one step.",
    signInLeadSave: "One step: a fingerprint or Face ID.",
    signInLeadSaveEmail: "One step: a fingerprint, Face ID or a code from an email.",
    yourNameInGame: "Your name in the game",
    continuePasskey: "Continue with fingerprint or Face ID",
    createPasskey: "No account yet? Create one with fingerprint",
    passkeyCancelled: "Nothing was chosen. Try again, or create an account if this is your first time.",
    passkeyUnsupported: "This browser cannot use a fingerprint or Face ID.",
    passkeyUnsupportedEmail: "This browser cannot use a fingerprint or Face ID. Use email instead.",
    passkeyExists: "This device already has a key for this account. Use “Continue”.",
    continueAs: "Continue as {name}",
    emailLabel: "Email",
    emailPlaceholder: "name@example.com",
    emailSend: "Get a code",
    emailSending: "Sending…",
    codeTitle: "Enter the code from the email",
    codeSent: "We sent it to {email}. The code works for 10 minutes.",
    codeLabel: "Code",
    codeSubmit: "Sign in",
    codeResend: "Send again",
    codeResendIn: "Send again in {time}",
    codeOtherEmail: "Another email",
    finePrint: "No password needed. One button for a new account and for an old one. The game sees your name and avatar, nothing else.",
    working: "Please wait…",
    failed: "Something went wrong. Try again.",
    badCode: "This code does not fit. Check it and try again.",
  },
  ru: {
    close: "Закрыть",
    profileMenu: "Профиль: {name}",
    profileGuest: "Гость на этом устройстве",
    profileAccount: "Аккаунт TGB",
    profileChange: "Изменить",
    profileSave: "Сохранить имя и прогресс",
    profileSaveLead: "Один шаг: отпечаток или Face ID.",
    profileSaveLeadEmail: "Один шаг: отпечаток, Face ID или код из письма.",
    profileHaveAccount: "Уже есть аккаунт?",
    profileSignIn: "Войти",
    profileSignOut: "Выйти",
    nameLabel: "Ваше имя",
    nameSave: "Сохранить",
    nameCancel: "Отмена",
    nameFailed: "Имя не изменилось. Проверьте длину и попробуйте ещё раз.",
    reviewTitle: "Как вам игра?",
    reviewTitleFeedback: "Что вы думаете об игре?",
    reviewLead: "Оценка засчитывается в аккаунте: один быстрый шаг входа.",
    reviewLeadFeedback: "Игра в бете: скажите автору, что поправить и что оставить.",
    reviewRate: "Оценить",
    reviewWrite: "Написать автору",
    reviewLater: "Не сейчас",
    reviewSignedTitle: "Вы вошли",
    reviewSignedLead: "Остался один тап: оцените игру.",
    or: "или",
    signInTitle: "Вход",
    signInTitleReview: "Сохраните оценку в аккаунте",
    signInTitleSave: "Сохраните имя и прогресс",
    signInLead: "Один шаг: отпечаток или Face ID.",
    signInLeadEmail: "Один шаг: отпечаток, Face ID или код из письма.",
    signInLeadReview: "Чтобы оценка засчиталась, нужен аккаунт: один шаг.",
    signInLeadSave: "Один шаг: отпечаток или Face ID.",
    signInLeadSaveEmail: "Один шаг: отпечаток, Face ID или код из письма.",
    yourNameInGame: "Ваше имя в игре",
    continuePasskey: "Продолжить с отпечатком или Face ID",
    createPasskey: "Впервые здесь? Создать аккаунт с отпечатком",
    passkeyCancelled: "Ничего не выбрано. Попробуйте ещё раз или создайте аккаунт, если вы здесь впервые.",
    passkeyUnsupported: "Этот браузер не умеет отпечаток и Face ID.",
    passkeyUnsupportedEmail: "Этот браузер не умеет отпечаток и Face ID. Войдите по почте.",
    passkeyExists: "На этом устройстве уже есть ключ для аккаунта. Нажмите «Продолжить».",
    continueAs: "Продолжить как {name}",
    emailLabel: "Почта",
    emailPlaceholder: "name@example.com",
    emailSend: "Получить код",
    emailSending: "Отправляем…",
    codeTitle: "Введите код из письма",
    codeSent: "Отправили на {email}. Код действует 10 минут.",
    codeLabel: "Код",
    codeSubmit: "Войти",
    codeResend: "Отправить ещё раз",
    codeResendIn: "Отправить ещё раз через {time}",
    codeOtherEmail: "Другая почта",
    finePrint: "Пароль не нужен. Одна кнопка и для нового аккаунта, и для входа в старый. Игра увидит ваше имя и аватар. Больше ничего.",
    working: "Подождите…",
    failed: "Что-то пошло не так. Попробуйте ещё раз.",
    badCode: "Код не подходит. Проверьте и попробуйте ещё раз.",
  },
};

export type StringOverrides = Partial<UiStrings> | Partial<Record<UiLang, Partial<UiStrings>>>;

/** The words for a language, with the game's replacements on top. Overrides may be flat (`{ close: "x" }`) or per language (`{ ru: { close: "x" } }`). */
export function resolveStrings(lang: UiLang, overrides?: StringOverrides): UiStrings {
  const result = { ...STRINGS[lang] };
  if (!overrides) return result;
  const flat = overrides as Record<string, unknown>;
  const perLang = flat[lang];
  const layers: Record<string, unknown>[] = [];
  if (typeof perLang === "object" && perLang) layers.push(perLang as Record<string, unknown>);
  layers.unshift(Object.fromEntries(Object.entries(flat).filter(([key, value]) => key !== "ru" && key !== "en" && typeof value === "string")));
  for (const layer of layers) {
    for (const [key, value] of Object.entries(layer)) if (key in result && typeof value === "string") (result as Record<string, string>)[key] = value;
  }
  return result;
}

/** `{name}` placeholders. */
export function fill(text: string, values: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (whole, key: string) => values[key] ?? whole);
}
