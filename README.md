# Proofline

**Evidence-based review for AI-generated code.** Proofline runs a real browser audit of an AI-authored change, captures browser evidence, detects regressions, runs an accessibility scan, and gives the developer a bounded repair task for Codex.

```mermaid
flowchart LR
  A[Git baseline and candidate] --> B[Impact-aware journey selection]
  B --> C[Isolated local worktrees]
  C --> D[Playwright browser evidence]
  D --> E[Trace, visual diff, a11y, console]
  E --> F[PR verdict and repair brief]
  F --> G[Fresh re-verification]
  G --> H[Approved visual baseline]
```

## Judge quick start

 A user needs only **Git**, **Node.js 20+**, and an internet connection for Playwright's one-time Chromium download. No account, API key, database, or environment variable is required.

```bash
git clone <your-public-repository-url>
cd proofline
npm ci
npx playwright install chromium
npm run demo:setup
npm start
```

Open `http://localhost:4173`, then select **Run real sample audit**. The first run is intentionally **blocked**: the candidate visually resembles the baseline but keyboard users cannot complete checkout. Select **Apply worktree repair** and let Proofline rerun the evidence. The second result is **Evidence ready, 100/100**.

Proofline creates two isolated Git worktrees from the included Northstar storefront, starts each version on its own local port, and audits the actual AI-candidate change. The demo is fully runnable without another repository, account, API key, or environment variable.

### What judges should expect

| Stage | Expected result |
| --- | --- |
| First sample audit | **MERGE BLOCKED**; Checkout completion fails with Enter; retry marks the failure reproducible. |
| Evidence panel | Baseline/candidate screenshots and a visual overlay. The UI is deliberately similar because the regression is primarily semantic and keyboard-related. |
| Apply worktree repair | Repairs only a disposable candidate worktree, never the source demo or a judge's project. |
| Rerun | **EVIDENCE READY**, 100/100, and both affected journeys pass. |

If a previous run is already green, stop the current Proofline process with `Ctrl+C`, start it again, and rerun the sample. Each new server process starts with a fresh, intentionally broken candidate worktree.

### Public repository note

Commit the source files, `package-lock.json`, `.github/workflows`, and documentation. Do **not** commit `node_modules`, `artifacts`, or generated nested demo Git metadata. A clean clone has no nested demo history; `npm run demo:setup` creates the needed local-only baseline and candidate commits automatically.

To exercise real Git diff support, select **Add local project**, click **Use demo-style values**, then select **Save and run audit**. The setup command reconstructs the fixture's local baseline and candidate commits after cloning from GitHub.

## Run locally

```powershell
cd proofline
npm.cmd ci
npx.cmd playwright install chromium
npm.cmd run demo:setup
npm.cmd start
```

Open `http://localhost:4173`, then select **Run real sample audit**.

## Audit another local web project

You can begin with only the repository path: select **Add local project**, paste the path, and select **Discover project**. Proofline inspects the local folder and proposes the project name, current Git comparison, framework, start command, likely routes, test selectors, changed files, and the best matching journey from `proofline.json`. Review or adjust the proposed values before starting the audit.

1. Start the baseline and candidate versions of your web app on separate local ports. For example, run the baseline at `http://localhost:3000` and the changed version at `http://localhost:3001`.
2. In Proofline, select **Add local project**.
3. Give the project and critical journey a name, then enter the candidate URL. Add the baseline URL when you want before/after evidence.
4. Set the page path, optional action selector and key, plus the selector that should be visible after the journey succeeds.
5. Optionally add the repository path plus a baseline and candidate Git ref, such as `main` and `HEAD`.
6. Select **Save and run audit**. The profile is saved in your browser for the next audit.

For example, a checkout journey can use `/checkout`, `#place-order`, `Enter`, and `#confirmation`. Proofline only accepts `localhost` or `127.0.0.1` targets and never uploads or executes your repository.

Flutter projects can use this flow when running as Flutter Web. Native Android and iOS testing requires a future mobile runner.

## Git-aware evidence and journey selection

When a repository path and two Git refs are supplied, Proofline runs `git diff --name-status` locally and shows the real changed files in the report. It never sends the repository or its diff to a remote service.

Add an optional `proofline.json` to map changed files to the journey that should be tested:

```json
{
  "journeys": [
    {
      "name": "Checkout completion",
      "files": ["src/components/CheckoutButton.js", "src/pages/Checkout.js"],
      "path": "/checkout",
      "actionSelector": "#place-order",
      "key": "Enter",
      "expectedSelector": "#confirmation"
    }
  ]
}
```

Proofline selects the mapped journey with the most changed-file matches and explains that choice in the report. It also produces a pixel-level baseline/candidate overlay whenever both local URLs are supplied.

## Evidence bundles

Each completed report provides **Export Markdown**, **Export JSON**, and a copyable **PR comment**. The bundle includes the Git change surface, selected journey and reason, browser checks, accessibility findings, artifact links, visual-diff statistics, debugging timeline, local-first privacy statement, and Codex repair brief.

Every audit also records a Playwright trace. Select **Download trace**, then replay it locally with:

```bash
npx playwright show-trace candidate-trace.zip
```

