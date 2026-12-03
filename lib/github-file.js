// Reads a file from the PRIVATE config repo using a token that lives only in
// Vercel environment variables (never in the APK).
//
// Env vars (Vercel -> Settings -> Environment Variables):
//   CONFIG_READ_TOKEN   fine-grained GitHub token, read-only "Contents" on the config repo ONLY
//   CONFIG_REPO_OWNER   default: noelrubio143
//   CONFIG_REPO_NAME    default: ambernew
//   CONFIG_REPO_BRANCH  default: (repo default branch)

const OWNER = process.env.CONFIG_REPO_OWNER || 'noelrubio143';
const REPO = process.env.CONFIG_REPO_NAME || 'ambernew';
const BRANCH = process.env.CONFIG_REPO_BRANCH || '';

// Only these files can ever be served (no path tricks).
const ALLOWED = new Set(['config.json', 'config-trial.json', 'update.json']);

// Small per-instance cache so many users do not burn the GitHub API rate limit.
const TTL_MS = 30 * 1000;
const cache = new Map();

export async function readRepoFile(file) {
  if (!ALLOWED.has(file)) return { status: 400 };

  const token = process.env.CONFIG_READ_TOKEN || '';
  if (!token) return { status: 500 };

  const hit = cache.get(file);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;

  const query = BRANCH ? `?ref=${encodeURIComponent(BRANCH)}` : '';
  const url = `https://api.github.com/repos/${OWNER}/${REPO}/contents/${file}${query}`;

  const res = await fetch(url, {
    cache: 'no-store',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github.raw+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'ambersshvpn-backend',
    },
  });

  if (res.status === 404) {
    const value = { status: 404 };
    cache.set(file, { at: Date.now(), value });
    return value;
  }
  if (!res.ok) return { status: 502 }; // errors are not cached

  const value = { status: 200, body: await res.text() };
  cache.set(file, { at: Date.now(), value });
  return value;
}
