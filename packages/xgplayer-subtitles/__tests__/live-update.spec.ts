import Subtitle from '../src/index'
import SubTitleParser from '../src/parser'

describe('live subtitle updates', () => {
  test('expires the last displayed cue even when no more groups are queued', () => {
    const root = document.createElement('div')
    const subtitle = new Subtitle({})
    Object.assign(subtitle, {
      currentText: { list: SubTitleParser.parseJson([{ start: 1, end: 2, text: ['last'] }]) },
      innerRoot: root
    })
    const updates = jest.fn()
    subtitle.on('update', updates)

    subtitle._liveUpdate(1)
    expect(root.textContent).toBe('last')
    subtitle._liveUpdate(2)
    expect(root.textContent).toBe('')
    expect(updates).toHaveBeenLastCalledWith(expect.objectContaining({ texts: [] }))
    subtitle._liveUpdate(3)
    expect(updates).toHaveBeenCalledTimes(2)
  })

  test('expires overlapping cues by their rendered indices across updates', () => {
    const root = document.createElement('div')
    const subtitle = new Subtitle({})
    const cues = [
      { start: 0, end: 3, text: ['one'] },
      { start: 0, end: 6, text: ['two'] },
      { start: 1, end: 3, text: ['three'] },
      { start: 2, end: 5, text: ['four'] }
    ]
    Object.assign(subtitle, {
      currentText: { list: SubTitleParser.parseJson(cues) },
      innerRoot: root
    })

    subtitle._liveUpdate(0)
    subtitle._liveUpdate(0)
    expect(root.textContent).toBe('onetwo')
    subtitle._liveUpdate(1)
    subtitle._liveUpdate(2)
    expect(root.textContent).toBe('onetwothreefour')
    subtitle._liveUpdate(3)
    expect(root.textContent).toBe('twofour')
    subtitle._liveUpdate(5)
    expect(root.textContent).toBe('two')
    subtitle._liveUpdate(6)
    expect(root.textContent).toBe('')
  })

  test('consumes only active cues when overlap leaves a gap in the indices', () => {
    const cues = [
      { start: 0, end: 6, text: ['long'] },
      { start: 1, end: 2, text: ['expired'] },
      { start: 3, end: 7, text: ['current'] },
      { start: 8, end: 9, text: ['next'] }
    ]
    const root = document.createElement('div')
    const subtitle = new Subtitle({})
    Object.assign(subtitle, {
      currentText: { list: SubTitleParser.parseJson(cues) },
      innerRoot: root
    })

    subtitle._liveUpdate(4)
    expect(root.textContent).toBe('longcurrent')
    subtitle._liveUpdate(5)
    expect(root.textContent).toBe('longcurrent')
    subtitle._liveUpdate(8)
    expect(root.textContent).toBe('next')
  })
})
