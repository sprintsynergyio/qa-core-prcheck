<h1 align="center">qa-core-prcheck</h1>

<p align="center">
  <strong>Run the Playwright tests a pull request can affect, and only those.</strong><br/>
  <strong>Diff • Select • Run • Check • Comment</strong><br/>
  <sub>A CLI, a GitHub Action, a GitLab CI component and a Jenkins pipeline that read a PR diff, pick the affected specs with a written reason for each, run them, suggest missing tests and publish one pass or fail summary.</sub>
</p>

<p align="center">
  <a href="https://github.com/sprintsynergyio/qa-core-prcheck/actions/workflows/ci.yml"><img src="https://github.com/sprintsynergyio/qa-core-prcheck/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://www.npmjs.com/package/@sprintsynergy/qa-core-prcheck"><img src="https://img.shields.io/npm/v/%40sprintsynergy%2Fqa-core-prcheck.svg" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/@sprintsynergy/qa-core-prcheck"><img src="https://img.shields.io/npm/dm/%40sprintsynergy%2Fqa-core-prcheck.svg" alt="npm downloads" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT license" /></a>
  <img src="https://img.shields.io/badge/node-%3E%3D22.6-339933?logo=node.js&logoColor=white" alt="Node 22.6 or newer" />
  <a href="https://x.com/sprintsynergyio"><img src="https://img.shields.io/badge/X-@sprintsynergyio-000000" alt="Follow on X" /></a>
</p>

<p align="center">
  <a href="#quick-start">Quick Start</a> · <a href="docs/reference.md#features">Features</a> · <a href="docs/reference.md#how-it-works">How it works</a> · <a href="docs/reference.md#diff-command">Commands</a> · <a href="docs/reference.md#github-action">GitHub Action</a> · <a href="docs/reference.md#gitlab-ci">GitLab</a> · <a href="docs/reference.md#jenkins">Jenkins</a> · <a href="https://www.npmjs.com/package/@sprintsynergy/qa-core-prcheck">npm</a>
</p>

<p align="center">
  Daily notes on Playwright testing and AI-written test suites: <a href="https://x.com/sprintsynergyio">@sprintsynergyio</a>
</p>
---

A CI agent for GitHub Actions, GitLab CI and Jenkins that reads a pull request or merge request diff, picks the Playwright tests the change can affect, runs only those, suggests missing tests and publishes one pass or fail summary before merge.

<table>
<tr>
<td width="33%" valign="top">

### Picks with reasons

Rules map changed files to specs through imports, tags and your config. Every pick carries a written reason, and CI, lockfile or config changes run the full suite.

</td>
<td width="33%" valign="top">

### One summary per PR

`check` runs only the picked specs and writes one Markdown summary: passed, failed or error, with a table per spec and suggested missing tests. The action keeps it in one sticky PR comment.

</td>
<td width="33%" valign="top">

### Advisory and safe

Advisory by default. Playwright always runs with `--forbid-only`. Optional LLM ranking is off by default, runs after Playwright has exited, and never changes what runs, the verdict or the exit code.

</td>
</tr>
</table>

Sticky comment on [pull request 6](https://github.com/sprintsynergyio/qa-core-prcheck/pull/6#issuecomment-7477514499), posted by `github-actions[bot]` from the pull request workflow (Actions run 47789129633). The image is a capture of that page. The footer says 0.2.1 because that commit's package version was 0.2.1.

![Sticky pull request comment from pull request 6](docs/pr-comment.png)

---

## Quick Start

In the repository that holds your Playwright tests (Node 22.6 or later, `@playwright/test` 1.60.0 or later):

```bash
npm install --save-dev @sprintsynergy/qa-core-prcheck@0.3.0
echo '{ "playwrightDir": "." }' > qa-core-prcheck.config.json
npx qa-core-prcheck select --base origin/main    # which specs the branch can affect, and why
npx qa-core-prcheck check --base origin/main     # pick, run and summarize
```

Set `playwrightDir` to the folder with your `playwright.config.ts`. On pull requests, use the action: see [Use From Another Repository](docs/reference.md#use-from-another-repository). The full install notes are in [Install](docs/reference.md#install). `@0.3.0` is the version in this repo. It is not on npm until the owner publishes it. Until then, `@0.2.1` is the published release.


Commands, the GitHub Action, GitLab CI, Jenkins, configuration and the release history are in [docs/reference.md](docs/reference.md). Release acceptance checks are in [docs/release-acceptance.md](docs/release-acceptance.md).

MIT. See [LICENSE](LICENSE).

---

<p align="center">
  <strong>Built by <a href="https://sprintsynergy.com">SprintSynergy</a></strong><br/>
  <sub>SprintSynergy is an AI-based QA automation company: AI testing agents plus our QA team.</sub><br/>
  <sub>Maintained by <a href="https://linkedin.com/in/sardar-usman">Muhammad Usman</a>.</sub>
</p>
