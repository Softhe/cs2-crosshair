export type Session = { id: string; owner: string; csrf: string; expires: number };
export type Snapshot = { revision: number; entries: unknown[] };
export interface Store {
  cleanup(now: number): Promise<void>;
  session(id: string, now: number): Promise<Session | undefined>;
  /** Adds a session; with `keep`, also ends all but the owner's `keep` newest sessions. */
  addSession(session: Session, keep?: number): Promise<void>;
  /** Moves an active session's expiry forward. */
  renewSession(id: string, expires: number): Promise<void>;
  deleteSession(id: string): Promise<void>;
  /** Ends every session of one Steam account. */
  deleteSessions(owner: string): Promise<void>;
  addState(id: string, expires: number): Promise<void>;
  consumeState(id: string, now: number): Promise<boolean>;
  hasNonce(nonce: string): Promise<boolean>;
  addNonce(nonce: string, expires: number): Promise<boolean>;
  /** Atomically count one hit in a fixed window bucket and return the bucket's total so far. */
  hit(bucket: string, expires: number): Promise<number>;
  latest(owner: string): Promise<Snapshot>;
  save(owner: string, revision: number, entries: unknown[]): Promise<Snapshot | null>;
  /** The existing updated column doubles as a monotonically increasing revision. */
  preferences(owner: string): Promise<{ preferences: unknown; revision: number }>;
  savePreferences(owner: string, value: unknown, updated: number, revision: number): Promise<number | null>;
  close(): void;
}
