// Game storage: JSON documents in collections.
//
//   const words = tgb.storage.collection<{ word: string; level: string }>("words");
//   await words.put("w1", { word: "cat", level: "easy" });
//   const easy = await words.find({ where: { level: "easy" }, limit: 10 });
//
// Collections are declared in the game settings (`features.storage`). One game's
// documents are not visible to other games.

import type { Http } from "./http.ts";
import { TgbError } from "./http.ts";
import type { Json } from "./merge-patch.ts";

/** A stored document. */
export interface StoredDocument<T> {
  /** The document's key in the collection. */
  id: string;
  data: T;
  /** When it was last written, Unix seconds. */
  updatedAt: number;
}

/** A condition on a field: a value (equals), `{ $gt: x }` (greater) or `{ $lt: x }` (less). */
export type FieldCondition = string | number | boolean | null | { $gt: string | number } | { $lt: string | number };

export interface FindQuery {
  /** Field (dots allowed: `player.name`) → condition. All conditions must match. */
  where?: Record<string, FieldCondition>;
  /** Sort by fields, ascending by default. */
  sort?: { field: string; order?: "asc" | "desc" }[];
  /** How many documents to return, 1–100. 20 by default. */
  limit?: number;
  /** How many to skip (for paging). */
  skip?: number;
}

interface DocumentAnswer {
  id: string;
  data: unknown;
  updated_at: number;
}

export class GameStorage {
  private readonly http: Http;

  constructor(http: Http) {
    this.http = http;
  }

  /** A collection by its name in `features.storage`. */
  collection<T extends { [field: string]: Json } = { [field: string]: Json }>(name: string): Collection<T> {
    return new Collection<T>(this.http, name);
  }
}

export class Collection<T> {
  readonly name: string;
  private readonly http: Http;

  constructor(http: Http, name: string) {
    this.http = http;
    this.name = name;
  }

  /** The document with this key, or `null` if there is none. */
  async get(id: string): Promise<StoredDocument<T> | null> {
    try {
      return toDocument<T>(await this.http.request<DocumentAnswer>(this.documentPath(id)));
    } catch (error) {
      if (error instanceof TgbError && error.code === "not_found") return null;
      throw error;
    }
  }

  /** Write the whole document: create or replace it. */
  async put(id: string, data: T): Promise<StoredDocument<T>> {
    const saved = await this.http.request<DocumentAnswer>(this.documentPath(id), { method: "PUT", body: data });
    return toDocument<T>(saved);
  }

  /** Delete the document. `true` if it existed. */
  async delete(id: string): Promise<boolean> {
    try {
      await this.http.request<void>(this.documentPath(id), { method: "DELETE" });
      return true;
    } catch (error) {
      if (error instanceof TgbError && error.code === "not_found") return false;
      throw error;
    }
  }

  /** Find documents by their fields. */
  async find(query: FindQuery = {}): Promise<StoredDocument<T>[]> {
    const answer = await this.http.request<{ documents: DocumentAnswer[] }>(
      `/v1/storage/${encodeURIComponent(this.name)}/find`,
      { method: "POST", body: query },
    );
    return answer.documents.map((document) => toDocument<T>(document));
  }

  private documentPath(id: string): string {
    return `/v1/storage/${encodeURIComponent(this.name)}/docs/${encodeURIComponent(id)}`;
  }
}

function toDocument<T>(answer: DocumentAnswer): StoredDocument<T> {
  return { id: answer.id, data: answer.data as T, updatedAt: answer.updated_at };
}
