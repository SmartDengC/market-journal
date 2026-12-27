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
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('market-diary-memo', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('drafts');
    request.onerror = () => {
      database = undefined;
      reject(request.error);
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        database = undefined;
      };
      resolve(db);
    };
  });
  return database;
}

export async function readDraft(username: string, id: string) {
  const db = await openDatabase();
  return new Promise<MemoDraft | undefined>((resolve, reject) => {
    const request = db.transaction('drafts').objectStore('drafts').get([username, id]);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

export async function writeDraft(username: string, id: string, draft?: MemoDraft) {
  const db = await openDatabase();
  return new Promise<void>((resolve, reject) => {
    const transaction = db.transaction('drafts', 'readwrite');
    const store = transaction.objectStore('drafts');
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
    if (draft) store.put(draft, [username, id]);
    else store.delete([username, id]);
  });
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
  const files = draft.files.filter((file) => !added.some((item) =>
    item.fileName === file.name.slice(0, 255) && item.size === file.size
  ));
  return { conflict, files, text };
}
