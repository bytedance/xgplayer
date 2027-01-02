import SubTitleParser from '../src/parser'
import Subtitle from '../src/index'
import { __loadText, findCIndexByTime, findIndexByTime } from '../src/utils'

const loadText = __loadText as (
  textTrack: { stringContent: string },
  type?: string
) => Promise<{
  format: string
  styles?: Array<{ key: string; style: string }>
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

describe('ASS whitespace', () => {
  test.each([
    ['one\\nnext, three', 'one next, three'],
    ['one\\htwo', 'one\u00a0two'],
    ['{\\q2}one\\nnext', 'one\\Nnext'],
    ['one\\Nnext', 'one\\Nnext']
  ])('preserves word boundaries in %s', (source, expected) => {
    const { list } = SubTitleParser.parseASS(assSource('0:00:01.00', '0:00:02.00', source))

    expect(list[0].list[0].text).toEqual([expected])
  })

  test('uses script wrapping for soft breaks unless the dialogue overrides it', async () => {
    const source = assSource('0:00:01.00', '0:00:02.00', 'one\\nnext').replace('[Events]', 'WrapStyle: 2\n[Events]')
    const track = await loadText({
      stringContent: source + '\nDialogue: 0,0:00:02.00,0:00:03.00,Default,,0,0,0,,{\\q0}two\\nnext'
    })
    const subtitle = new Subtitle({ subTitles: [] })
    subtitle.innerRoot = document.createElement('div')
    subtitle.__render(track.list[0].list)

    expect(subtitle.innerRoot.children[0].innerHTML).toBe('one<br>next')
    expect(subtitle.innerRoot.children[1].textContent).toBe('two next')
  })
})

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
    ['{\\an8}Top', 'Top'],
    ['{\\i1}One{\\i0}, two', 'One, two'],
    ['{\\pos(320,40)}Sign', 'Sign'],
    ['One {brace', 'One {brace']
  ])('leaves ASS override tags out of cue text: %s', (source, expected) => {
    const { list } = SubTitleParser.parseASS(assSource('0:00:01.00', '0:00:02.00', source))

    expect(list[0].list[0].text).toEqual([expected])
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
    ['vtt', '00:01.230', '00:02.450', 1.23, 2.45],
    ['vtt', '59:59.750', '01:00:00.250', 3599.75, 3600.25],
    ['vtt', '00:00:01.230', '00:02.450', 1.23, 2.45],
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
      expect(track.list).toHaveLength(1)
      expect(track.list[0].list[0]).toMatchObject({
        start: startSeconds,
        end: endSeconds,
        text: ['Hello']
      })
    }
  )
})

function vttSource(text = 'Hello', withStyle = false) {
  return [
    'WEBVTT',
    '',
    ...(withStyle ? ['STYLE', '::cue(.notice) {', '  color: blue;', '}', ''] : []),
    '00:00:01.500 --> 00:00:01.750',
    text
  ].join('\n')
}

test('finds earlier ASS dialogue listed after later cues and preserves equal-start order', async () => {
  const stringContent = [
    assSource('0:00:08.00', '0:00:10.00', 'Later'),
    'Dialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,First',
    'Dialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,Second'
  ].join('\n')

  const { list } = await loadText({ stringContent })
  expect(findIndexByTime(2, list, -1)).toBe(0)
  const cues = list[0].list
  const visible = (time: number) => findCIndexByTime(time, cues, -1).map(index => cues[index].text)
  expect(visible(2)).toEqual([['First'], ['Second']])
  expect(visible(3)).toEqual([['First']])
  expect(visible(9)).toEqual([['Later']])
})

