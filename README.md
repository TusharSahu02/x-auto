# x-auto

Tech-content curation bot. Collects posts 3x/day from a watch-list (X, Reddit, HN, GitHub), rewrites them in your voice, and posts to X via drip tweets plus a daily roundup thread. Free to run.

## Docs
- [CLAUDE.md](CLAUDE.md): instructions for Claude Code
- [docs/PRD.md](docs/PRD.md): requirements
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): design, schema, schedules
- [docs/TASKS.md](docs/TASKS.md): build order
- [docs/SECURITY_AND_COMPLIANCE.md](docs/SECURITY_AND_COMPLIANCE.md): accounts, secrets, content rules

## Quickstart (after M0-M1 are built)
```bash
npm install
cp config.example.yaml config.yaml
cp .env.example .env
npm run collect          # dry-run
```

## Start with Claude Code
Open this folder and run `claude`, then paste:

> Read CLAUDE.md and all files in docs/. Start with M0 in docs/TASKS.md. Work one milestone at a time, run typecheck and tests after each, and stop for my review at the end of every milestone.
