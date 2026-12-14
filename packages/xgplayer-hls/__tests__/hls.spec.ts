jest.mock('xgplayer-streaming-shared')
jest.mock('xgplayer-transmuxer')
jest.mock('../src/hls/buffer-service')
jest.mock('../src/hls/playlist')

import type { MediaSegment } from '../src/hls/manifest-loader/parser/model'
import { Hls } from '../src/hls'
import { BufferService } from '../src/hls/buffer-service'
import { Playlist } from '../src/hls/playlist'
import { Logger as TransmuxerLogger } from 'xgplayer-transmuxer'
import {
  NetLoader,
  BandwidthService,
  getVideoPlaybackQuality,
  Buffer,
  MSE,
  Logger,
  MediaStatsService
} from 'xgplayer-streaming-shared'

interface HlsPrivateMembers {
  _onLoadeddata: EventListener
  _onPlay: EventListener
  _onPause: EventListener
  _onSeeking: EventListener
  _onTimeupdate: () => void
  _getBackBufferEvictionEnd: (time: number) => number
  _segmentLoader: { load: (...args: unknown[]) => Promise<Array<{ data: Uint8Array }>> }
  _reqAndBufferSegment: (segment: MediaSegment) => Promise<void>
  _playlist: {
    nextSegment: Record<string, unknown>
    lastSegment: Record<string, unknown>
    checkSegmentTrackChange: jest.Mock
  }
  _bufferService: {
    nbSb: number
    activeTracks: { hasVideo: boolean; hasAudio: boolean }
  }
  _loadSegment: () => Promise<void>
  _loadSegmentDirect: () => Promise<void>
  _tryEos: () => void
  _startTick: () => void
  _tick: () => void
}

type HlsTestAccess = Omit<Hls, keyof HlsPrivateMembers> & HlsPrivateMembers

