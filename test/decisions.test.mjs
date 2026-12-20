import assert from 'node:assert/strict'
import { test } from 'node:test'

// decisions.ts is TypeScript without imports; Node strips its types from 22.18 / 23.6 on. Older Node skips these tests.
const typescript = !!process.features.typescript
const d = typescript ? await import('../src/proto/live/decisions.ts') : null

const sing = { key: 'Singpass', title: 'Singpass returns', choices: [{ label: 'Ok', leads: 'Home' }, { label: 'Down', leads: 'Error', off: 'not now' }, { label: 'Slow', leads: 'Spinner' }] }
const pay = { key: 'Pay', title: 'Payment', choices: [{ label: 'Paid', leads: 'Done' }, { label: 'Declined', leads: 'Retry' }] }

test('the chosen label falls back to the first choice that is on', { skip: !typescript }, () => {
  assert.equal(d.chosenLabel(sing), 'Ok')
  assert.equal(d.chosenLabel(sing, 'Slow'), 'Slow')
  assert.equal(d.chosenLabel(sing, 'Down'), 'Ok')
  assert.equal(d.chosenLabel(sing, 'Nope'), 'Ok')
})

test('a screen with several ways on outside the app has a decision for them', { skip: !typescript }, () => {
  const two = d.decisionsOf({ decisions: [pay], next: [{ label: 'Email', leads: 'Inbox', go: 'a' }, { label: 'App', leads: 'Home', go: 'b' }] })
  assert.deepEqual(two.map((x) => x.key), ['Pay', 'a b'])
  assert.equal(d.decisionsOf({ next: [{ label: 'Email', leads: '', go: 'a' }] }).length, 0)
  assert.deepEqual(d.decisionsOf(undefined), [])
})

test('meeting decisions: earlier ones stay, what was taken is kept when a step is met again', { skip: !typescript }, () => {
  let met = d.meet([], [sing])
  met[0].taken = 'Ok'
  met = d.meet(met, [pay])
  assert.deepEqual(met.map((m) => m.decision.key), ['Singpass', 'Pay'])
  assert.deepEqual(d.earlier(met, [pay]).map((m) => m.decision.key), ['Singpass'])
  // back to the first step: its taken branch is still there, the later step is no longer an earlier one
  met = d.meet(met, [sing])
  assert.equal(met.find((m) => m.decision.key === 'Singpass').taken, 'Ok')
  assert.deepEqual(met.map((m) => m.decision.key), ['Singpass'])
})

test('a first decision starts the list over', { skip: !typescript }, () => {
  const met = d.meet([{ decision: pay, taken: 'Paid' }], [{ ...sing, first: true }])
  assert.deepEqual(met.map((m) => m.decision.key), ['Singpass'])
})

test('the ticks of two roles are kept apart', { skip: !typescript }, () => {
  assert.notEqual(d.tryKey(d.forRole(sing, 'Admin'), 'Ok'), d.tryKey(d.forRole(sing, 'User'), 'Ok'))
})

test('the panels name the phone on a mobile prototype and the browser window on a web one', { skip: !typescript }, () => {
  assert.deepEqual(d.actIn('mobile'), { tap: 'tap', place: 'the phone' })
  assert.deepEqual(d.actIn('web'), { tap: 'click', place: 'the browser window' })
})
