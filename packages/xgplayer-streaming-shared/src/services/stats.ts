import type EventEmitter from 'eventemitter3'
import { EVENT } from '../event'

interface StatsSampleUnit {
  length: number
}

interface StatsVideoSample {
  duration: number
  gopId: number
  units: StatsSampleUnit[]
}

interface StatsVideoMeta {
  width: number
  height: number
  codec: string
  codecType: string
  fpsNum?: number
  fpsDen?: number
}

interface StatsAudioMeta {
  codec: string
  sampleRate: number
  channelCount: number
}

interface StatsScriptDataPayload {
  data?: {
    onMetaData?: {
      framerate?: number
    }
  }
}

interface StatsCore extends EventEmitter {
  media?: {
    currentTime?: number
    decodeFps?: number
  } | null
  speedInfo?: () => {
    speed?: number
    avgSpeed?: number
    totalSize?: number
    totalCost?: number
  }
  bufferInfo?: () => {
    remaining?: number
  }
}

class Stats {
  encodeType = '' // hevc | avc
  audioCodec = ''
  videoCodec = ''
  domain = '' // stream url domain
  fps = 0
  bitrate = 0 // 最新1s下载数据的码率
  width = 0
  height = 0
  samplerate = 0
  channelCount = 0
  gop = 0 // 第一个gop帧数

  private _timescale: number
  private _bitsAccumulateSize = 0
  private _bitsAccumulateDuration = 0
  private _startGopId = -1

  constructor(timescale: number) {
    this._timescale = timescale
  }

  getStats() {
    return {
      encodeType: this.encodeType,
      audioCodec: this.audioCodec,
      videoCodec: this.videoCodec,
      domain: this.domain,
      fps: this.fps,
      bitrate: this.bitrate,
      width: this.width,
      height: this.height,
      samplerate: this.samplerate,
      channelCount: this.channelCount,
      gop: this.gop
    }
  }

  setEncodeType(encode: string) {
    this.encodeType = encode
  }

  setFpsFromScriptData({ data }: StatsScriptDataPayload) {
    const fps = data?.onMetaData?.framerate
    if (fps && fps > 0 && fps < 100) {
      this.fps = fps
    }
  }

  setVideoMeta(track: StatsVideoMeta) {
    this.width = track.width
    this.height = track.height
    this.videoCodec = track.codec
    this.encodeType = track.codecType
    if (track.fpsNum && track.fpsDen) {
      const fps = track.fpsNum / track.fpsDen
      if (fps > 0 && fps < 100) {
        this.fps = fps
      }
    }
  }

  setAudioMeta(track: StatsAudioMeta) {
    this.audioCodec = track.codec
    this.samplerate = track.sampleRate
    this.channelCount = track.channelCount
  }

  setDomain(responseUrl: string) {
    this.domain = responseUrl.split('/').slice(2, 3)[0]
  }

  updateBitrate(samples: StatsVideoSample[]) {
    if (!this.fps || this.fps >= 100) {
      if (samples.length) {
        const duration = samples.reduce((a, b) => (a += b.duration), 0) / samples.length
        this.fps = Math.round(this._timescale / duration)
      }
    }
    samples.forEach((sample) => {
      if (this._startGopId === -1) {
        this._startGopId = sample.gopId
      }
      if (sample.gopId === this._startGopId) {
        this.gop++
      }
      this._bitsAccumulateDuration += sample.duration / (this._timescale / 1000)
      this._bitsAccumulateSize += sample.units.reduce((a, c) => (a += c.length), 0)
      if (this._bitsAccumulateDuration >= 1000) {
        this.bitrate = this._bitsAccumulateSize * 8
        this._bitsAccumulateDuration = 0
        this._bitsAccumulateSize = 0
      }
    })
  }
}

export class MediaStatsService {
  private _core: StatsCore
  private _timescale: number
  private _stats: Stats
  private _samples: unknown[] = []

  constructor(core: StatsCore, timescale = 1000) {
    this._core = core
    this._timescale = timescale
    this._stats = new Stats(timescale)
    this._bindEvents()
  }

  getStats() {
    const { currentTime = 0, decodeFps = 0 } = this._core?.media || {}
    return {
      ...this._stats.getStats(),
      downloadSpeed: this._core?.speedInfo?.().speed || 0,
      avgSpeed: this._core?.speedInfo?.().avgSpeed || 0,
      totalReceivedByte: this._core?.speedInfo?.().totalSize || 0,
      totalReceivedCost: this._core?.speedInfo?.().totalCost || 0,
      currentTime,
      bufferEnd: this._core?.bufferInfo?.()?.remaining || 0,
      decodeFps
    }
  }

  private _bindEvents() {
    this._core.on(
      EVENT.DEMUXED_TRACK,
      ({ videoTrack }: { videoTrack: { samples: StatsVideoSample[] } }) =>
        this._stats.updateBitrate(videoTrack.samples)
    )

    this._core.on(EVENT.FLV_SCRIPT_DATA, (data: StatsScriptDataPayload) => {
      this._stats.setFpsFromScriptData(data)
    })

    this._core.on(
      EVENT.METADATA_PARSED,
      (
        e:
          | { type: 'video'; track: StatsVideoMeta }
          | { type: 'audio'; track: StatsAudioMeta }
      ) => {
        if (e.type === 'video') {
          this._stats.setVideoMeta(e.track)
        } else {
          this._stats.setAudioMeta(e.track)
        }
      }
    )

    this._core.on(EVENT.TTFB, (e: { responseUrl: string }) => {
      this._stats.setDomain(e.responseUrl)
    })
  }

  reset() {
    this._samples = []
    this._stats = new Stats(this._timescale)
  }
}

export type StatsInfo = ReturnType<MediaStatsService['getStats']>
