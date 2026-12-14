jest.mock('xgplayer-transmuxer')
jest.mock('xgplayer-streaming-shared')
jest.mock('../../src/hls/buffer-service/transmuxer')

import { TsDemuxer, FMP4Remuxer, MP4Parser } from 'xgplayer-transmuxer'
import { MSE, Buffer } from 'xgplayer-streaming-shared'
import { BufferService } from '../../src/hls/buffer-service'
import { Transmuxer } from '../../src/hls/buffer-service/transmuxer'

describe('BufferService', () => {
  const data = new Uint8Array([1, 2, 3])
  const { EVENT } = jest.requireActual('xgplayer-streaming-shared')
  const {
    MP4Parser: RealMP4Parser,
    VideoTrack,
    AudioTrack,
    MetadataTrack,
    WarningType
  } = jest.requireActual('xgplayer-transmuxer')

  MP4Parser.probe = RealMP4Parser.probe
  MP4Parser.findBox = RealMP4Parser.findBox

  const videoTrack = new VideoTrack()
  const audioTrack = new AudioTrack()
  const metadataTrack = new MetadataTrack()
  videoTrack.samples = [
    { keyframe: true, pts: 1 },
    { keyframe: false, pts: 2 },
    { keyframe: true, pts: 3 }
  ]
  metadataTrack.seiSamples = [{ data: {} }]
  videoTrack.warnings = [
    { type: WarningType.LARGE_AV_SHIFT },
    { type: WarningType.LARGE_VIDEO_GAP },
    { type: WarningType.LARGE_VIDEO_GAP_BETWEEN_CHUNK }
  ]
  audioTrack.warnings = [
    { type: WarningType.LARGE_AUDIO_GAP },
    { type: WarningType.AUDIO_FILLED },
    { type: WarningType.AUDIO_DROPPED }
  ]
  videoTrack.codec = 'video-codec'
  audioTrack.codec = 'audio-codec'
  videoTrack.exist = jest.fn().mockReturnValue(true)
  audioTrack.exist = jest.fn().mockReturnValue(true)

  ;(Buffer.start as jest.Mock).mockReturnValue(0)

  const media = { currentTime: 20 }
  const hls = jest.fn().mockImplementation(() => {
    return {
      media: media,
      emit: jest.fn(),
      config: {}
    }
  })()

  const demuxAndFix = jest.fn()
  ;(TsDemuxer as unknown as jest.Mock).mockImplementation(() => {
    return {
      videoTrack,
      audioTrack,
      metadataTrack,
      demuxAndFix
    }
  })
  ;(TsDemuxer.probe as jest.Mock) = jest.fn().mockReturnValue(true)

  const videoInitSegment = 1
  const audioInitSegment = 2
  const audioSegment = 11
  const videoSegment = 22
  const remux = jest.fn().mockImplementation((init: boolean) => {
    if (init) {
      return { videoInitSegment, audioInitSegment, videoSegment, audioSegment }
    }
    return { videoSegment, audioSegment }
  })
  ;(FMP4Remuxer as unknown as jest.Mock).mockImplementation(() => {
    return {
      videoTrack,
      audioTrack,
      metadataTrack,
      remux
    }
  })

  const createSource = jest.fn()
  const append = jest.fn()
  const setTimeoffset = jest.fn().mockReturnValue(Promise.resolve())
  const remove = jest.fn()
  const unbindMedia = jest.fn()
  const bindMedia = jest.fn().mockImplementation(() => Promise.resolve(true));
  const endOfStream = jest.fn()
  const setLiveSeekableRange = jest.fn()
  const updateDuration = jest.fn()
  const clearAllBuffer = jest.fn()
  const getSourceBuffer = jest.fn()
  const clearBuffer = jest.fn().mockReturnValue(Promise.resolve())
  const open = jest.fn().mockReturnValue(Promise.resolve())
  ;(MSE as unknown as jest.Mock).mockImplementation(() => {
    return {
      endOfStream,
      createSource,
      setLiveSeekableRange,
      setTimeoffset,
      append,
      unbindMedia,
      bindMedia,
      open,
      remove,
      updateDuration,
      clearAllBuffer,
      clearBuffer,
      getSourceBuffer
    }
  })

  const transmux = jest.fn().mockReturnValue([])
  ;(Transmuxer as unknown as jest.Mock).mockImplementation(() => {
    return {
      transmux
    }
  })

  afterEach(() => {
    jest.clearAllMocks()
  })

  test('constructor', async () => {
    hls.config.url = ''
    new BufferService(hls)
    expect(bindMedia).not.toHaveBeenCalled()

    hls.config.url = 'url'
    new BufferService(hls)
    expect(bindMedia).toHaveBeenCalled()
  })

  test('appendBuffer', async () => {
    const bs = new BufferService(hls)
    bs.createSource(
      new Uint8Array([0, 0, 0, 0]),
      new Uint8Array([0, 0, 0, 0]),
      // AVC Constrained Baseline Level 3
      'avc1.42401e',
      // MPEG-4 AAC-SBR
      'mp4a.40.5'
    )

    let result = await bs.appendBuffer()
    expect(result).toBe(undefined)

    result = await bs.appendBuffer(
      {
        setTrackExist: () => {}
      },
      {
        setTrackExist: () => {}
      },
      new Uint8Array([0, 0, 0, 0]),
      new Uint8Array([0, 0, 0, 0]),
      false,
      true,
      0
    )
    expect(result).toHaveLength(0)
  })

  test('appendBuffer directAppend should align timeline by timestampOffset', async () => {
    const bs = new BufferService(hls)

    ;(TsDemuxer.probe as jest.Mock).mockReturnValueOnce(false)
    MP4Parser.probe = jest.fn().mockReturnValue(true)
    MP4Parser.moov = jest.fn().mockReturnValue({
      trak: [{ tkhd: { trackId: 1 }, mdia: { mdhd: { timescale: 1000 } } }]
    })
    MP4Parser.moof = jest.fn().mockReturnValue({
      traf: [{ tfhd: { trackId: 1 }, tfdt: { baseMediaDecodeTime: 12000 } }]
    })
    MP4Parser.findBox = jest.fn((_, names) => {
      if (names[0] === 'moov' || names[0] === 'moof') {
        return [{ data: new Uint8Array([0]), start: 0, size: 1 }]
      }
      if (names.join('/') === 'moov/trak') {
        return []
      }
      return []
    })

    bs.createSource(new Uint8Array([1, 2, 3]), null, 'avc1.42401e', '')
    await bs.appendBuffer(
      { start: 0, end: 4 },
      null,
      new Uint8Array([1, 2, 3]),
      null,
      false,
      true,
      0
    )

    expect(setTimeoffset).toHaveBeenCalledWith(MSE.VIDEO, -12, { start: 0, offset: -12 })
  })

  test('removeBuffer', async () => {
    const bs = new BufferService(hls)

    await bs.removeBuffer(20, 0)
    expect(clearBuffer).not.toHaveBeenCalled()
  })

  test('evictBuffer', async () => {
    const bs = new BufferService(hls)
    ;(bs._mse as unknown as { duration: number }).duration = 100

    await bs.evictBuffer(0)
    expect(clearBuffer).not.toHaveBeenCalled()

    await bs.evictBuffer(17)
    expect(clearBuffer).toHaveBeenCalledWith(0, 17)
  })

  test('_handleCodecChange', async () => {
    const bs = new BufferService(hls) as unknown as Omit<
      BufferService,
      '_handleCodecChange'
    > & {
      _handleCodecChange: (v: { codec: string }, a: { codec: string }) => Promise<void>
    }
    await bs._handleCodecChange(
      {
        // AVC Constrained Baseline Level 3
        codec: 'avc1.42401e'
      },
      {
        // MPEG-4 AAC-SBR
        codec: 'mp4a.40.5'
      }
    )
    expect(getSourceBuffer).toHaveBeenCalled()
  })

  test('endOfStream', async () => {
    const bs = new BufferService(hls)

    await bs.endOfStream()
    expect(endOfStream).not.toHaveBeenCalled()
  })

  test('setLiveSeekableRange', async () => {
    const bs = new BufferService(hls)

    await bs.setLiveSeekableRange(1, 2)
    expect(setLiveSeekableRange).toHaveBeenCalledWith(1, 2)
  })

  test('updateDuration', async () => {
    const bs = new BufferService(hls)

    await bs.updateDuration(11)
    expect(updateDuration).toHaveBeenCalledWith(11)
  })

  test('reset', async () => {
    const bs = new BufferService(hls)

    await bs.reset()
    expect(unbindMedia).toHaveBeenCalled()
    expect(bindMedia).toHaveBeenCalledWith(media)
  })

  test('destroy', async () => {
    const bs = new BufferService(hls)

    await bs.destroy()
    expect(unbindMedia).toHaveBeenCalled()
    await bs.destroy()
    expect(unbindMedia).toHaveBeenCalledTimes(1)
  })

  test('clearAllBuffer', async () => {
    const bs = new BufferService(hls)
    await bs.clearAllBuffer()
    expect(clearAllBuffer).toHaveBeenCalled()
  })

  test('seamlessSwitch', async () => {
    const bs = new BufferService(hls)
    bs.seamlessSwitch()
    expect(bs._needInitSegment).toBe(true)
  })
})
