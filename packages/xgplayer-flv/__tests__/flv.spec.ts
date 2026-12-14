jest.mock('xgplayer-streaming-shared')
jest.mock('xgplayer-transmuxer')
jest.mock('../src/flv/services/buffer-service.js')

import { NetLoader, BandwidthService, SeiService, getVideoPlaybackQuality, Buffer, MSE, Logger } from 'xgplayer-streaming-shared'
import { Logger as TransmuxerLogger } from 'xgplayer-transmuxer'
import { Flv } from '../src/flv'
import { BufferService } from '../src/flv/services'

type FlvConstructorParam = ConstructorParameters<typeof Flv>[0]

function createFlv(opts?: Partial<FlvConstructorParam>) {
  return new Flv(opts as FlvConstructorParam)
}

describe('Flv', () => {
  const { EVENT } = jest.requireActual('xgplayer-streaming-shared')

  Buffer.info = () => ({ start: 1, end: 1, remaining: 0, buffers: [] })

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
  const endOfStream = jest.fn()
  const bufferDestroy = jest.fn()
  const seamlessSwitch = jest.fn()
  const isFull = jest.fn()
  const resetSeamlessSwitchStats = jest.fn()
  ;(BufferService as unknown as jest.Mock).mockImplementation(() => {
    return {
      reset: bufferServiceReset,
      endOfStream,
      seamlessSwitch,
      isFull,
      resetSeamlessSwitchStats,
      destroy: bufferDestroy
    }
  })

  const seiServiceReset = jest.fn()
  ;(SeiService as unknown as jest.Mock).mockImplementation(() => {
    return {
      reset: seiServiceReset
    }
  })

  const bandwidthServiceReset = jest.fn()
  const appendBuffer = jest.fn()
  ;(BandwidthService as unknown as jest.Mock).mockImplementation(() => {
    return {
      reset: bandwidthServiceReset,
      appendBuffer,
      addChunkRecord: jest.fn(),
      getLatestSpeed () { return 1 },
      getAvgSpeed () { return 1 },
      getTotalSize () { return 0 },
      getTotalCost () { return 0 }
    }
  })

  let loaderOnProgress: (
    data: Uint8Array,
    isEnd: boolean,
    ...args: unknown[]
  ) => void
  const loaderLoad = jest.fn().mockImplementation(() => {
    loaderOnProgress(new Uint8Array([1,2,3]), true, {}, {})
  })
  const loaderCancel = jest.fn()
  ;(NetLoader as unknown as jest.Mock).mockImplementation(
    ({ onProgress }: { onProgress: typeof loaderOnProgress }) => {
      loaderOnProgress = onProgress
      return {
        load: loaderLoad,
        cancel: loaderCancel
      }
    }
  )

  const media = document.createElement('video')

  afterEach(() => {
    jest.clearAllMocks()
  })

  test('public properties', () => {
    const flv = createFlv({ media, isLive: true })
    expect(flv.media).toBe(media)
    expect(flv.version).toBe('test')
    expect(flv.isLive).toBe(true)
    expect(flv.seekable).toBe(false)
  })

  test('info methods', () => {
    const flv = createFlv({ media })
    expect(flv.speedInfo()).toEqual({ speed: 1, avgSpeed: 1, totalSize: 0, totalCost: 0 })
    expect(flv.bufferInfo()).toEqual({ start: 1, end: 1, remaining: 0, buffers: [] })
    expect(flv.playbackQuality()).toEqual({
      droppedVideoFrames: 1,
      totalVideoFrames: 1,
      creationTime: 1
    })
  })

  test('load', async () => {
    const flv = createFlv({ media, isLive: true })
    const emit = jest.spyOn(flv, 'emit')
    await (flv.load as (url?: string) => Promise<void>)('url')
    expect(bufferServiceReset).toHaveBeenCalled()
    expect(seiServiceReset).toHaveBeenCalled()
    expect(bandwidthServiceReset).toHaveBeenCalled()
    expect(loaderCancel).toHaveBeenCalled()
    expect(loaderLoad).toHaveBeenLastCalledWith({ url: 'url', "range": [] })
    expect(emit).toHaveBeenCalledWith(EVENT.LOAD_START, { url: 'url', 'seamlessSwitching': false })
  })

  test('replay', async () => {
    const flv = createFlv({ media, url: 'url' })
    const load = jest.spyOn(flv, 'load')
    media.play = jest.fn(()=> Promise.resolve())
    await flv.replay()
    expect(load).toHaveBeenCalled()
    expect(media.play).toHaveBeenCalled()
    jest.useFakeTimers()
    await flv.replay(true)
    expect(load).toHaveBeenCalledTimes(1)
    expect(loaderCancel).toHaveBeenCalledTimes(3)
    jest.runAllTimers()
    expect(seamlessSwitch).toHaveBeenCalledTimes(1)
  })

  test('disconnect', async () => {
    const flv = createFlv()
    await flv.disconnect()
    expect(resetSeamlessSwitchStats).toHaveBeenCalled()
    expect(loaderCancel).toHaveBeenCalled()
  })

  test('switchURL', async () => {
    const flv = createFlv({ media, isLive: true })
    const load = jest.spyOn(flv, 'load')
    media.play = jest.fn(()=> Promise.resolve())
    await flv.switchURL('url')
    expect(load).toHaveBeenCalled()
    expect(media.play).toHaveBeenCalled()
    jest.useFakeTimers()
    await flv.switchURL('url', true)
    expect(load).toHaveBeenCalledTimes(1)
    expect(loaderCancel).toHaveBeenCalledTimes(3)
    jest.runAllTimers()
    expect(seamlessSwitch).toHaveBeenCalledTimes(1)
  })

  test('reloads a video-on-demand FLV when switching during an in-flight load', async () => {
    const video = document.createElement('video')
    video.play = jest.fn().mockResolvedValue(undefined)
    const flv = createFlv({ media: video })
    // The first request has started, but it has not produced a key frame or finished.
    loaderLoad.mockImplementationOnce(() => {})
    try {
      await (flv.load as (url?: string) => Promise<void>)('low.flv')
      expect(loaderLoad).toHaveBeenLastCalledWith(expect.objectContaining({ url: 'low.flv' }))

      await flv.switchURL('high.flv', true)

      expect(loaderLoad).toHaveBeenLastCalledWith(expect.objectContaining({ url: 'high.flv' }))
      expect(video.play).toHaveBeenCalled()
    } finally {
      await flv.destroy()
    }
  })

  test('isSupported', () => {
    expect((Flv.isSupported as (mediaType?: string) => unknown)()).toBe(undefined)
  })

  test('enableLogger', () => {
    Flv.enableLogger()
    expect(loggerEnable).toHaveBeenCalled()
    expect(tLoggerEnable).toHaveBeenCalled()
  })

  test('disableLogger', () => {
    Flv.disableLogger()
    expect(loggerDisable).toHaveBeenCalled()
    expect(tLoggerDisable).toHaveBeenCalled()
  })

  test('destroy', async () => {
    const flv = createFlv({ media, url: 'url' })
    const removeAllListeners = jest.spyOn(flv, 'removeAllListeners')
    await flv.destroy()
    expect(bufferDestroy).toHaveBeenCalled()
    expect(removeAllListeners).toHaveBeenCalled()
  })

})
