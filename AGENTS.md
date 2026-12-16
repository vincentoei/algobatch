## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues. Read `docs/agents/issue-tracker.md` before tracker operations.

### Triage labels

Use the five default triage labels. Read `docs/agents/triage-labels.md` when applying triage roles.

### Domain docs

Use a single-context layout. Read `docs/agents/domain.md` before exploring the codebase.

## Commit messages

Agents must follow [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/) when creating commits.

```text
<type>[optional scope][!]: <description>

[optional body]

[optional footer(s)]
```

- Use `feat` for new features and `fix` for bug fixes. Other types may describe the work, such as `docs`, `refactor`, `test`, `chore`, `build`, `ci`, `perf`, `style`, or `revert`.
- Use lowercase types consistently in this repo. Add an optional scope naming the affected area, such as `fix(auth): ...`.
- Write a concise description after the colon and space. Repo style: use the imperative, such as `add` or `fix`.
- Separate the optional body and footers with blank lines. Use the body to explain motivation and relevant consequences.
- Mark breaking changes with `!` immediately before the colon or an uppercase `BREAKING CHANGE: <explanation>` footer, or both. When using only `!`, describe the breaking change in the description.
- Use trailer-style footers for references, such as `Refs: #123`.
- Keep each commit focused; split unrelated changes when practical.

Examples:

```text
feat(bookings): add cancellation window
fix(auth): reject expired sessions
docs: configure agent skills
feat(api)!: require a tenant ID for booking requests
```