describe('overlapping subtitle cues', () => {
  test.each([
    ['webvtt', 'WEBVTT\n\n00:00.000 --> 00:06.000\nLong\n\n00:01.000 --> 00:02.000\nShort'],
    ['srt', '1\n00:00:00,000 --> 00:00:06,000\nLong\n\n2\n00:00:01,000 --> 00:00:02,000\nShort'],
    ['ass', [assSource('0:00:00.00', '0:00:06.00', 'Long'), 'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Short'].join('\n')]
  ])('keeps the longer %s cue reachable after the last cue ends', async (_, stringContent) => {
    const { list } = await loadText({ stringContent })
    expect(findIndexByTime(3, list, -1)).toBe(0)
    expect(findCIndexByTime(3, list[0].list, -1)).toEqual([0])
    expect(findIndexByTime(6, list, -1)).toBe(-1)
  })
})

describe('WebVTT cue identifiers', () => {
  test.each(['\n', '\r\n', '\r'])('keeps named identifiers out of the preceding cue with %j', async ending => {
    const stringContent = [
      'WEBVTT',
      '',
      'intro',
      '00:01.000 --> 00:02.000',
      'First',
      'Chapter 2',
      '',
      'Chapter 2',
      '00:03.000 --> 00:04.000 align:start',
      'Second',
      '',
      '00:05.000 --> 00:06.000',
      'Third'
    ].join(ending)

    const track = await loadText({ stringContent })

    expect(track.list[0].list.map(cue => cue.text)).toEqual([['First', 'Chapter 2'], ['Second'], ['Third']])
  })
})

describe('WebVTT comments', () => {
  test.each([
    ['LF', '\n'],
    ['CRLF', '\r\n'],
    ['CR', '\r']
  ])('skips NOTE blocks between and after cues with %s lines', async (_label, ending) => {
    const stringContent = [
      'WEBVTT',
      '',
      '00:00:01.000 --> 00:00:02.000',
      'First',
      '',
      'NOTE',
      'Editing notes',
      'Second line',
      '',
      '00:00:03.000 --> 00:00:04.000',
      'NOTE visible cue text',
      '',
      'NOTE Final comments',
      '',
      'NOTE\tEnd of file'
    ].join(ending)

    const track = await loadText({ stringContent })

    expect(track.list[0].list.map(cue => cue.text)).toEqual([['First'], ['NOTE visible cue text']])
  })
})

describe('WebVTT style blocks', () => {
  test.each([
    ['on one line', ['::cue(.notice) { color: rgb(0, 0, 255); }']],
    ['closed after its last declaration', ['::cue(.notice) {', 'color: rgb(0, 0, 255); }']],
    ['with a blank line inside', ['::cue(.notice) {', '', 'color: rgb(0, 0, 255);', '}']]
  ])('reads a rule %s and the cues after it', async (_, rule) => {
    const { list, styles } = await loadText({
      stringContent: ['WEBVTT', '', 'STYLE', ...rule, '', '00:01.000 --> 00:02.000', 'Hello'].join('\n')
    })

    expect(list.map(group => group.list.map(cue => cue.text))).toEqual([[['Hello']]])
    expect(styles?.map(({ key, style }) => [key, style.trim()])).toEqual([['.notice', 'color: rgb(0, 0, 255);']])
  })

  test('reads the rules of each block without showing CSS in captions', async () => {
    const stringContent = [
      'WEBVTT',
      '',
      '00:01.000 --> 00:02.000',
      'First',
      '',
      'STYLE',
      '::cue {color: white}',
      '/* ::cue(.old) {color: red} */',
      '::cue(.notice) {color: blue}',
      '@media (max-width: 600px) {',
      '::cue {color: green}',
      '::cue(.notice) {color: green}',
      '}',
      'STYLE',
      '::cue(.loud) {color: gold}',
      '::cue-region {color: green}',
      '00:03.000 --> 00:04.000',
      'Second'
    ].join('\n')

    const { list, styles } = await loadText({ stringContent })

    expect(list[0].list.map(cue => cue.text)).toEqual([['First'], ['Second']])
    expect(styles).toEqual([
      { key: '', style: 'color: white' },
      { key: '.notice', style: 'color: blue' },
      { key: '.loud', style: 'color: gold' }
    ])
  })

  test('keeps the cues after a style block without rules', async () => {
    const stringContent = [
      'WEBVTT',
      '',
      '00:01.000 --> 00:02.000',
      'First',
      'STYLE',
      '::cue()',
      '',
      '00:03.000 --> 00:04.000',
      'Second'
    ].join('\n')

    const { list, styles } = await loadText({ stringContent })

    expect(list[0].list.map(cue => cue.text)).toEqual([['First'], ['Second']])
    expect(styles).toEqual([])
  })
})

