# Workflow

Scope: branch, commit, PR, and integration rules for this repository.

## Development loop

1. Fetch the live default branch before starting or integrating: `git fetch origin`.
2. Create a topic branch from `origin/main`: `feat/<name>`, `fix/<name>`, or `chore/<name>`. Never commit to `main`.
3. Open an issue first for a large task; small tasks can go straight to a branch.
4. Make one focused change. Do not mix unrelated refactors, renames, or dependency updates into the same branch. Back up existing files before deleting or overwriting them, and preserve unrelated user work.
5. Run the checks in [verification.md](verification.md), then commit. Use a clear conventional commit message without automated bot trailers.
6. Push the branch and open a pull request against `main`. Fill in `.github/PULL_REQUEST_TEMPLATE.md`.

## Scope boundary

Development stops once a pull request is open. Review, security scanning, approval, merging, version bumps, tagging, npm publishing, and GitHub releases belong to the maintainer.

Do not run any of these as contributor work:

- `gh pr merge`, `gh pr review`, or closing an open pull request
- `git tag`, `npm publish`, or `gh release create`
- version bumps in `package.json` or release commits

Local checks before committing are developer work, not review.

## Integration

Integrate a branch by rebasing onto the live `origin/main`, then push with `--force-with-lease`. Do not create a merge commit.

When checking whether work is already merged, verify against live `origin/main`, not a cached ref:

```bash
git fetch origin
git diff --stat <branch> origin/main
```

An empty diff means the content is in `main`. With squash merges, the branch commits are not ancestors of `main`, so ancestry alone is misleading.

## External contributions

External contributors use the standard fork flow: fork `agirahman/righthand`, push the topic branch to the fork, and open a pull request against `main` on the upstream repository.
