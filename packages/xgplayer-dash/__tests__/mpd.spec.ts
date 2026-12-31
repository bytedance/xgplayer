jest.mock('../src/util/xhr', () => jest.fn())

import mockXHR from '../src/util/xhr'
import MPD from '../src/m4s/mpd'
import util from '../src/util'

interface ParsedDashSegment {
  url: string
  range: [number, number]
}

interface ParsedDashTrack {
  initSegment: string
  initSegmentRange: [number, number]
  mediaSegments: ParsedDashSegment[]
}

const xhrMock = mockXHR as unknown as jest.Mock
const durationConvert = util.durationConvert as unknown as (value: string) => number

const waitForReady = (mpd: MPD) => new Promise((resolve) => mpd.once('ready', resolve))

describe('MPD SegmentList parsing', () => {
  beforeEach(() => {
    xhrMock.mockReset()
  })

  test('uses sourceURL and media attributes when SegmentList points to separate files', async () => {
    xhrMock.mockResolvedValue({
      responseText: `<?xml version="1.0" encoding="UTF-8"?>
        <MPD type="static" mediaPresentationDuration="PT6S">
          <Period>
            <AdaptationSet mimeType="video/mp4" codecs="avc1.4d401e" width="640" height="360" bandwidth="1000">
              <Representation id="video">
                <SegmentList timescale="1" duration="2">
                  <Initialization sourceURL="init-$RepresentationID$.mp4" range="0-99" />
                  <SegmentURL media="seg-1.m4s" mediaRange="100-199" />
                  <SegmentURL media="https://cdn.example.com/seg-2.m4s" mediaRange="200-299" />
                  <SegmentURL media="seg-3.m4s" mediaRange="300-399" />
                </SegmentList>
              </Representation>
            </AdaptationSet>
          </Period>
        </MPD>`
    })

    const mpd = new MPD('https://example.com/live/manifest.mpd')
    await waitForReady(mpd)

    const video = mpd.mediaList.video[0] as ParsedDashTrack

    expect(video.initSegment).toBe('https://example.com/live/init-video.mp4')
    expect(video.initSegmentRange).toEqual([0, 99])
    expect(video.mediaSegments.map((item) => item.url)).toEqual([
      'https://example.com/live/seg-1.m4s',
      'https://cdn.example.com/seg-2.m4s',
      'https://example.com/live/seg-3.m4s'
    ])
    expect(video.mediaSegments.map((item) => item.range)).toEqual([
      [100, 199],
      [200, 299],
      [300, 399]
    ])
  })

  test('falls back to the representation base URL for byte-range SegmentLists', async () => {
    xhrMock.mockResolvedValue({
      responseText: `<?xml version="1.0" encoding="UTF-8"?>
        <MPD type="static" mediaPresentationDuration="PT6S">
          <Period>
            <AdaptationSet mimeType="audio/mp4" codecs="mp4a.40.2" bandwidth="128000">
              <Representation id="audio">
                <BaseURL>audio-track.mp4</BaseURL>
                <SegmentList timescale="1" duration="2">
                  <Initialization range="0-49" />
                  <SegmentURL mediaRange="50-149" />
                  <SegmentURL mediaRange="150-249" />
                  <SegmentURL mediaRange="250-349" />
                </SegmentList>
              </Representation>
            </AdaptationSet>
          </Period>
        </MPD>`
    })

    const mpd = new MPD('https://example.com/live/manifest.mpd')
    await waitForReady(mpd)

    const audio = mpd.mediaList.audio[0] as ParsedDashTrack

    expect(audio.initSegment).toBe('https://example.com/live/audio-track.mp4')
    expect(audio.initSegmentRange).toEqual([0, 49])
    expect(
      audio.mediaSegments.every(
        (item) => item.url === 'https://example.com/live/audio-track.mp4'
      )
    ).toBe(true)
    expect(audio.mediaSegments.map((item) => item.range)).toEqual([
      [50, 149],
      [150, 249],
      [250, 349]
    ])
  })
})

