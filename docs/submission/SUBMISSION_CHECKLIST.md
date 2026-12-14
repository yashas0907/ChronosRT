# Submission checklist

Deadline: before **16 Dec 2026, 12:30 AM IST**. Feature freeze: 10 Dec.

## Needs the owner (cannot be done by the agent)

- [x] `LICENSE` copyright holder set to "Yashas P. Phatak" (confirmed by the owner, 7 Dec).
- [x] Repository name `ChronosRT` and the push to GitHub approved by the owner (12 Dec).
- [ ] Record the demo video with `RECORDING_RUNBOOK.md`, under 3 minutes.
- [ ] Upload the video to **YouTube** and make it **public**.
- [ ] Create the Devpost entry, paste `DEVPOST.md`, fill in the repository and video links.
- [ ] Select the category **Developer Tooling & Host Tools** on the form.
- [x] Slide deck built: `ChronosRT-pitch.pptx` and `ChronosRT-pitch.pdf` (optional for Devpost).
- [ ] Confirm you are 18 or older and in an eligible country (Official Rules §3).
- [ ] Read the Official Rules once more before submitting, including anything on AI-assisted development.
- [ ] State whether you enter alone or as a team; a team needs a named representative.

## Official requirements (checked against qnx.devpost.com and /rules on 7 Dec 2026)

| Requirement | Status |
|---|---|
| Deadline 15 Dec 2026, 2:00 pm ET (= 16 Dec, 12:30 am IST) | open |
| Runs on or targets QNX 8.0; repo shows it genuinely builds/runs on QNX, not just named | met: `agent/`, `runs/` |
| Public repo with all source, assets, build and run instructions | met once pushed |
| Open-source licence detectable in the repo's About section | MIT `LICENSE` at root, standard text: check the About panel after pushing |
| Build and run instructions naming QNX version, target, toolchain | met: `DEVPOST.md` "Build and run", `docs/QNX_RUNBOOK.md` |
| Text description of features and functionality | met: `DEVPOST.md` |
| Explain the QNX use and point to files/functions/output | met: `DEVPOST.md` "Where to verify the QNX connection" |
| Video < 3 min, public on YouTube, shows the project functioning on its target | script has a live QNX scene, rehearsed 12 Dec; recording pending |
| No third-party trademarks or copyrighted music without permission | use no music; QNX naming only as the platform |
| New during the period (2 Nov to 15 Dec 2026) | met: development started 6 Dec 2026; the public repository is a later snapshot |
| English | met |
| Free access for testing until judging ends (29 Jan 2027) | keep the repo public and unchanged in substance |
| Optional bonus: Best Codelab/Tutorial needs a separate tutorial URL | not prepared |

## Repository (verify just before pushing)

- [ ] `git status` clean; nothing from `vm/`, `data/`, `.env*` or `*.db` tracked.
- [ ] `git ls-files | Select-String -Pattern 'key|pem|\.db|\.env'` shows no secrets.
- [ ] README images render (`docs/images/*.png`).
- [ ] `runs/` contains all 11 published benchmark runs with their `.provenance.txt` files, plus the test_core captures.

## Re-run before submitting

- [ ] `cd host/backend; uv run pytest`
- [ ] `cd host/dashboard; npm test; npm run build`
- [ ] Agent cross-compile for x86_64 and aarch64le with no warnings.
- [ ] `uv run chronos verify ..\..\runs\*.jsonl` (each run verified or verified-with-warnings, except
      runs flagged as flawed by design).
- [ ] The v4 gate command from `DEMO_SCRIPT.md` exits 1 with the numbers in the script.
- [ ] Optional: a fresh `.\scripts\qnx-vm.ps1 suite -Tag v5` if the VM is available; add the new
      runs to `runs/README.md`.

## Claims check

- [ ] Every QNX number in README, Devpost, deck and video matches `runs/` output.
- [ ] VM results are described as relative only, never as hardware real-time performance.
- [ ] No "AI-powered" claims; Intelligence is described as deterministic rules.
- [ ] Physical hardware is described as not tested.
