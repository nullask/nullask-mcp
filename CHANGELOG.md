# Changelog

## v0.11.4

- Use nullask-decoys v0.13.0. The decoys of `make_decoys` and `nullask-proxy` copy the pairs that people trade now, so the real request is harder to guess.

## v0.11.3

- Use nullask-decoys v0.12.0. The real request is harder to guess.

## v0.11.2

- Use nullask-decoys v0.11.0. A decoy now looks the same as the real request.

## v0.11.1

- Fix: `npx` used two versions of one package, so nullask-proxy did not start.

## v0.11.0

- Add `nullask-proxy`: one URL between your agent and its providers.

## v0.10.0

- Use the v0.10 tools.
- Remove viem.

## v0.1.0

- Five read-only tools: `leak_test`, `mask_text`, `unmask_text`, `make_decoys`, `mirror_quote`.