describe('MPD SegmentTemplate parsing', () => {
  beforeEach(() => {
    xhrMock.mockReset()
  })

  const parseTemplate = async (template: string) => {
    xhrMock.mockResolvedValue({
      responseText: `<?xml version="1.0" encoding="UTF-8"?>
        <MPD type="static" mediaPresentationDuration="PT6S">
          <Period>
            <AdaptationSet mimeType="video/mp4">
              <SegmentTemplate ${template} />
              <Representation id="v1" bandwidth="1200000" codecs="avc1.4D401E" />
            </AdaptationSet>
          </Period>
        </MPD>`
    })
    const mpd = new MPD('https://example.com/vod/manifest.mpd')
    await waitForReady(mpd)
    const video = mpd.mediaList.video[0] as ParsedDashTrack
    return {
      init: video.initSegment,
      media: video.mediaSegments.map((item) => item.url)
    }
  }

  test('fills $Number$ without a width', async () => {
    const { init, media } = await parseTemplate(
      'timescale="90000" duration="180000" startNumber="1" initialization="$RepresentationID$-init.m4s" media="$RepresentationID$-$Number$.m4s"'
    )
    expect(init).toBe('https://example.com/vod/v1-init.m4s')
    expect(media).toEqual([
      'https://example.com/vod/v1-1.m4s',
      'https://example.com/vod/v1-2.m4s',
      'https://example.com/vod/v1-3.m4s'
    ])
  })

  test('pads $Number$ to any width and keeps longer numbers whole', async () => {
    const { media } = await parseTemplate(
      'timescale="1" duration="2" startNumber="9999" initialization="init.m4s" media="$Number%05d$/$Number%04d$.m4s"'
    )
    expect(media).toEqual([
      'https://example.com/vod/09999/9999.m4s',
      'https://example.com/vod/10000/10000.m4s',
      'https://example.com/vod/10001/10001.m4s'
    ])
  })

  test('fills an identifier each time it is used, $Bandwidth$ and $$', async () => {
    const { init, media } = await parseTemplate(
      'timescale="1" duration="6" startNumber="1" initialization="$Bandwidth$/init.m4s" media="$RepresentationID$/$Bandwidth$/$RepresentationID$-$$$Number$.m4s"'
    )
    expect(init).toBe('https://example.com/vod/1200000/init.m4s')
    expect(media).toEqual(['https://example.com/vod/v1/1200000/v1-$1.m4s'])
  })

  test('fills a template that is an absolute URL', async () => {
    const { media } = await parseTemplate(
      'timescale="1" duration="6" startNumber="1" initialization="init.m4s" media="https://cdn.example.com/$RepresentationID$-$Number$.m4s"'
    )
    expect(media).toEqual(['https://cdn.example.com/v1-1.m4s'])
  })

  test('uses 1 for a missing startNumber or timescale', async () => {
    const { media } = await parseTemplate(
      'duration="3" initialization="init.m4s" media="seg-$Number$.m4s"'
    )
    expect(media).toEqual([
      'https://example.com/vod/seg-1.m4s',
      'https://example.com/vod/seg-2.m4s'
    ])
  })
})

describe('MPD BaseURL', () => {
  beforeEach(() => {
    xhrMock.mockReset()
  })

  const parseBase = async (
    { mpd = '', period = '', set = '', representation = '' },
    url = 'https://example.com/vod/manifest.mpd'
  ) => {
    xhrMock.mockResolvedValue({
      responseText: `<?xml version="1.0" encoding="UTF-8"?>
        <MPD type="static" mediaPresentationDuration="PT2S">
          ${mpd}
          <Period>
            ${period}
            <AdaptationSet mimeType="video/mp4">
              ${set}
              <Representation id="v1" bandwidth="1000" codecs="avc1.4D401E">
                ${representation}
                <SegmentTemplate timescale="1" duration="2" startNumber="1" initialization="init.mp4" media="$Number%04d$.m4s" />
              </Representation>
            </AdaptationSet>
          </Period>
        </MPD>`
    })
    const parsed = new MPD(url)
    await waitForReady(parsed)
    const video = parsed.mediaList.video[0] as ParsedDashTrack
    expect(video.initSegment.replace('init.mp4', '0001.m4s')).toBe(video.mediaSegments[0].url)
    return video.initSegment
  }

  test('uses an absolute BaseURL as it is', async () => {
    const cdn = '<BaseURL>https://cdn.example.com/a/</BaseURL>'
    expect(await parseBase({ mpd: cdn })).toBe('https://cdn.example.com/a/init.mp4')
    expect(await parseBase({ representation: cdn })).toBe('https://cdn.example.com/a/init.mp4')
  })

  test('resolves the BaseURL of each level against the one above', async () => {
    expect(
      await parseBase({
        mpd: '<BaseURL>https://cdn.example.com/a/</BaseURL>',
        period: '<BaseURL>p1/</BaseURL>',
        set: '<BaseURL>video/</BaseURL>',
        representation: '<BaseURL>../hd/</BaseURL>'
      })
    ).toBe('https://cdn.example.com/a/p1/hd/init.mp4')
    expect(await parseBase({ mpd: '<BaseURL>/root/</BaseURL>' })).toBe(
      'https://example.com/root/init.mp4'
    )
  })

  test('reads a BaseURL with attributes', async () => {
    expect(
      await parseBase({ mpd: '<BaseURL serviceLocation="b">https://b.example.com/</BaseURL>' })
    ).toBe('https://b.example.com/init.mp4')
  })

  test('reads a manifest that is a blob URL', async () => {
    const blob = 'blob:https://example.com/5e0c0f6a'
    expect(await parseBase({ mpd: '<BaseURL>https://cdn.example.com/a/</BaseURL>' }, blob)).toBe(
      'https://cdn.example.com/a/init.mp4'
    )
    await parseBase({}, blob)
  })

  test('ignores slashes in the query of the manifest URL', async () => {
    expect(await parseBase({}, 'https://example.com/vod/manifest.mpd?sign=a/b')).toBe(
      'https://example.com/vod/init.mp4'
    )
  })
})

