import { expect, it, vi } from 'vitest';
import { createFiuuGmailClient } from '../../supabase/functions/_shared/fiuu-gmail/gmail-client.mjs';

const credentials = { clientId: 'test-client', clientSecret: 'test-secret', refreshToken: 'test-refresh', mailbox: 'test@example.com' };
const readonly = 'https://www.googleapis.com/auth/gmail.readonly';
const token = (accessToken, scope = readonly) => Response.json({
  scope, token_type: 'Bearer', access_token: accessToken, expires_in: 3600,
});
const profile = () => Response.json({ emailAddress: credentials.mailbox });
const window = { after: 1_800_000_000, before: 1_800_000_060 };

it('reuses the token, verifies the mailbox and restricts the search to Fiuu', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(token('access-1')).mockResolvedValueOnce(profile())
    .mockImplementation(async () => Response.json({ messages: [{ id: 'abcdef1234567890' }] }));
  const client = createFiuuGmailClient({ ...credentials, fetcher });
  await expect(client.listMessages(window)).resolves.toEqual({ ids: ['abcdef1234567890'], nextPageToken: null });
  await client.listMessages(window);
  expect(fetcher).toHaveBeenCalledTimes(4);
  expect(fetcher.mock.calls[0][1].body.get('scope')).toBe(readonly);
  expect(fetcher.mock.calls[0][1].method).toBe('POST');
  expect(fetcher.mock.calls[2][0].searchParams.get('q')).toContain('from:notification@fiuu.com');
  expect(fetcher.mock.calls.slice(1).every(call => call[1].method === 'GET')).toBe(true);
});

it('refreshes once on unauthorized access', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(token('access-1')).mockResolvedValueOnce(profile())
    .mockResolvedValueOnce(new Response(null, { status: 401 })).mockResolvedValueOnce(token('access-2'))
    .mockResolvedValueOnce(profile()).mockResolvedValueOnce(Response.json({}));
  const client = createFiuuGmailClient({ ...credentials, fetcher });
  await expect(client.listMessages(window)).resolves.toEqual({ ids: [], nextPageToken: null });
  expect(fetcher.mock.calls[5][1].headers.Authorization).toBe('Bearer access-2');
});

it('rejects a wider OAuth grant and the wrong mailbox before reading any messages', async () => {
  const wide = vi.fn().mockResolvedValueOnce(token('access-1', `${readonly} https://mail.google.com/`));
  await expect(createFiuuGmailClient({ ...credentials, fetcher: wide }).listMessages(window))
    .rejects.toThrow('GMAIL_REFRESH_INVALID_RESPONSE');
  expect(wide).toHaveBeenCalledOnce();
  const wrong = vi.fn().mockResolvedValueOnce(token('access-1'))
    .mockResolvedValueOnce(Response.json({ emailAddress: 'other@example.com' }));
  await expect(createFiuuGmailClient({ ...credentials, fetcher: wrong }).listMessages(window))
    .rejects.toThrow('GMAIL_MAILBOX_MISMATCH');
  expect(wrong).toHaveBeenCalledTimes(2);
});
