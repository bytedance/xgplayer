import {
  Buffer,
  ERR,
  EVENT,
  Logger,
  MSE,
  StreamingError
} from 'xgplayer-streaming-shared'
import { MP4Parser, TsDemuxer } from 'xgplayer-transmuxer'
import { Event } from '../constants'
import { Decryptor } from './decrypt'
import { Transmuxer } from './transmuxer'

const logger = new Logger('BufferService')

export class BufferService {
  _decryptor = new Decryptor()
  /** @type {Transmuxer} */
  _transmuxer = null
  /** @type {MSE} */
  _mse = null
  _softVideo = null
  _sourceCreated = false
  _needInitSegment = true
  _directAppend = false

  constructor(hls) {
    this.hls = hls
    if (hls.config.softDecode) {
      // soft decode
      this._softVideo = hls.media
    } else {
      this._mse = new MSE(null, {
        preferMMS: hls.config.preferMMS,
        attachMode: hls.config.mseAttachMode
      })

      if (hls.config.url) {
        this._mse.bindMedia(hls.media).then((e) => {
          this.hls.emit(EVENT.MEDIASOURCE_OPENED, e)
        })
      }
    }

    // If a third-party decryption module is configured, use it
    if (hls.config.decryptor) {
      this._decryptor.externalDecryptor = hls.config.decryptor
    }
  }

  /** @returns {number | undefined} */
  get baseDts() {
    return this._transmuxer?._demuxer?._fixer?._baseDts
  }

  get nbSb() {
    if (!this._mse?._sourceBuffer) return 0

    return Object.keys(this._mse._sourceBuffer).length
  }

  get activeTracks() {
    return {
      hasVideo: !!this._mse?.getSourceBuffer?.(MSE.VIDEO),
      hasAudio: !!this._mse?.getSourceBuffer?.(MSE.AUDIO)
    }
  }

  get msIsOpened() {
    return this._mse?.isOpened
  }

  get msHasOpTasks() {
    return this._mse?.hasOpTasks
  }

  get msStreaming() {
    return this._mse?.streaming
  }

  async updateDuration(duration) {
    logger.debug('update duration', duration)
    if (this._mse) {
      if (!this._mse.isOpened) {
        await this._mse.open()
      }
      await this._mse.updateDuration(duration)
    } else if (this._softVideo) {
      this._softVideo.duration = duration
    }
  }

  createSource(videoChunk, audioChunk, videoCodec, audioCodec) {
    if (this._sourceCreated) return
    const chunk = videoChunk || audioChunk
    if (!chunk) return
    if (TsDemuxer.probe(chunk)) {
      if (!this._transmuxer)
        this._transmuxer = new Transmuxer(
          this.hls,
          false,
          !this._softVideo,
          this.hls.config.fixerConfig
        )
    } else if (MP4Parser.probe(chunk)) {
      if (this._softVideo) {
        if (!this._transmuxer)
          this._transmuxer = new Transmuxer(
            this.hls,
            true,
            null,
            this.hls.config.fixerConfig
          )
      } else {
        this._directAppend = true
        let mix = false
        if (videoChunk && !videoCodec) {
          MP4Parser.findBox(videoChunk, ['moov', 'trak']).forEach((t) => {
            const box = MP4Parser.findBox(t.data, [
              'trak',
              'mdia',
              'minf',
              'stbl',
              'stsd'
            ])[0]
            if (box) {
              const e = MP4Parser.stsd(box).entries[0]
              if (e) {
                if (e.hvcC) {
                  videoCodec = e.hvcC.codec || 'hev1.1.6.L93.B0'
                } else if (e.avcC) {
                  videoCodec = e.avcC.codec
                } else if (e.sampleRate || e.esds) {
                  audioCodec = e.esds?.codec || 'mp4a.40.2'
                  mix = true
                }
              }
            }
          })
        }
        if (audioChunk && !audioCodec) {
          MP4Parser.findBox(audioChunk, [
            'moov',
            'trak',
            'mdia',
            'minf',
            'stbl',
            'stsd'
          ]).forEach((stsd) => {
            const e = MP4Parser.stsd(stsd).entries[0]
            if (e && e.esds) audioCodec = e.esds.codec
          })
        }
        if (videoChunk && !videoCodec) videoCodec = 'avc1.42e01e'
        if (audioChunk && !audioCodec) audioCodec = 'mp4a.40.2'
        if (mix) {
          videoCodec += `, ${audioCodec}`
          audioCodec = ''
        }
        this._createMseSource(videoCodec, audioCodec)
      }
    } else {
      throw new StreamingError(ERR.OTHER, null, null, null, 'unsupported stream')
    }
    if (this._softVideo) this._sourceCreated = true
  }

