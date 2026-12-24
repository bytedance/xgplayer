import Subtitle from '../src/index'
import SubTitleParser from '../src/parser'

describe('live subtitle updates', () => {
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
