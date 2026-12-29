// The portal list's sources as the tests serve them, with no network: small files, and GitHub's answers for them.

/** The operator's list of hosts. */
export const HOSTS_TEXT = '# a comment\n\nopen.example.org\nother.example.org # a note\nbig.example.org\napi.example.org\n';
/** The server's own map of portals. */
export const MAP_TEXT = JSON.stringify({ portals: [{ api_url: 'https://api.mapped.example', api_url_aliases: ['https://mapped.example'] }] });

/** A row of the website's list. */
export const row = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 'x',
  name: 'Example City',
  url: 'https://open.example.org',
  platform: 'ckan',
  government_level: 'local',
  country_name: 'Canada',
  owner_name: 'City of Example',
  dataset_count: 0,
  status: 'active',
  ...over,
});

export interface GithubAnswers {
  /** The commit each branch is at, by its name. */
  readonly heads?: Readonly<Record<string, string>>;
  /** Files other than the usual ones, by `<commit>/<path>`. */
  readonly files?: Readonly<Record<string, string>>;
}

/** GitHub's answers, from this process: each commit's compare status, each branch's head, and the three files. */
export function githubStub(status: Readonly<Record<string, string>>, { heads = {}, files = {} }: GithubAnswers = {}): { readonly fetchImpl: typeof fetch; readonly urls: string[] } {
  const urls: string[] = [];
  const answer = (url: string): string | undefined => {
    const compared = /\/repos\/(.+)\/compare\/([^/?]+)\.\.\.([0-9a-f]{40})\?/.exec(url);
    if (compared !== null) {
      const said = status[`${compared[1]} ${compared[2]} ${compared[3]}`];
      return said === undefined ? undefined : JSON.stringify({ status: said });
    }
    const branch = /\/git\/ref\/heads\/([^/?]+)$/.exec(url)?.[1];
    if (branch !== undefined) return heads[branch] === undefined ? undefined : JSON.stringify({ object: { sha: heads[branch] } });
    if (url.includes('/commits?')) return JSON.stringify([{ commit: { committer: { date: '2026-01-02T03:04:05Z' } } }]);
    const other = Object.entries(files).find(([file]) => url.endsWith(`/${file}`));
    if (other !== undefined) return other[1];
    if (url.endsWith('/data/portals/ckan.json')) return JSON.stringify([row()]);
    if (url.endsWith('/scripts/allowed-domains.txt')) return HOSTS_TEXT;
    return url.endsWith('/src/portals.json') ? MAP_TEXT : undefined;
  };
  return {
    urls,
    fetchImpl: (input) => {
      urls.push(String(input));
      const body = answer(String(input));
      return Promise.resolve(new Response(body ?? '{}', { status: body === undefined ? 404 : 200 }));
    },
  };
}