describe('subtitle byte order marks', () => {
  afterEach(() => {
    const style = document.getElementById('xg-text-track-style')
    if (style) {
      style.remove()
    }
  })

  test.each([
    ['ass', 'LF', '\n'],
    ['ass', 'CRLF', '\r\n'],
    ['vtt', 'LF', '\n'],
    ['vtt', 'CRLF', '\r\n']
  ])('loads %s text with an optional BOM and %s lines', async (format, _label, ending) => {
    const source =
      format === 'ass' ? assSource('0:00:01.50', '0:00:01.75') : vttSource()
    const content = source.split('\n').join(ending)

    for (const prefix of ['', '\uFEFF']) {
      const track = await loadText({ stringContent: prefix + content })

      expect(track.format).toBe(format)
      expect(track.list[0].list[0]).toMatchObject({
        start: 1.5,
        end: 1.75,
        text: ['Hello']
      })
      expect(SubTitleParser.checkFormat(prefix + content)).toBe(format)
      expect(SubTitleParser.isASS(prefix + content)).toBe(format === 'ass')
      expect(SubTitleParser.isVTT(prefix + content)).toBe(format === 'vtt')
    }
  })

  test.each(['', '\uFEFF'])('applies WebVTT styles with prefix %p', async (prefix) => {
    const track = await loadText({
      stringContent: prefix + vttSource('<c.notice>Hello</c>', true)
    })
    const subtitle = new Subtitle({})

    subtitle.addStyles(track)

    const style = document.getElementById('xg-text-track-style')
    expect(style).not.toBeNull()
    if (style === null) {
      throw new Error('Expected the loaded WebVTT stylesheet')
    }
    expect(style.textContent).toContain('.xg-text-track .notice')
    expect(style.textContent).toContain('color: blue;')
    expect(track.format).toBe('vtt')
  })

  test.each(['\n', '\r\n'])('detects one SRT cue after a leading BOM with %p', async (ending) => {
    const content = ['1', '00:00:01,500 --> 00:00:01,750', 'Hello'].join(ending)
    const track = await loadText({ stringContent: '\uFEFF' + content })
    expect(track.format).toBe('srt')
    expect(track.list[0].list[0]).toMatchObject({ start: 1.5, end: 1.75, text: ['Hello'] })
  })

  test('keeps CRLF terminators out of ASS cue text', async () => {
    const source = assSource('0:00:01.50', '0:00:01.75') + '\nDialogue: 0,0:00:02.00,0:00:03.00,Default,,0,0,0,,World\n'
    const track = await loadText({ stringContent: source.replace(/\n/g, '\r\n') })
    expect(track.list[0].list.map(cue => cue.text)).toEqual([['Hello'], ['World']])
  })

  test('keeps a BOM inside cue text', async () => {
    const track = await loadText({ stringContent: vttSource('before\uFEFFafter') })

    expect(track.list[0].list[0].text).toEqual(['before\uFEFFafter'])
    expect(track.format).toBe('vtt')
  })

  test('keeps empty and unsupported headers unsupported', () => {
    for (const content of ['', '\uFEFF', ' WEBVTT', 'prefix\uFEFFWEBVTT']) {
      expect(SubTitleParser.checkFormat(content)).toBe('')
      expect(SubTitleParser.isVTT(content)).toBe(false)
      expect(SubTitleParser.isASS(content)).toBe(false)
    }
  })
})
