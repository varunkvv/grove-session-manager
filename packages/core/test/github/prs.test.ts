import { describe, expect, it } from "vitest";
import {
  type BranchRef,
  checksQuery,
  chunk,
  mergedKey,
  mergedQuery,
  type PrRef,
  parseFailingChecks,
  parseGithubRemote,
  parseMergedResponse,
  parsePrInfo,
  parsePrResponse,
  parsePrUrl,
  prDetail,
  prInfoQuery,
  prQuery,
  prState,
} from "../../src/github/prs.ts";

const ref = (url: string) => parsePrUrl(url) as PrRef;

// what gh printed on 2026-10-25 for a real PR beside a repo that is not there (it exited 1)
const PARTIAL = JSON.stringify({
  data: {
    r0: {
      p141091: {
        number: 141091,
        url: "https://github.com/Appboy/platform/pull/141091",
        title: "CDIT-1239: turn off google auth methods flag in GCS source e2e",
        state: "CLOSED",
        isDraft: false,
        mergedAt: null,
        updatedAt: "2026-09-25T16:48:11Z",
        reviewDecision: "REVIEW_REQUIRED",
        commits: { nodes: [{ commit: { statusCheckRollup: { state: "SUCCESS" } } }] },
      },
    },
    r1: null,
  },
  errors: [{ type: "NOT_FOUND", path: ["r1"], message: "Could not resolve to a Repository" }],
});

const open = (o: Record<string, unknown> = {}) => ({
  state: "OPEN",
  isDraft: false,
  mergedAt: null,
  reviewDecision: null,
  commits: { nodes: [{ commit: { statusCheckRollup: { state: "SUCCESS" } } }] },
  ...o,
});
const rollup = (state: string | null) => ({
  commits: { nodes: [{ commit: { statusCheckRollup: state ? { state } : null } }] },
});

describe("parsePrUrl", () => {
  it("reads a github link, enterprise hosts too", () => {
    expect(parsePrUrl("https://github.com/o/r.js/pull/12")).toEqual({
      host: "github.com",
      owner: "o",
      repo: "r.js",
      number: 12,
      url: "https://github.com/o/r.js/pull/12",
    });
    expect(parsePrUrl("https://git.corp.io/a/b/pull/3")?.host).toBe("git.corp.io");
  });

  it("anything else, or a name that could leave the query's quotes, is no PR", () => {
    expect(parsePrUrl("https://github.com/o/r/issues/1")).toBeNull();
    expect(parsePrUrl('https://github.com/o"){x}/r/pull/1')).toBeNull();
    expect(parsePrUrl("http://github.com/o/r/pull/1")).toBeNull();
  });
});

describe("prQuery", () => {
  it("aliases a repo once with each of its PRs under it", () => {
    const q = prQuery([
      ref("https://github.com/o/r/pull/1"),
      ref("https://github.com/o/r/pull/2"),
      ref("https://github.com/o/s/pull/1"),
    ]);
    expect(q).toContain('r0: repository(owner: "o", name: "r") { p1: pullRequest(number: 1)');
    expect(q).toContain("p2: pullRequest(number: 2)");
    expect(q).toContain('r1: repository(owner: "o", name: "s")');
    expect(q).toContain("updatedAt reviewDecision");
  });

  it("chunks at 20", () => {
    expect(chunk(Array.from({ length: 45 }, (_, i) => i)).map((c) => c.length)).toEqual([
      20, 20, 5,
    ]);
  });
});

