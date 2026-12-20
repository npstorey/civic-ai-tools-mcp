# Changelog

All notable changes to this package are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- The package scaffold: TypeScript (strict, ESM, NodeNext) built from `src/` to `dist/`, exact dependency pins, and
  a `ci` workflow that runs `npm ci`, the build and the tests.
- The civic inventory vendored at version `2026-12-10.2` (hub tag `civic-inventory/2026-12-10.2`) with its `.sha256`
  sidecar, and a test that its canonical hash is the stated one.
- `loadInventory`: the vendored file's canonical hash, the router's manifest and router built over it, and version 1's
  callable entries with their count, derived from the file.
- The stdio server, the package's bin `civic-ai-tools-mcp`, on `@modelcontextprotocol/server` 2.6.0, with two tools
  that contact no source: `find_source`, the router's search over the callable entries, and `describe_source`, an
  entry's facts from the inventory. Both are annotated read-only and closed-world.
- The run's provenance line, on stderr at startup and at the end of every `describe_source` result: the inventory's
  id, version and canonical hash and the router's version, each marked when it is not the release's default.
- The `--inventory <path>` setting, for an inventory file of a person's own.
- Logs on stderr with tool names, sizes and counts only.

### Changed

- Node 22 or later.
