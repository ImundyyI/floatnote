/**
 * @file Works out the next release version from what was merged into main.
 * Run by the release workflow: `node scripts/next-version.mjs` prints a version such as `1.4.2`,
 * or nothing when no commit has landed since the last release.
 */
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

/**
 * Picks the next version.
 * @param {string | null} lastTag - The latest `vX.Y.Z` tag, or null before the first release.
 * @param {(string | null)[]} branches - The source branch of each merge since that tag, or null
 *   for a commit that did not come from a pull request.
 * @returns {string} The next version, without the leading `v`.
 */
export function nextVersion(lastTag, branches) {
  const match = /^v(\d+)\.(\d+)\.(\d+)$/.exec(lastTag ?? "v0.0.0");
  if (!match) throw new Error(`Not a release tag: ${lastTag}`);
  const [major, minor, patch] = match.slice(1).map(Number);
  // One merge that is not a fix is enough to make the whole release a minor one.
  const onlyFixes = branches.length > 0 && branches.every((b) => b?.startsWith("fixes/"));
  return onlyFixes ? `${major}.${minor}.${patch + 1}` : `${major}.${minor + 1}.0`;
}

/**
 * Finds which branch a commit on main was merged from.
 * @param {{ head: { ref: string }, base: { ref: string }, merged_at: string | null, merge_commit_sha: string }[]} pulls -
 *   The pull requests GitHub associates with the commit.
 * @param {string} sha - The commit on main.
 * @returns {string | null} The branch name, or null when no merged pull request matches.
 */
export function sourceBranch(pulls, sha) {
  const merged = pulls.filter((p) => p.merged_at && p.base.ref === "main");
  // A commit can also belong to other pull requests, so prefer the one that created it.
  return (merged.find((p) => p.merge_commit_sha === sha) ?? merged[0])?.head.ref ?? null;
}

/**
 * Runs a program and returns what it printed.
 * @param {string} program - The program to run.
 * @param {string[]} args - Its arguments.
 * @returns {string} Its output, trimmed.
 */
function run(program, args) {
  return execFileSync(program, args, { encoding: "utf8" }).trim();
}

/**
 * Reads the repository's history and prints the next version.
 * @returns {void}
 */
function main() {
  // --merged limits the search to main, and version sort puts v0.10.0 above v0.9.0.
  const tags = run("git", ["tag", "--merged", "HEAD", "--sort=-v:refname", "--list", "v[0-9]*"]).split("\n");
  const lastTag = tags.find((t) => /^v\d+\.\d+\.\d+$/.test(t)) ?? null;
  // First-parent lists each merge once, without the commits that came in with it.
  const range = lastTag ? `${lastTag}..HEAD` : "HEAD";
  const commits = run("git", ["rev-list", "--first-parent", range]).split("\n").filter(Boolean);
  if (commits.length === 0) return;

  const branches = lastTag
    ? commits.map((sha) =>
        sourceBranch(JSON.parse(run("gh", ["api", `repos/${process.env.GITHUB_REPOSITORY}/commits/${sha}/pulls`])), sha),
      )
    : [];
  console.log(nextVersion(lastTag, branches));
}

// Only when run directly, so that the tests can import this file.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