describe("parsePrResponse", () => {
  const refs = [
    ref("https://github.com/Appboy/platform/pull/141091"),
    ref("https://github.com/Appboy/nope-not-real/pull/1"),
  ];

  it("reads the data beside a NOT_FOUND, and says which were missing", () => {
    const out = parsePrResponse(PARTIAL, refs);
    expect(out?.found.get(refs[0]?.url as string)).toEqual({
      title: "CDIT-1239: turn off google auth methods flag in GCS source e2e",
      state: "closed",
      review: "required",
      rollup: "SUCCESS",
      updatedAt: Date.parse("2026-09-25T16:48:11Z"),
    });
    expect(out?.missing).toEqual([refs[1]?.url]);
  });

  it("empty stdout, a 502 page or an error with no data is nothing at all", () => {
    expect(parsePrResponse("", refs)).toBeNull();
    expect(parsePrResponse("<html>502 Bad Gateway</html>", refs)).toBeNull();
    expect(parsePrResponse('{"message":"Bad credentials"}', refs)).toBeNull();
  });

  it("the same PR linked in another case gets the same answer", () => {
    const twins = [
      ref("https://github.com/appboy/platform/pull/141091"),
      ref("https://github.com/Appboy/platform/pull/141091"),
    ];
    const out = parsePrResponse(PARTIAL, twins);
    expect(out?.found.size).toBe(2);
    expect(out?.missing).toEqual([]);
  });
});

describe("prState", () => {
  it("merged > closed > draft > failing > pending > ready", () => {
    expect(prState(open({ state: "MERGED", isDraft: true }))).toBe("merged");
    expect(prState(open({ state: "CLOSED", isDraft: true }))).toBe("closed");
    expect(prState(open({ isDraft: true, ...rollup("FAILURE") }))).toBe("draft");
    expect(prState(open(rollup("FAILURE")))).toBe("failing");
    expect(prState(open(rollup("ERROR")))).toBe("failing");
    expect(prState(open({ reviewDecision: "CHANGES_REQUESTED" }))).toBe("failing");
    expect(prState(open(rollup("PENDING")))).toBe("pending");
    expect(prState(open(rollup("EXPECTED")))).toBe("pending");
    expect(prState(open(rollup(null)))).toBe("pending");
    expect(prState(open())).toBe("ready");
  });
});

describe("failing checks", () => {
  const out = (nodes: unknown[]) =>
    JSON.stringify({
      data: {
        repository: {
          pullRequest: {
            commits: {
              nodes: [{ commit: { statusCheckRollup: { state: "FAILURE", contexts: { nodes } } } }],
            },
          },
        },
      },
    });

  it("keeps the failed check runs and statuses, with where they lead", () => {
    const checks = parseFailingChecks(
      out([
        { __typename: "CheckRun", name: "build", conclusion: "SUCCESS", detailsUrl: "https://a" },
        { __typename: "CheckRun", name: "unit", conclusion: "FAILURE", detailsUrl: "https://b" },
        { __typename: "CheckRun", name: "e2e", conclusion: "TIMED_OUT", detailsUrl: null },
        {
          __typename: "StatusContext",
          context: "buildkite",
          state: "ERROR",
          targetUrl: "https://c",
        },
        { __typename: "StatusContext", context: "ok", state: "SUCCESS", targetUrl: "https://d" },
      ]),
    );
    expect(checks).toEqual([
      { name: "unit", url: "https://b" },
      { name: "e2e" },
      { name: "buildkite", url: "https://c" },
    ]);
  });

  it("no data is null, and the query asks for both kinds", () => {
    expect(parseFailingChecks("")).toBeNull();
    const q = checksQuery(ref("https://github.com/o/r/pull/9"));
    expect(q).toContain("... on CheckRun{name conclusion detailsUrl}");
    expect(q).toContain("... on StatusContext{context state targetUrl}");
    expect(q).toContain("pullRequest(number: 9)");
  });
});

