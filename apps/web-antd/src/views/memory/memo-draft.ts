import type { Memo } from '#/shared/types/memory';

export type MemoDraft = {
  baseText: string;
  files: File[];
  text: string;
  uploadingFrom?: string[];
  version: number;
};

let database: Promise<IDBDatabase> | undefined;

function openDatabase() {
  if (database) return database;

  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('market-diary-memo', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('drafts');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      db.onclose = release;
      db.onversionchange = () => {
        db.close();
        release();
      };
      resolve(db);
    };
  });
  function release() {
    if (database === opening) database = undefined;
  }
  database = opening;
  void opening.catch(release);
  return opening;
}

export async function readDraft(username: string, id: string) {
  const db = await openDatabase();
  return new Promise<MemoDraft | undefined>((resolve, reject) => {
    const request = db.transaction('drafts').objectStore('drafts').get([username, id]);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result ?? undefined);
  });
}

export async function writeDraft(username: string, id: string, draft?: MemoDraft | null) {
  const db = await openDatabase();
  return new Promise<boolean>((resolve, reject) => {
    const transaction = db.transaction('drafts', 'readwrite');
    const store = transaction.objectStore('drafts');
    const key = [username, id];
    let accepted = true;
    transaction.oncomplete = () => resolve(accepted);
    transaction.onabort = () => reject(transaction.error);
    // A null record retires the key so an older editor in another tab cannot revive it.
    if (draft === null) {
      store.put(null, key);
      return;
    }
    const existing = store.get(key);
    existing.onsuccess = () => {
      if (existing.result === null) accepted = false;
      else if (draft) store.put(draft, key);
      else store.delete(key);
    };
  });
}

export function clearResumeMarker(key: string, id: string) {
  if (sessionStorage.getItem(key) === id) sessionStorage.removeItem(key);
}

export async function clearDraft(username: string, id: string, { deleted = false } = {}) {
  try {
    await writeDraft(username, id, deleted ? null : undefined);
  } finally {
    clearResumeMarker(`memo-editor:${username}`, id);
  }
}

export function reconcileDraft(draft: MemoDraft, memo: Memo) {
  const conflict = draft.version !== memo.version &&
    draft.baseText !== memo.text && draft.text !== memo.text && draft.text !== draft.baseText;
  const text = draft.text === draft.baseText ? memo.text : draft.text;
  // Only match attachments added after this upload began. Older files may share a name.
  const previousIds = draft.uploadingFrom;
  const added = previousIds
    ? memo.attachments.filter((item) => !previousIds.includes(item.id))
    : [];
  const files = draft.files.filter((file) => {
    const match = added.findIndex((item) =>
      item.fileName === file.name.slice(0, 255) && item.size === file.size
    );
    if (match === -1) return true;
    added.splice(match, 1);
    return false;
  });
  return { conflict, files, text };
}
