import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const repository = 'Tradeforge/go-fmp-client';
const id = 891907446;
const enrolled = (label) => label.name === 'draft-first';
const publisher = (actor) =>
  actor?.__typename === 'Bot' &&
  actor.login === 'tradeforge-reviewer' &&
  actor.databaseId === 321931517;
const hold =
  /\b(?:hold|do[- ]not[- ]merge|needs[- ]human|awaiting[- ]approval|breaking[- ]change|blocked|rollback)\b/i;
const digest = (value) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
const authorization =
  /^<!-- tradeforge-central-ci:v1 ([a-f0-9]{64}) -->\nCI authorized for `([a-f0-9]{40})` until (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)\. After a later push, wait for the new authorization and choose \*\*Re-run all jobs\*\*\.$/;

export const query = `query($number:Int!) {
  repository(owner:"Tradeforge", name:"go-fmp-client") {
    databaseId defaultBranchRef { name target { oid } }
    pullRequest(number:$number) {
      number state isDraft title body headRefOid baseRefName baseRefOid
      headRepository { databaseId }
      timelineItems(last:1,itemTypes:[CONVERT_TO_DRAFT_EVENT,READY_FOR_REVIEW_EVENT]) {
        nodes { __typename ... on ReadyForReviewEvent { actor { ...Identity } } }
      }
      labels(first:100) { totalCount nodes { name } }
      reviewDecision reviewRequests(first:1) { totalCount }
      latestOpinionatedReviews(first:100) { totalCount nodes { state } }
      reviewThreads(first:100) { totalCount nodes {
        isResolved comments(first:20) { totalCount nodes { author { __typename } body } }
      } }
      comments(last:100) { totalCount nodes { author { ...Identity } body } }
      reviews(last:100) { totalCount nodes { id state author { ...Identity } body commit { oid } } }
    }
  }
}
fragment Identity on Actor { __typename login ... on Bot { databaseId } }`;

function requireReview(ok) {
  if (!ok)
    throw new Error(
      'Review authorization unavailable. Check enrollment, current review and bot Ready before re-running all jobs.',
    );
}

function complete(connection) {
  requireReview(
    Array.isArray(connection?.nodes) &&
      connection.totalCount === connection.nodes.length,
  );
  return connection.nodes;
}

function clear(entry) {
  return (
    entry.author?.__typename === 'Bot' ||
    (typeof entry.body === 'string' && !hold.test(entry.body))
  );
}

function sameRepository(event) {
  requireReview(
    event.base?.repo?.id === id &&
      event.base.repo.full_name === repository &&
      Number.isSafeInteger(event.head?.repo?.id),
  );
  return event.head.repo.id === id;
}

export function admission(event, data, now = Date.now()) {
  if (!sameRepository(event) || event.base.ref !== 'main') return 'run';
  const pr = data?.pullRequest;
  requireReview(
    data?.databaseId === id &&
      pr?.number === event.number &&
      pr.headRepository?.databaseId === id,
  );
  const labels = complete(pr.labels);
  const transition = pr.timelineItems?.nodes?.[0];
  const automatic =
    transition?.__typename === 'ReadyForReviewEvent' &&
    publisher(transition.actor);
  if (!event.labels.some(enrolled) && !labels.some(enrolled) && !automatic)
    return 'run';
  requireReview(
    labels.some(enrolled) &&
      pr.state === 'OPEN' &&
      pr.headRefOid === event.head.sha &&
      pr.baseRefName === event.base.ref,
  );
  if (event.draft === true && pr.isDraft === true) return 'defer';
  requireReview(
    event.draft === false &&
      pr.isDraft === false &&
      automatic &&
      data.defaultBranchRef?.name === 'main' &&
      data.defaultBranchRef.target?.oid === event.base.sha &&
      pr.baseRefOid === event.base.sha,
  );
  const comments = complete(pr.comments);
  const reviews = complete(pr.reviews);
  requireReview(
    !hold.test(pr.title) &&
      !hold.test(pr.body) &&
      labels.every((l) => !hold.test(l.name)) &&
      pr.reviewDecision !== 'CHANGES_REQUESTED' &&
      pr.reviewRequests?.totalCount === 0 &&
      complete(pr.latestOpinionatedReviews).every((r) =>
        ['APPROVED', 'DISMISSED'].includes(r.state),
      ) &&
      complete(pr.reviewThreads).every(
        (t) => t.isResolved === true && complete(t.comments).every(clear),
      ) &&
      comments.every(clear) &&
      reviews.every(clear),
  );

  const review = reviews.filter((r) => publisher(r.author)).at(-1);
  requireReview(
    review?.commit?.oid === pr.headRefOid &&
      ['COMMENTED', 'APPROVED'].includes(review.state) &&
      review.body.startsWith('<!-- tradeforge-central-review:v1 -->\n'),
  );
  const records = comments.filter(
    (c) =>
      publisher(c.author) &&
      c.body.startsWith('<!-- tradeforge-central-ci:v1 '),
  );
  requireReview(records.length === 1);
  const match = authorization.exec(records[0].body);
  requireReview(match && match[2] === pr.headRefOid);
  const remaining = Date.parse(match[3]) - now;
  const artifact =
    'central-review-' +
    digest([review.id, review.state, pr.headRefOid, review.body]);
  requireReview(
    remaining > 0 &&
      remaining <= 3600000 &&
      match[1] ===
        digest([
          id,
          pr.number,
          pr.headRefOid,
          pr.baseRefOid,
          pr.title,
          pr.body,
          artifact,
        ]),
  );
  return 'run';
}

export async function verify(event, token, request = fetch) {
  if (!sameRepository(event) || event.base.ref !== 'main') return 'run';
  const response = await request('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + token,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ query, variables: { number: event.number } }),
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok)
    throw new Error(`GitHub review query failed (HTTP ${response.status})`);
  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error('GitHub review query returned invalid JSON');
  }
  if (
    result?.errors != null &&
    (!Array.isArray(result.errors) || result.errors.length > 0)
  ) {
    const first = result.errors[0];
    const code = first?.type ?? first?.extensions?.code;
    const category = [
      'FORBIDDEN',
      'UNAUTHORIZED',
      'NOT_FOUND',
      'RATE_LIMITED',
      'INTERNAL',
      'GRAPHQL_VALIDATION_FAILED',
    ].includes(code)
      ? code
      : 'UNKNOWN';
    throw new Error(`GitHub review query failed (GraphQL ${category})`);
  }
  return admission(event, result?.data?.repository);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  console.log(await verify(event.pull_request, process.env.GITHUB_TOKEN));
}
