# Notices

Agy Design Studio (`agy-plugin-design`) is distributed under two open-source
licenses:

## MIT License — Agy-Daddy Host Shell & Adapter

- All Agy-Daddy plugin host adapter code, workspace resolver, isolated-world
  renderer, local host shell server, runtime manager, verification scripts,
  and tests (`src/*` excluding `src/vendor/*`, `tools/*`, `scripts/*`,
  `locales/*`, `test/*` excluding `test/vendor/*`) are licensed under the
  **MIT License** (see `LICENSE`).

## Apache License 2.0 — Open Artifacts Harness SDK & Runtime

- `src/vendor/harness-kit.mjs`, `src/vendor/harness-embed.mjs`, and
  `test/vendor/harness-testing.mjs` are bundled from
  `@openartifactsai/harness-kit` (https://github.com/openartifactsai/open-artifacts)
  under the **Apache License, Version 2.0** (see `vendor/LICENSE.open-artifacts`
  and `vendor/NOTICE.open-artifacts`).
- The `@openartifactsai/cli` runtime downloaded on demand or imported offline
  according to `vendor/runtime-manifest.json` (verified by SHA-512 integrity)
  is also licensed under the **Apache License, Version 2.0**.
