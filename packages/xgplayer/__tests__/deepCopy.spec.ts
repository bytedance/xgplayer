import util from '../src/utils/util'

describe('util.deepCopy', () => {
  test('replaces a null destination value with the source object', () => {
    const dst = { options: null }
    util.deepCopy(dst, { options: { a: 1 } })
    expect(dst.options).toEqual({ a: 1 })
  })

  test('adds a source object when the destination key is missing', () => {
    const dst: { options?: { a?: number } } = {}
    util.deepCopy(dst, { options: { a: 1 } })
    expect(dst.options).toEqual({ a: 1 })
  })

  test('merges nested objects present on both sides', () => {
    const dst = { options: { a: 1 } }
    util.deepCopy(dst, { options: { b: 2 } })
    expect(dst.options).toEqual({ a: 1, b: 2 })
  })
})
