// Leaderboards.
//
//   const board = tgb.leaderboards.board("main");
//   const { best, improved } = await board.submit(120);   // the player's best score is kept
//   const top = await board.top({ limit: 10 });
//   const mine = await board.me();                         // my score and rank
//
// Boards and their order (`desc`: higher is better, `asc`: lower is better)
// are declared in the game settings (`features.leaderboards`).

import type { Http } from "./http.ts";

export interface LeaderboardEntry {
  /** Place on the board, from 1. Equal scores share a place. */
  rank: number;
  playerId: string;
  playerName: string;
  score: number;
  /** When the score was set, Unix seconds. */
  achievedAt: number;
}

export interface SubmitResult {
  /** The player's best score after this submission. */
  best: LeaderboardEntry;
  /** Whether this score became the best one. */
  improved: boolean;
}

export interface TopOptions {
  /** How many entries, 1–100. 10 by default. */
  limit?: number;
  /** How many to skip (for paging). */
  skip?: number;
}

interface EntryAnswer {
  rank: number;
  player_id: string;
  player_name: string;
  score: number;
  achieved_at: number;
}

export class Leaderboards {
  private readonly http: Http;
  private readonly playerToken: () => string;

  /** `playerToken` returns the current player's token (throws if there is no player). */
  constructor(http: Http, playerToken: () => string) {
    this.http = http;
    this.playerToken = playerToken;
  }

  /** A board by its id in `features.leaderboards`. */
  board(id: string): Leaderboard {
    return new Leaderboard(this.http, id, this.playerToken);
  }
}

export class Leaderboard {
  readonly id: string;
  private readonly http: Http;
  private readonly playerToken: () => string;

  constructor(http: Http, id: string, playerToken: () => string) {
    this.http = http;
    this.id = id;
    this.playerToken = playerToken;
  }

  /** Submit the current player's score. It is saved only if it beats the previous best. */
  async submit(score: number): Promise<SubmitResult> {
    const answer = await this.http.request<{ best: EntryAnswer; improved: boolean }>(`${this.path()}/scores`, {
      method: "POST",
      playerToken: this.playerToken(),
      body: { score },
    });
    return { best: toEntry(answer.best), improved: answer.improved };
  }

  /** The best scores. */
  async top(options: TopOptions = {}): Promise<LeaderboardEntry[]> {
    const query = new URLSearchParams();
    if (options.limit !== undefined) query.set("limit", String(options.limit));
    if (options.skip !== undefined) query.set("skip", String(options.skip));
    const suffix = query.size > 0 ? `?${query}` : "";
    const answer = await this.http.request<{ entries: EntryAnswer[] }>(this.path() + suffix);
    return answer.entries.map(toEntry);
  }

  /** The current player's score and rank, or `null` if there is no score yet. */
  async me(): Promise<LeaderboardEntry | null> {
    const answer = await this.http.request<{ entry: EntryAnswer | null }>(`${this.path()}/me`, {
      playerToken: this.playerToken(),
    });
    return answer.entry && toEntry(answer.entry);
  }

  /** Any player's score and rank, by player id. */
  async player(playerId: string): Promise<LeaderboardEntry | null> {
    const answer = await this.http.request<{ entry: EntryAnswer | null }>(
      `${this.path()}/players/${encodeURIComponent(playerId)}`,
    );
    return answer.entry && toEntry(answer.entry);
  }

  private path(): string {
    return `/v1/leaderboards/${encodeURIComponent(this.id)}`;
  }
}

function toEntry(answer: EntryAnswer): LeaderboardEntry {
  return {
    rank: answer.rank,
    playerId: answer.player_id,
    playerName: answer.player_name,
    score: answer.score,
    achievedAt: answer.achieved_at,
  };
}