describe("the panel's second line", () => {
  const ago = () => "12m ago";

  it("leaves the review out when there is none", () => {
    expect(prDetail({ title: "t", state: "ready", updatedAt: 1 }, undefined, ago)).toEqual({
      words: ["Checks passed"],
      checks: [],
      more: 0,
      updated: "updated 12m ago",
    });
    expect(prDetail({ title: "t", state: "pending", review: "approved" }, [], ago).words).toEqual([
      "Checks running",
      "approved",
    ]);
  });

  it("names three failing checks, then how many more", () => {
    const checks = ["a", "b", "c", "d", "e"].map((name) => ({ name }));
    const d = prDetail({ title: "t", state: "failing", review: "changes" }, checks, ago);
    expect(d.words).toEqual(["Failing", "changes requested"]);
    expect(d.checks.map((c) => c.name)).toEqual(["a", "b", "c"]);
    expect(d.more).toBe(2);
  });

  it("a merged or closed PR says no review", () => {
    expect(prDetail({ title: "t", state: "merged", review: "approved" }, [], ago).words).toEqual([
      "Merged",
    ]);
  });

  it("checks are only named while it fails", () => {
    expect(prDetail({ title: "t", state: "ready" }, [{ name: "a" }], ago).checks).toEqual([]);
  });
});

describe("the PR pane's one PR", () => {
  const ref: PrRef = {
    host: "github.com",
    owner: "o",
    repo: "r",
    number: 7,
    url: "https://github.com/o/r/pull/7",
  };
  const answer = (pr: Record<string, unknown>) =>
    JSON.stringify({ data: { repository: { pullRequest: pr } } });
  const pr = {
    title: "add the pane",
    state: "OPEN",
    isDraft: false,
    mergedAt: null,
    updatedAt: "2026-10-26T10:00:00Z",
    reviewDecision: "CHANGES_REQUESTED",
    baseRefName: "main",
    headRefName: "pr-pane",
    additions: 120,
    deletions: 8,
    changedFiles: 5,
    mergeable: "CONFLICTING",
    comments: { totalCount: 3 },
    latestReviews: {
      nodes: [
        { state: "APPROVED", author: { login: "ana" } },
        { state: "CHANGES_REQUESTED", author: { login: "bo" } },
        { state: "DISMISSED", author: { login: "cy" } },
        { state: "COMMENTED", author: { login: "di" } },
      ],
    },
    reviewRequests: {
      nodes: [
        { requestedReviewer: { __typename: "User", login: "di" } },
        { requestedReviewer: { __typename: "Team", name: "cdit" } },
        { requestedReviewer: null },
      ],
    },
    commits: {
      nodes: [
        {
          commit: {
            statusCheckRollup: {
              state: "FAILURE",
              contexts: {
                nodes: [
                  {
                    __typename: "CheckRun",
                    name: "lint",
                    status: "COMPLETED",
                    conclusion: "SUCCESS",
                    detailsUrl: "https://x/lint",
                  },
                  {
                    __typename: "CheckRun",
                    name: "e2e",
                    status: "IN_PROGRESS",
                    conclusion: null,
                    detailsUrl: "",
                  },
                  {
                    __typename: "CheckRun",
                    name: "test",
                    status: "COMPLETED",
                    conclusion: "FAILURE",
                    detailsUrl: "https://x/test",
                  },
                  {
                    __typename: "CheckRun",
                    name: "release",
                    status: "COMPLETED",
                    conclusion: "SKIPPED",
                  },
                  {
                    __typename: "StatusContext",
                    context: "ci/legacy",
                    state: "PENDING",
                    targetUrl: "https://x/l",
                  },
                  { __typename: "StatusContext", context: "ci/old", state: "ERROR" },
                ],
              },
            },
          },
        },
      ],
    },
  };

  it("asks for that one PR", () => {
    const q = prInfoQuery(ref);
    expect(q).toContain('repository(owner: "o", name: "r")');
    expect(q).toContain("pullRequest(number: 7)");
    expect(q).toContain("reviewRequests");
  });

  it("reads its branches, size, merge, reviewers and every check, failed ones first", () => {
    const info = parsePrInfo(answer(pr));
    expect(info).toMatchObject({
      title: "add the pane",
      state: "failing",
      review: "changes",
      rollup: "FAILURE",
      base: "main",
      head: "pr-pane",
      additions: 120,
      deletions: 8,
      files: 5,
      conflicts: true,
      comments: 3,
    });
    // a dismissed review is not an opinion. asked again: the ask is what shows
    expect(info?.reviewers).toEqual([
      { login: "ana", state: "approved" },
      { login: "bo", state: "changes" },
      { login: "di", state: "requested" },
      { login: "cdit", state: "requested" },
    ]);
    expect(info?.checks.map((c) => [c.name, c.group, c.url])).toEqual([
      ["test", "failing", "https://x/test"],
      ["ci/old", "failing", undefined],
      ["e2e", "pending", undefined],
      ["ci/legacy", "pending", "https://x/l"],
      ["lint", "passed", "https://x/lint"],
      ["release", "passed", undefined],
    ]);
  });

  it("merging still being worked out says nothing, and no PR is null", () => {
    expect(parsePrInfo(answer({ ...pr, mergeable: "UNKNOWN" }))?.conflicts).toBeUndefined();
    expect(parsePrInfo(answer({ ...pr, mergeable: "MERGEABLE" }))?.conflicts).toBe(false);
    expect(parsePrInfo(JSON.stringify({ data: { repository: { pullRequest: null } } }))).toBeNull();
    expect(parsePrInfo("not json")).toBeNull();
  });
});

