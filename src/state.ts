// The process's state: the sources loaded for the life of the process, by alias. load_source (P4) adds to it after
// the person's approval; a call to a source not in it is refused before anything is sent. The server writes no file.

export class SourceState {
  /** The aliases of the loaded sources. */
  readonly loaded = new Set<string>();
}
