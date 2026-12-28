# fmp-client

This is a Go library for the [FMP API](https://financialmodelingprep.com/developer/docs/).

## Installation

```bash
    go get go.tradeforge.dev/fmp@latest
```

## Example Usage

See the [playground](playground) directory for examples.

## Automatic Ready for contributors

If you have write access, open a draft from a branch in this repository
against `main`. Apply the `draft-first` label when you want the reviewer to
mark it ready for review after a clean review. Leave the label off to manage
that transition yourself. Forks and unlabelled PRs use ordinary CI.

On an enrolled draft, **Review admission** runs without starting Go tooling.
Apply the label before pushing changes. CI can still finish a run that
started before enrollment. A new push cancels the earlier PR run.

The reviewer checks drafts every 15 minutes. A later check verifies the
reviewed commit, target branch, linked ticket and open feedback before
marking the draft ready. Allow two cycles plus review time.

One commit can have two green CI runs. On an enrolled draft, the required
checks can still show as pending because the skipped jobs have different
names. GitHub Actions can show the full name expression for a skipped job,
including `needs.review`, instead of the short label. Compare the job
results in both runs for the reviewed commit.

| Run | Review admission | Lint job | Go test job |
| --- | --- | --- | --- |
| Enrolled draft awaiting review | Passed | Skipped | Skipped |
| Successful run after automatic Ready | Passed | Lint (passed) | Run Go test (passed) |

Find the reviewer bot’s Ready event in the PR timeline. In the run it
started, verify that **Lint** passed before **Run Go test** started.
Only the second row confirms that the Go tests ran and passed.

If you push after automatic Ready, the first run can fail while review is
pending. Wait for the reviewer bot’s CI authorization comment to show the
new commit and an unexpired timestamp. Choose **Re-run all jobs** on that
commit. If authorization expires, wait for the next refresh.

**Re-run failed jobs** works for ordinary PRs. Before checking out PR
code, each job targeting `main` from this repository rechecks enrollment
and authorization, even on the first attempt. If authorization expires
while a job waits for a runner or lint, the job stops before checkout.

If `main` advanced after the run started, a retry still uses the original
base commit. Update your branch with the latest `main` or push a new commit
to trigger a fresh run. Wait for the reviewer bot to authorize that new
commit, then choose **Re-run all jobs** on the new run.

If the draft stays open, check the review summary for findings or missing
ticket context. Resolve outstanding feedback and conflicts. Keep private
ticket details out of this public repository. If the workflow changed or
the review looks current, ask a maintainer to check the automation. If you
converted the PR back to draft, automatic Ready will not repeat. To return
to ordinary CI, remove the label before marking it ready manually.

### Run the review checks locally

From the repository root, use Node.js 24 and npm to run the same review
checks as the **Lint** job.

```sh
cd .github/ci
npm ci --ignore-scripts --no-audit --no-fund
node --test ./*.test.mjs
```

These tests use fixtures to check admission decisions and workflow conditions.
They do not run the Go suite. To verify that the bot marked the draft ready
and GitHub recorded each required job once, compare the two Actions runs
for the same commit using the table above.
