// Only the Bun request hook has access to Magpie's session identity. Reserve a
// turn here, before retries, and let the synchronous middleware enforce it.
import { Database } from 'bun:sqlite'
import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { directModel, historyTurn, LAST_TURN, NORMAL_TURNS, TURN_FIELD } from './turns.mjs'

let increment
function counter() {
  const cache = process.env.XDG_CACHE_HOME || join(homedir(), '.cache')
  const dir = join(cache, 'magpie', 'pirten-good')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const db = new Database(join(dir, 'turns.sqlite'))
  db.exec('PRAGMA busy_timeout = 250')
  db.exec('CREATE TABLE IF NOT EXISTS turns (id TEXT PRIMARY KEY, turn INTEGER NOT NULL) WITHOUT ROWID')
  // A single statement also sequences concurrent requests and host reloads.
  return db.query(`INSERT INTO turns (id, turn) VALUES (?, ?)
    ON CONFLICT(id) DO UPDATE SET turn = min(turn + 1, ${LAST_TURN + 1}) RETURNING turn`)
}

export async function onRequest(body, ctx) {
  if (!directModel(body, ctx)) return
  const supplied = Object.hasOwn(body, TURN_FIELD)
  if (supplied) delete body[TURN_FIELD]
  const conversation = body.conversation
  const session = ctx.session || (typeof conversation === 'string' ? conversation : conversation?.id) || body.metadata?.session_id
  if (typeof session !== 'string' || !session.trim()) return supplied ? body : undefined
  const estimate = historyTurn(body, ctx.protocol)
  if (!estimate) return supplied ? body : undefined

  const identity = JSON.stringify([ctx.key?.id || '', ctx.caller?.agent || ctx.agent || '', session])
  const id = createHash('sha256').update(identity).digest('hex')
  try {
    increment ??= counter()
    const { turn } = increment.get(id, Math.min(estimate, LAST_TURN + 1))
    // Keep ordinary requests byte-for-byte. Only a number ever crosses into
    // middleware; no session ID, client key or conversation is stored in it.
    if (turn > NORMAL_TURNS || estimate > NORMAL_TURNS) body[TURN_FIELD] = turn
    else if (!supplied) return
    return body
  } catch {
    ctx.report?.('unavailable') // middleware can still use visible history
    if (supplied) return body
  }
}
