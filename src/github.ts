const API = "https://api.github.com";
const USER_AGENT = "works-on-my-machine";

export class GitHubError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export interface RepoNode {
  name: string;
  description: string | null;
  isPrivate: boolean;
  isArchived: boolean;
  isFork: boolean;
  pushedAt: string | null;
  url: string;
  homepageUrl: string | null;
  defaultBranchRef: { target: { oid: string } } | null;
  repositoryTopics: { nodes: { topic: { name: string } }[] };
  releases: {
    nodes: {
      tagName: string;
      name: string | null;
      publishedAt: string | null;
      createdAt: string;
      isDraft: boolean;
      isPrerelease: boolean;
      descriptionHTML: string | null;
      url: string;
      releaseAssets: {
        nodes: { id: string; name: string; size: number; downloadCount: number }[];
      };
    }[];
  };
}

export interface TreeEntry {
  path: string;
  type: string;
  sha: string;
  size?: number;
}

const REPO_NAMES_QUERY = /* GraphQL */ `
  query ($cursor: String) {
    viewer {
      login
      repositories(first: 100, after: $cursor, ownerAffiliations: OWNER) {
        pageInfo { hasNextPage endCursor }
        nodes { name }
      }
    }
  }
`;

const REPO_DETAIL_FRAGMENT = /* GraphQL */ `
  fragment Detail on Repository {
    name
    description
    isPrivate
    isArchived
    isFork
    pushedAt
    url
    homepageUrl
    defaultBranchRef { target { oid } }
    repositoryTopics(first: 30) { nodes { topic { name } } }
    releases(first: 30, orderBy: { field: CREATED_AT, direction: DESC }) {
      nodes {
        tagName
        name
        publishedAt
        createdAt
        isDraft
        isPrerelease
        descriptionHTML
        url
        releaseAssets(first: 20) {
          nodes { id name size downloadCount }
        }
      }
    }
  }
`;

/**
 * GitHub resolves releases one repo at a time, so one query for every repo
 * takes many seconds. Asking for a few repos per request, with the requests
 * in parallel, brings a full sync down to a couple of seconds.
 */
const REPOS_PER_REQUEST = 6;
/** Keeps a sync well inside the Workers limit on outgoing requests. */
const MAX_DETAIL_REQUESTS = 20;

export class GitHub {
  constructor(private readonly token: string) {
    if (!token) {
      throw new GitHubError("The GITHUB_TOKEN secret is not set.", 401);
    }
  }

  private headers(accept: string): HeadersInit {
    return {
      Authorization: `Bearer ${this.token}`,
      Accept: accept,
      "User-Agent": USER_AGENT,
      "X-GitHub-Api-Version": "2022-11-28",
    };
  }

  private async graphql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    const response = await fetch(`${API}/graphql`, {
      method: "POST",
      headers: { ...this.headers("application/json"), "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new GitHubError(describeStatus(response.status), response.status);
    }
    const payload = (await response.json()) as { data?: T; errors?: { message: string }[] };
    if (!payload.data) {
      throw new GitHubError(payload.errors?.[0]?.message ?? "GitHub returned no data.", 502);
    }
    return payload.data;
  }

  /** Every repo the token's owner owns, with its releases and website link. */
  async ownedRepos(): Promise<{ owner: string; repos: RepoNode[] }> {
    type Page = {
      viewer: {
        login: string;
        repositories: {
          pageInfo: { hasNextPage: boolean; endCursor: string | null };
          nodes: { name: string }[];
        };
      };
    };
    const names: string[] = [];
    let owner = "";
    let cursor: string | null = null;
    // 20 pages of 100 is a ceiling, not an expectation.
    for (let page = 0; page < 20; page++) {
      const data: Page = await this.graphql<Page>(REPO_NAMES_QUERY, { cursor });
      owner = data.viewer.login;
      names.push(...data.viewer.repositories.nodes.map((repo) => repo.name));
      const { hasNextPage, endCursor } = data.viewer.repositories.pageInfo;
      if (!hasNextPage) break;
      cursor = endCursor;
    }

    const batches: string[][] = [];
    const batchSize = Math.max(REPOS_PER_REQUEST, Math.ceil(names.length / MAX_DETAIL_REQUESTS));
    for (let i = 0; i < names.length; i += batchSize) {
      batches.push(names.slice(i, i + batchSize));
    }
    const details = await Promise.all(batches.map((batch) => this.repoDetails(owner, batch)));
    return { owner, repos: details.flat() };
  }

  private async repoDetails(owner: string, names: string[]): Promise<RepoNode[]> {
    const fields = names
      .map(
        (name, i) =>
          `r${i}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { ...Detail }`,
      )
      .join("\n");
    const data = await this.graphql<Record<string, RepoNode | null>>(
      `${REPO_DETAIL_FRAGMENT}\nquery { ${fields} }`,
    );
    return Object.values(data).filter((repo): repo is RepoNode => repo !== null);
  }

  /** README.md text for several repos in one request. Missing ones are skipped. */
  async readmes(owner: string, repos: string[]): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    if (repos.length === 0) return result;
    const fields = repos
      .map(
        (repo, i) =>
          `r${i}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(repo)}) {` +
          ` object(expression: "HEAD:README.md") { ... on Blob { text } } }`,
      )
      .join("\n");
    const data = await this.graphql<Record<string, { object: { text?: string | null } | null } | null>>(
      `query { ${fields} }`,
    );
    repos.forEach((repo, i) => {
      const text = data[`r${i}`]?.object?.text;
      if (text) result.set(repo, text);
    });
    return result;
  }

  /** Every file path in the repo at a commit. */
  async tree(owner: string, repo: string, oid: string): Promise<TreeEntry[]> {
    const response = await fetch(
      `${API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${oid}?recursive=1`,
      { headers: this.headers("application/vnd.github+json") },
    );
    if (!response.ok) {
      await response.body?.cancel();
      throw new GitHubError(describeStatus(response.status), response.status);
    }
    const payload = (await response.json()) as { tree: TreeEntry[] };
    return payload.tree;
  }

  /** Raw bytes of one file. The caller streams the body. */
  async rawFile(owner: string, repo: string, path: string, ref: string): Promise<Response> {
    const encodedPath = path.split("/").map(encodeURIComponent).join("/");
    return fetch(
      `${API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`,
      { headers: this.headers("application/vnd.github.raw") },
    );
  }

  /**
   * A short-lived signed URL for a release file. It works without a token,
   * so the browser can download straight from GitHub, private repos included.
   */
  async assetDownloadUrl(assetId: string): Promise<string | null> {
    // A deleted asset comes back as `node: null`.
    const data = await this.graphql<{ node: { url?: string } | null }>(
      `query ($id: ID!) { node(id: $id) { ... on ReleaseAsset { url } } }`,
      { id: assetId },
    );
    return data.node?.url ?? null;
  }
}

function describeStatus(status: number): string {
  if (status === 401) return "GitHub rejected the token. It may have expired or been revoked.";
  if (status === 403 || status === 429) return "GitHub is rate limiting the store, or the token lacks permission.";
  return `GitHub answered with status ${status}.`;
}
