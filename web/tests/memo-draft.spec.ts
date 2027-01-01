import type { Memo } from '#/shared/types/memory';
import type { MemoDraft } from '#/views/memory/memo-draft';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { clearDraft, readDraft, reconcileDraft, writeDraft } from '#/views/memory/memo-draft';

const memo: Memo = {
  attachments: [],
  createdAt: '2026-08-27T12:00:00Z',
  id: 'memo-1',
  pinned: false,
  sourceType: 'text',
  text: 'original',
  updatedAt: '2026-08-27T12:00:00Z',
  version: 2,
};

const draft: MemoDraft = { baseText: 'original', files: [], text: 'local', version: 1 };

describe('reconcileDraft', () => {
  it.each([
    ['original', 'local', 'local', false],
    ['remote', 'local', 'local', true],
    ['remote', 'original', 'remote', false],
    ['local', 'local', 'local', false],
  ] as const)('reconciles server %s with local %s', (server, local, text, conflict) => {
    expect(reconcileDraft({ ...draft, text: local }, { ...memo, text: server })).toEqual({
      conflict, files: [], text,
    });
  });

  it('matches only newly added attachments, once per matching file', () => {
    const fileName = `${'x'.repeat(255)}.png`;
    const first = new File(['a'], fileName);
    const second = new File(['b'], fileName);
    const differentSize = new File(['longer'], fileName);
    const oldAttachment = {
      accessUrl: '/old', contentType: 'image/png', createdAt: memo.createdAt,
      fileName: fileName.slice(0, 255), id: 'old', size: first.size,
    };
    const files = [first, second, differentSize];
    const uploading = { ...draft, files, uploadingFrom: ['old'] };
    expect(reconcileDraft(uploading, { ...memo, attachments: [oldAttachment] }).files).toEqual(files);
    const updated = { ...memo, attachments: [oldAttachment, { ...oldAttachment, id: 'new' }] };
    expect(reconcileDraft({ ...draft, files }, updated).files).toEqual(files);
    expect(reconcileDraft(uploading, updated).files).toEqual([second, differentSize]);
  });
});

type Callback = null | (() => void);

function fakeConnection(entries: Map<string, MemoDraft | null>) {
  return {
    close: vi.fn(),
    onclose: null as Callback,
    onversionchange: null as Callback,
    transaction() {
      const transaction = {
        oncomplete: null as Callback,
        objectStore() {
          return {
            delete(key: string[]) {
              entries.delete(JSON.stringify(key));
              queueMicrotask(() => transaction.oncomplete?.());
            },
            get(key: string[]) {
              const request = { onsuccess: null as Callback, result: entries.get(JSON.stringify(key)) };
              queueMicrotask(() => {
                request.onsuccess?.();
                transaction.oncomplete?.();
              });
              return request;
            },
            put(value: MemoDraft | null, key: string[]) {
              entries.set(JSON.stringify(key), value);
              queueMicrotask(() => transaction.oncomplete?.());
            },
          };
        },
      };
      return transaction;
    },
  };
}

describe('Memo draft storage', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    sessionStorage.clear();
  });

  it('reopens after a synchronous open failure, connection close, and version change', async () => {
    const entries = new Map<string, MemoDraft | null>();
    const opened: ReturnType<typeof fakeConnection>[] = [];
    const open = vi.fn(() => {
      const result = fakeConnection(entries);
      opened.push(result);
      const request = { onsuccess: null as Callback, result };
      queueMicrotask(() => request.onsuccess?.());
      return request;
    }).mockImplementationOnce(() => { throw new Error('Storage unavailable'); });
    vi.stubGlobal('indexedDB', { open });

    await expect(readDraft('admin', memo.id)).rejects.toThrow('Storage unavailable');
    await writeDraft('admin', memo.id, draft);
    opened[0]!.onclose?.();
    await expect(readDraft('admin', memo.id)).resolves.toEqual(draft);
    opened[1]!.onversionchange?.();
    expect(opened[1]!.close).toHaveBeenCalledOnce();

    await writeDraft('other', memo.id, draft);
    await writeDraft('admin', 'other-memo', draft);
    sessionStorage.setItem('memo-editor:admin', 'other-memo');
    sessionStorage.setItem('memo-editor:other', memo.id);
    await clearDraft('admin', memo.id, { deleted: true });
    await expect(writeDraft('admin', memo.id, draft)).resolves.toBe(false);
    await clearDraft('admin', memo.id);
    await expect(writeDraft('admin', memo.id, draft)).resolves.toBe(false);
    await expect(readDraft('admin', memo.id)).resolves.toBeUndefined();
    await expect(readDraft('admin', 'other-memo')).resolves.toEqual(draft);
    await expect(readDraft('other', memo.id)).resolves.toEqual(draft);
    expect(sessionStorage.getItem('memo-editor:admin')).toBe('other-memo');
    expect(sessionStorage.getItem('memo-editor:other')).toBe(memo.id);
    expect(open).toHaveBeenCalledTimes(4);
    opened[2]!.onclose?.();
  });
});