describe("parseGithubRemote", () => {
  it("reads https, ssh:// and the scp form, with or without .git", () => {
    const want = { host: "github.com", owner: "o", repo: "r" };
    for (const url of [
      "https://github.com/o/r",
      "https://github.com/o/r.git",
      "https://github.com/o/r/",
      "https://user:token@github.com/o/r.git",
      "ssh://git@github.com/o/r.git",
      "ssh://git@github.com:22/o/r.git",
      "git@github.com:o/r.git",
      "git@github.com:o/r",
      "  https://GitHub.com/o/r.git\n",
    ]) {
      expect(parseGithubRemote(url), url).toEqual(want);
    }
  });

  it("keeps a dot in the repo's name and reads an enterprise host", () => {
    expect(parseGithubRemote("git@git.corp.io:team/app.js.git")).toEqual({
      host: "git.corp.io",
      owner: "team",
      repo: "app.js",
    });
  });

  it("is null for what is not an owner and a repo on a host: a path, file://, http, a nested group", () => {
    for (const url of [
      "",
      "/Users/me/src/r",
      "../r",
      "file:///Users/me/src/r",
      "http://github.com/o/r",
      "https://github.com/o",
      "https://gitlab.com/group/sub/r.git",
      'https://github.com/o/r"x',
      "git@github.com:o/r/extra",
    ]) {
      expect(parseGithubRemote(url), url).toBeNull();
    }
  });
});

