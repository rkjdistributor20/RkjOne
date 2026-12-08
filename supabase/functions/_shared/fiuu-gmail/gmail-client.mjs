import { FIUU_SENDER } from './parser.mjs';
import { parseGmailEvidence } from './gmail-evidence.mjs';

const READ_ONLY = 'https://www.googleapis.com/auth/gmail.readonly';
const MAIL_ROOT = 'https://gmail.googleapis.com/gmail/v1/users/me/';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

// Inject runtime secrets from the server. Never return token responses or request headers.
export function createFiuuGmailClient({ clientId, clientSecret, refreshToken, mailbox, fetcher = fetch }) {
  if (![clientId, clientSecret, refreshToken, mailbox].every(value => typeof value === 'string' && value.trim())) {
    throw new Error('GMAIL_CONFIGURATION_MISSING');
  }
  let cached;
  let refreshing;
  let verifiedMailbox = false;

  async function request(url, options, service) {
    let response;
    try {
      response = await fetcher(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(10_000) });
    } catch {
      throw new Error(`${service}_NETWORK`);
    }
    if (!response.ok) throw new Error(`${service}_HTTP_${response.status}`);
    return response.json().catch(() => { throw new Error(`${service}_INVALID_RESPONSE`); });
  }

  async function refresh() {
    const response = await request(TOKEN_URL, {
      method: 'POST',
      body: new URLSearchParams({ grant_type: 'refresh_token', client_id: clientId,
        client_secret: clientSecret, refresh_token: refreshToken, scope: READ_ONLY }),
    }, 'GMAIL_REFRESH');
    if (response.scope !== READ_ONLY || response.token_type?.toLowerCase() !== 'bearer'
      || typeof response.access_token !== 'string' || !/^[\x21-\x7e]+$/.test(response.access_token)
      || !Number.isSafeInteger(response.expires_in) || response.expires_in <= 60) {
      throw new Error('GMAIL_REFRESH_INVALID_RESPONSE');
    }
    cached = { token: response.access_token, expiresAt: Date.now() + (response.expires_in - 60) * 1000 };
    verifiedMailbox = false;
    return cached.token;
  }

  async function token() {
    if (cached && Date.now() < cached.expiresAt) return cached.token;
    refreshing ??= refresh().finally(() => { refreshing = null; });
    return refreshing;
  }

  async function withToken(path, accessToken) {
    return request(new URL(path, MAIL_ROOT), {
      method: 'GET', headers: { Authorization: `Bearer ${accessToken}` },
    }, 'GMAIL_API');
  }

  async function read(path) {
    const run = async accessToken => {
      if (!verifiedMailbox) {
        const profile = await withToken('profile', accessToken);
        if (profile.emailAddress?.toLowerCase() !== mailbox.toLowerCase()) throw new Error('GMAIL_MAILBOX_MISMATCH');
        if (cached?.token === accessToken) verifiedMailbox = true;
      }
      return withToken(path, accessToken);
    };
    const accessToken = await token();
    try {
      return await run(accessToken);
    } catch (error) {
      if (error.message !== 'GMAIL_API_HTTP_401') throw error;
      if (cached?.token === accessToken) {
        cached = null;
        verifiedMailbox = false;
      }
      return run(await token());
    }
  }

  return {
    async listMessages({ after, before, pageToken } = {}) {
      if (!Number.isSafeInteger(after) || after <= 0 || !Number.isSafeInteger(before) || before <= after) {
        throw new Error('GMAIL_SCAN_WINDOW_INVALID');
      }
      const query = new URLSearchParams({
        q: `from:${FIUU_SENDER} subject:"Payment Success" after:${after} before:${before}`,
        maxResults: '30', includeSpamTrash: 'false',
      });
      if (pageToken) query.set('pageToken', pageToken);
      const result = await read(`messages?${query}`);
      /** @type {string[]} */
      const ids = (result.messages ?? []).map(message => message.id);
      if (ids.length > 30 || ids.some(id => !/^[a-f0-9]{10,32}$/.test(id))
        || (result.nextPageToken !== undefined && typeof result.nextPageToken !== 'string')) {
        throw new Error('GMAIL_API_INVALID_RESPONSE');
      }
      return { ids, nextPageToken: result.nextPageToken ?? null };
    },
    async getEvidence(id) {
      if (!/^[a-f0-9]{10,32}$/.test(id)) throw new Error('GMAIL_MESSAGE_ID_INVALID');
      const message = await read(`messages/${id}?format=full`);
      if (message.id !== id) throw new Error('GMAIL_MESSAGE_ID_MISMATCH');
      return parseGmailEvidence(message);
    },
  };
}
