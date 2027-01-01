import type { Hls } from '../src/hls'
import { M3U8Parser } from '../src/hls/manifest-loader/parser'
import type { MediaPlaylist } from '../src/hls/manifest-loader/parser/model'
import { SegmentLoader } from '../src/hls/segment-loader'

const PARENT_URL = 'https://example.com/video/index.m3u8'

function parseMedia(lines: string[], useLowLatency = false) {
  return M3U8Parser.parse(
    ['#EXTM3U', '#EXT-X-TARGETDURATION:4', ...lines].join('\n'),
    PARENT_URL,
    useLowLatency
  ) as MediaPlaylist
}

describe('SegmentLoader byte ranges', () => {
  const realFetch = global.fetch
  const file = Uint8Array.from({ length: 100 }, (_, i) => i)
  let requests: string[]
  let loader: SegmentLoader

  beforeEach(() => {
    requests = []
    global.fetch = jest.fn(async (url: string, init: RequestInit) => {
      const range = (init.headers as Record<string, string>).Range
      requests.push(`${url.split('/').pop()} ${range ?? 'whole file'}`)
      const [, start, end] = range?.match(/^bytes=(\d+)-(\d+)$/) || [0, 0, 99]
      const body = file.slice(Number(start), Number(end) + 1)
      return {
        ok: true,
        status: range ? 206 : 200,
        url,
        headers: new Headers({ 'content-length': String(body.length) }),
        arrayBuffer: async () => body.buffer
      }
    }) as unknown as typeof fetch
    loader = new SegmentLoader({ config: {}, emit: jest.fn() } as unknown as Hls)
  })

  afterEach(() => {
    global.fetch = realFetch
  })

  test('requests only the bytes of each segment and init segment', async () => {
    const { segments } = parseMedia([
      '#EXT-X-MAP:URI="main.mp4",BYTERANGE="10"',
      '#EXTINF:4,',
      '#EXT-X-BYTERANGE:20@10',
      'main.mp4',
      '#EXTINF:4,',
      '#EXT-X-BYTERANGE:30',
      'main.mp4'
    ])

    const [first] = await loader.load(segments[0], undefined, true)
    const [second] = await loader.load(segments[1], undefined, false)

    expect(requests).toEqual([
      'main.mp4 bytes=10-29',
      'main.mp4 bytes=0-9',
      'main.mp4 bytes=30-59'
    ])
    expect(first?.map).toEqual(file.slice(0, 10))
    expect(first?.data).toEqual(file.slice(10, 30))
    expect(second?.data).toEqual(file.slice(30, 60))
  })

  test('keeps init segments from different ranges of one file apart', async () => {
    const { segments } = parseMedia([
      '#EXT-X-MAP:URI="main.mp4",BYTERANGE="10@0"',
      '#EXTINF:4,',
      '#EXT-X-BYTERANGE:20@10',
      'main.mp4',
      '#EXT-X-DISCONTINUITY',
      '#EXT-X-MAP:URI="main.mp4",BYTERANGE="10@30"',
      '#EXTINF:4,',
      '#EXT-X-BYTERANGE:20@40',
      'main.mp4'
    ])

    const [first] = await loader.load(segments[0], undefined, true)
    const [second] = await loader.load(segments[1], undefined, true)

    expect(first?.map).toEqual(file.slice(0, 10))
    expect(second?.map).toEqual(file.slice(30, 40))
  })

  test('sends no range for segments without EXT-X-BYTERANGE', async () => {
    const { segments } = parseMedia([
      '#EXT-X-MAP:URI="init.mp4"',
      '#EXTINF:4,',
      'seg0.m4s'
    ])

    await loader.load(segments[0], undefined, true)

    expect(requests).toEqual(['seg0.m4s whole file', 'init.mp4 whole file'])
  })

  test('applies EXT-X-BYTERANGE before EXT-X-MAP to the media segment', async () => {
    const { segments } = parseMedia([
      '#EXTINF:4,',
      '#EXT-X-BYTERANGE:20@10',
      '#EXT-X-MAP:URI="init.mp4"',
      'main.mp4'
    ])

    await loader.load(segments[0], undefined, true)

    expect(requests).toEqual(['main.mp4 bytes=10-29', 'init.mp4 whole file'])
  })

  test('requests the byte ranges of low latency parts', async () => {
    const { segments } = parseMedia(
      [
        '#EXT-X-PART-INF:PART-TARGET=1',
        '#EXT-X-PART:DURATION=1,URI="main.mp4",BYTERANGE="20@0",INDEPENDENT=YES',
        '#EXT-X-PART:DURATION=1,URI="main.mp4",BYTERANGE="30"',
        '#EXTINF:2,',
        '#EXT-X-BYTERANGE:50@0',
        'main.mp4',
        '#EXT-X-PART:DURATION=1,URI="part.mp4",INDEPENDENT=YES'
      ],
      true
    )

    for (const segment of segments) await loader.load(segment, undefined, false)

    expect(requests).toEqual([
      'main.mp4 bytes=0-19',
      'main.mp4 bytes=20-49',
      'part.mp4 whole file'
    ])
  })
})
