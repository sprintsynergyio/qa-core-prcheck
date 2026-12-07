// Shared library step. Load this repository as a Pipeline library and call qaCorePrcheck().
// The script is resources/qa-core-prcheck.sh, the same file as ci/prcheck.sh.
// Arguments become environment variables. The shell step is a fixed command, so a branch name
// cannot be spliced into it. The summary is printed by that script (the console log). This step
// also sets the build description to one line and archives the summary files.
// Jenkins has no merge request note API here. This step does not post to GitHub or GitLab.

def call(Map config = [:]) {
  def scriptText = libraryResource('qa-core-prcheck.sh')
  writeFile file: '.qa-core-prcheck.sh', text: scriptText
  def baseRef = config.baseRef == null ? '' : config.baseRef.toString()
  def targetBranch = config.targetBranch == null ? (env.CHANGE_TARGET ?: '') : config.targetBranch.toString()
  def root = config.root == null ? '.' : config.root.toString()
  def summaryFile = config.summaryFile == null ? 'prcheck-summary.md' : config.summaryFile.toString()
  def timeoutMinutes = config.timeoutMinutes == null ? '30' : config.timeoutMinutes.toString()
  def failOn = config.failOnTestFailure == null ? 'false' : config.failOnTestFailure.toString()
  def llm = config.llm == null ? 'false' : config.llm.toString()
  def cli = config.cli == null ? '' : config.cli.toString()
  withEnv([
    "BASE_REF=${baseRef}",
    "TARGET_BRANCH=${targetBranch}",
    "ROOT=${root}",
    "SUMMARY_FILE=${summaryFile}",
    "TIMEOUT_MINUTES=${timeoutMinutes}",
    "FAIL_ON_TEST_FAILURE=${failOn}",
    "LLM_ENABLED=${llm}",
    "PRCHECK_CLI=${cli}",
    'PRCHECK_PUBLISH=none',
  ]) {
    sh 'bash .qa-core-prcheck.sh'
  }
  def verdict = 'unknown'
  if (fileExists('prcheck-status.txt')) {
    for (def line : readFile('prcheck-status.txt').readLines()) {
      if (line.startsWith('verdict=')) {
        verdict = line.substring('verdict='.length())
      }
    }
  }
  currentBuild.description = "qa-core-prcheck: ${verdict}"
  archiveArtifacts artifacts: 'prcheck-summary.md,prcheck-selection.json,prcheck-results.json,prcheck-status.txt', allowEmptyArchive: true
}
