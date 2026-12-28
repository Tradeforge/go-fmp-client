import { test } from 'node:test';
import assert from 'node:assert/strict';
import { admission, verify } from './review.mjs';

const head = 'a'.repeat(40);
const base = 'b'.repeat(40);
const repo = { id: 891907446, full_name: 'Tradeforge/go-fmp-client' };
const bot = {
  __typename: 'Bot',
  login: 'tradeforge-reviewer',
  databaseId: 321931517,
};
const connection = (...nodes) => ({ totalCount: nodes.length, nodes });
const now = Date.parse('2026-12-27T16:00:00Z');
const label = { name: 'draft-first' };

// Fixed outputs from the central publisher at 8b1602f.
const keys = {
  COMMENTED: '4b3062fe2b3a46e28841ca7a0ebb5a7c0ef64eca856a44abc614e2372e220d83',
  APPROVED: '1b3e35932a7656c0ac7656acb48ec12613ff0353e8f3021ff518d648ef953377',
};
function fixture(state = 'COMMENTED') {
  const review = {
    id: 'R1',
    author: bot,
    state,
    commit: { oid: head },
    body:
      '<!-- tradeforge-central-review:v1 -->\nv1 101/1 ' +
      'c'.repeat(64) +
      ' simple documentation\n\nReviewed.',
  };
  const comment = {
    author: bot,
    body:
      '<!-- tradeforge-central-ci:v1 ' +
      keys[state] +
      ' -->\nCI authorized for `' +
      head +
      '` until 2026-12-27T17:00:00.000Z. After a later push, wait for the new authorization and choose **Re-run all jobs**.',
  };
  const event = {
    number: 7,
    draft: false,
    labels: [label],
    base: { repo, ref: 'main', sha: base },
    head: { repo, sha: head },
  };
  const live = {
    number: 7,
    state: 'OPEN',
    isDraft: false,
    title: 'Guide',
    body: '',
    headRepository: { databaseId: repo.id },
    headRefOid: head,
    baseRefOid: base,
    baseRefName: 'main',
    labels: connection(label),
    comments: connection(comment),
    reviews: connection(review),
    reviewDecision: null,
    reviewRequests: { totalCount: 0 },
    reviewThreads: connection(),
    latestOpinionatedReviews: connection(),
    timelineItems: {
      nodes: [{ __typename: 'ReadyForReviewEvent', actor: bot }],
    },
  };
  return structuredClone({
    event,
    data: {
      databaseId: repo.id,
      defaultBranchRef: { name: 'main', target: { oid: base } },
      pullRequest: live,
    },
  });
}

for (const state of Object.keys(keys)) {
  test('accepts fresh publisher evidence for ' + state, () => {
    const { event, data } = fixture(state);
    assert.equal(admission(event, data, now), 'run');
  });
}

test('defers enrolled drafts and keeps ordinary CI for unenrolled PRs and forks', () => {
  const { event, data } = fixture();
  event.draft = data.pullRequest.isDraft = true;
  data.pullRequest.timelineItems.nodes = [];
  data.pullRequest.comments = connection();
  data.pullRequest.reviews = connection();
  assert.equal(admission(event, data, now), 'defer');
  event.head = { ...event.head, repo: { id: 8, full_name: 'other/fork' } };
  assert.equal(admission(event, null, now), 'run');
  event.head.repo = repo;
  event.labels = [];
  data.pullRequest.labels = connection();
  assert.equal(admission(event, data, now), 'run');
  data.pullRequest.labels = connection(label);
  assert.equal(admission(event, data, now), 'defer');
  event.draft = data.pullRequest.isDraft = false;
  assert.throws(() => admission(event, data, now), /review/i);
});

for (const [reason, change] of Object.entries({
  'manual Ready': (p) =>
    (p.timelineItems.nodes[0].actor = { login: 'someone' }),
  'wrong bot': (p) =>
    (p.timelineItems.nodes[0].actor = { ...bot, databaseId: 42 }),
  'no Ready': (p) => (p.timelineItems.nodes = []),
  're-draft': (p) => (p.isDraft = true),
  'closed PR': (p) => (p.state = 'CLOSED'),
  'different PR': (p) => p.number++,
  'fork swap': (p) => p.headRepository.databaseId++,
  'changed base': (p) => (p.baseRefOid = head),
  retargeted: (p) => (p.baseRefName = 'other'),
  'later push': (p) => (p.headRefOid = base),
  'edited intent': (p) => (p.body = 'new'),
  'new title': (p) => (p.title = 'other'),
  'removed enrollment': (p) => (p.labels = connection()),
  'late hold': (p) => (p.labels = connection(label, { name: 'hold' })),
  'new feedback': (p) =>
    (p.comments = connection(...p.comments.nodes, {
      author: { __typename: 'User' },
      body: 'blocked',
    })),
  'changes requested': (p) => (p.reviewDecision = 'CHANGES_REQUESTED'),
  'human objection': (p) =>
    (p.latestOpinionatedReviews = connection({ state: 'CHANGES_REQUESTED' })),
  'review requested': (p) => p.reviewRequests.totalCount++,
  'resolved discussion with objection': (p) =>
    (p.reviewThreads = connection({
      isResolved: true,
      comments: connection({
        author: { __typename: 'User' },
        body: 'do not merge',
      }),
    })),
  'incomplete review history': (p) => p.reviews.totalCount++,
  'missing bot approval record': (p) => (p.reviews = connection()),
  'open discussion': (p) =>
    (p.reviewThreads = connection({ isResolved: false })),
  'incomplete history': (p) => p.comments.totalCount++,
  'no record': (p) => (p.comments = connection()),
  'duplicate record': (p) =>
    (p.comments = connection(...p.comments.nodes, ...p.comments.nodes)),
  'wrong publisher': (p) =>
    (p.comments.nodes[0].author = { ...bot, databaseId: 42 }),
  'malformed record': (p) => (p.comments.nodes[0].body += ' changed'),
  'mismatched displayed head': (p) =>
    (p.comments.nodes[0].body = p.comments.nodes[0].body.replace(head, base)),
  'older review': (p) => (p.reviews.nodes[0].commit.oid = base),
  'replacement approval': (p) => (p.reviews.nodes[0].state = 'APPROVED'),
  'later bot review': (p) =>
    (p.reviews = connection(...p.reviews.nodes, {
      ...p.reviews.nodes[0],
      id: 'R2',
    })),
  'untrusted review': (p) =>
    (p.reviews.nodes[0].author = { ...bot, databaseId: 42 }),
  'base advanced': (_, data) => (data.defaultBranchRef.target.oid = head),
  'wrong repository': (_, data) => data.databaseId++,
})) {
  test('rejects ' + reason, () => {
    const { event, data } = fixture();
    change(data.pullRequest, data);
    assert.throws(() => admission(event, data, now), /review/i);
  });
}
test('rejects expired or future evidence', () => {
  const { event, data } = fixture();
  assert.equal(admission(event, data, now + 3599999), 'run');
  for (const time of [now + 3600000, now - 1])
    assert.throws(() => admission(event, data, time), /review/i);
});

