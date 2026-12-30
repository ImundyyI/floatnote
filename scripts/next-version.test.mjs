import { describe, expect, it } from "vitest";
import { nextVersion, sourceBranch } from "./next-version.mjs";

describe("nextVersion", () => {
  it.each([
    [null, [], "0.1.0"],
    ["v0.1.0", ["fixes/crash"], "0.1.1"],
    ["v0.1.9", ["fixes/a", "fixes/b"], "0.1.10"],
    ["v0.1.3", ["dev"], "0.2.0"],
    ["v1.9.4", ["fixes/a", "dev"], "1.10.0"],
    ["v1.2.3", [null], "1.3.0"],
    ["v1.2.3", ["my-fixes/a"], "1.3.0"],
  ])("%s + %j = %s", (tag, branches, expected) => {
    expect(nextVersion(tag, branches)).toBe(expected);
  });
  it("rejects a tag that is not a release", () => {
    expect(() => nextVersion("v1.2", ["dev"])).toThrow("Not a release tag");
  });
});

describe("sourceBranch", () => {
  const pull = (ref, sha, base = "main", merged_at = "2026-01-01") => ({
    head: { ref }, base: { ref: base }, merge_commit_sha: sha, merged_at,
  });
  it("prefers the pull request that created the commit", () => {
    expect(sourceBranch([pull("dev", "x"), pull("fixes/a", "y")], "y")).toBe("fixes/a");
  });
  it("ignores unmerged pull requests and other base branches", () => {
    expect(sourceBranch([pull("a", "y", "dev"), pull("b", "y", "main", null)], "y")).toBeNull();
  });
});
