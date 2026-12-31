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
  test('keeps inline WebVTT timestamps out of the displayed text', async () => {
    const root = document.createElement('div')
    const stringContent = [
      'WEBVTT',
      '',
      '00:01.000 --> 00:04.000',
      'Ready, <00:02.000><i>set</i>, <00:00:03.000>go!',
      'Example: &lt;00:02.000&gt;'
    ].join('\n')
    const track = { id: 'en', language: 'en' }
    const subtitle = new Subtitle({
      player: { root, currentTime: 2.5 },
      subTitles: [{ ...track, stringContent }]
    })

    await subtitle.switch(track)

    const lines = root.querySelectorAll('xg-text-track-span')
    expect(Array.from(lines, line => line.textContent)).toEqual([
      'Ready, set, go!',
      'Example: <00:02.000>'
    ])
    expect(root.querySelector('i')?.textContent).toBe('set')
  })

  test.each(['id', 'language'])('keeps the latest selection when switching by %s alone', async key => {
    const subtitle = new Subtitle({
      subTitles: [
        { [key]: 'en', stringContent: 'WEBVTT\n\n00:01.000 --> 00:02.000\nHello' },
        { [key]: 'es', stringContent: '1\n00:00:01,000 --> 00:00:02,000\nHola' }
      ]
    })
    const innerRoot = document.createElement('div')
    Object.assign(subtitle, {
      root: document.createElement('div'),
      innerRoot,
      player: { currentTime: 1.5 }
    })
    const select = subtitle.switch.bind(subtitle) as (track: {
      id?: string
      language?: string
    }) => Promise<unknown>
    await select({ [key]: 'es' })
    const change = jest.fn()
    subtitle.on('change', change)

    const pending = select({ [key]: 'en' })
    await select({ [key]: 'es' })
    await expect(pending).rejects.toMatchObject({ code: 6 })

    expect(innerRoot.textContent).toBe('Hola')
    expect(change).toHaveBeenCalledTimes(1)
    expect(change).toHaveBeenCalledWith(expect.objectContaining({ [key]: 'es' }))
  })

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
