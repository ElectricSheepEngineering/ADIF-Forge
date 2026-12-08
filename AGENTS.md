## Agent skills

### Issue tracker

Issues and specs live as GitHub issues on ElectricSheepEngineering/ADIF-Forge. See `docs/agents/issue-tracker.md`.

### Triage labels

Five default labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

### Commits

Every commit subject is a Conventional Commit. `fix:` bumps the patch version, `feat:` bumps the minor version, and `feat!:` or a `BREAKING CHANGE:` footer bumps the major version. `chore:`, `docs:`, `refactor:`, `test:`, and `ci:` do not cut a release by themselves. release-please versions from `master`. See the Releases section of `README.md`.