test('uses the PR number and rejects partial API data and HTTP errors', async () => {
  const { event, data } = fixture();
  event.draft = data.pullRequest.isDraft = true;
  const response = { data: { repository: data } };
  const request = async (url, options) => {
    assert.equal(url, 'https://api.github.com/graphql');
    const { query, variables } = JSON.parse(options.body);
    assert.ok(
      query.includes(
        'repository(owner:"Tradeforge", name:"go-fmp-client")',
      ),
    );
    assert.deepEqual(variables, { number: 7 });
    return Response.json(response);
  };
  assert.equal(await verify(event, 'fixture', request), 'defer');
  for (const [errors, category] of [
    [[{ type: 'FORBIDDEN', message: 'private' }], 'FORBIDDEN'],
    [[{ extensions: { code: 'RATE_LIMITED' } }], 'RATE_LIMITED'],
    [[{ type: 'private', message: 'partial' }], 'UNKNOWN'],
    [{ message: 'malformed' }, 'UNKNOWN'],
  ]) {
    await assert.rejects(
      verify(event, 'fixture', async () =>
        Response.json({ ...response, errors }),
      ),
      { message: `GitHub review query failed (GraphQL ${category})` },
    );
  }
  await assert.rejects(
    verify(
      event,
      'fixture',
      async () =>
        new Response('private', { status: 403, statusText: 'private' }),
    ),
    { message: 'GitHub review query failed (HTTP 403)' },
  );
  await assert.rejects(
    verify(event, 'fixture', async () => new Response('private')),
    { message: 'GitHub review query returned invalid JSON' },
  );
});

for (const [reason, change] of Object.entries({
  'wrong base ID on a fork': (event) => {
    event.head.repo = { id: 8, full_name: 'other/fork' };
    event.base.repo = { ...repo, id: repo.id + 1 };
  },
  'wrong base name on another branch': (event) => {
    event.base.ref = 'maintenance';
    event.base.repo = { ...repo, full_name: 'Tradeforge/other' };
  },
  'invalid head ID': (event) => {
    event.head.repo = { ...repo, id: String(repo.id) };
  },
})) {
  test(
    'rejects webhook before ordinary CI or API access: ' + reason,
    async () => {
      const { event } = fixture();
      change(event);
      const unexpected = () => assert.fail('unexpected API request');
      await assert.rejects(
        verify(event, '', unexpected),
        /Review authorization unavailable/,
      );
    },
  );
}

test('forks and other target branches do not query private review state', async () => {
  const { event } = fixture();
  const unexpected = () => assert.fail('unexpected API request');
  event.base.ref = 'maintenance';
  assert.equal(await verify(event, '', unexpected), 'run');
  event.base.ref = 'main';
  event.head.repo = { id: 8, full_name: 'other/fork' };
  assert.equal(await verify(event, '', unexpected), 'run');
});

test('removing the label after automatic Ready cannot downgrade a retry', () => {
  const { event, data } = fixture();
  event.labels = [];
  data.pullRequest.labels = connection();
  assert.throws(() => admission(event, data, now), /review/i);
});

test('ordinary CI preserves retries after a push, close or retarget for the same PR', () => {
  const { event, data } = fixture();
  const pr = data.pullRequest;
  event.labels = [];
  pr.labels = connection();
  pr.timelineItems.nodes = [];
  for (const change of [
    { headRefOid: 'd'.repeat(40) },
    { state: 'CLOSED' },
    { baseRefName: 'maintenance' },
  ]) {
    assert.equal(
      admission(event, { ...data, pullRequest: { ...pr, ...change } }, now),
      'run',
    );
  }
  for (const change of [{ number: 8 }, { headRepository: { databaseId: 8 } }]) {
    assert.throws(
      () =>
        admission(event, { ...data, pullRequest: { ...pr, ...change } }, now),
      /review/i,
    );
  }
});
