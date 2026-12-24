// Links that let players join a room without typing the code: the shared screen
// shows the link as a QR code, a phone opens it and joins.

const CODE_PARAMETER = "room";

/** Add the room code to a page address: `https://example.com/play/?room=KQZT`. */
export function joinLink(code: string, page: string): string {
  const link = new URL(page);
  link.searchParams.set(CODE_PARAMETER, code);
  return link.href;
}

/** The address of the current page without `?...` and `#...`. */
export function currentPage(): string {
  return location.origin + location.pathname;
}

/**
 * The room code from a link made by `room.joinLink()`, or `null` if there is none.
 * Without an argument, reads the address of the current page.
 */
export function roomCodeFromLink(link: string = location.href): string | null {
  const code = new URL(link).searchParams.get(CODE_PARAMETER)?.trim().toUpperCase();
  return code || null;
}
