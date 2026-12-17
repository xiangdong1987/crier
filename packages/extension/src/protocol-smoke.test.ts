import { expect, it } from 'vitest'
import { PROTOCOL_VERSION, validateTaskInput } from '@crier/protocol'

it('resolves @crier/protocol from the workspace', () => {
  expect(PROTOCOL_VERSION).toBe(3)
  expect(validateTaskInput({ channel: 'x', kind: 'original', body: 'hi' }).ok).toBe(true)
})