  async appendBuffer(
    segment,
    audioSegment,
    videoChunk,
    audioChunk,
    discontinuity,
    contiguous,
    startTime
  ) {
    if (!videoChunk?.length && !audioChunk?.length) return

    const afterAppend = () => {
      if (this.hls?.emit) {
        this.hls?.emit(EVENT.APPEND_BUFFER, {
          start: segment.start,
          end: segment.end
        })
      }
    }

    if (this._directAppend) {
      const needInit = this._needInitSegment || discontinuity
      const p = []
      if (needInit) {
        const videoOffset = this._getFmp4TimeOffset(videoChunk, segment?.start)
        const audioOffset = this._getFmp4TimeOffset(
          audioChunk,
          audioSegment?.start ?? segment?.start
        )

        if (videoChunk && Number.isFinite(videoOffset)) {
          p.push(
            this._mse.setTimeoffset(MSE.VIDEO, videoOffset, {
              start: segment?.start,
              offset: videoOffset
            })
          )
        }
        if (audioChunk && Number.isFinite(audioOffset)) {
          p.push(
            this._mse.setTimeoffset(MSE.AUDIO, audioOffset, {
              start: audioSegment?.start ?? segment?.start,
              offset: audioOffset
            })
          )
        }
      }
      if (videoChunk) p.push(this._mse.append(MSE.VIDEO, videoChunk))
      if (audioChunk) p.push(this._mse.append(MSE.AUDIO, audioChunk))
      this._needInitSegment = false
      return Promise.all(p).then(afterAppend)
    }
    const needInit = this._needInitSegment || discontinuity
    const [video, audio] = this._transmuxer.transmux(
      videoChunk,
      audioChunk,
      needInit,
      contiguous,
      startTime,
      this._needInitSegment || discontinuity
    )

    if (audioChunk && audioSegment) {
      audioSegment?.setTrackExist(false, true)
    }

    if (audioChunk && segment) {
      segment?.setTrackExist(true, false)
    }

    if (!audioSegment) {
      segment?.setTrackExist(!!video, !!audio)
    }

    if (video && !audio) {
      this.hls.emit(Event.NO_AUDIO_TRACK)
    }

    if (this._softVideo) {
      this._softVideo.appendBuffer(video, audio)
      this._needInitSegment = false

      afterAppend()
    } else if (this._mse) {
      const isFirstAppend = !this._sourceCreated
      if (isFirstAppend) {
        this._createMseSource(video?.codec, audio?.codec, audio?.container)
      }
      this._needInitSegment = false
      const mse = this._mse
      const p = []

      if (needInit && !isFirstAppend) {
        // handle codec change during midstream
        this._handleCodecChange(video, audio).forEach((task) => p.push(task))
      }

      if (video) {
        const { data: videoData, ...videoRest } = video
        p.push(mse.append(MSE.VIDEO, videoData, videoRest))
      }
      if (audio) {
        const { data: audioData, ...audioRest } = audio
        p.push(mse.append(MSE.AUDIO, audioData, audioRest))
      }

      const ret = Promise.all(p)
      ret.then(afterAppend)
      return ret
    }
  }

  /**
   * @param {*} chunk
   * @param {number} start
   * @private
   */
  _getFmp4TimeOffset(chunk, start = 0) {
    if (!chunk?.length) return null

    try {
      const moofBox = MP4Parser.findBox(chunk, ['moof'])[0]
      if (!moofBox) return null

      const moof = MP4Parser.moof(moofBox)
      if (!moof?.traf?.length) return null

      const trackTimescale = {}
      const moovBox = MP4Parser.findBox(chunk, ['moov'])[0]
      if (moovBox) {
        const moov = MP4Parser.moov(moovBox)
        moov?.trak?.forEach((trak) => {
          const trackId = trak?.tkhd?.trackId
          const timescale = trak?.mdia?.mdhd?.timescale
          if (trackId !== undefined && Number.isFinite(timescale) && timescale > 0) {
            trackTimescale[trackId] = timescale
          }
        })
      }

      const decodeTimes = []
      moof.traf.forEach((traf) => {
        const trackId = traf?.tfhd?.trackId
        const baseMediaDecodeTime = traf?.tfdt?.baseMediaDecodeTime
        const timescale = trackTimescale[trackId]
        if (
          Number.isFinite(baseMediaDecodeTime) &&
          Number.isFinite(timescale) &&
          timescale > 0
        ) {
          decodeTimes.push(baseMediaDecodeTime / timescale)
        }
      })

      if (!decodeTimes.length) return null
      const firstDecodeTime = Math.min(...decodeTimes)
      const targetStart = Number.isFinite(start) ? start : 0
      const offset = targetStart - firstDecodeTime

      return Math.abs(offset) < 0.001 ? 0 : offset
    } catch (error) {
      logger.warn('calc fmp4 timestamp offset failed', error)
      return null
    }
  }

