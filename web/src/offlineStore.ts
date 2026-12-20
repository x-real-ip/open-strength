// Durable storage for sets that are logged on this device but not yet confirmed by the
// server. IndexedDB survives closed tabs, phone restarts and storage pressure better than
// localStorage. An in-memory copy keeps reads synchronous for the UI; every write goes to
// memory first and is then persisted.

export interface PendingSet {
  workoutId: number;
  programExerciseId: number;
  setIndex: number;
  weight: number;
  reps: number;
  rir: number | null;
  completed: boolean;
}

// Keeps the name from before the rename to Open Strength, so data already on devices survives.
const DB_NAME = 'overload';
const STORE = 'pendingSets';
/** Where 1.1 kept the queue, and the fallback when IndexedDB is unavailable. */
const LOCAL_KEY = 'overload.pendingSets';
const ACTIVITY_STORE = 'pendingActivity';
const ACTIVITY_LOCAL_KEY = 'overload.pendingActivity';

export const keyOf = (s: Pick<PendingSet, 'workoutId' | 'programExerciseId' | 'setIndex'>) => `${s.workoutId}:${s.programExerciseId}:${s.setIndex}`;

const cache = new Map<string, PendingSet>();
let db: IDBDatabase | null = null;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    // Version 2 adds the activity queue; the sets store and its contents stay as they are.
    const req = indexedDB.open(DB_NAME, 2);
    req.onupgradeneeded = () => {
      for (const name of [STORE, ACTIVITY_STORE]) if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('IndexedDB blocked'));
  });
}

function idb<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>, storeName: string = STORE): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db!.transaction(storeName, mode);
    const req = fn(tx.objectStore(storeName));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function readLocal(): Record<string, PendingSet> {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_KEY) ?? '{}') ?? {};
  } catch {
    return {};
  }
}

function writeLocal() {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(Object.fromEntries(cache)));
  } catch {
    /* storage unavailable: the set stays in memory and the request is still attempted */
  }
}

function announce() {
  window.dispatchEvent(new CustomEvent('open-strength:queue', { detail: cache.size }));
}

/** Loads the queue. Call once before rendering; never throws. */
export async function initOfflineStore(): Promise<void> {
  try {
    db = await openDb();
    const keys = await idb('readonly', (s) => s.getAllKeys());
    const values = await idb('readonly', (s) => s.getAll());
    keys.forEach((k, i) => cache.set(String(k), values[i] as PendingSet));
    const activityKeys = await idb('readonly', (s) => s.getAllKeys(), ACTIVITY_STORE);
    const activityValues = await idb('readonly', (s) => s.getAll(), ACTIVITY_STORE);
    activityKeys.forEach((k, i) => activityCache.set(String(k), activityValues[i] as ActivityOp));
  } catch {
    db = null;
  }

  // Sets queued by 1.1 (or by the localStorage fallback) move over to IndexedDB.
  const local = readLocal();
  for (const [key, s] of Object.entries(local)) if (!cache.has(key)) cache.set(key, s);
  if (db && Object.keys(local).length) {
    try {
      for (const [key, s] of Object.entries(local)) await idb('readwrite', (st) => st.put(s, key));
      localStorage.removeItem(LOCAL_KEY);
    } catch {
      /* keep the localStorage copy; it is read again next start */
    }
  }
  // Without IndexedDB, the activity queue lives in localStorage.
  if (!db) for (const [key, op] of Object.entries(readLocalActivity())) activityCache.set(key, op);
  announce();
  announceActivity();
}

export function pendingAll(): PendingSet[] {
  return [...cache.values()];
}

export function getPending(key: string): PendingSet | undefined {
  return cache.get(key);
}

export async function putPending(s: PendingSet): Promise<void> {
  const key = keyOf(s);
  cache.set(key, s);
  announce();
  if (db) {
    try {
      await idb('readwrite', (st) => st.put(s, key));
      return;
    } catch {
      /* fall through to localStorage */
    }
  }
  writeLocal();
}

export async function deletePending(key: string): Promise<void> {
  if (!cache.delete(key)) return;
  announce();
  if (db) {
    try {
      await idb('readwrite', (st) => st.delete(key));
      return;
    } catch {
      /* fall through to localStorage */
    }
  }
  writeLocal();
}

// ---------------------------------------------------------------------------
// Activity changes made on this device and not yet confirmed by the server, in the order they were made.
// A new entry carries a client id, so sending it twice stores it once.

export interface ActivityEntryBody {
  activityTypeId: number;
  performedOn: string;
  durationMin: number;
  note?: string;
}

export type ActivityOp =
  | { kind: 'create'; seq: number; clientId: string; body: ActivityEntryBody }
  | { kind: 'update'; seq: number; id: number; body: Partial<ActivityEntryBody> }
  | { kind: 'delete'; seq: number; id: number }
  | { kind: 'steps'; seq: number; date: string; steps: number };

export const activityOpKey = (op: ActivityOp) =>
  op.kind === 'create' ? `create:${op.clientId}` : op.kind === 'steps' ? `steps:${op.date}` : `${op.kind}:${op.id}`;

const activityCache = new Map<string, ActivityOp>();

function readLocalActivity(): Record<string, ActivityOp> {
  try {
    return JSON.parse(localStorage.getItem(ACTIVITY_LOCAL_KEY) ?? '{}') ?? {};
  } catch {
    return {};
  }
}

function writeLocalActivity() {
  try {
    localStorage.setItem(ACTIVITY_LOCAL_KEY, JSON.stringify(Object.fromEntries(activityCache)));
  } catch {
    /* storage unavailable: the change stays in memory and the request is still attempted */
  }
}

function announceActivity() {
  window.dispatchEvent(new CustomEvent('open-strength:activity-queue', { detail: activityCache.size }));
}

/** Pending activity changes, oldest first. */
export function activityOpsAll(): ActivityOp[] {
  return [...activityCache.values()].sort((a, b) => a.seq - b.seq);
}

export function getActivityOp(key: string): ActivityOp | undefined {
  return activityCache.get(key);
}

export async function putActivityOp(op: ActivityOp): Promise<void> {
  const key = activityOpKey(op);
  activityCache.set(key, op);
  announceActivity();
  if (db) {
    try {
      await idb('readwrite', (st) => st.put(op, key), ACTIVITY_STORE);
      return;
    } catch {
      /* fall through to localStorage */
    }
  }
  writeLocalActivity();
}

export async function deleteActivityOp(key: string): Promise<void> {
  if (!activityCache.delete(key)) return;
  announceActivity();
  if (db) {
    try {
      await idb('readwrite', (st) => st.delete(key), ACTIVITY_STORE);
      return;
    } catch {
      /* fall through to localStorage */
    }
  }
  writeLocalActivity();
}
