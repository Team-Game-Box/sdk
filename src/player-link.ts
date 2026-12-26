// Linking an anonymous player to a TGB account with a one-time code.
//
// A game on its own site cannot see the TGB sign-in, so the person carries a code
// over: the game asks the server for a code, shows it (or opens the link with the
// code filled in), the person signs in on the TGB site and enters it. From then on
// the player's play time counts for their account (reviews need 5 minutes).

import type { Http } from "./http.ts";

/** A one-time code for linking the current player to a TGB account. */
export interface LinkCode {
  /** Eight characters, for example "ABCD2345". Case and spaces do not matter when typed. */
  code: string;
  /** Seconds the code stays valid (10 minutes). It works once. */
  expiresIn: number;
  /** The TGB page where the person signs in and the code is already filled in. */
  url: string;
}

/** Ask the server for a link code for the player with this token. */
export async function createLinkCode(http: Http, playerToken: string): Promise<LinkCode> {
  const answer = await http.request<{ code: string; expires_in: number }>("/v1/players/me/link-code", {
    method: "POST",
    playerToken,
    body: {},
  });
  return {
    code: answer.code,
    expiresIn: answer.expires_in,
    url: `${http.baseUrl}/link/?code=${encodeURIComponent(answer.code)}`,
  };
}
