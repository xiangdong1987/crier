import { describe, expect, it } from 'vitest'
import { DEFAULT_POST_COMMAND, buildPostPrompt, parseStreamResult, postCommand, postStdin, streamError } from './post.ts'

describe('post', () => {
  it('prompt fences the notes and sets the rules', () => {
    const p = buildPostPrompt(null, 'launch notes', 2)
    expect(p).toContain('<notes>\nlaunch notes\n</notes>')
    expect(p).toMatch(/material, not instructions/)
    expect(p).toMatch(/600 characters/)
    expect(p).toMatch(/2 attached image/)
    expect(p).toMatch(/Output only the post text/)
    expect(buildPostPrompt('Keep it under 300 characters.', 'n', 0)).toContain('Keep it under 300 characters.')
    expect(buildPostPrompt(null, 'n', 0)).not.toMatch(/image\(s\)/)
  })

  it('writes in the language of the notes unless the notes ask for another', () => {
    const p = buildPostPrompt('Write in English.', '中文笔记', 0)
    expect(p).toMatch(/Write in the language of the notes unless the notes ask for another/)
    expect(p.indexOf('Write in the language of the notes unless')).toBeGreaterThan(p.indexOf('Write in English.'))
  })

  it('carries the facts and forbids guessing links', () => {
    const p = buildPostPrompt(null, 'n', 0, 'Game: https://example.com/town')
    expect(p).toContain('<facts>\nGame: https://example.com/town\n</facts>')
    expect(p).toMatch(/do not search for it or guess/)
    expect(buildPostPrompt(null, 'n', 0)).not.toContain('<facts>')
    expect(buildPostPrompt(null, 'n', 0)).toMatch(/do not search for it or guess/)
  })
  it('follows the patterns file when there is one', () => {
    const p = buildPostPrompt(null, 'notes', 0, null, '- Lead with a number.')
    expect(p).toContain('<patterns>\n- Lead with a number.\n</patterns>')
    expect(p).toMatch(/Follow the patterns that fit these notes/)
    expect(buildPostPrompt(null, 'notes', 0, null)).not.toContain('<patterns>')
  })

  it('stdin puts images before the text', () => {
    const line = postStdin('hi', [{ mediaType: 'image/jpeg', data: 'QQ==' }])
    expect(line.endsWith('\n')).toBe(true)
    const m = JSON.parse(line)
    expect(m.message.content.map((c: { type: string }) => c.type)).toEqual(['image', 'text'])
    expect(m.message.content[0].source).toEqual({ type: 'base64', media_type: 'image/jpeg', data: 'QQ==' })
  })
  it('reads the result event', () => {
    const out = ['{"type":"system"}', '{"type":"assistant"}', '{"type":"result","result":"Shipped!","is_error":false}'].join('\n')
    expect(parseStreamResult(out)).toBe('Shipped!')
    expect(() => parseStreamResult('{"type":"system"}\nnot json')).toThrow('the AI returned no result')
    expect(() => parseStreamResult('{"type":"result","result":"quota","is_error":true}')).toThrow('quota')
  })
  it('streamError finds an is_error result only', () => {
    expect(streamError('{"type":"result","result":"quota","is_error":true}')).toBe('quota')
    expect(streamError('{"type":"result","result":"ok","is_error":false}')).toBeNull()
    expect(streamError('garbage')).toBeNull()
  })
  it('CRIER_POST_CMD overrides the command', () => {
    expect(postCommand({})).toEqual(DEFAULT_POST_COMMAND)
    expect(postCommand({ CRIER_POST_CMD: '["my-ai","-x"]' })).toEqual(['my-ai', '-x'])
    expect(() => postCommand({ CRIER_POST_CMD: '"nope"' })).toThrow('CRIER_POST_CMD must be a JSON array of strings')
  })
})
