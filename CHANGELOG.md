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
