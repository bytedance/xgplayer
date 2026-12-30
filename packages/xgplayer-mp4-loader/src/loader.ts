import EventEmitter from 'eventemitter3'
import {
  concatUint8Array,
  EVENT,
  Logger,
  NetLoader,
  type NetRange,
  newUint8Array
} from 'xgplayer-streaming-shared'
import { MP4Parser } from 'xgplayer-transmuxer'
import { Cache } from './cache'
import { getConfig, type MP4LoaderConfig } from './config'
import { MediaError } from './error'
import {
  isNumber,
  isSegmentsOk,
  type MediaSegment,
  type MP4Meta,
  moovToMeta,
  moovToSegments,
  sidxToSegments,
  type TrackSegmentsResult
} from './utils'

export interface DownloadInfoItem {
  startTime: number | undefined
  endTime: number | undefined
  size: number
  range: NetRange
}

export class MP4Loader extends EventEmitter {
  vid: string | undefined = ''
  url: string | undefined = ''
  meta: Partial<MP4Meta> & Record<string, any> = {}
  downloadInfo: DownloadInfoItem[] = []
  videoSegments: MediaSegment[] = []
  audioSegments: MediaSegment[] = []
  cache: any = null
  private _config: MP4LoaderConfig
  logger: Logger
  filesize = 0
  private _loader: NetLoader
  private _currentSegmentIndex = -1
  private _currentLoadingSegmentIndex = -1
  buffer?: Uint8Array
  bufferDataLen = 0
  private _error?: boolean

  constructor(config: MP4LoaderConfig) {
    super()
    this._config = getConfig(config)
    const { vid, cache, ...rest } = this._config
    this.cache = cache || new Cache()
    this.vid = vid || rest.url
    this.url = rest.url
    rest.transformError = this._transformError
    this.logger = new Logger(`MP4Loader_${this.vid}`)
    if (config.openLog) Logger.enable()
    rest.logger = this.logger
    this.filesize = 0

    this._loader = new NetLoader(rest)
    this._loader.on(EVENT.REAL_TIME_SPEED, (data: any) => {
      this.emit(EVENT.REAL_TIME_SPEED, data)
    })
    this._loader.on('networkError', (data: any) => {
      this.emit('networkError', data)
    })
  }

  get isMetaLoaded() {
    return this.videoSegments.length || this.audioSegments.length
  }

  setCurrentSegment(segIndex: number) {
    if (isNumber(segIndex)) {
      this._currentSegmentIndex = segIndex
    }
  }

  isLastSegment(segIndex: number) {
    if (isNumber(segIndex)) {
      const lastIndex =
        this.videoSegments[this.videoSegments.length - 1]?.index ||
        this.audioSegments[this.audioSegments.length - 1]?.index ||
        0
      return segIndex >= lastIndex
    }

    return false
  }

  isSegmentLoading(segIndex: number) {
    return segIndex === this._currentLoadingSegmentIndex
  }

  async changeUrl(
    url?: string,
    vid: string | undefined = url,
    moovEnd?: number,
    notCancelLoader?: boolean
  ) {
    await this.reset(notCancelLoader)
    if (url) this.url = url
    if (vid) this.vid = vid
    if (moovEnd) this._config.moovEnd = moovEnd
  }

  async getOrLoadMeta(cache?: any) {
    if (!this.isMetaLoaded) await this.loadMeta(cache)
    return this.meta
  }

  newBufferArray(size: number, isExp?: boolean) {
    if (!this.buffer) {
      this.buffer = newUint8Array(size)
      this.bufferDataLen = 0
    } else if (isExp || this.buffer?.byteLength < size) {
      const data = this.buffer.subarray(0, this.bufferDataLen)
      const temp = newUint8Array((this.buffer?.byteLength || 0) + size)
      if (!temp) {
        throw new TypeError('Cannot allocate buffer')
      }
      temp.set(data, 0)
      delete this.buffer
      this.buffer = temp
    }
  }

