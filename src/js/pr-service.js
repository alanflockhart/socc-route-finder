import { safe } from './utils.js';

/**
 * Submit a prepared route payload via the configured PR transport:
 * - 'dry-run': returns preview metadata without network calls
 * - 'local-dev': posts to Vite dev middleware /__socc/submit-route
 * - 'relay': posts to a configured Cloudflare Worker / GitHub App relay URL
 * - 'pat': creates branch, commits files, and opens a GitHub PR via REST API
 */
export async function submitRoutePR(payload, transportConfig = {}) {
  const mode = transportConfig.mode || 'local-dev';

  if (mode === 'dry-run') {
    return {
      ok: true,
      mode: 'dry-run',
      branch: payload.branch,
      files: [payload.gpxPath, payload.submissionPath],
      prUrl: null,
      payload,
    };
  }

  if (mode === 'local-dev' || mode === 'relay') {
    const baseUrl = import.meta.env?.BASE_URL || '/socc-route-finder/';
    const endpoint =
      mode === 'relay'
        ? safe(transportConfig.relayUrl)
        : transportConfig.endpoint || `${baseUrl}__socc/submit-route`;

    if (!endpoint) {
      throw new Error('Relay endpoint URL is required for relay mode.');
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        slug: payload.slug,
        filename: payload.filename,
        gpxFilename: payload.filename,
        gpxPath: payload.gpxPath,
        submissionPath: payload.submissionPath,
        gpxContent: payload.gpxContent,
        gpx_url: payload.gpx_url,
        route: payload.route,
        sheetRow: payload.sheetRow,
        branch: payload.branch,
        prTitle: payload.prTitle,
        prBody: payload.prBody,
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`PR submission failed (${res.status}): ${errText || res.statusText}`);
    }

    const data = await res.json();
    return {
      ok: true,
      mode: data.mode || mode,
      prUrl: data.prUrl || '',
      branch: data.branch || payload.branch,
      files: data.files || [payload.gpxPath, payload.submissionPath],
    };
  }

  if (mode === 'pat') {
    return submitViaGitHubPat(payload, transportConfig);
  }

  throw new Error(`Unsupported PR submission mode: ${mode}`);
}

function toBase64Utf8(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

async function submitViaGitHubPat(payload, config) {
  const token = safe(config.token);
  const owner = safe(config.owner) || 'alanflockhart';
  const repo = safe(config.repo) || 'socc-route-finder';
  const baseBranch = safe(config.baseBranch) || 'master';

  if (!token) {
    throw new Error('A GitHub Personal Access Token (PAT) is required for direct PR creation.');
  }

  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
  };
  const api = `https://api.github.com/repos/${owner}/${repo}`;

  // 1. Get base branch SHA
  const refRes = await fetch(`${api}/git/ref/heads/${baseBranch}`, { headers });
  if (!refRes.ok) throw new Error(`Failed to read base branch "${baseBranch}" (${refRes.status})`);
  const refData = await refRes.json();
  const baseSha = refData.object.sha;

  // 2. Create feature branch
  const branchName = `${payload.branch}-${Date.now().toString(36)}`;
  const createBranchRes = await fetch(`${api}/git/refs`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ ref: `refs/heads/${branchName}`, sha: baseSha }),
  });
  if (!createBranchRes.ok) {
    throw new Error(`Failed to create branch "${branchName}" (${createBranchRes.status})`);
  }

  // 3. Commit GPX file
  const gpxRes = await fetch(`${api}/contents/${payload.gpxPath}`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      message: `feat(route): add GPX ${payload.filename}`,
      content: toBase64Utf8(payload.gpxContent),
      branch: branchName,
    }),
  });
  if (!gpxRes.ok) throw new Error(`Failed to upload GPX file (${gpxRes.status})`);

  // 4. Commit submission metadata JSON
  const metaContent = JSON.stringify(
    { route: payload.route, sheetRow: payload.sheetRow, submittedAt: new Date().toISOString() },
    null,
    2
  );
  const metaRes = await fetch(`${api}/contents/${payload.submissionPath}`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      message: `feat(route): add submission metadata ${payload.slug}`,
      content: toBase64Utf8(metaContent),
      branch: branchName,
    }),
  });
  if (!metaRes.ok) throw new Error(`Failed to upload submission JSON (${metaRes.status})`);

  // 5. Open Pull Request
  const prRes = await fetch(`${api}/pulls`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      title: payload.prTitle,
      body: payload.prBody,
      head: branchName,
      base: baseBranch,
    }),
  });
  if (!prRes.ok) throw new Error(`Failed to open Pull Request (${prRes.status})`);
  const prData = await prRes.json();

  return {
    ok: true,
    mode: 'pat',
    prUrl: prData.html_url,
    branch: branchName,
    files: [payload.gpxPath, payload.submissionPath],
  };
}
