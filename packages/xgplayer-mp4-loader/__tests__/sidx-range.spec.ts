import { NetLoader } from 'xgplayer-streaming-shared'
import MP4Loader from '../src'
import { sidxToSegments } from '../src/utils'

const URL = 'https://example.com/fragmented.mp4'

describe('MP4Loader SIDX ranges', () => {
  test('converts referenced sizes to inclusive HTTP byte ranges', async () => {
    const segments = sidxToSegments(
      {
        trak: [
          {
            mdia: {
              hdlr: { handlerType: 'vide' }
            }
          }
        ]
      },
      {
        start: 100,
        size: 20,
        timescale: 1000,
        references: [
          { referenced_size: 16, subsegment_duration: 1000 },
          { referenced_size: 8, subsegment_duration: 1000 }
        ]
      }
    )
    expect(segments).toBeDefined()
    const { videoSegments, audioSegments } = segments!
    const loader = new MP4Loader({ url: URL })
    loader.videoSegments = videoSegments
    loader.audioSegments = audioSegments
    const loadSpy = jest.spyOn(NetLoader.prototype, 'load').mockResolvedValue({
      data: new Uint8Array([1]),
      options: { range: videoSegments[0].range }
    })

    try {
      await loader.loadSegmentByTime(0)

      expect(videoSegments.map((segment) => segment.range)).toEqual([
        [120, 135],
        [136, 143]
      ])
      expect(loadSpy).toHaveBeenCalledWith(
        URL,
        expect.objectContaining({ range: [120, 135] })
      )
      await loader.destroy()
    } finally {
      loadSpy.mockRestore()
    }
  })
})
