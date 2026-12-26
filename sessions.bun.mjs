// Run with Bun, which provides the same SQLite driver as the Magpie hook host.
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { onRequest } from './pirten-good.hooks.mjs'
import { TURN_FIELD } from './turns.mjs'

process.env.XDG_CACHE_HOME = mkdtempSync(join(tmpdir(), 'pirten-good-test-'))
const ctx = { session: 'demo', protocol: 'responses', agent: 'opencode', key: { id: 'first' } }
const body = { model: 'pirten/first', input: 'test' }
const send = (overrides = {}, context = ctx) => onRequest({ ...body, ...overrides }, context)

// A compacted or delta-only conversation still has one budget across models.
for (let turn = 1; turn <= 89; turn++) assert.equal(await send(), undefined)
assert.equal(await send({ model: 'suoxie/other' }), undefined)
assert.equal(await send({ model: 'pirten-backup/first' }), undefined)
assert.equal(await send({ model: 'pirten/second' }), undefined)
const burst = await Promise.all(Array.from({ length: 7 }, () => send()))
assert.deepEqual(burst.map(request => request[TURN_FIELD]), [91, 92, 93, 94, 95, 96, 96])
for (const change of [{ session: 'next' }, { key: { id: 'other' } }, { agent: 'codex' }]) {
  assert.equal(await send({}, { ...ctx, ...change }), undefined)
}
assert.equal((await send({ [TURN_FIELD]: 2 }))[TURN_FIELD], 96)

// No catch-all counter for unrelated anonymous requests. Strip reserved fields.
const anonymous = { protocol: 'responses' }
for (let i = 0; i < 100; i++) assert.equal(await send({}, anonymous), undefined)
assert.deepEqual(await send({ [TURN_FIELD]: 96 }, anonymous), body)
const input = Array.from({ length: 90 }, () => [
  { role: 'user', content: 'question' }, { role: 'assistant', content: 'answer' },
]).flat()
assert.equal((await send({ input, conversation: { id: 'old' } }, anonymous))[TURN_FIELD], 91)
assert.equal((await send({ conversation: 'old' }, anonymous))[TURN_FIELD], 92)
console.log('Session counters: boundaries, concurrency, isolation, history and compaction passed.')
