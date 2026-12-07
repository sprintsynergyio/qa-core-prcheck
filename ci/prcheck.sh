#!/usr/bin/env bash
# Check, rank, print the summary, and optionally post the GitLab note.
# The GitLab component inlines this file. The Jenkins shared step runs it.
# Every input is an environment variable, used quoted. A branch name cannot break out of a quoted word.
# CI_JOB_TOKEN is unset before Node starts: a job token can read notes and cannot create them, and the
# tests under check must not see it. https://docs.gitlab.com/ci/jobs/ci_job_token/

set -uo pipefail

# The GitLab job writes this file in an earlier script item. A new shell does not keep its exports.
if [ -z "${PRCHECK_CLI:-}" ] && [ -f prcheck-cli.path ]; then
  PRCHECK_CLI="$(cat prcheck-cli.path)"
  export PRCHECK_CLI
fi

cli() {
  if [ -n "${PRCHECK_CLI:-}" ]; then
    node "$PRCHECK_CLI" "$@"
  else
    qa-core-prcheck "$@"
  fi
}

base="${BASE_REF:-}"
if [ -z "$base" ] && [ -n "${TARGET_BRANCH:-}" ]; then
  base="origin/${TARGET_BRANCH}"
fi
root="${ROOT:-.}"
summary="${SUMMARY_FILE:-prcheck-summary.md}"
timeout="${TIMEOUT_MINUTES:-30}"
publish="${PRCHECK_PUBLISH:-none}"
note="${NOTE:-true}"
fail_on="${FAIL_ON_TEST_FAILURE:-false}"
llm="${LLM_ENABLED:-false}"

gitlab_token="${PRCHECK_GITLAB_TOKEN:-}"
llm_key="${PRCHECK_LLM_API_KEY:-}"
unset PRCHECK_GITLAB_TOKEN PRCHECK_LLM_API_KEY CI_JOB_TOKEN GITLAB_TOKEN GITHUB_TOKEN NODE_AUTH_TOKEN

say() { printf '%s\n' "$1"; }

check_code=0
rank_code=0
note_code=0
ran_rank=0
ran_note=0
verdict=error

json="$(mktemp)"
rankjson="$(mktemp)"
trap 'rm -f "$json" "$rankjson"' EXIT

write_status() {
  printf 'verdict=%s\nexit-code=%s\n' "$verdict" "$check_code" > prcheck-status.txt
}

if [ -z "$base" ]; then
  say "qa-core-prcheck: no base ref. Set BASE_REF, or set TARGET_BRANCH so the ref is origin/ plus that branch."
  check_code=2
  write_status
  exit 1
fi
case "$base" in
  *[$'\n\r']*)
    say "qa-core-prcheck: the base ref contains a line break."
    check_code=2
    write_status
    exit 1
    ;;
esac
case "$timeout" in
  30|[12][0-9]|[1-9]) ;;
  *)
    say "qa-core-prcheck: timeout-minutes must be a whole number from 1 to 30."
    check_code=2
    write_status
    exit 1
    ;;
esac

cli check --base "$base" --root "$root" --summary-file "$summary" --timeout-minutes "$timeout" --skip-llm --json > "$json" || check_code=$?
verdict="$(node -e 'try { process.stdout.write(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).summary.verdict); } catch { process.stdout.write("error"); }' "$json")"

if [ "$llm" != "true" ]; then
  llm_key=""
elif [ "${#llm_key}" -gt 4096 ]; then
  say "qa-core-prcheck: LLM ranking is off: the API key is not a single token, so it was not used."
  llm_key=""
else
  case "$llm_key" in
    *[$'\n\r''%']*)
      say "qa-core-prcheck: LLM ranking is off: the API key is not a single token, so it was not used."
      llm_key=""
      ;;
  esac
fi

if [ -n "$llm_key" ]; then
  PRCHECK_LLM_API_KEY="$llm_key" cli rank --base "$base" --root "$root" --summary-file "$summary" --json > "$rankjson" || rank_code=$?
else
  cli rank --base "$base" --root "$root" --summary-file "$summary" --json > "$rankjson" || rank_code=$?
fi
ran_rank=1
unset PRCHECK_LLM_API_KEY || true

if [ -f "$summary" ] && grep -q '^::' "$summary"; then
  say "qa-core-prcheck: the summary contains a workflow command line and was not printed."
elif [ -f "$summary" ]; then
  cat "$summary"
fi

if [ "$publish" = "gitlab" ] && [ "$note" = "true" ]; then
  ran_note=1
  if [ -z "$gitlab_token" ]; then
    say "Skipped: PRCHECK_GITLAB_TOKEN is not set. A CI job token can read merge request notes and cannot create them, so the summary stays in the job log."
  else
    PRCHECK_GITLAB_TOKEN="$gitlab_token" cli gitlab-note --summary-file "$summary" || note_code=$?
    unset PRCHECK_GITLAB_TOKEN || true
  fi
fi

write_status

if [ "$check_code" = "2" ] || { [ "$ran_rank" = "1" ] && [ "$rank_code" != "0" ]; } || { [ "$ran_note" = "1" ] && [ "$note_code" != "0" ]; }; then
  rank_show=$rank_code
  note_show=$note_code
  if [ "$ran_rank" != "1" ]; then rank_show="skipped"; fi
  if [ "$ran_note" != "1" ]; then note_show="skipped"; fi
  say "qa-core-prcheck: a tool error stopped the check, the rank step or the note (check exit ${check_code}, rank exit ${rank_show}, note exit ${note_show}). See the log above."
  exit 1
fi
if [ "$check_code" = "1" ]; then
  if [ "$fail_on" = "true" ]; then
    say "qa-core-prcheck: a picked test failed."
    exit 1
  fi
  say "qa-core-prcheck: a picked test failed. The check is advisory, so this job passes."
  exit 0
fi
if [ "$check_code" != "0" ]; then
  say "qa-core-prcheck: check gave no known exit code (${check_code})."
  exit 1
fi
exit 0