The impact panel also reports **evidence coverage gaps**: changed files with no `proofline.json` journey mapping. This turns an untested AI change into a visible, actionable risk instead of a silent omission.

## Team workflow: verdict, budget, and baselines

Proofline translates evidence into one of three PR decisions: **BLOCKED**, **NEEDS REVIEW**, or **READY TO MERGE**. A failed browser, accessibility, or console check blocks the merge. Passing evidence with unmapped files asks for human review. Complete passing evidence is ready to merge.

It also explains its **risk-based test budget**. Checkout, payment, authentication, permission, and security changes receive the comprehensive evidence suite. Lower-risk changes still get a journey check and browser health evidence, but the report explains the decision instead of pretending every change deserves the same depth.

After a passing audit, select **Approve visual baseline**. Proofline stores that candidate screenshot locally under `artifacts/approved-baselines`; the next local audit compares against it. Approval never rewrites Git history, source files, or a remote environment.

Proofline retains the latest 20 approved visual baseline versions for each local project. The newest becomes the active comparison image, while prior approvals remain local history for auditability.

The **Debugging timeline** joins the Git surface, selected journey, visual comparison, browser result, accessibility result, console result, and final verdict in the order a reviewer needs to investigate.

## Record a journey once

Select **Record journey**, enter the URL of a locally running page, and complete the critical flow in the embedded recorder. Proofline records element selectors plus click or Enter/Space actions, but never captures typed input values. Select **Mark success element** on the final UI state, then either use the recording in the local profile or copy a starter `proofline.json` entry.

The recorder is intentionally limited to `localhost`, `127.0.0.1`, and `::1`. It is designed for a developer's local app and does not relay the page, source code, or interaction data to a remote service.

## Affected-journey matrix and retry confidence

When multiple `proofline.json` journeys map to the changed Git files, Proofline runs the selected primary journey plus every other affected journey. The report displays the resulting matrix so reviewers can see which flows were actually exercised.

If a primary journey fails, Proofline repeats it in a new browser context. A second failure is marked **reproducible** and blocks the merge. A passing retry is marked **possibly flaky**, produces **NEEDS REVIEW**, and never auto-approves a visual baseline.

## GitHub pull-request verdict

The included workflow is a usable PR integration, not a mock. On a pull request it runs the sample audit, creates a GitHub check through the workflow job, uploads evidence artifacts, and posts the generated `proofline-evidence.pr.md` verdict as a PR comment. It also emits GitHub workflow annotations on the affected changed-file surface for blocked, flaky, unmapped, and passing evidence. The workflow uses GitHub's built-in `GITHUB_TOKEN` with only `contents: read` and `pull-requests: write` permissions.

For a real repository, replace the sample CLI command with your configured Proofline audit command. The dashboard's **Copy PR comment** action uses the identical Markdown, so local reviewers and CI communicate the same decision.

## Local-first privacy

Proofline accepts only local app URLs. It reads the Git diff, runs browser automation, stores screenshots and Playwright traces, and creates the evidence bundle on the developer's computer. It does not upload repository code, screenshots, or audit artifacts. The repair prompt is local text; the developer decides whether to share it with Codex.

## CLI and CI

Run the complete real sample flow from the command line:

```bash
node bin/proofline-cli.mjs audit --sample --apply-repair --output artifacts/proofline-evidence
```

After an audit, emit the same GitHub workflow annotation locally with:

```bash
npm run ci:annotate
```

For another local project, start the baseline and candidate apps first, then provide their URLs and Git refs:

```bash
node bin/proofline-cli.mjs audit --repo C:\Projects\my-app --baseline main --candidate HEAD --baseline-url http://localhost:3000 --candidate-url http://localhost:3001 --journey "Checkout completion" --action "#place-order" --expect "#confirmation"
```

The included [GitHub Actions workflow](.github/workflows/proofline-sample.yml) runs the sample evidence loop on pull requests and uploads the exported Markdown and JSON bundle as a build artifact.

## Repair and reverify

When an audit is blocked, Proofline produces a bounded repair brief. Copy it into Codex, let Codex fix the local app, then select **Rerun evidence** to run the exact same journey again. A passing rerun changes the report to **Evidence ready**.

The built-in Northstar demo also includes **Apply demo repair**. It is a transparent, prepared fixture repair for demonstrating the complete loop: blocked evidence, repair, and a fresh green verification. It does not modify a user project. For a real project, Codex makes the code change and Proofline only performs the re-verification.

## What the demo proves

The included `examples/northstar-storefront` is a real local web app with an accessible baseline commit and an AI-candidate commit. The candidate change replaces a semantic `<button>` with a clickable `<div>` and removes an input label. It intentionally preserves most of the visual design while preventing keyboard users from completing checkout. Proofline locates the named demo commits, creates detached worktrees, starts each app, and performs the following checks in a fresh Chromium browser:

- Baseline checkout completion with the Enter key
- Candidate checkout completion with the Enter key
- Before and after full-page screenshots
- Axe accessibility scan
- Browser console capture

It then renders the raw evidence in the product report. **Apply worktree repair** modifies only the disposable candidate worktree and proves the fresh green result; it never modifies the source example or a user project. The app deliberately audits locally running web apps; executing arbitrary remote repositories must use a properly isolated runner and is outside this hackathon MVP.
