/** Read public GitHub metadata using fixed API endpoints; never run repository content. */
export async function githubInventory(input, request = fetch) {
  const match = /^https:\/\/github\.com\/([a-z\d-]{1,39})\/([a-z\d._-]{1,100})\/?$/i.exec(input?.trim());
  if (!match || ['.', '..'].includes(match[2])) throw new Error('Enter a public github.com repository URL.');
  const base = 'https://api.github.com/repos/' + match[1] + '/' + match[2];
  const signal = AbortSignal.timeout(8000);
  async function read(path) {
    const response = await request(base + path, { signal, redirect: 'error', credentials: 'omit',
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'IsAgentReady-repository-review' } });
    if (!response.ok) throw new Error('GitHub repository metadata unavailable');
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > 2 * 1024 * 1024) throw new Error('Repository tree exceeds review limit');
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }
  const revision = await read('/commits?per_page=1');
  const sha = revision[0]?.sha;
  const tree = revision[0]?.commit?.tree?.sha;
  if (![sha, tree].every(value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value))) throw new Error('No repository revision available');
  const manifest = await read('/git/trees/' + tree + '?recursive=1');
  if (manifest.truncated !== false || !Array.isArray(manifest.tree)) throw new Error('Incomplete GitHub tree');
  const paths = manifest.tree.filter(item => item.type === 'blob' && ['100644', '100755'].includes(item.mode)).map(item => item.path);
  if (paths.some(path => typeof path !== 'string' || /[\r\n\0]/.test(path))) throw new Error('Unsupported Git path');
  return { inventory: paths.join('\n'), revision: sha };
}
