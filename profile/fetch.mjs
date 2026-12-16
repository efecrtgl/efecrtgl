// Reads public GitHub data for the profile cards and saves it to profile/data/github.json.
// Needs GITHUB_TOKEN. Without it, prints a message and exits cleanly (render.mjs then uses sample data).
import { readFile, writeFile, mkdir } from 'node:fs/promises';

const ROOT = new URL('../', import.meta.url);
const TOKEN = process.env.GITHUB_TOKEN;

if (!TOKEN) {
  console.log('fetch: GITHUB_TOKEN is not set, skipping. render.mjs will draw the cards with sample data.');
  process.exit(0);
}

const config = JSON.parse(await readFile(new URL('profile/config.json', ROOT), 'utf8'));
const login = config.username;

async function gql(query, variables = {}) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
      'User-Agent': 'profile-cards',
    },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.errors) {
    throw new Error(`GraphQL ${res.status}: ${JSON.stringify(json.errors || json).slice(0, 500)}`);
  }
  return json.data;
}

const LEVELS = { NONE: 0, FIRST_QUARTILE: 1, SECOND_QUARTILE: 2, THIRD_QUARTILE: 3, FOURTH_QUARTILE: 4 };

const base = await gql(
  `query($login: String!) {
    user(login: $login) {
      login name createdAt
      followers { totalCount }
      pullRequests { totalCount }
      issues { totalCount }
      contributionsCollection {
        contributionYears
        contributionCalendar {
          totalContributions
          weeks { contributionDays { date contributionCount contributionLevel } }
        }
      }
    }
  }`,
  { login },
);
const user = base.user;
if (!user) throw new Error(`No GitHub user called ${login}`);

// Commits over every year the account has contributions in.
const years = user.contributionsCollection.contributionYears;
const yearFields = years
  .map((y) => `y${y}: contributionsCollection(from: "${y}-01-01T00:00:00Z", to: "${y}-12-31T23:59:59Z") { totalCommitContributions }`)
  .join('\n');
const perYear = years.length
  ? (await gql(`query($login: String!) { user(login: $login) { ${yearFields} } }`, { login })).user
  : {};
const commits = Object.values(perYear).reduce((n, y) => n + y.totalCommitContributions, 0);

// Every public repository the user owns: stars, count and language sizes (forks left out of languages).
let repoCount = 0;
let stars = 0;
const languages = new Map();
let after = null;
do {
  const page = await gql(
    `query($login: String!, $after: String) {
      user(login: $login) {
        repositories(first: 100, after: $after, ownerAffiliations: OWNER, privacy: PUBLIC) {
          totalCount
          pageInfo { hasNextPage endCursor }
          nodes {
            isFork stargazerCount
            languages(first: 20, orderBy: { field: SIZE, direction: DESC }) {
              edges { size node { name color } }
            }
          }
        }
      }
    }`,
    { login, after },
  );
  const repos = page.user.repositories;
  repoCount = repos.totalCount;
  for (const repo of repos.nodes) {
    stars += repo.stargazerCount;
    if (repo.isFork) continue;
    for (const { size, node } of repo.languages.edges) {
      const entry = languages.get(node.name) || { name: node.name, color: node.color, size: 0 };
      entry.size += size;
      languages.set(node.name, entry);
    }
  }
  after = repos.pageInfo.hasNextPage ? repos.pageInfo.endCursor : null;
} while (after);

const calendar = user.contributionsCollection.contributionCalendar;
const out = {
  fetchedAt: new Date().toISOString(),
  login: user.login,
  name: user.name,
  createdAt: user.createdAt,
  followers: user.followers.totalCount,
  totals: {
    commits,
    pullRequests: user.pullRequests.totalCount,
    issues: user.issues.totalCount,
    stars,
    repos: repoCount,
  },
  calendar: {
    total: calendar.totalContributions,
    days: calendar.weeks.flatMap((w) =>
      w.contributionDays.map((d) => ({ date: d.date, count: d.contributionCount, level: LEVELS[d.contributionLevel] ?? 0 })),
    ),
  },
  languages: [...languages.values()].sort((a, b) => b.size - a.size),
};

await mkdir(new URL('profile/data/', ROOT), { recursive: true });
await writeFile(new URL('profile/data/github.json', ROOT), JSON.stringify(out, null, 2) + '\n');
console.log(
  `fetch: saved profile/data/github.json (${out.calendar.total} contributions, ${commits} commits, ${repoCount} repos, ${out.languages.length} languages)`,
);
