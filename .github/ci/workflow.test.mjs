import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { readFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { parse } from 'yaml';
import { Lexer, Parser, Evaluator, data } from '@actions/expressions';

const workflow = parse(
  readFileSync(new URL('../workflows/ci.yaml', import.meta.url), 'utf8'),
);
const { review, lint, test: go } = workflow.jobs;

function evaluate(source, context, cancelled = false) {
  const fn = {
    name: 'cancelled',
    minArgs: 0,
    maxArgs: 0,
    call: () => new data.BooleanData(cancelled),
  };
  const expression = source.replace(/^\$\{\{|\}\}$/g, '').trim();
  const { tokens } = new Lexer(expression).lex();
  const ast = new Parser(tokens, Object.keys(context), [fn]).parse();
  return new Evaluator(
    ast,
    JSON.parse(JSON.stringify(context), data.reviver),
    new Map([[fn.name, fn]]),
  )
    .evaluate()
    .coerceString();
}

function context(event = 'pull_request') {
  return {
    github: {
      event_name: event,
      run_attempt: '2',
      run_id: '900',
      event:
        event === 'pull_request'
          ? {
              action: 'ready_for_review',
              repository: { id: 42 },
              pull_request: {
                number: 7,
                draft: false,
                base: { ref: 'main', sha: 'base' },
                head: { repo: { id: 42 } },
              },
            }
          : {},
    },
    needs: {
      review: { result: 'success', outputs: { decision: 'run', attempt: '2' } },
      lint: { result: 'success' },
    },
  };
}

test('loads only the base verifier before handling PR code', () => {
  assert.deepEqual(review.permissions, {
    contents: 'read',
    'pull-requests': 'read',
    issues: 'read',
  });
  const [checkout, check] = review.steps;
  assert.equal(checkout.with.path, 'trusted-base');
  assert.equal(check['working-directory'], checkout.with.path);
  assert.equal(evaluate(checkout.with.ref, context()), 'base');
  assert.equal(checkout.with['persist-credentials'], false);
  assert.equal(checkout.with['sparse-checkout'], '.github/ci/review.mjs');
  assert.match(check.run, /node .github\/ci\/review.mjs/);
  assert.equal(workflow.env?.TEST_FMP_API_KEY, undefined);
  assert.equal(review.env?.TEST_FMP_API_KEY, undefined);
  assert.equal(lint.needs, 'review');
  assert.deepEqual(go.needs, ['review', 'lint']);
});

const names = (c) =>
  [lint, go].map((job) =>
    job.name.includes('${{') ? evaluate(job.name, c) : job.name,
  );
const required = ['Lint', 'Run Go test'];

test('only the Ready run supplies required names on the same commit', () => {
  const draft = context();
  draft.github.event.action = 'opened';
  draft.github.event.pull_request.draft = true;
  draft.needs.review.outputs.decision = 'defer';
  draft.needs.lint.result = 'skipped';
  assert.deepEqual(names(draft), ['Deferred lint', 'Deferred Go tests']);
  const ready = context();
  assert.deepEqual(names(ready), required);
  // GitHub can report the unevaluated expression for skipped jobs (BE-1901).
  const literalNames = [lint, go].map((job) =>
    job.name.replace(/^\$\{\{|\}\}$/g, '').trim(),
  );
  for (const skipped of [names(draft), literalNames]) {
    const checks = [review.name, ...skipped, ...names(ready)];
    assert.equal(new Set(checks).size, checks.length);
  }
  draft.needs.review.result = 'failure';
  assert.deepEqual(names(draft), required);
  ready.needs.review.outputs.decision = 'defer';
  assert.deepEqual(names(ready), required);
});

test('enrolled drafts defer both jobs and Ready requires successful lint before tests', () => {
  const c = context();
  assert.ok(workflow.on.pull_request.types.includes('ready_for_review'));
  assert.equal(evaluate(review.if, c), 'true');
  assert.equal(evaluate(lint.if, c), 'true');
  assert.equal(evaluate(go.if, c), 'true');
  for (const result of ['failure', 'skipped', 'cancelled']) {
    c.needs.lint.result = result;
    assert.equal(evaluate(go.if, c), 'false');
  }
  c.github.event.pull_request.draft = true;
  c.github.event.action = 'synchronize';
  assert.equal(evaluate(lint.if, c), 'true');
  c.needs.review.outputs.decision = 'defer';
  assert.equal(evaluate(lint.if, c), 'false');
});

for (const kind of ['unenrolled', 'fork', 'enrolled']) {
  test(
    'returning to draft preserves the CI policy for ' + kind + ' PRs',
    () => {
      assert.ok(workflow.on.pull_request.types.includes('converted_to_draft'));
      const c = context();
      c.github.event.action = 'converted_to_draft';
      c.github.event.pull_request.draft = true;
      if (kind === 'fork') {
        c.github.event.pull_request.head.repo.id = 99;
        c.needs.review = { result: 'skipped', outputs: {} };
      }
      if (kind === 'enrolled') c.needs.review.outputs.decision = 'defer';
      assert.equal(evaluate(review.if, c), String(kind !== 'fork'));
      const run = kind !== 'enrolled';
      if (run) assert.deepEqual(names(c), required);
      assert.equal(evaluate(lint.if, c), String(run));
      c.needs.lint.result = run ? 'success' : 'skipped';
      assert.equal(evaluate(go.if, c), String(run));
      if (run) {
        for (const job of [lint, go])
          assert.equal(evaluate(job.steps[0].if, c), 'false');
      }
    },
  );
}

for (const [index, job] of [lint, go].entries()) {
  test(
    required[index] +
      ' allows ordinary retries but requires current authorization for enrolled PRs',
    () => {
      const [guard, base, recheck, checkout] = job.steps;
      assert.match(checkout.uses, /^actions\/checkout@/);
      assert.equal(checkout.with['persist-credentials'], false);
      assert.match(guard.run, /exit 1/);
      const c = context();
      assert.equal(evaluate(guard.if, c), 'false');
      assert.deepEqual(job.permissions, review.permissions);
      assert.equal(base.uses, review.steps[0].uses);
      assert.deepEqual(base.with, review.steps[0].with);
      assert.notEqual(base.with.path, checkout.with.path);
      assert.equal(recheck['working-directory'], base.with.path);
      assert.equal(checkout.with.path, undefined);
      assert.equal(checkout.with['sparse-checkout'], undefined);
      assert.deepEqual(recheck.env, review.steps[1].env);
      assert.equal(
        evaluate(base.if, c),
        'true',
        'load the trusted base even on the first attempt',
      );
      assert.equal(
        evaluate(recheck.if, c),
        'true',
        'authorization may expire in the queue',
      );

      for (const [result, allowed] of [
        ['run', true],
        ['defer', false],
        ['unknown', false],
        ['', false],
        ['error', false],
      ]) {
        const script =
          'node() { [[ "$*" == ".github/ci/review.mjs" ]] || return 2; if [[ "$RESULT" == error ]]; then echo run; return 1; fi; echo "$RESULT"; }\n' +
          recheck.run;
        const status = spawnSync('bash', ['-e', '-c', script], {
          env: { RESULT: result },
        }).status;
        assert.equal(status === 0, allowed, 'fresh decision: ' + result);
      }
      c.needs.review.outputs.attempt = '1';
      assert.equal(evaluate(base.if, c), 'true');
      assert.equal(evaluate(recheck.if, c), 'true');
      assert.equal(evaluate(guard.if, c), 'false');
      for (const result of ['failure', 'skipped', 'cancelled']) {
        c.needs.review.result = result;
        assert.equal(evaluate(guard.if, c), 'true');
      }
      c.needs.review.result = 'success';
      for (const outputs of [
        {},
        { decision: 'defer', attempt: '1' },
        { decision: 'run' },
        { decision: 'unknown', attempt: '2' },
        { decision: 'defer', attempt: '2' },
      ]) {
        c.needs.review.outputs = outputs;
        assert.equal(evaluate(guard.if, c), 'true');
      }
      assert.equal(evaluate(job.if, c, true), 'false');
    },
  );
}

test('forks, other branches, main and releases keep ordinary checks', () => {
  const fork = context(),
    other = context();
  fork.github.event.pull_request.head.repo.id = 99;
  other.github.event.pull_request.base.ref = 'maintenance';
  for (const c of [fork, other, context('push'), context('release')]) {
    c.needs.review = { result: 'skipped', outputs: {} };
    assert.equal(evaluate(review.if, c), 'false');
    assert.deepEqual(names(c), required);
    for (const job of [lint, go]) {
      assert.equal(evaluate(job.if, c), 'true');
      for (const step of job.steps.slice(0, 3))
        assert.equal(evaluate(step.if, c), 'false');
    }
  }
});

test('only superseded runs of the same PR share cancellation', () => {
  const { group, 'cancel-in-progress': cancel } = workflow.concurrency;
  const c = context();
  const key = evaluate(group, c);
  assert.equal(evaluate(cancel, c), 'true');
  c.github.run_id = '901';
  assert.equal(evaluate(group, c), key);
  c.github.event.pull_request.number++;
  assert.notEqual(evaluate(group, c), key);
  for (const event of ['push', 'release']) {
    const other = context(event);
    assert.equal(evaluate(cancel, other), 'false');
    assert.notEqual(evaluate(group, other), key);
  }
});

test('the verifier step exports its actual decision and run attempt', () => {
  const step = review.steps.find((s) => s.id === 'verify');
  const output = join(mkdtempSync(join(tmpdir(), 'go-ci-')), 'output');
  try {
    for (const decision of ['run', 'defer']) {
      const result = spawnSync(
        'bash',
        ['-e', '-c', 'node() { echo "$DECISION"; }\n' + step.run],
        {
          env: {
            GITHUB_OUTPUT: output,
            GITHUB_RUN_ATTEMPT: '2',
            DECISION: decision,
          },
        },
      );
      assert.equal(result.status, 0);
      const values = Object.fromEntries(
        readFileSync(output, 'utf8')
          .trim()
          .split('\n')
          .map((line) => line.split('=')),
      );
      const c = { steps: { verify: { outputs: values } } };
      assert.equal(evaluate(review.outputs.decision, c), decision);
      assert.equal(evaluate(review.outputs.attempt, c), '2');
      rmSync(output);
    }
    const denied = spawnSync(
      'bash',
      ['-e', '-c', 'node() { return 1; }\n' + step.run],
      { env: { GITHUB_OUTPUT: output } },
    );
    assert.equal(denied.status, 1);
    assert.equal(existsSync(output), false);
  } finally {
    rmSync(dirname(output), { recursive: true, force: true });
  }
});
