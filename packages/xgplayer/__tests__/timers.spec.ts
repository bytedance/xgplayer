import util from '../src/utils/util'

describe('player and plugin timers', () => {
  beforeEach(() => {
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  test('clearing all timers releases their IDs and allows a new timeout', () => {
    const context = { _timers: [] as number[] }
    const cancelled = jest.fn()
    util.setTimeout(context, cancelled, 10)
    util.setTimeout(context, cancelled, 20)

    util.clearAllTimers(context)
    expect(context._timers).toEqual([])
    util.clearAllTimers(context)

    const next = jest.fn()
    util.setTimeout(context, next, 10)
    jest.advanceTimersByTime(20)
    expect(cancelled).not.toHaveBeenCalled()
    expect(next).toHaveBeenCalledTimes(1)
    expect(context._timers).toEqual([])
  })

  test('a throwing callback leaves only the other pending timer', () => {
    const context = { _timers: [] as number[] }
    util.setTimeout(context, () => {
      throw new Error('callback failed')
    }, 10)
    const next = jest.fn()
    const id = util.setTimeout(context, next, 20)

    expect(() => jest.advanceTimersByTime(10)).toThrow('callback failed')
    expect(context._timers).toEqual([id])
    jest.advanceTimersByTime(10)
    expect(next).toHaveBeenCalledTimes(1)
    expect(context._timers).toEqual([])
  })
})