describe('util.durationConvert', () => {
  test('converts ISO 8601 durations with any combination of H, M and S', () => {
    expect(durationConvert('PT1H2M3.5S')).toBe(3723.5)
    expect(durationConvert('PT2M3S')).toBe(123)
    expect(durationConvert('PT6S')).toBe(6)
    expect(durationConvert('PT2M')).toBe(120)
    expect(durationConvert('PT1H')).toBe(3600)
    expect(durationConvert('PT1H30M')).toBe(5400)
    expect(durationConvert('PT1H5S')).toBe(3605)
  })
})

describe('MPD root-relative segments', () => {
  beforeEach(() => {
    xhrMock.mockReset()
  })

  const cases = [
    ['https://example.com/vod/manifest.mpd', '', 'https://example.com/segments/v1'],
    [
      'https://example.com/vod/manifest.mpd',
      '<BaseURL>https://cdn.example.com:8443/a/b/</BaseURL>',
      'https://cdn.example.com:8443/segments/v1'
    ],
    ['/vod/nested/manifest.mpd', '', '/segments/v1'],
    ['vod/manifest.mpd', '', '/segments/v1'],
    [
      '//cdn.example.com/vod/manifest.mpd',
      '',
      '//cdn.example.com/segments/v1'
    ],
    [
      'https://example.com/vod/manifest.mpd',
      '<BaseURL>//cdn.example.com/a/</BaseURL>',
      'https://cdn.example.com/segments/v1'
    ]
  ]

  describe.each(['SegmentTemplate', 'SegmentList'])('%s', (kind) => {
    test.each(cases)('resolves segments of %s %s', async (url, base, expected) => {
      const segments =
        kind === 'SegmentTemplate'
          ? '<SegmentTemplate timescale="1" duration="2" initialization="/segments/$RepresentationID$-init.m4s" media="/segments/$RepresentationID$-$Number$.m4s" />'
          : '<SegmentList timescale="1" duration="2"><Initialization sourceURL="/segments/$RepresentationID$-init.m4s" /><SegmentURL media="/segments/$RepresentationID$-1.m4s" /></SegmentList>'
      xhrMock.mockResolvedValue({
        responseText: `<MPD type="static" mediaPresentationDuration="PT2S">
          <Period>
            <AdaptationSet mimeType="video/mp4">
              <Representation id="v1" bandwidth="1200000" codecs="avc1.4D401E">
                ${base}
                ${segments}
              </Representation>
            </AdaptationSet>
          </Period>
        </MPD>`
      })
      const mpd = new MPD(url)
      await waitForReady(mpd)
      const video = mpd.mediaList.video[0] as ParsedDashTrack
      expect(video.initSegment).toBe(expected + '-init.m4s')
      expect(video.mediaSegments.map((item) => item.url)).toEqual([expected + '-1.m4s'])
    })
  })

  test('keeps protocol-relative segment URLs', async () => {
    xhrMock.mockResolvedValue({
      responseText: `<MPD type="static" mediaPresentationDuration="PT2S">
        <Period>
          <AdaptationSet mimeType="video/mp4">
            <SegmentTemplate timescale="1" duration="2" initialization="//cdn.example.com/init.m4s" media="//cdn.example.com/1.m4s" />
            <Representation id="v1" bandwidth="1200000" codecs="avc1.4D401E" />
          </AdaptationSet>
        </Period>
      </MPD>`
    })
    const mpd = new MPD('https://example.com/vod/manifest.mpd')
    await waitForReady(mpd)
    const video = mpd.mediaList.video[0] as ParsedDashTrack
    expect(video.initSegment).toBe('//cdn.example.com/init.m4s')
    expect(video.mediaSegments.map((item) => item.url)).toEqual(['//cdn.example.com/1.m4s'])
  })
})