describe('Hls', () => {
  const { EVENT } = jest.requireActual('xgplayer-streaming-shared')

  Buffer.info = (() => ({ start: 1, buffers: [] })) as unknown as typeof Buffer.info

  ;(getVideoPlaybackQuality as jest.Mock).mockImplementation(() => {
    return {
      droppedVideoFrames: 1,
      totalVideoFrames: 1,
      creationTime: 1
    }
  })

  ;(MSE as unknown as jest.Mock).mockImplementation(() => {
    return {
      isSupported: () => true
    }
  })

  const loggerEnable = jest.fn()
  const loggerDisable = jest.fn()
  Logger.enable = loggerEnable
  Logger.disable = loggerDisable

  const tLoggerEnable = jest.fn()
  const tLoggerDisable = jest.fn()
  TransmuxerLogger.enable = tLoggerEnable
  TransmuxerLogger.disable = tLoggerDisable

  const bufferServiceReset = jest.fn()
  const updateDuration = jest.fn()
  const endOfStream = jest.fn()
  const bufferDestroy = jest.fn()
  const seamlessSwitch = jest.fn()
  const clearAllBuffer = jest.fn()
  const decryptBuffer = jest.fn()
  const createSource = jest.fn()
  const appendMediaBuffer = jest.fn()
  const evictBuffer = jest.fn()
  ;(BufferService as unknown as jest.Mock).mockImplementation(() => {
    return {
      updateDuration,
      reset: bufferServiceReset,
      endOfStream,
      seamlessSwitch,
      destroy: bufferDestroy,
      clearAllBuffer,
      decryptBuffer,
      createSource,
      appendBuffer: appendMediaBuffer,
      evictBuffer
    }
  })

  const bandwidthServiceReset = jest.fn()
  const appendBuffer = jest.fn()
  ;(BandwidthService as unknown as jest.Mock).mockImplementation(() => {
    return {
      reset: bandwidthServiceReset,
      appendBuffer,
      addChunkRecord: jest.fn(),
      getLatestSpeed() {
        return 1
      },
      getAvgSpeed() {
        return 1
      }
    }
  })

  let loaderOnProgress: (data?: Uint8Array, isEnd?: boolean) => void = () => {}
  const loaderLoad = jest.fn().mockImplementation(() => {
    loaderOnProgress(undefined, true)
  })
  const loaderCancel = jest.fn()
  ;(NetLoader as unknown as jest.Mock).mockImplementation(
    ({ onProgress }: { onProgress?: typeof loaderOnProgress }) => {
      loaderOnProgress = onProgress || loaderOnProgress
      return {
        load: loaderLoad,
        cancel: loaderCancel
      }
    }
  )

  const currentStream: {
    id?: number
    segments?: unknown[]
    segmentDuration?: number
    videoCodec?: string
  } = {}
  const streams: Array<{ id?: number; segments?: unknown[] }> = []
  const currentSegment: {
    isLast: boolean
    url?: string
    byteRange?: [number, number]
  } = { isLast: true }
  const moveSegmentPointer = jest.fn()
  const findSegmentIndexByTime = jest.fn()
  const getSegmentByIndex = jest.fn()
  const getAudioSegmentBySegment = jest.fn()
  const setNextSegmentByIndex = jest.fn()
  const reset = jest.fn()
  ;(Playlist as unknown as jest.Mock).mockImplementation(() => {
    return {
      currentStream,
      currentSegment,
      streams,
      moveSegmentPointer,
      findSegmentIndexByTime,
      getSegmentByIndex,
      reset,
      getAudioSegmentBySegment,
      setNextSegmentByIndex
    }
  })

  const media = document.createElement('video')

  afterEach(() => {
    jest.clearAllMocks()
  })

  test('public properties', () => {
    const hls = new Hls({ media })
    const baseDtsType = typeof hls.baseDts
    const MediaStatsServiceMockData = {
      avgSpeed: 0,
      currentTime: 0,
      bufferEnd: 0,
      decodeFps: 1
    }

    jest.spyOn(MediaStatsService.prototype, 'getStats').mockImplementation((() => {
      return MediaStatsServiceMockData
    }) as unknown as () => ReturnType<MediaStatsService['getStats']>)

    expect(hls.media).toBe(media)
    expect(hls.version).toBe('test')
    expect(baseDtsType === 'undefined' || baseDtsType === 'number').toBe(true)
    expect(hls.getStats()).toEqual(MediaStatsServiceMockData)
  })

  test('binds media lifecycle events', () => {
    const localMedia = document.createElement('video')
    const addEventListener = jest.spyOn(localMedia, 'addEventListener')
    const hls = new Hls({ media: localMedia }) as unknown as HlsTestAccess

    expect(addEventListener).toHaveBeenCalledWith('loadeddata', hls._onLoadeddata)
    expect(addEventListener).toHaveBeenCalledWith('play', hls._onPlay)
    expect(addEventListener).toHaveBeenCalledWith('pause', hls._onPause)
    expect(addEventListener).toHaveBeenCalledWith('seeking', hls._onSeeking)
    expect(addEventListener).toHaveBeenCalledWith('timeupdate', hls._onTimeupdate)
  })

  test('info methods', () => {
    const hls = new Hls({ media })
    expect(hls.speedInfo()).toEqual({ speed: 1, avgSpeed: 1 })
    expect(hls.bufferInfo()).toEqual({ start: 1, buffers: [] })
    expect(hls.playbackQuality()).toEqual({
      droppedVideoFrames: 1,
      totalVideoFrames: 1,
      creationTime: 1
    })
  })

  test('isSupported', () => {
    expect(Hls.isSupported()).toBe(undefined)
  })

  test('enableLogger', () => {
    Hls.enableLogger()
    expect(loggerEnable).toHaveBeenCalled()
    expect(tLoggerEnable).toHaveBeenCalled()
  })

  test('disableLogger', () => {
    Hls.disableLogger()
    expect(loggerDisable).toHaveBeenCalled()
    expect(tLoggerDisable).toHaveBeenCalled()
  })

  test('load', async () => {
    const hls = new Hls({ media })
    const emit = jest.spyOn(hls, 'emit')
    jest.useFakeTimers()
    currentSegment.url = 'url'
    currentSegment.byteRange = [0, 1]
    await hls.load('url')
    expect(bufferServiceReset).toHaveBeenCalled()
    expect(bandwidthServiceReset).toHaveBeenCalled()
    expect(loaderCancel).toHaveBeenCalled()
    expect(loaderLoad).toHaveBeenLastCalledWith('url')
  })

  test('replay', async () => {
    const hls = new Hls({ media, url: 'url' })
    const load = jest.spyOn(hls, 'load')
    load.mockImplementation((() => () => {}) as unknown as Hls['load'])
    media.play = jest.fn()
    await hls.replay()
    expect(load).toHaveBeenCalled()
    expect(media.play).toHaveBeenCalled()
  })

  test('switchURL', async () => {
    const hls = new Hls({ media, isLive: true })
    const load = jest.spyOn(hls, 'load')
    load.mockImplementation((() => () => {}) as unknown as Hls['load'])
    media.play = jest.fn()
    await hls.switchURL('url')
    expect(load).toHaveBeenCalled()
    expect(media.play).toHaveBeenCalled()

    // argument `options` should not support incorrect type
    expect
      .extend({
        async switchUrlFailureByReceivedUnExpectedArgs() {
          let passed = true
          try {
            await hls.switchURL(
              'url',
              function () {} as unknown as Parameters<Hls['switchURL']>[1]
            )
          } catch {
            passed = false
          }

          return {
            message: () =>
              passed ? '' : `switchUrl failed while receiving unExpected args`,
            pass: passed
          }
        }
      })

    await (
      expect as unknown as () => {
        not: { switchUrlFailureByReceivedUnExpectedArgs: () => Promise<void> }
      }
    )().not.switchUrlFailureByReceivedUnExpectedArgs()
  })

  test('destroy', async () => {
    const hls = new Hls({ media, url: 'url' })
    const removeAllListeners = jest.spyOn(hls, 'removeAllListeners')
    await hls.destroy()
    expect(bufferDestroy).toHaveBeenCalled()
    expect(removeAllListeners).toHaveBeenCalled()
  })

  test('keeps the current segment outside the back buffer eviction range', () => {
    const localMedia = document.createElement('video')
    const hls = new Hls({ media: localMedia }) as unknown as HlsTestAccess
    currentStream.segmentDuration = 17
    findSegmentIndexByTime.mockReturnValueOnce(0).mockReturnValueOnce(2)
    getSegmentByIndex
      .mockReturnValueOnce({ start: 0, end: 16.57 })
      .mockReturnValueOnce({ start: 33.14, end: 49.72 })
    Object.defineProperty(localMedia, 'seeking', { configurable: true, value: false })

    try {
      localMedia.currentTime = 12
      expect(hls._getBackBufferEvictionEnd(10)).toBe(0)

      Object.defineProperty(localMedia, 'seeking', { configurable: true, value: true })
      expect(hls._getBackBufferEvictionEnd(10)).toBe(0)

      Object.defineProperty(localMedia, 'seeking', { configurable: true, value: false })
      localMedia.currentTime = 35
      expect(hls._getBackBufferEvictionEnd(10)).toBe(17)
    } finally {
      delete currentStream.segmentDuration
    }
  })

  test('passes a protected eviction boundary after appending the initial seek segment', async () => {
    const localMedia = document.createElement('video')
    const hls = new Hls({ media: localMedia, bufferBehind: 10 }) as unknown as HlsTestAccess
    const segment = {
      cc: 0,
      sn: 0,
      start: 0,
      end: 16.57,
      url: 'segment.ts',
      parentUrl: 'playlist.m3u8'
    } as unknown as MediaSegment
    const segmentData = new Uint8Array([1])

    currentStream.segmentDuration = 17
    currentStream.videoCodec = 'avc1.42e01e'
    findSegmentIndexByTime.mockReturnValue(0)
    getSegmentByIndex.mockReturnValue(segment)
    jest.spyOn(hls._segmentLoader, 'load').mockResolvedValue([{ data: segmentData }])
    decryptBuffer.mockResolvedValue([segmentData, undefined])
    appendMediaBuffer.mockResolvedValue(undefined)
    Object.defineProperty(localMedia, 'seeking', { configurable: true, value: false })
    localMedia.currentTime = 12

    try {
      await hls._reqAndBufferSegment(segment)
      expect(evictBuffer).toHaveBeenCalledWith(0)
    } finally {
      delete currentStream.segmentDuration
      delete currentStream.videoCodec
    }
  })

  test('vod stops preloading when discontinuous buffered islands exceed preloadTime', async () => {
    const hls = new Hls({ media, url: 'url', preloadTime: 30 }) as unknown as HlsTestAccess
    const loadSegmentDirect = jest.spyOn(hls, '_loadSegmentDirect').mockImplementation(() => Promise.resolve())
    const tryEos = jest.spyOn(hls, '_tryEos').mockImplementation(() => {})
    hls._playlist.nextSegment = { sn: 4, start: 37.4, end: 46.6 }
    hls._playlist.lastSegment = { duration: 9.2 }
    Buffer.info = (() => ({
      start: 0,
      end: 9.2,
      index: 0,
      nextStart: 9.4,
      remaining: 9.2,
      buffers: [
        [0, 9.2],
        [9.4, 18.6],
        [18.8, 27.9],
        [28.1, 37.3]
      ]
    })) as unknown as typeof Buffer.info

    await hls._loadSegment()

    expect(tryEos).toHaveBeenCalled()
    expect(loadSegmentDirect).not.toHaveBeenCalled()
  })

  test('vod keeps loading when next segment starts at the next buffered island', async () => {
    const hls = new Hls({ media, url: 'url', preloadTime: 30 }) as unknown as HlsTestAccess
    const loadSegmentDirect = jest.spyOn(hls, '_loadSegmentDirect').mockImplementation(() => Promise.resolve())
    const tryEos = jest.spyOn(hls, '_tryEos').mockImplementation(() => {})
    hls._playlist.nextSegment = { sn: 1, start: 9.4, end: 18.6 }
    hls._playlist.lastSegment = { duration: 9.2 }
    Buffer.info = (() => ({
      start: 0,
      end: 9.2,
      index: 0,
      nextStart: 9.4,
      remaining: 9.2,
      buffers: [
        [0, 9.2],
        [9.4, 18.6],
        [18.8, 27.9],
        [28.1, 37.3]
      ]
    })) as unknown as typeof Buffer.info

    await hls._loadSegment()

    expect(tryEos).not.toHaveBeenCalled()
    expect(loadSegmentDirect).toHaveBeenCalled()
  })

  test('switchStream', async () => {
    const hls = new Hls({ media })

    currentStream.id = 0
    currentStream.segments = []
    streams[0] = currentStream
    streams[1] = { id: 1, segments: [{}] }
    currentSegment.url = 'url'
    await hls.switchStream(1)

    expect(loaderCancel).toHaveBeenCalled()
    expect(clearAllBuffer).toHaveBeenCalled()
    expect(hls.currentStream).toBe(streams[1])
  })

  test('switches on track mismatch during _onTimeupdate using exact currentTime for current segment', () => {
    const localMedia = document.createElement('video')
    Object.defineProperty(localMedia, 'readyState', { configurable: true, value: 4 })
    localMedia.currentTime = 24.7
    const hls = new Hls({ media: localMedia, url: 'https://example.com/timeshift.m3u8' }) as unknown as HlsTestAccess
    const seg = {
      sn: 6,
      cc: 0,
      start: 24,
      duration: 4,
      end: 28,
      url: 'sn6.ts',
      parentUrl: 'https://example.com/timeshift.m3u8'
    }

    hls._playlist.checkSegmentTrackChange = jest.fn().mockReturnValue(seg)
    hls._bufferService.nbSb = 2
    hls._bufferService.activeTracks = { hasVideo: true, hasAudio: true }

    const switchURL = jest.spyOn(hls, 'switchURL').mockResolvedValue(undefined)

    hls._onTimeupdate()

    expect(switchURL).toHaveBeenCalledWith('https://example.com/timeshift.m3u8', 24.7)
  })

  test('recovers from stalled track mismatch during _tick fallback', () => {
    const localMedia = document.createElement('video')
    localMedia.currentTime = 41
    const hls = new Hls({ media: localMedia, url: 'https://example.com/timeshift.m3u8' }) as unknown as HlsTestAccess
    const seg = {
      sn: 10,
      cc: 0,
      start: 40,
      duration: 4,
      end: 44,
      url: 'sn10.ts',
      parentUrl: 'https://example.com/timeshift.m3u8'
    }

    hls._playlist.checkSegmentTrackChange = jest.fn().mockReturnValue(seg)
    hls._bufferService.nbSb = 1
    hls._bufferService.activeTracks = { hasVideo: true, hasAudio: false }

    const startTick = jest.spyOn(hls, '_startTick')
    const switchURL = jest.spyOn(hls, 'switchURL').mockResolvedValue(undefined)

    hls._tick()

    expect(switchURL).toHaveBeenCalledWith('https://example.com/timeshift.m3u8', 41)
    expect(startTick).not.toHaveBeenCalled()
  })
})
