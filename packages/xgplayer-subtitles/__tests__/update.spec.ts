import Subtitle from '../src/index'
import SubTitleParser from '../src/parser'

function createTrack(longCue = 1, end = 3) {
  const cues = Array.from({ length: 55 }, (_, index) => ({
    start: index,
    end: index + 1,
    text: [`Cue ${index}`]
  }))
  cues[longCue].end = end
  const root = document.createElement('div')
  const subtitle = new Subtitle({})
  Object.assign(subtitle, {
    currentText: { list: SubTitleParser.parseJson(cues) },
    innerRoot: root
  })
  return { root, subtitle }
}

describe('on-demand subtitle updates', () => {
  test('replaces the same local cue index when seeking between groups', () => {
    const { root, subtitle } = createTrack()
    subtitle._update(0.5)
    expect(root.textContent).toBe('Cue 0')

    subtitle._update(50.5)
    expect(root.textContent).toBe('Cue 50')
    expect(root.childElementCount).toBe(1)

    subtitle._update(0.5)
    expect(root.textContent).toBe('Cue 0')
  })

  test('distinguishes overlapping cues 1 and 2 from cue 12', () => {
    const { root, subtitle } = createTrack()
    subtitle._update(2.5)
    expect(root.textContent).toBe('Cue 1Cue 2')

    subtitle._update(12.5)
    expect(root.textContent).toBe('Cue 12')
    const active = root.firstElementChild
    subtitle._update(12.75)
    expect(root.firstElementChild).toBe(active)
  })

  test('keeps overlapping cues together at a group boundary', () => {
    const { root, subtitle } = createTrack(48, 52)
    subtitle._update(50.5)
    expect(root.textContent).toBe('Cue 48Cue 50')
    subtitle._update(52)
    expect(root.textContent).toBe('Cue 52')
    subtitle._update(51.5)
    expect(root.textContent).toBe('Cue 48Cue 51')
  })

  test('does not skip a longer cue when seeking from another group', () => {
    const { root, subtitle } = createTrack(50, 55)
    subtitle._update(1.5)
    subtitle._update(53.5)
    expect(root.textContent).toBe('Cue 50Cue 53')
  })
})
