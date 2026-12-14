import SubTitleParser from '../src/parser'
import { __loadText, findCIndexByTime, findIndexByTime } from '../src/utils'

const loadText = __loadText as (
  textTrack: { stringContent: string },
  type?: string
) => Promise<{
  format: string
  list: Array<{
    start: number
    end: number
    list: Array<{ start: number; end: number; text: string[] }>
  }>
}>

function assSource(start: string, end: string, text = 'Hello') {
  return [
    '[Script Info]',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    `Dialogue: 0,${start},${end},Default,,0,0,0,,${text}`
  ].join('\n')
}

describe('subtitle timestamp precision', () => {
  test.each([
    ['0:00:00.01', '0:00:00.09', 0.01, 0.09],
    ['0:00:01.23', '0:00:02.45', 1.23, 2.45],
    ['0:00:59.99', '0:01:00.05', 59.99, 60.05],
    ['1:02:03.45', '1:02:04.67', 3723.45, 3724.67],
    ['0:00:01.00', '0:00:02.00', 1, 2]
  ])('parses ASS range %s to %s', (start, end, startSeconds, endSeconds) => {
    const { list } = SubTitleParser.parseASS(assSource(start, end))

    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ start: startSeconds, end: endSeconds })
    expect(list[0].list).toHaveLength(1)
    expect(list[0].list[0]).toMatchObject({
      start: startSeconds,
      end: endSeconds,
      text: ['Hello']
    })
  })

  test('loads ASS centiseconds through the string-content API', async () => {
    const track = await loadText({
      stringContent: assSource('0:00:01.50', '0:00:01.75', '<b>Hello & goodbye</b>')
    })

    expect(track.format).toBe('ass')
    expect(track.list[0].list[0]).toMatchObject({
      start: 1.5,
      end: 1.75,
      text: ['&lt;b&gt;Hello &amp; goodbye&lt;/b&gt;']
    })
  })

  test.each([
    [1.06, -1],
    [1.49, -1],
    [1.5, 0],
    [1.6, 0],
    [1.75, -1],
    [2, -1]
  ])(
    'selects a centisecond ASS cue at %s seconds',
    async (currentTime, expectedIndex) => {
      const track = await loadText({
        stringContent: assSource('0:00:01.50', '0:00:01.75')
      })

      expect(findIndexByTime(currentTime, track.list, -1)).toBe(expectedIndex)
      expect(findCIndexByTime(currentTime, track.list[0].list, -1)).toEqual(
        expectedIndex < 0 ? [] : [0]
      )
    }
  )

  test.each([
    ['vtt', '00:00:01.230', '00:00:02.450', 1.23, 2.45],
    ['vtt', '00:00:00.005', '00:00:00.009', 0.005, 0.009],
    ['vtt', '01:02:03.456', '01:02:04.789', 3723.456, 3724.789],
    ['srt', '00:00:01,230', '00:00:02,450', 1.23, 2.45],
    ['srt', '00:00:00,005', '00:00:00,009', 0.005, 0.009]
  ])(
    'preserves %s milliseconds for %s to %s',
    async (format, start, end, startSeconds, endSeconds) => {
      const header = format === 'vtt' ? 'WEBVTT\n\n' : '1\n'
      const track = await loadText({
        stringContent: `${header}${start} --> ${end}\nHello`
      })

      expect(track.format).toBe(format)
      expect(track.list[0].list[0]).toMatchObject({
        start: startSeconds,
        end: endSeconds,
        text: ['Hello']
      })
    }
  )
})
