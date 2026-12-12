# Contributing to ChronosRT

Thanks for helping. ChronosRT is a measurement tool, so the rules about **evidence** matter as
much as the rules about code.

## Development setup

| Part | Requirements | Commands |
|---|---|---|
| Backend (`host/backend`) | Python ≥ 3.11, [uv](https://docs.astral.sh/uv/) | `uv sync`, `uv run pytest` |
| Dashboard (`host/dashboard`) | Node.js 20.19+ | `npm install`, `npm test`, `npm run build` |
| Agent (`agent`), host simulator | a C11 compiler, `make` | `make sim` builds `chronos-agent` and `test_core` for POSIX |
| Agent, QNX | QNX SDP 8.0 (`qcc`) | `make ARCH=x86_64`, `make ARCH=aarch64le` from an SDP environment |
| QNX VM | VirtualBox 7.2, SDP 8.0 `mkqnximage` | see [docs/QNX_RUNBOOK.md](docs/QNX_RUNBOOK.md) |

Run the dashboard against a local API with `uv run chronos --db ../../data/demo.db demo`, then
`serve`, then `npm run dev` (Vite proxies `/api` to port 8000).

## Before you open a pull request

* `uv run pytest` passes in `host/backend`.
* `npm test` and `npm run build` pass in `host/dashboard`.
* Agent changes compile with `-Wall -Wextra` and **no warnings** for both QNX architectures, and
  `test_core` passes (on QNX if you changed anything QNX-specific).
* Verdict logic lives only in `report.evaluate()`. The CLI, API and reports must keep calling it,
  so they cannot disagree.
* Dashboard changes follow [DESIGN.md](DESIGN.md): tokens, status grammar (colour is never the only
  signal), keyboard focus and WCAG 2.2 AA contrast.

## Evidence rules (non-negotiable)

1. **`runs/` holds only files fetched from a QNX target** by `scripts/qnx-vm.ps1`. Never edit,
   regenerate or hand-write them; ingest re-checks their SHA256 hashes.
2. **Never mix synthetic and genuine data.** Synthetic scenarios are generated with
   `source: synthetic`, are hatched in the dashboard, and live in tests or the demo database only.
3. **Label the environment truthfully.** `--environment=vm` for any virtual machine; `hw` only on a
   physical board. VM timings are relative evidence, never real-time performance claims.
4. **Keep the measurement loop clean.** No allocation, I/O, networking, logging or analysis
   between releases. All analysis, including Chronos Intelligence, runs on the host after
   collection.
5. **Facts versus hypotheses.** A new Intelligence rule states a cause as fact only if it is
   measured; otherwise it is a labelled hypothesis with a recommendation that would test it.

## Secrets

Never commit keys, tokens, `.env` files, databases or VM images. `.gitignore` covers `vm/`,
`data/`, `*.db`, `.env*`, `*.pem`, `*.key` and SSH key names. The QNX VM key lives in the ignored
`vm/keys/`; `~/.ssh` is never used. Before committing, check with `git status` and
`git diff --cached --stat`.

## Licence

By contributing you agree that your contribution is licensed under the [MIT Licence](LICENSE).