describe("the merged PRs of a branch", () => {
  const at = (branch: string, repo = "r", host = "github.com"): BranchRef => ({
    host,
    owner: "o",
    repo,
    branch,
  });
  // a node as github answers it, and the PR parse makes of it: the repo's default branch is added
  const pr = (n: number, oid: string, baseRefName = "main") => ({
    number: n,
    url: `https://github.com/o/r/pull/${n}`,
    headRefOid: oid,
    baseRefName,
  });
  const merged = (n: number, oid: string, baseRefName = "main") => ({
    ...pr(n, oid, baseRefName),
    defaultBranch: "main",
  });
  const nodes = (...prs: ReturnType<typeof pr>[]) => ({ nodes: prs });
  const repoOf = (rest: Record<string, unknown>) => ({
    defaultBranchRef: { name: "main" },
    ...rest,
  });

  it("asks one query for every branch, a repo per alias, a branch once", () => {
    const q = mergedQuery([at("a"), at("b"), at("a"), at("c", "other")]);
    expect(q.match(/repository\(/g)).toHaveLength(2);
    expect(q.match(/headRefName: "a"/g)).toHaveLength(1);
    expect(q).toContain(
      'r0: repository(owner: "o", name: "r") { defaultBranchRef { name } b0: pullRequests(',
    );
    // where each was merged to, to tell a stacked PR from one on the default branch
    expect(q).toContain("nodes { number url headRefOid baseRefName }");
    expect(q).toContain('r1: repository(owner: "o", name: "other")');
    expect(q).toContain("states: MERGED");
  });

  it("quotes a branch name that holds a quote or a backslash", () => {
    const q = mergedQuery([at('we"ird\\name')]);
    expect(q).toContain('headRefName: "we\\"ird\\\\name"');
    // nothing of the name is left outside its string
    expect(q.replace(/"(?:[^"\\]|\\.)*"/g, '""')).not.toContain("ird");
  });

  it("answers by key: a branch with nothing merged is an empty list, a missing repo has no entry", () => {
    const refs = [at("a"), at("b"), at("c", "gone")];
    const stdout = JSON.stringify({
      data: { r0: repoOf({ b0: nodes(pr(13, "b4f506a")), b1: nodes() }), r1: null },
      errors: [{ type: "NOT_FOUND", path: ["r1"] }],
    });
    const found = parseMergedResponse(stdout, refs);
    expect(found?.get(mergedKey(refs[0] as BranchRef))).toEqual([merged(13, "b4f506a")]);
    expect(found?.get(mergedKey(refs[1] as BranchRef))).toEqual([]);
    expect(found?.has(mergedKey(refs[2] as BranchRef))).toBe(false);
    expect(found?.size).toBe(2);
  });

  it("a half answer keeps what is there, and a node that is not a PR is skipped", () => {
    const refs = [at("a"), at("b")];
    const stdout = JSON.stringify({
      data: {
        r0: repoOf({ b0: { nodes: [{ number: 1 }, null, pr(2, "abc")] }, b1: null }),
      },
    });
    const found = parseMergedResponse(stdout, refs);
    expect(found?.get(mergedKey(refs[0] as BranchRef))).toEqual([merged(2, "abc")]);
    expect(found?.has(mergedKey(refs[1] as BranchRef))).toBe(false);
  });

  it("reads where a PR was merged to beside the repo's default branch, so a stacked PR can be told", () => {
    const refs = [at("a")];
    const stdout = JSON.stringify({
      data: {
        r0: {
          defaultBranchRef: { name: "main" },
          b0: nodes(pr(4, "abc", "feature/base"), pr(5, "def")),
        },
      },
    });
    const found = parseMergedResponse(stdout, refs)?.get(mergedKey(refs[0] as BranchRef));
    expect(found).toEqual([merged(4, "abc", "feature/base"), merged(5, "def")]);
    expect(found?.map((p) => p.baseRefName === p.defaultBranch)).toEqual([false, true]);
  });

  it("a repo with no default branch in the answer, and a PR with no base, are not trusted", () => {
    const refs = [at("a"), at("b", "empty")];
    const noBase = { number: 1, url: "u", headRefOid: "abc" };
    const stdout = JSON.stringify({
      data: {
        r0: { defaultBranchRef: { name: "main" }, b0: { nodes: [noBase, pr(2, "def")] } },
        r1: { defaultBranchRef: null, b0: nodes(pr(3, "abc")) },
      },
    });
    const found = parseMergedResponse(stdout, refs);
    expect(found?.get(mergedKey(refs[0] as BranchRef))).toEqual([merged(2, "def")]);
    expect(found?.has(mergedKey(refs[1] as BranchRef))).toBe(false);
  });

  it("is null when stdout has no data: a 502, a login failure, nothing", () => {
    for (const out of ["", "not json", JSON.stringify({ errors: [] }), "[]"]) {
      expect(parseMergedResponse(out, [at("a")]), out).toBeNull();
    }
  });

  it("keys ignore the case of the repo, not of the branch", () => {
    expect(mergedKey({ ...at("Feat"), owner: "O", repo: "R" })).toBe(mergedKey(at("Feat")));
    expect(mergedKey(at("feat"))).not.toBe(mergedKey(at("Feat")));
  });
});