  async removeBuffer(start = 0, end = Infinity) {
    const media = this.hls.media
    if (!this._mse || !media || start < 0 || end < start || start >= this._mse.duration)
      return

    return this._mse
      .clearBuffer(start, end)
      .then(() => this.hls.emit(EVENT.REMOVE_BUFFER, { start, end, removeEnd: end }))
  }

  async evictBuffer(removeEnd) {
    const media = this.hls.media
    if (!this._mse || !media || !Number.isFinite(removeEnd) || removeEnd <= 0) return
    const start = Buffer.start(Buffer.get(media))
    if (start + 1 >= removeEnd) return
    return this.removeBuffer(0, removeEnd)
  }

  async clearAllBuffer() {
    if (this._mse) return this._mse.clearAllBuffer()
  }

  decryptBuffer(video, audio) {
    return this._decryptor.decrypt(video, audio)
  }

  async reset(reuseMse = false) {
    if (this._mse && !reuseMse) {
      this._transmuxer = null
      this._sourceCreated = false
      await this._mse.unbindMedia()
      await this._mse.bindMedia(this.hls.media)
    }
    this._needInitSegment = true
    this._directAppend = false
  }

  async endOfStream() {
    if (this._mse) {
      if (this._sourceCreated) {
        await this._mse.endOfStream()
        this.hls.emit(EVENT.BUFFEREOS)
      }
    }
    if (this._softVideo) {
      this._softVideo.endOfStream()
    }
  }

  async setLiveSeekableRange(start, end) {
    if (this._mse) this._mse.setLiveSeekableRange(start, end)
  }

  async detachMedia() {
    if (this._mse) {
      await this._mse.unbindMedia()
    }
  }

  async destroy() {
    this._decryptor?.destroy()
    await this.detachMedia()

    this._decryptor = null
    this._mse = null
    this._softVideo = null
  }

  /**
   * @private
   */
  _createMseSource(videoCodec, audioCodec, container) {
    logger.debug(`create mse source, videoCodec=${videoCodec}, audioCodec=${audioCodec}`)
    const mse = this._mse
    if (!mse) return
    if (videoCodec) {
      mse.createSource(MSE.VIDEO, `video/mp4;codecs=${videoCodec}`)
      this._sourceCreated = true
    }
    if (audioCodec) {
      mse.createSource(MSE.AUDIO, `audio/mp4;codecs=${audioCodec}`)
      this._sourceCreated = true
    } else if (container) {
      mse.createSource(MSE.AUDIO, `${container};codecs=""`)
      this._sourceCreated = true
    }
    this.hls.emit(EVENT.SOURCEBUFFER_CREATED)
  }

  /**
   * This makes it possible to change codecs or container type mid-stream.
   * @private
   */
  _handleCodecChange(video, audio) {
    const tasks = []
    const mse = this._mse
    const codecList = [
      {
        type: MSE.VIDEO,
        codecs: video?.codec
      },
      {
        type: MSE.AUDIO,
        codecs: audio?.codec
      }
    ]

    codecList
      .filter((item) => !!item.codecs)
      .forEach(({ type, codecs }) => {
        const sourceBuffer = mse.getSourceBuffer(type)
        if (sourceBuffer) {
          const codec = codecs.split(',')[0]
          if (!new RegExp(codec, 'ig').test(sourceBuffer.mimeType)) {
            tasks.push(mse.changeType(type, `${type}/mp4;codecs=${codecs}`))
          }
        }
      })
    return tasks
  }

  seamlessSwitch() {
    this._needInitSegment = true
  }

  isFull(mediaType = MSE.VIDEO) {
    return this._mse?.isFull(mediaType)
  }
}
