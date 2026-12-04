const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const source = fs.readFileSync(path.join(__dirname, '../src/server/webhook.ts'), 'utf8');
const start = source.indexOf('async function processTask('), end = source.indexOf('\nexport async function processarWebhookPagamento', start);
assert.ok(start >= 0 && end > start);
const compiled = ts.transpileModule(source.slice(start, end), { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;

async function process(failure, maxRetries = 3) {
  const calls = [], sleeps = [], warnings = [], errors = [];
  const context = vm.createContext({
    MAX_RETRIES: maxRetries, RETRY_DELAY_MS: 4000, Error,
    async processarWebhookPagamento(payload) { calls.push(payload); const message = failure(calls.length); if (message) throw new Error(message); },
    async delay(ms) { sleeps.push(ms); },
    console: { warn: (...args) => warnings.push(args), error: (...args) => errors.push(args) },
  });
  vm.runInContext(compiled, context);
  await context.processTask({ payload: { event: 'PAYMENT_RECEIVED', payment: { externalReference: 'local-synthetic' } }, attempt: 0 });
  return { calls, sleeps, warnings, errors };
}

test('actual webhook queue retries correction waits beyond the normal retry limit and then completes', async () => {
  const result = await process((attempt) => attempt <= 5 ? 'AGENT_PIX_CORRECTION_IN_PROGRESS' : null);
  assert.equal(result.calls.length, 6); assert.equal(result.sleeps.length, 5); assert.equal(result.errors.length, 0);
  assert.match(result.warnings.at(-1)[0], /Tentativa 5\/30/);
});
test('permanent correction wait reaches its full bounded retry budget and logs a definitive failure', async () => {
  const result = await process(() => 'AGENT_PIX_CORRECTION_IN_PROGRESS');
  assert.equal(result.calls.length, 31); assert.equal(result.sleeps.length, 30); assert.equal(result.errors.length, 1);
  assert.match(result.errors[0][0], /Falha definitiva/); assert.match(result.warnings.at(-1)[0], /Tentativa 30\/30/);
});
test('ordinary webhook failures keep the original retry budget instead of becoming an infinite loop', async () => {
  const result = await process(() => 'LOCAL_DATABASE_FAILURE');
  assert.equal(result.calls.length, 4); assert.equal(result.sleeps.length, 3); assert.equal(result.errors.length, 1);
  assert.match(result.warnings.at(-1)[0], /Tentativa 3\/3/);
});
test('initial webhook success performs no retries or sleeps', async () => {
  const result = await process(() => null);
  assert.equal(result.calls.length, 1); assert.equal(result.sleeps.length, 0); assert.equal(result.errors.length, 0);
});
