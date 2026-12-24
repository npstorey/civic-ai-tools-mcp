// The two servers this package can reach. Each has its own address and its own client: a request for a source goes only
// to the server the source runs on.

export type ServerKind = 'socrata' | 'ckan';
