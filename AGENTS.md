# Project collaboration preferences

- Pull before editing; preserve uncommitted work.
- Keep animated transitions smooth in both directions. Check interrupted and consecutive interactions, synchronize moving elements and respect reduced motion.
- Commit completed, verified changes locally. Do not push unless the user explicitly asks.
- Keep the UI visually polished and professional in future changes. Place controls beside the content they affect, use consistent spacing/typography/theme tokens, and check responsive and keyboard-accessible behavior.

- With future edits, keep the in-page instructions and README aligned with actual behavior; update affected guidance in the same change.
- For future suggestions and edits, review foreseeable pitfalls and feature interactions, address relevant risks with safeguards and focused validation, and report unresolved limitations. Preserve the agreed scope rather than silently implementing other queued work.

- Ask for clarification when the intended behavior or appearance is uncertain, including small ambiguities.
- Look for related or parallel interactions, including the reverse of a requested action. Run any proposed companion changes by the user before implementing them.
- For requested changes, identify the observable outcome and run checks that exercise it. Add a focused regression check when it will catch a meaningful failure that existing checks miss. Use the browser suite for user-facing interactions and appearance.
- For visual changes, check intermediate states as well as the finished view. Exercise both directions of transitions on desktop and mobile. Use measurable browser assertions for likely visual regressions and inspect screenshots for issues those assertions miss.
- Record standing preferences and instructions for future work in this file when the user gives them.
- Before changing a feature, identify the existing interactions it affects and verify they still work alongside the new behavior. Ask about visual details such as connector style before changing an established design.
- Give every new and existing button a useful popup description on hover and keyboard focus. Use aria-description with ButtonHint and check that hints appear above dialogs and fullscreen content.
- Review README on every change and update it alongside affected behavior, controls, setup or workflows.
- Keep one user-facing CHANGELOG.md entry per push, grouping local changes under Unpushed. Before an authorized push, review the complete outgoing range, finalize that section with the date and branch, and include it in the push. Do not push solely to publish documentation.
- Review every feature from the user's perspective. Check what people will think each control does, whether they can see its current state, and how they can undo or recover from an action. Verify those expectations in context.

## Selective delegation

For every relatively large task, use the relevant project roles in `.codex/agents/`. Keep straightforward tasks with the main agent. Give each role a bounded question and scope.

- `feature_investigator` traces behavior, affected interactions and open decisions before changes.
- `ui_accessibility_reviewer` checks controls, layout, accessibility, hints and recovery.
- `regression_test_investigator` maps coverage and recommends checks. Assign test implementation explicitly with file ownership.
- `independent_change_reviewer` reviews the complete proposed diff and guidance before sign-off.

The main agent integrates work, resolves findings, asks the user about ambiguities, performs final verification and handles commits. Keep the user's scope, privacy and quota restrictions in every assignment.
