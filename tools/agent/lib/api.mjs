import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { CliError } from './errors.mjs';
import { networkHint } from './runtime.mjs';

const RETRY_DELAYS_MS = [1000, 4000];
const EXTENSIONS = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'text/plain': 'txt',
};

export function createApi({ env, fetch, sleep }) {
  function endpoint() {
    const url = env.FT_AGENT_URL?.trim();
    if (!url || !URL.canParse(url)) {
      throw new CliError(
        'no_url',
        'FT_AGENT_URL is not set',
        'It is the address of the agent-api function. The owner copies it from the app together with the token.',
      );
    }
    const { protocol, hostname } = new URL(url);
    // The token travels in a header, so never over plain http except to this machine.
    if (protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(hostname)) {
      throw new CliError('no_url', 'FT_AGENT_URL must start with https://');
    }
    return url;
  }

  async function request(what, send) {
    for (let attempt = 0; ; attempt += 1) {
      let response = null;
      let failure = null;
      try {
        response = await send();
      } catch (error) {
        failure = error;
      }
      const temporary = failure != null || [500, 502, 504].includes(response.status);
      if (!temporary) return response;
      if (attempt >= RETRY_DELAYS_MS.length) {
        if (response) return response;
        throw new CliError(
          'network',
          `${what} is not reachable: ${failure.cause?.message ?? failure.message}`,
          networkHint(env, process.versions.node),
        );
      }
      await sleep(RETRY_DELAYS_MS[attempt]);
    }
  }

  /** Every op is safe to repeat, so a lost reply is simply asked for again. */
  async function send(op, args) {
    const url = endpoint();
    const token = env.FT_AGENT_TOKEN?.trim();
    return request('agent-api', () =>
      fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          // In the cloud there is no token here: the proxy adds the header outside the session.
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ op, ...args }),
        // Longer than an Edge Function may run, so nothing can hang an unattended run.
        signal: AbortSignal.timeout(160_000),
      }),
    );
  }

  async function call(op, args = {}) {
    return result(await send(op, args));
  }

  async function result(response) {
    const answer = await response.json().catch(() => null);
    if (response.ok && answer?.ok === true) {
      const { ok: _ok, ...rest } = answer;
      return rest;
    }
    if (response.status === 401) throw unauthorized(Boolean(env.FT_AGENT_TOKEN?.trim()));
    if (answer?.error?.code) {
      const { code, message, next, ...details } = answer.error;
      throw new CliError(code, message, next, details);
    }
    throw new CliError(
      `http_${String(response.status)}`,
      `agent-api answered with HTTP ${String(response.status)} and no explanation`,
      response.status === 404
        ? 'The function is not deployed, or FT_AGENT_URL is wrong.'
        : 'Try again later.',
    );
  }

  /** The name on disk is the id: a name taken from a mail or from Drive is not trusted. */
  async function download(op, fileId, directory) {
    const response = await send(op, { file_id: fileId });
    const type = response.headers.get('Content-Type')?.split(';')[0].trim() ?? '';
    if (!response.ok || type === 'application/json') {
      await result(response);
      throw new CliError('download', `File ${fileId} came back without its content`);
    }
    await mkdir(directory, { recursive: true });
    const target = path.join(directory, `${safeName(fileId)}.${EXTENSIONS[type] ?? 'bin'}`);
    await writeFile(target, Buffer.from(await response.arrayBuffer()));
    return target;
  }

  return { call, download };
}

function unauthorized(tokenWasSent) {
  return new CliError(
    'unauthorized',
    tokenWasSent
      ? 'The token in FT_AGENT_TOKEN is wrong or revoked'
      : 'No valid agent token reached the app',
    'Stop here, only the owner can fix it. Cloud: a network secret of the environment (type Bearer, allowed website = the host of FT_AGENT_URL). Own computer: the variable FT_AGENT_TOKEN. The token is created in the app.',
  );
}

function safeName(id) {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) {
    throw new CliError('download', `Unexpected file id "${String(id).slice(0, 40)}"`);
  }
  return id;
}

const ULID_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function newRunId() {
  let time = '';
  let rest = Date.now();
  for (let index = 0; index < 10; index += 1) {
    time = ULID_ALPHABET[rest % 32] + time;
    rest = Math.floor(rest / 32);
  }
  return time + Array.from(randomBytes(16), (byte) => ULID_ALPHABET[byte % 32]).join('');
}
