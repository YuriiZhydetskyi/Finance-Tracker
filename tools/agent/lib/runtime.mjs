// What the Node process needs before the CLI can work, decided once at start.

/** Where the cloud environment keeps the certificate its proxy signs with. */
const CLOUD_CA_BUNDLE = '/root/.ccr/ca-bundle.crt';
/** NODE_USE_ENV_PROXY exists since these minor versions; without it fetch ignores HTTPS_PROXY. */
const ENV_PROXY_SINCE = { 22: 21, 24: 0 };
const STRIP_TYPES_SINCE = { 22: 6 };

function atLeast(version, minimums) {
  const [major, minor] = version.split('.').map(Number);
  const wanted = minimums[major];
  if (wanted !== undefined) return minor >= wanted;
  return major > Math.max(...Object.keys(minimums).map(Number));
}

const isProxied = (env) => Boolean(env.HTTPS_PROXY ?? env.https_proxy);

/**
 * Proxy, extra certificates and type stripping are all read once, when Node starts, so
 * they need a second process. The receipt check is TypeScript shared with the import
 * worker, which an older Node strips only behind a flag.
 */
export function relaunchPlan(env, nodeVersion, typescript, fileExists) {
  if (env.FT_AGENT_RELAUNCHED) return null;
  const flags = [];
  const added = {};
  if (isProxied(env)) {
    if (!env.NODE_USE_ENV_PROXY && atLeast(nodeVersion, ENV_PROXY_SINCE)) {
      added.NODE_USE_ENV_PROXY = '1';
    }
    const bundle = [env.SSL_CERT_FILE, CLOUD_CA_BUNDLE].find((file) => file && fileExists(file));
    if (!env.NODE_EXTRA_CA_CERTS && bundle) added.NODE_EXTRA_CA_CERTS = bundle;
  }
  if (!typescript && atLeast(nodeVersion, STRIP_TYPES_SINCE)) {
    flags.push('--experimental-strip-types');
  }
  if (flags.length === 0 && Object.keys(added).length === 0) return null;
  return { flags, env: { ...added, FT_AGENT_RELAUNCHED: '1' } };
}

export function networkHint(env, nodeVersion) {
  if (isProxied(env) && !atLeast(nodeVersion, ENV_PROXY_SINCE)) {
    return `Node ${nodeVersion} cannot use HTTPS_PROXY. Use a newer one: PATH=/opt/node24/bin:$PATH node tools/agent/ft.mjs …`;
  }
  return 'Check FT_AGENT_URL, and that the cloud environment allows its host (network secret or Allowed domains).';
}
