import { describe, expect, it, vi } from 'vitest';

const requestClient = {
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
};

vi.mock('#/api/request', () => ({ requestClient }));
vi.mock('#/api/login-crypto', () => ({ encryptPassword: vi.fn() }));

describe('cookie session API', () => {
  it('uses the Trading Cloud session endpoints without tokens', async () => {
    requestClient.get
      .mockResolvedValueOnce({ loggedIn: true, user: { role: 'user', username: 'admin' } })
      .mockResolvedValueOnce({
        algorithm: 'RSA-OAEP-256',
        keyId: 'key-id',
        publicKey: 'public-key',
      });
    requestClient.post.mockResolvedValue({ loggedIn: false, user: null });
    const { encryptPassword } = await import('#/api/login-crypto');
    vi.mocked(encryptPassword).mockResolvedValue({
      ciphertext: 'ciphertext',
      keyId: 'key-id',
    });
    const { fetchSession, login, logout, sessionUser } = await import('#/api/auth');

    const response = await fetchSession();
    await login({ password: 'secret', username: 'admin' });
    await logout();

    expect(requestClient.get).toHaveBeenCalledWith('/api/auth/session');
    expect(requestClient.get).toHaveBeenNthCalledWith(2, '/api/auth/encryption-key');
    expect(requestClient.post).toHaveBeenNthCalledWith(1, '/api/auth/login', {
      encryptedPassword: 'ciphertext',
      keyId: 'key-id',
      username: 'admin',
    });
    expect(JSON.stringify(requestClient.post.mock.calls[0][1])).not.toContain('secret');
    expect(requestClient.post).toHaveBeenNthCalledWith(2, '/api/auth/logout');
    expect(sessionUser(response)).toEqual({ role: 'user', username: 'admin' });
    expect(sessionUser({ loggedIn: false, user: null })).toBeNull();
  });

  it('does not fall back to a plaintext login when the key request fails', async () => {
    vi.resetModules();
    requestClient.get.mockReset().mockRejectedValue(new Error('key unavailable'));
    requestClient.post.mockReset();
    const { login } = await import('#/api/auth');

    await expect(login({ password: 'secret', username: 'admin' })).rejects.toThrow('key unavailable');
    expect(requestClient.post).not.toHaveBeenCalled();
  });

  it('reads and updates the account without sending a password', async () => {
    vi.resetModules();
    requestClient.get.mockReset().mockResolvedValue({
      passwordOverridden: false,
      sessionHours: 2,
      username: 'admin',
    });
    requestClient.put.mockReset().mockResolvedValue({
      passwordOverridden: false,
      sessionHours: 12,
      username: 'admin',
    });
    const { fetchAccount, updateAccount } = await import('#/api/auth');

    await fetchAccount();
    await updateAccount({ sessionHours: 12 });

    expect(requestClient.get).toHaveBeenCalledWith('/api/auth/account');
    expect(requestClient.put).toHaveBeenCalledWith('/api/auth/account', { sessionHours: 12 });
  });

  it('submits the current and new passwords as ciphertexts from one key', async () => {
    vi.resetModules();
    requestClient.get.mockReset().mockResolvedValue({
      algorithm: 'RSA-OAEP-256',
      keyId: 'key-id',
      publicKey: 'public-key',
    });
    requestClient.post.mockReset().mockResolvedValue({
      passwordOverridden: true,
      sessionHours: 2,
      username: 'admin',
    });
    const { encryptPassword } = await import('#/api/login-crypto');
    vi.mocked(encryptPassword).mockReset();
    vi.mocked(encryptPassword)
      .mockResolvedValueOnce({ ciphertext: 'current-cipher', keyId: 'key-id' })
      .mockResolvedValueOnce({ ciphertext: 'next-cipher', keyId: 'key-id' });
    const { changePassword } = await import('#/api/auth');

    await changePassword({ currentPassword: 'old-secret', newPassword: 'new-secret' });

    const encryptionKey = {
      algorithm: 'RSA-OAEP-256',
      keyId: 'key-id',
      publicKey: 'public-key',
    };
    expect(requestClient.get).toHaveBeenCalledWith('/api/auth/encryption-key');
    expect(encryptPassword).toHaveBeenNthCalledWith(1, 'old-secret', encryptionKey);
    expect(encryptPassword).toHaveBeenNthCalledWith(2, 'new-secret', encryptionKey);
    expect(requestClient.post).toHaveBeenCalledWith('/api/auth/password', {
      encryptedCurrentPassword: 'current-cipher',
      encryptedNewPassword: 'next-cipher',
      keyId: 'key-id',
    });
    const body = JSON.stringify(requestClient.post.mock.calls[0]?.[1]);
    expect(body).not.toContain('old-secret');
    expect(body).not.toContain('new-secret');
  });
});