  async loadMetaProcess(
    cache: any,
    [moovStart, moovEnd]: [number, number],
    onProgress: (...args: any[]) => void,
    config: Record<string, any> = {}
  ) {
    this._error = false
    this.filesize = 0
    this.logger.debug(`[loadMetaProcess start] range=[${moovStart}, ${moovEnd}]`)
    if (this._config?.memoryOpt) {
      if (!this.buffer || config?.isExp) {
        try {
          this.newBufferArray(moovEnd - moovStart + 1, config?.isExp)
        } catch (e: any) {
          onProgress(null, true, {}, new MediaError(e?.message), {})
        }
      }
    }
    const OnProgressHandle = async (
      data: Uint8Array | undefined,
      state: boolean,
      options: any,
      response: any
    ) => {
      if (!this.filesize && response?.headers) {
        const contentRange = response.headers.get?.('content-range')
        if (contentRange) {
          const range = contentRange.split('/')
          if (Array.isArray(range) && range.length === 2) {
            this.filesize = Number.parseInt(range[1], 10)

            if (this.filesize > 0 && moovEnd > this.filesize) {
              moovEnd = this.filesize
              this.logger.debug(
                `[loadMetaProcess] moovEnd changed by content-range in header, [${moovStart}-${moovEnd}]`
              )
            }
          }
        }
      }
      if (
        !state &&
        this.meta &&
        options?.range &&
        options.range.length > 0 &&
        options.range[1] >= moovEnd
      ) {
        state = true
        this.logger.debug(
          `[loadMetaProcess] data done, set state=true [${moovStart}, ${moovEnd}]`
        )
      }
      if (
        state &&
        options?.range &&
        options.range.length > 0 &&
        options.range[1] < moovEnd
      ) {
        state = false // 为了修复state为true但数据还么全部返回的问题
        this.logger.debug(
          `[loadMetaProcess] data not done, set state=false [${moovStart}, ${moovEnd}]`
        )
      }
      this.logger.debug(
        `[loadMetaProcess] task=[${moovStart}, ${moovEnd}] range=${options.range} dataLen=${data?.byteLength} state=${state} err=${this._error}`
      )
      if (!this._error && data && data.byteLength > 0) {
        onProgress(data, state, options, null, response)
      }
      if (this.meta.moov || this._error) return
      let parseData: Uint8Array
      if (data && data.byteLength > 0) {
        try {
          if (this._config?.memoryOpt) {
            if (!this.buffer) {
              throw new TypeError('buffer is undefined')
            }
            this.buffer.set(data, this.bufferDataLen)
            this.bufferDataLen += data?.byteLength || 0
            parseData = this.buffer.subarray(0, this.bufferDataLen)
          } else {
            this.buffer = concatUint8Array(this.buffer, data)
            parseData = this.buffer as Uint8Array
          }
        } catch (e: any) {
          onProgress(null, state, options, new MediaError(e?.message), response)
          return
        }
        let moov = MP4Parser.findBox(parseData, ['moov'])[0]
        if (!moov) {
          const mdat = MP4Parser.findBox(parseData, ['mdat'])[0]
          if (state) {
            if (!mdat) {
              this._error = true
              onProgress(
                null,
                state,
                options,
                new MediaError('cannot find moov or mdat box'),
                response
              )
              return
            } else {
              const moovStartOffset = mdat.start + mdat.size
              const res = await this.loadData([moovStartOffset, ''], cache, config)
              if (res) {
                moov = MP4Parser.findBox(res.data, ['moov'])[0]
              }
            }
          }
        }
        if (moov && state && moov.size > moov.data.length) {
          this.logger.debug(
            `[loadMetaProcess] moov not all, range=${options.range[1]} dataLen=${this.bufferDataLen} state=${state}`
          )
          await this.loadMetaProcess(
            cache,
            [options.range[1], moov.start + moov.size - 1],
            onProgress,
            { isExp: true }
          )
        }
        if (moov && moov.size <= moov.data.length && !this.meta.moov) {
          const parsedMoov = MP4Parser.moov(moov)
          if (!parsedMoov) {
            this._error = true
            onProgress(
              null,
              state,
              options,
              new MediaError('cannot parse moov box'),
              response
            )
            return
          }

          let segments = moovToSegments(parsedMoov, this._config)

          // 当box存在但不完整时，补全box
          const getCompletedBox = async (name: string) => {
            if (!this.buffer) return
            const box = MP4Parser.findBox(this.buffer, [name])[0]
            if (box) {
              if (box.size > box.data.length) {
                const res = await this.loadData(
                  [box.start, box.start + box.size - 1],
                  cache,
                  config
                )
                if (res) {
                  return MP4Parser.findBox(res.data, [name])[0]
                }
              } else {
                return box
              }
            }
          }

          // 现在的分段式range加载逻辑不适用于fmp4，需要判断太多条件
          // 因为fmp4的samples信息存放在moof中，而解析moof的range需要依赖sidx
          // 而sidx和moof的size都是动态的（且sidx不一定存在），导致每个环节都需要判断是否满足解析条件以及对应的兜底处理
          // todo: 后续加载逻辑需要改为【开区间range+主动取消】才能更好的处理fmp4
          let isFragmentMP4 = false
          if (!isSegmentsOk(segments)) {
            const sidx = await getCompletedBox('sidx')
            if (sidx) {
              const parsedSidx = MP4Parser.sidx(sidx)
              if (parsedSidx) {
                segments = sidxToSegments(parsedMoov, parsedSidx)
                isFragmentMP4 = true
              }
            } else {
              // 无 sidx box 场景，当前架构只能通过模拟加载完整的fmp4来解析出segments，这样会导致fetch加载的数据量特别大，loading时间长
              // 更倾向于使用【开区间range+主动取消】方案异步读取，todo
            }
          }

          if (!segments || !isSegmentsOk(segments)) {
            this._error = true
            onProgress(
              null,
              state,
              options,
              new MediaError('cannot parse segments'),
              response
            )
            return
          }

          this.meta = moovToMeta(parsedMoov, isFragmentMP4) as MP4Meta
          const { videoSegments, audioSegments } = segments
          this.videoSegments = videoSegments
          this.audioSegments = audioSegments
          if (this._config?.memoryOpt) {
            delete this.buffer
            this.bufferDataLen = 0
          }
          this.logger.debug('[loadMetaProcess] moov ok')
          onProgress(
            undefined,
            state,
            {
              meta: {
                meta: this.meta,
                videoSegments,
                audioSegments
              }
            },
            null,
            response
          )
        }
      }
    }
    await this.loadData([moovStart, moovEnd || this._config.moovEnd], cache, {
      onProgress: OnProgressHandle,
      ...config
    })
  }

