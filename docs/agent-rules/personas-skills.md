# Personas and skills

## Canonical personas

RightHand has six canonical personas. `mode: readonly` personas inspect and report; `mode: writer` personas implement in isolated Herdr lanes outside this repository, never a `wt/` directory inside it.

| Name | Mode | Role |
| --- | --- | --- |
| `palm` | readonly | Team Orchestrator |
| `index` | readonly | Software Architect |
| `pinky` | readonly | Scout and Blast-Radius Investigator |
| `middle` | readonly | Senior Code Reviewer |
| `thumb` | writer | Builder |
| `ring` | writer | Frontend Engineer |

Canonical source: `profiles/<name>.md`. Frontmatter key order is fixed: `name`, `role`, `description`, `mode`, `skills`, `output`.

- `mode` is `writer` or `readonly`.
- `output` is a list of `report`, or `report` and `review`; writer personas cannot declare `review`.
- Every skill named in `skills` must resolve to `skills/<name>/SKILL.md`.
- Quote a description containing a colon so the Command Code parser reads the frontmatter correctly.
- Fenced code blocks in profile bodies only use the allowed info strings: `markdown`, `json`, `text`, or `yaml`.

## Skills

Skills live in `skills/<name>/SKILL.md` in two layers: capability skills and SDLC skills. Each has YAML frontmatter with `name` and `description`; quote descriptions containing colons. Profiles reference skills by name, and `harness/common/commands.ts` derives persona completion lists from the profiles, so no per-harness autocomplete list needs editing.

When adding or changing a persona:

1. Edit or add `profiles/<name>.md` and validate its frontmatter and skill references.
2. Add or update `skills/<name>/SKILL.md` only when the capability itself changes.
3. If retiring a name, add the alias to both `harness/common/aliases.ts` and `bin/persona-aliases.js`.
4. Run `npm run build:agents` to regenerate `persona-prompts/*.md` and `.commandcode-mod/profiles/*.md`. Never generate into root `agents/`: Claude Code and Antigravity auto-discover that tree as subagent definitions, while RightHand personas run in the main session.

Installed harness copies are synchronized at runtime from `skills/` by `bin/harness.js` (`syncSkills`), which writes byte-identical files for manifests that declare a `skillsTarget` and leaves unrelated user skill directories untouched.

## Aliases and retired names

The eleven shipped legacy persona names, old role words, and common SDLC words resolve to the six canonical names through two mirrored tables:

- `harness/common/aliases.ts`
- `bin/persona-aliases.js`

If a persona is renamed or retired, update both tables. `test/validate-persona-aliases.cjs` asserts the tables agree and that every alias resolves case-insensitively and idempotently to a canonical name.

## Validation

`test/validate-profiles.cjs`, `test/validate-skills.cjs`, `test/validate-skill-sync.cjs`, `test/validate-persona-aliases.cjs`, and `test/validate-persona-config.cjs` cover frontmatter, referenced skills, sync behavior, and aliases. See [verification.md](verification.md) for running checks. See [security.md](security.md) before changing how a persona's mode restricts tool calls.
