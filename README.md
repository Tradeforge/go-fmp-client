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
that transition yourself.

The reviewer checks drafts every 15 minutes. A later check verifies the
reviewed commit, target branch, linked ticket and open feedback before
marking the draft ready. Allow two cycles plus review time.

In the PR timeline, look for the reviewer bot’s Ready event. Open the CI run
started by that event and confirm **Lint** and **Run Go test** both ran and
passed on the reviewed commit. Earlier draft runs and skipped jobs do not
confirm this transition.

If the draft stays open, check the review summary for findings or missing
ticket context. Resolve outstanding feedback and conflicts. Keep private
ticket details out of this public repository. If the workflow changed or
the review looks current, ask a maintainer to check the automation. If you
converted the PR back to draft, mark it ready manually when you are done.