  async loadMeta(cache?: any, moovEnd?: number, config: Record<string, any> = {}) {
    const responses: any[] = []
    this.logger.debug('[loadMeta start]')
    let res = await this.loadData([0, moovEnd || this._config.moovEnd], cache, config)
    if (!res) return
    responses.push(res)
    let moov = MP4Parser.findBox(res.data, ['moov'])[0]
    if (!moov) {
      const mdat = MP4Parser.findBox(res.data, ['mdat'])[0]
      if (!mdat) {
        throw new MediaError('cannot find moov or mdat box', res.data)
      }
      const moovStart = mdat.start + mdat.size
      res = await this.loadData([moovStart], cache, config)
      if (!res) return
      responses.push(res)
      moov = MP4Parser.findBox(res.data, ['moov'], moovStart)[0]
      if (!moov) {
        throw new MediaError('cannot find moov box', res.data)
      }
    }
    if (moov.size > moov.data.length) {
      res = await this.loadData(
        [res.data.length, moov.start + moov.size - 1],
        cache,
        config
      )
      if (!res) return
      responses.push(res)
      moov.data = concatUint8Array(moov.data, res.data)
    }
    const parsedMoov = MP4Parser.moov(moov)
    if (!parsedMoov) {
      throw new MediaError('cannot parse moov box', moov.data)
    }
    let segments = moovToSegments(parsedMoov, this._config)
    let parsedSidx: any
    if (!isSegmentsOk(segments)) {
      const getCompletedBox = async (data: Uint8Array, name: string) => {
        const box = MP4Parser.findBox(data, [name])[0]
        if (!box) return
        if (box.size > box.data.length) {
          const boxRes = await this.loadData(
            [box.start, box.start + box.size - 1],
            cache,
            config
          )
          if (boxRes) {
            responses.push(boxRes)
            return MP4Parser.findBox(boxRes.data, [name], box.start)[0]
          }
        }
        return box
      }
      const sidx = await getCompletedBox(responses[0]?.data, 'sidx')
      if (sidx) {
        parsedSidx = MP4Parser.sidx(sidx)
        if (parsedSidx) {
          segments = sidxToSegments(parsedMoov, parsedSidx)
        }
      }
    }
    if (!segments || !isSegmentsOk(segments)) {
      throw new MediaError('cannot parse segments', moov.data)
    }

    this.meta = moovToMeta(parsedMoov, !!parsedSidx) as MP4Meta
    const { videoSegments, audioSegments } = segments
    this.videoSegments = videoSegments
    this.audioSegments = audioSegments
    delete this.buffer
    this.bufferDataLen = 0
    this.logger.debug('[load moov end!!!!!]')
    return {
      meta: this.meta,
      videoSegments,
      audioSegments,
      responses
    }
  }

  loadCacheMeta(meta: Partial<MP4Meta> & Record<string, any>, segmentIndex: number) {
    const { moov } = meta
    const segments = moovToSegments(moov, this._config)
    const { videoSegments, audioSegments } = segments as TrackSegmentsResult
    this.videoSegments = videoSegments
    this.audioSegments = audioSegments
    this._currentSegmentIndex = segmentIndex
    this.meta = meta
  }

