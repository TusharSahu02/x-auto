
# x-auto

> **Free serverless deployment:** see [docs/SERVERLESS_DEPLOYMENT.md](docs/SERVERLESS_DEPLOYMENT.md) for GitHub Actions + Cloudflare Workers/D1/Pages, Telegram webhook approval, OpenRouter free-model setup and seven-day retention.

Tech-content curation bot. Collects posts 3x/day from a watch-list (X, Reddit, HN, GitHub), rewrites them in your voice, and posts to X via drip tweets plus a daily roundup thread. Free to run.

## Docs
- [CLAUDE.md](CLAUDE.md): instructions for Claude Code
- [docs/PRD.md](docs/PRD.md): requirements
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): design, schema, schedules
- [docs/TASKS.md](docs/TASKS.md): build order and milestone checklist
- [docs/DEVELOPMENT_MEMORY.md](docs/DEVELOPMENT_MEMORY.md): durable project context, decisions, guardrails, and next steps
- [docs/SECURITY_AND_COMPLIANCE.md](docs/SECURITY_AND_COMPLIANCE.md): accounts, secrets, content rules

## Quickstart
Use the project-pinned Node version before installing dependencies:
```bash
nvm install 22
nvm use 22
npm install
cp config.example.yaml config.yaml
cp .env.example .env
npm run collect          # dry-run
```

## Start with Claude Code
Open this folder and run `claude`, then paste:

> Read CLAUDE.md and all files in docs/. Start with M0 in docs/TASKS.md. Work one milestone at a time, run typecheck and tests after each, and stop for my review at the end of every milestone.