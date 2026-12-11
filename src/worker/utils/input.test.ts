import { describe, expect, it } from 'vitest'
import { readJson, nonempty, optional, stringValue, arrayOf, InvalidRequestError } from './input'
import { validPanelData } from './customizeInput'

describe('JSON request boundary', () => {
  const parse = (body: string) => readJson(new Request('https://example.com/api', { method: 'POST', body }), { id: nonempty, keys: optional(arrayOf(stringValue)) })
  it.each(['null', '[]', 'false', '1', '"text"', '{', '{"id":{}}', '{"id":"ok","keys":"wrong"}', '{"id":"ok","keys":[1]}'])('rejects invalid JSON body shapes', async body => {
    await expect(parse(body)).rejects.toBeInstanceOf(InvalidRequestError)
  })
  it('accepts valid fields and omitted optional fields', async () => {
    expect(await parse('{"id":"ok","keys":["a"]}')).toEqual({ id: 'ok', keys: ['a'] })
    expect(await parse('{"id":"ok"}')).toEqual({ id: 'ok' })
  })
})

describe('customize panel validation', () => {
  it('rejects wrong nested field types instead of silently clearing settings', () => {
    expect(validPanelData('redefine-visual', { defaults: [], colors: {} })).toBe(false)
    expect(validPanelData('redefine-links', { page: { frontMatter: {}, body: '' }, categories: [{ links_category: 'test', has_thumbnail: true, list: [null] }] })).toBe(false)
    expect(validPanelData('redefine-page-templates', { friends_column: '2', tags_style: 'blur' })).toBe(false)
    expect(validPanelData('redefine-page-templates', { friends_column: 2, tags_style: 'blur' })).toBe(true)
  })
})