  getSegmentByTime(time: number) {
    let video: MediaSegment | undefined
    let audio: MediaSegment | undefined
    if (!this.videoSegments.length) {
      audio = this.audioSegments.find((x) => x.startTime <= time && x.endTime > time)
    } else {
      video = this.videoSegments.find((x) => x.startTime <= time && x.endTime > time)
      if (video) {
        audio = this.audioSegments[video.index]
      }
    }

    return {
      video,
      audio
    }
  }

  async loadSegmentByTime(
    time: number,
    cache?: any,
    changeCurrent = true,
    config: Record<string, any> = {}
  ) {
    if (!this.isMetaLoaded) {
      await this.loadMeta(cache)
    }
    const { video, audio } = this.getSegmentByTime(time)
    return this._loadSegment(video, audio, cache, changeCurrent, config)
  }

  async loadNextSegment(
    cache?: any,
    changeCurrent = true,
    config: Record<string, any> = {}
  ) {
    if (!this.isMetaLoaded) {
      await this.loadMeta()
    }
    const video = this.videoSegments[this._currentSegmentIndex + 1]
    const audio = this.audioSegments[this._currentSegmentIndex + 1]
    return this._loadSegment(video, audio, cache, changeCurrent, config)
  }

  async preload(time?: number) {
    if (!this.isMetaLoaded) {
      await this.loadMeta(true)
    }
    if (!time || time < 0) return
    const { video, audio } = this.getSegmentByTime(time)
    const index = Math.max(video?.index || 0, audio?.index || 0)
    if (!index) return

    const videos = this.videoSegments.slice(0, index)
    const audios = this.audioSegments.slice(0, index)

    const load = async (i: number) => {
      if (i > index) return
      await this._loadSegment(videos[i], audios[i], true, false)
      await load(i + 1)
    }

    await load(0)
  }

  cancel() {
    return this._loader.cancel()
  }

  async reset(notCancelLoader = false) {
    if (!notCancelLoader) {
      this.logger.debug('[MP4loader reset func call loader.cancel]')
      await this._loader.cancel()
    }
    this.vid = this.url = ''
    this.meta = {}
    this.downloadInfo = []
    this.videoSegments = []
    this.audioSegments = []
    this._currentSegmentIndex = -1
    this._currentLoadingSegmentIndex = -1
    if (this._config?.memoryOpt) {
      delete this.buffer
      this.bufferDataLen = 0
    }
  }

  async destroy() {
    await this.reset()
    this.cache.clear()
  }

  private async _loadSegment(
    video: MediaSegment | undefined,
    audio: MediaSegment | undefined,
    cache: any,
    changeCurrent: boolean,
    config: Record<string, any> = {}
  ) {
    if (!video && !audio) return
    const segIndex = video?.index || audio?.index || 0
    this._currentLoadingSegmentIndex = segIndex
    let res: any
    try {
      res = await this.loadData(
        [
          Math.min(video?.range[0] || Infinity, audio?.range[0] || Infinity),
          Math.max(Number(video?.range[1]) || 0, Number(audio?.range[1]) || 0)
        ],
        cache,
        config
      )
    } finally {
      this._currentLoadingSegmentIndex = -1
    }
    if (!res) return

    if (changeCurrent) {
      this._currentSegmentIndex = segIndex
    }

    res.video = video
    res.audio = audio

    return res
  }

  async loadData(
    range: NetRange,
    cache?: any,
    config: Record<string, any> = {}
  ): Promise<any> {
    const cacheKey = this._getCacheKey(range)
    const data = await this.cache.get(cacheKey)
    let res: any
    if (!data) {
      const url = config?.url ? config.url : this.url
      res = await this._loader.load(url, { range, vid: this.vid, ...config })
    } else {
      res = { data, state: true, options: { fromCache: true, range, vid: this.vid } }
    }
    if (!res) return
    if (!data) {
      if (res.data) {
        this.downloadInfo.push({
          startTime: res.startTime,
          endTime: res.endTime,
          size: res.data.byteLength,
          range
        })
      }
      const maxSize = Number(this._config.maxDownloadInfoSize)
      if (this.downloadInfo && this.downloadInfo.length > maxSize) {
        this.downloadInfo = this.downloadInfo.slice(-maxSize)
      }
    }

    if (!data && cache) {
      // this.cache.set(cacheKey, res.data)
    }

    return res
  }

  private _transformError = (error: any) => error

  private _getCacheKey(range: NetRange) {
    return `${this.vid || this.url}:${range}`
  }
}
