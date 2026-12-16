# GitHub Issues

Keep Algobatch specifications and implementation tickets in [vincentoei/algobatch](https://github.com/vincentoei/algobatch/issues). Use the GitHub CLI. Before the first write, check `gh repo view --json nameWithOwner`. Target only `vincentoei/algobatch`. Use `--repo vincentoei/algobatch` to select it explicitly.

**PRs as a request surface: no.**

## Issue operations

- Publish a spec or ticket with `gh issue create --title "<title>" --body-file <file>`. Apply the appropriate [triage label](triage-labels.md).
- Fetch a ticket with `gh issue view <number> --json number,title,body,labels,comments`.
- List open issues with `gh issue list --state open --json number,title,labels`. Filter with `--label` as needed.
- Comment with `gh issue comment <number> --body-file <file>`.
- Change labels with `gh issue edit <number> --add-label <label>` or `--remove-label <label>`.
- Post the resolution before closing with `gh issue close <number>`.

## Parent issues and blockers

Use native GitHub sub-issues for tickets under a spec. Use native dependencies for work that must finish first. A ticket is unblocked when all blockers are closed.

Use `gh issue edit <parent> --add-sub-issue <child>` and `gh issue edit <child> --add-blocked-by <blocker>` when supported. For older CLI versions, use these API operations. Obtain the child or blocker database ID with `gh api repos/vincentoei/algobatch/issues/<number> --jq .id`.

```sh
gh api --method POST repos/vincentoei/algobatch/issues/<parent>/sub_issues -F sub_issue_id=<child-db-id>
gh api --method POST repos/vincentoei/algobatch/issues/<child>/dependencies/blocked_by -F issue_id=<blocker-db-id>
gh api repos/vincentoei/algobatch/issues/<number> --jq .issue_dependencies_summary.blocked_by
```

If native links are unavailable, record `Part of #<parent>` and `Blocked by: #<number>` in the child body. Check each listed blocker before starting.

## Wayfinding

Use a single `wayfinder:map` issue and child issues labeled by type. In map order, select the first open, unassigned child with no open blockers. Claim it with `gh issue edit <number> --add-assignee @me`. Comment with the answer, close the child and link the decision from the map.
