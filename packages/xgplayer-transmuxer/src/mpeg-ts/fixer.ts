import { AAC } from '../codec'
import type { AudioTrack, MetadataTrack, VideoSample, VideoTrack } from '../model'
import { AudioSample, WarningType } from '../model'
import { AudioCodecType, VideoCodecType } from '../model/types'
import { isSafari } from '../utils'

const LARGE_AV_FIRST_FRAME_GAP = 90000 / 2 // 500ms
const AUDIO_GAP_OVERLAP_THRESHOLD_COUNT = 3
const MAX_SILENT_FRAME_DURATION = 90000 // 1s
const AUDIO_EXCETION_LOG_EMIT_DURATION = 5 * 90000 // 5s
const MAX_VIDEO_FRAME_DURATION = 90000 // 1s
const MAX_DTS_DELTA_WITH_NEXT_CHUNK = 90000 / 2 // 500ms
const DEFAULT_LARGE_AV_GAP_THRESHOLD_SECONDS = 5

export interface TsFixerConfig {
  /** Split video/audio baseDts independently when first-frame A/V PTS offset exceeds `largeGapThreshold`. Default false. */
  forceFixLargeGap?: boolean
  /** First-frame A/V PTS offset threshold (in seconds, default 5) for `forceFixLargeGap`. */
  largeGapThreshold?: number
  /** Rewrite HEVC CRA_NUT to BLA_W_LP at decode boundaries and align overlapping HEVC chunks. Default false. */
  fixHevcDiscontinuity?: boolean
  /** Fill missing AAC audio (>= 1s leading/inter-segment gaps and audio-less segments) with silent frames. Default true (set false to disable/rollback). */
  fillMissingAudio?: boolean
}

interface CachedAacConfig {
  codec: string
  parsedCodec: string | null
  sampleRate: number
  channelCount: number
  objectType: number
  sampleRateIndex: number
  config: number[]
  sampleDuration: number
}

interface VideoWindow {
  start: number
  end: number
  validDuration: number
}

export class TsFixer {
  private videoTrack: VideoTrack
  private audioTrack: AudioTrack
  private metadataTrack: MetadataTrack
  private _baseDts: number
  private _baseVideoDts: number
  private _baseAudioDts: number
  private _baseDtsInited: boolean
  private _audioNextPts: number | undefined
  private _videoNextDts: number | undefined
  private _audioTimestampBreak: boolean
  private _videoTimestampBreak: boolean
  private _lastAudioExceptionGapDot: number
  private _lastAudioExceptionOverlapDot: number
  private _lastAudioExceptionLargeGapDot: number
  private readonly _forceFixLargeGap: boolean
  private _useSeparateTrackBaseDts: boolean
  private readonly _largeGapThreshold: number
  private _fixHevcDiscontinuity: boolean | undefined
  private readonly _fillMissingAudio: boolean
  private _cachedAacConfig: CachedAacConfig | null
  private _lastVideoDts: number | undefined
  private _lastHevcSps: Uint8Array | undefined
  private lastAudioSample: AudioSample | undefined

  constructor(
    videoTrack: VideoTrack,
    audioTrack: AudioTrack,
    metadataTrack: MetadataTrack,
    fixerConfig: TsFixerConfig = {}
  ) {
    this.videoTrack = videoTrack
    this.audioTrack = audioTrack
    this.metadataTrack = metadataTrack

    this._baseDts = -1
    this._baseVideoDts = -1
    this._baseAudioDts = -1
    this._baseDtsInited = false

    this._audioNextPts = undefined
    this._videoNextDts = undefined

    this._audioTimestampBreak = false
    this._videoTimestampBreak = false

    this._lastAudioExceptionGapDot = 0
    this._lastAudioExceptionOverlapDot = 0
    this._lastAudioExceptionLargeGapDot = 0

    this._forceFixLargeGap = !!fixerConfig?.forceFixLargeGap
    this._useSeparateTrackBaseDts = false
    const largeGapSeconds =
      fixerConfig?.largeGapThreshold ?? DEFAULT_LARGE_AV_GAP_THRESHOLD_SECONDS
    this._largeGapThreshold =
      (largeGapSeconds > 0 ? largeGapSeconds : DEFAULT_LARGE_AV_GAP_THRESHOLD_SECONDS) *
      90000
    this._fixHevcDiscontinuity = fixerConfig?.fixHevcDiscontinuity
    this._fillMissingAudio = fixerConfig?.fillMissingAudio !== false
    this._cachedAacConfig = null
    this._lastVideoDts = undefined
    this._lastHevcSps = undefined
  }

  private get _videoBaseDts(): number {
    return this._useSeparateTrackBaseDts ? this._baseVideoDts : this._baseDts
  }

  private get _audioBaseDts(): number {
    return this._useSeparateTrackBaseDts ? this._baseAudioDts : this._baseDts
  }

  fix(startTime = 0, discontinuity = false, contiguous = true) {
    startTime = Math.round(startTime * 90000)
    const videoTrack = this.videoTrack
    const audioTrack = this.audioTrack

    const vSamples = videoTrack.samples
    const aSamples = audioTrack.samples

    this._fixHevcBoundary(discontinuity, contiguous)

    if (!vSamples.length && !aSamples.length) return

    const isInitialSegment = !this._baseDtsInited
    if (!this._baseDtsInited && !discontinuity) {
      this._calculateBaseDts(audioTrack, videoTrack)
    }

    const prevAudioEnd = contiguous ? this._audioNextPts : undefined
    const prevVideoEnd = contiguous ? this._videoNextDts : undefined

    this._syncTimelineBoundary(startTime, discontinuity, contiguous)
    this._resetBaseDtsWhenStreamBreaked()

    this._fixAudio(
      audioTrack,
      videoTrack,
      contiguous,
      prevAudioEnd,
      prevVideoEnd,
      isInitialSegment
    )
    this._fixVideo(videoTrack)

    if (this.metadataTrack.exist()) {
      const timescale = this.metadataTrack.timescale
      this.metadataTrack.seiSamples.forEach((s) => {
        s.pts = s.originPts - this._baseDts
        s.time = Math.max(0, s.pts) / timescale
      })
    }

    if (videoTrack.samples.length) {
      videoTrack.baseMediaDecodeTime = videoTrack.samples[0].dts
    }
    if (audioTrack.samples.length) {
      audioTrack.baseMediaDecodeTime =
        (audioTrack.samples[0].pts * audioTrack.timescale) / 90000
    }
  }

  private _resetContinuityState() {
    this._audioNextPts = undefined
    this._videoNextDts = undefined
    this._audioTimestampBreak = false
    this._videoTimestampBreak = false
    this._lastAudioExceptionGapDot = 0
    this._lastAudioExceptionOverlapDot = 0
    this._lastAudioExceptionLargeGapDot = 0
  }

  /**
   * Aligns baseDts and next-expected timestamps at playlist boundaries:
   *
   * 1. Explicit discontinuity (EXT-X-DISCONTINUITY or initial segment after load/switch):
   *    Resets carried-over continuity state and anchors the new timeline at `startTime`.
   *    - Normal (shared base):   raw min(a, v) ------------------> startTime
   *    - forceFixLargeGap mode:  raw video / raw audio ----------> startTime (each track anchored independently)
   *
   * 2. Non-contiguous load within the same continuity counter (e.g. VOD seek):
   *    Preserves existing baseDts unless raw timestamps drift > 1s from `startTime`,
   *    while keeping first-frame A/V skew (`vaDelta`) intact:
   *
   *      startTime
   *         |
   *         a
   *          --- vaDelta ---> v
   */
  private _syncTimelineBoundary(
    startTime: number,
    discontinuity: boolean,
    contiguous: boolean
  ) {
    if (discontinuity) {
      this._resetContinuityState()
      this._calculateBaseDts(this.audioTrack, this.videoTrack)
      this._anchorBaseDtsToStartTime(startTime)
      return
    }

    if (contiguous) return

    const firstVideoSample = this.videoTrack.samples[0]
    const firstAudioSample = this.audioTrack.samples[0]
    const vaDelta =
      firstVideoSample && firstAudioSample
        ? firstVideoSample.dts - firstAudioSample.pts
        : 0

    if (this._useSeparateTrackBaseDts) {
      this._videoNextDts = startTime
      this._audioNextPts = startTime
    } else {
      this._videoNextDts = vaDelta > 0 ? startTime + vaDelta : startTime
      this._audioNextPts = vaDelta > 0 ? startTime : startTime - vaDelta
    }

    const vDeltaToNextDts = firstVideoSample
      ? firstVideoSample.dts - this._videoBaseDts - this._videoNextDts
      : 0
    const aDeltaToNextDts = firstAudioSample
      ? firstAudioSample.pts - this._audioBaseDts - this._audioNextPts
      : 0

    if (Math.abs(vDeltaToNextDts || aDeltaToNextDts) > MAX_VIDEO_FRAME_DURATION) {
      this._calculateBaseDts(this.audioTrack, this.videoTrack)
      this._anchorBaseDtsToStartTime(startTime)
    }
  }

  /**
   * Repairs implicit HEVC decode boundaries that are not always signaled by the
   * playlist. An explicit discontinuity, non-contiguous load, SPS change, or DTS
   * rollback can leave Safari/VideoToolbox holding references from the previous
   * sequence. For a complete single-layer CRA picture, rewrite CRA_NUT to
   * BLA_W_LP so the decoder drops stale DPB/RASL references.
   *
   * The rewrite is gated by fixHevcDiscontinuity, limited to the first VCL
   * picture at a confirmed boundary, and uses copy-on-write to preserve the
   * original TS data.
   */
  private _fixHevcBoundary(discontinuity: boolean, contiguous: boolean) {
    if (!this._fixHevcDiscontinuity) return
    const { samples, codecType } = this.videoTrack
    if (codecType !== VideoCodecType.HEVC) {
      this._lastVideoDts = undefined
      this._lastHevcSps = undefined
      return
    }
    if (!samples.length) return
    const previousDts = this._lastVideoDts
    this._lastVideoDts = samples[samples.length - 1].dts

    // Parameter sets can occupy their own PES before the first VCL sample.
    // Track the latest leading SPS, then validate the first actual picture as the boundary.
    let first: VideoSample | undefined
    let sps: Uint8Array | undefined
    for (const sample of samples) {
      const sampleUnits = sample.units as Uint8Array[]
      sps = sampleUnits.find((unit) => ((unit[0] >>> 1) & 0x3f) === 33) || sps
      if (
        sampleUnits.some((unit) => unit.length >= 2 && ((unit[0] >>> 1) & 0x3f) <= 31)
      ) {
        first = sample
        break
      }
    }
    if (!first) return

    // The track keeps its initial SPS, so compare current in-band bytes for splice detection.
    // Decoder-config changes still need a separate init-segment path.
    const units = first.units as Uint8Array[]
    const previousSps = this._lastHevcSps
    const spsChanged = !!(
      sps &&
      previousSps &&
      (sps.length !== previousSps.length ||
        sps.some((value, i) => value !== previousSps[i]))
    )
    if (sps) this._lastHevcSps = sps.slice()
    const dtsRollback = previousDts !== undefined && first.dts <= previousDts
    if (!first.keyframe || (!discontinuity && contiguous && !spsChanged && !dtsRollback))
      return

    let hasCra = false
    for (const unit of units) {
      if (unit.length < 2) return
      const type = (unit[0] >>> 1) & 0x3f
      if (type > 31) continue
      // Only a complete, single-layer CRA picture can become a broken-link access point.
      if (type !== 21 || unit.length < 3 || unit[0] & 0x81 || unit[1] !== 1) return
      if (!hasCra && !(unit[2] & 0x80)) return
      hasCra = true
    }
    if (!hasCra) return

    // CRA_NUT -> BLA_W_LP signals NoRaslOutputFlag without rewriting slice payload.
    // Copy on write keeps the original TS buffer reusable by callers.
    first.units = units.map((unit) => {
      if (((unit[0] >>> 1) & 0x3f) !== 21) return unit
      const bla = unit.slice()
      bla[0] = 16 << 1
      return bla
    })
  }

  private _isHevcOverlapShift(videoTrack: VideoTrack, vDelta: number): boolean {
    return (
      !!this._fixHevcDiscontinuity &&
      videoTrack.codecType === VideoCodecType.HEVC &&
      vDelta > 0
    )
  }

  private _getVideoRefSampleDuration(videoTrack: VideoTrack): number {
    let refSampleDurationInt = 0
    if (videoTrack.fpsNum && videoTrack.fpsDen) {
      refSampleDurationInt =
        videoTrack.timescale * (videoTrack.fpsDen / videoTrack.fpsNum)
    }

    // fps inaccuracy (< 10ms per frame)
    if (refSampleDurationInt < 90 * 10) {
      refSampleDurationInt = 0
    }

    if (!refSampleDurationInt) {
      const samples = videoTrack.samples
      // 100ms default
      refSampleDurationInt =
        samples.length === 1 ? 9000 : Math.floor(samples[1].dts - samples[0].dts)
    }

    return refSampleDurationInt
  }

  /**
   * Estimates the segment's corrected video [start, end] (clamping abnormal jumps)
   * for audio gap bounds.
   */
  private _getVideoWindow(videoTrack: VideoTrack): VideoWindow | undefined {
    const samples = videoTrack.samples
    if (!samples.length) return undefined

    const rawStart = samples[0].dts - this._videoBaseDts
    const vDelta = this._videoNextDts !== undefined ? this._videoNextDts - rawStart : 0
    const start =
      this._isHevcOverlapShift(videoTrack, vDelta) ||
      Math.abs(vDelta) > MAX_DTS_DELTA_WITH_NEXT_CHUNK
        ? (this._videoNextDts as number)
        : rawStart

    const refDuration = Math.min(
      MAX_VIDEO_FRAME_DURATION,
      Math.max(0, this._getVideoRefSampleDuration(videoTrack))
    )
    let validDuration = 0
    for (let i = 0; i < samples.length; i++) {
      let duration: number
      if (i < samples.length - 1) {
        duration = samples[i + 1].dts - samples[i].dts
      } else if (samples[i - 1]) {
        duration = Math.min(samples[i].dts - samples[i - 1].dts, refDuration)
      } else {
        duration = refDuration
      }
      if (duration > MAX_VIDEO_FRAME_DURATION || duration < 0) {
        duration = refDuration
      }
      validDuration += Math.max(0, duration)
    }
    if (!Number.isFinite(validDuration) || validDuration <= 0) return undefined
    return { start, end: start + validDuration, validDuration }
  }

  private _fixVideo(videoTrack: VideoTrack) {
    const samples = videoTrack.samples

    if (!samples.length) return
    const baseVideoDts = this._videoBaseDts
    samples.forEach((x) => {
      x.dts -= baseVideoDts
      x.pts -= baseVideoDts
    })

    if (this._videoNextDts === undefined) {
      const samp0 = samples[0]
      this._videoNextDts = samp0.dts
    }

    const len = samples.length
    let sampleDuration = 0
    const firstSample = samples[0]
    const nextSample = samples[1]
    const vDelta = this._videoNextDts - firstSample.dts
    const fixHevc =
      this._fixHevcDiscontinuity && videoTrack.codecType === VideoCodecType.HEVC

    // Overlapping chunks can start behind the expected DTS. Shift the whole chunk so
    // composition offsets stay intact and correction does not oscillate around 500ms.
    if (this._isHevcOverlapShift(videoTrack, vDelta)) {
      samples.forEach((x) => {
        x.dts += vDelta
        x.pts += vDelta
      })
    } else if (Math.abs(vDelta) > MAX_DTS_DELTA_WITH_NEXT_CHUNK) {
      videoTrack.warnings.push({
        type: WarningType.LARGE_VIDEO_GAP_BETWEEN_CHUNK,
        nextDts: this._videoNextDts / 90,
        firstSampleDts: firstSample.dts / 90,
        nextSampleDts: (samples[1]?.dts || 0) / 90,
        sampleDuration: vDelta / 90
      })

      // resolve first frame first
      firstSample.dts += vDelta
      firstSample.pts += vDelta

      // check to ajust the whole segment
      if (
        nextSample &&
        Math.abs(nextSample.dts - firstSample.dts) > MAX_VIDEO_FRAME_DURATION
      ) {
        this._videoTimestampBreak = true
        samples.forEach((x, i) => {
          if (i === 0) return
          x.dts += vDelta
          x.pts += vDelta
        })
      } else {
        for (let i = 1; i <= len - 1; i++) {
          const dts = samples[i]?.dts
          const prevDts = samples[i - 1].dts
          if (dts && dts - prevDts < 0) {
            samples[i].dts += vDelta
            samples[i].pts += vDelta
          }
        }
      }
    }

    const refSampleDurationInt = this._getVideoRefSampleDuration(videoTrack)

    // Anchor the next chunk to the actual output, not accumulated tail-duration estimates.
    if (fixHevc) this._videoNextDts = firstSample.dts
    for (let i = 0; i < len; i++) {
      const dts = samples[i].dts
      const nextSample = samples[i + 1]
      if (i < len - 1) {
        sampleDuration = nextSample.dts - dts
      } else if (samples[i - 1]) {
        sampleDuration = Math.min(dts - samples[i - 1].dts, refSampleDurationInt)
      } else {
        sampleDuration = refSampleDurationInt
      }

      if (sampleDuration > MAX_VIDEO_FRAME_DURATION || sampleDuration < 0) {
        // dts exception of adjacent frame
        this._videoTimestampBreak = true

        // check if only video breaked!
        sampleDuration = this._audioTimestampBreak
          ? refSampleDurationInt
          : Math.max(sampleDuration, 30 * 90) // 30ms

        // check if sample breaked within current fragment
        const expectFragEnd = this._audioNextPts || 0
        if (nextSample && nextSample.dts > expectFragEnd) {
          sampleDuration = refSampleDurationInt
        }

        videoTrack.warnings.push({
          type: WarningType.LARGE_VIDEO_GAP,
          time: dts / videoTrack.timescale,
          dts,
          originDts: samples[i].originDts,
          nextDts: this._videoNextDts,
          sampleDuration,
          refSampleDuration: refSampleDurationInt
        })
      }

      samples[i].duration = sampleDuration
      this._videoNextDts += sampleDuration
    }
  }

  /**
   * Audio timestamp fixing & missing-audio silence fill:
   *
   * 1. Empty audio segment (after initial segment established AAC):
   *      Video: [videoStart =================== videoEnd]
   *      Audio: [............ 补静音帧 .................]
   *
   * 2. Leading / inter-segment gap (>= 1s):
   *      Prev:  [==== prevAudioEnd]
   *      Curr:                     [... 补静音帧 ...][audioStart ========]
   */
  private _fixAudio(
    audioTrack: AudioTrack,
    videoTrack: VideoTrack,
    contiguous: boolean,
    prevAudioEnd: number | undefined,
    prevVideoEnd: number | undefined,
    isInitialSegment: boolean
  ) {
    const samples = audioTrack.samples
    if (!samples.length) {
      if (this._fillMissingAudio) {
        this._fillEmptyAudioSegment(audioTrack, videoTrack, contiguous, prevAudioEnd)
      }
      return
    }

    if (audioTrack.codecType === AudioCodecType.MP3) {
      this._updateCachedAacConfig(audioTrack, isInitialSegment)
      if (this.lastAudioSample) {
        samples.unshift(this.lastAudioSample)
      }
      for (let index = 0; index < samples.length; index++) {
        const x = samples[index]
        if (samples[index + 1]) {
          x.duration = samples[index + 1].pts - x.pts
        } else {
          break
        }
        x.pts -= this._baseDts
        x.dts = x.pts
      }
      this.lastAudioSample = samples.pop()
      return
    }

    const baseAudioDts = this._audioBaseDts
    samples.forEach((x) => {
      x.pts -= baseAudioDts
      x.dts = x.pts
    })

    if (this._fillMissingAudio) {
      this._backfillAudioLeadingGap(
        audioTrack,
        videoTrack,
        contiguous,
        prevAudioEnd,
        prevVideoEnd
      )
    }

    this._doFixAudioInternal(audioTrack, samples, 90000)
    this._updateCachedAacConfig(audioTrack, isInitialSegment)
  }

  /**
   * Caches AAC parameters only when the initial segment had AAC (matches MSE audio SourceBuffer creation).
   */
  private _updateCachedAacConfig(audioTrack: AudioTrack, isInitialSegment: boolean) {
    if (!this._fillMissingAudio) return
    if (audioTrack.codecType !== AudioCodecType.AAC) {
      this._cachedAacConfig = null
      return
    }
    if (!isInitialSegment && !this._cachedAacConfig) return
    if (
      !audioTrack.sampleRate ||
      !audioTrack.channelCount ||
      !(audioTrack.parsedCodec || audioTrack.codec)
    ) {
      return
    }
    const sampleDuration =
      audioTrack.sampleDuration || AAC.getFrameDuration(audioTrack.sampleRate, 90000)
    this._cachedAacConfig = {
      codec: audioTrack.codec,
      parsedCodec: audioTrack.parsedCodec,
      sampleRate: audioTrack.sampleRate,
      channelCount: audioTrack.channelCount,
      objectType: audioTrack.objectType,
      sampleRateIndex: audioTrack.sampleRateIndex,
      config: audioTrack.config.slice(),
      sampleDuration
    }
  }

  /**
   * Synthesizes silent AAC frames across an audio-less segment once the timeline established AAC.
   */
  private _fillEmptyAudioSegment(
    audioTrack: AudioTrack,
    videoTrack: VideoTrack,
    contiguous: boolean,
    prevAudioEnd: number | undefined
  ) {
    const cached = this._cachedAacConfig
    if (!cached) return
    const videoWindow = this._getVideoWindow(videoTrack)
    if (!videoWindow) return

    const silentFrame = AAC.getSilentFrame(
      cached.parsedCodec || cached.codec,
      cached.channelCount
    )
    if (!silentFrame) return

    const refSampleDuration =
      cached.sampleDuration || AAC.getFrameDuration(cached.sampleRate, 90000)
    if (refSampleDuration <= 0) return

    const rawStart =
      contiguous &&
      prevAudioEnd !== undefined &&
      Math.abs(prevAudioEnd - videoWindow.start) < MAX_SILENT_FRAME_DURATION
        ? prevAudioEnd
        : videoWindow.start
    const fillStart = Math.max(0, rawStart)
    const gap = videoWindow.end - fillStart
    const maxAllowedGap = videoWindow.validDuration + MAX_SILENT_FRAME_DURATION
    if (gap < refSampleDuration / 2 || gap > maxAllowedGap) return

    audioTrack.codecType = AudioCodecType.AAC
    audioTrack.codec = cached.codec
    audioTrack.parsedCodec = cached.parsedCodec
    audioTrack.sampleRate = cached.sampleRate
    audioTrack.timescale = cached.sampleRate
    audioTrack.formatTimescale = 90000
    audioTrack.channelCount = cached.channelCount
    audioTrack.objectType = cached.objectType
    audioTrack.sampleRateIndex = cached.sampleRateIndex
    audioTrack.config = cached.config.slice()
    audioTrack.sampleDuration = refSampleDuration

    const frameCount = Math.ceil(gap / refSampleDuration)
    audioTrack.samples.push(
      ...this._createSilentAudioSamples(
        fillStart,
        frameCount,
        refSampleDuration,
        silentFrame
      )
    )
    audioTrack.warnings.push({
      type: WarningType.AUDIO_FILLED,
      reason: 'empty_audio_segment',
      pts: videoWindow.end / 90,
      nextPts: fillStart / 90,
      count: frameCount,
      refSampleDuration
    })
    this._audioNextPts = fillStart + frameCount * refSampleDuration
  }

  /**
   * Prepends silent AAC frames when a >= 1s leading/inter-segment audio gap is observed on the next segment.
   */
  private _backfillAudioLeadingGap(
    audioTrack: AudioTrack,
    videoTrack: VideoTrack,
    contiguous: boolean,
    prevAudioEnd: number | undefined,
    prevVideoEnd: number | undefined
  ) {
    if (audioTrack.codecType !== AudioCodecType.AAC || !audioTrack.timescale) return
    const videoWindow = this._getVideoWindow(videoTrack)
    if (!videoWindow) return

    const firstAudioSample = audioTrack.samples[0]
    const firstAudioPts = firstAudioSample.pts
    // Skip continuous backfill if audio already broke or jumped outside this video window.
    if (contiguous && this._audioNextPts !== undefined) {
      if (
        this._audioTimestampBreak ||
        firstAudioPts < videoWindow.start - MAX_SILENT_FRAME_DURATION ||
        firstAudioPts > videoWindow.end + MAX_SILENT_FRAME_DURATION
      ) {
        return
      }
    }

    const targetStart =
      prevAudioEnd !== undefined &&
      prevAudioEnd < videoWindow.start + MAX_SILENT_FRAME_DURATION
        ? Math.min(prevAudioEnd, videoWindow.start)
        : videoWindow.start
    const prevAudioShortage =
      prevVideoEnd !== undefined && prevAudioEnd !== undefined
        ? Math.max(0, prevVideoEnd - prevAudioEnd)
        : 0
    const maxAllowedGap =
      videoWindow.validDuration + prevAudioShortage + MAX_SILENT_FRAME_DURATION

    const safeTargetStart = Math.max(0, targetStart)
    const gap = firstAudioPts - safeTargetStart
    if (gap < MAX_SILENT_FRAME_DURATION || gap > maxAllowedGap) return

    const silentFrame = AAC.getSilentFrame(
      audioTrack.parsedCodec || audioTrack.codec,
      audioTrack.channelCount
    )
    if (!silentFrame) return

    if (!audioTrack.sampleDuration) {
      audioTrack.sampleDuration = AAC.getFrameDuration(audioTrack.timescale, 90000)
    }
    const refSampleDuration = audioTrack.sampleDuration
    if (refSampleDuration <= 0) return

    const frameCount = Math.floor(gap / refSampleDuration)
    if (frameCount <= 0) return

    const fillStart = Math.max(0, firstAudioPts - frameCount * refSampleDuration)
    audioTrack.samples.unshift(
      ...this._createSilentAudioSamples(
        fillStart,
        frameCount,
        refSampleDuration,
        silentFrame
      )
    )
    audioTrack.warnings.push({
      type: WarningType.AUDIO_FILLED,
      reason: 'leading_audio_gap',
      pts: firstAudioPts / 90,
      originPts: firstAudioSample.originPts,
      nextPts: fillStart / 90,
      count: frameCount,
      refSampleDuration
    })
  }

  private _createSilentAudioSamples(
    startPts: number,
    frameCount: number,
    refSampleDuration: number,
    silentFrame: Uint8Array
  ): AudioSample[] {
    const baseAudioDts = this._audioBaseDts
    const samples: AudioSample[] = []
    for (let i = 0; i < frameCount; i++) {
      const silentPts = Math.floor(startPts + i * refSampleDuration)
      const silentSample = new AudioSample(silentPts, silentFrame, undefined, undefined)
      silentSample.originPts = Math.floor(baseAudioDts + silentPts)
      samples.push(silentSample)
    }
    return samples
  }

  private _anchorBaseDtsToStartTime(startTime: number) {
    this._baseDts -= startTime
    this._baseAudioDts -= startTime
    this._baseVideoDts -= startTime
  }

  private _calculateBaseDts(audioTrack: AudioTrack, videoTrack: VideoTrack) {
    const audioSamps = audioTrack.samples
    const videoSamps = videoTrack.samples

    if (!audioSamps.length && !videoSamps.length) {
      return false
    }

    let audioBasePts = Infinity
    let videoBaseDts = Infinity

    if (audioSamps.length) {
      audioTrack.baseDts = audioBasePts = audioSamps[0].pts
      this._baseAudioDts = audioBasePts
    }

    if (videoSamps.length) {
      videoTrack.baseDts = videoBaseDts = videoSamps[0].dts
      this._baseVideoDts = videoBaseDts
    }

    this._baseDts = Math.min(audioBasePts, videoBaseDts)

    const delta = videoBaseDts - audioBasePts
    let largeGap = false
    if (Number.isFinite(delta) && Math.abs(delta) > LARGE_AV_FIRST_FRAME_GAP) {
      videoTrack.warnings.push({
        type: WarningType.LARGE_AV_SHIFT,
        videoBaseDts,
        audioBasePts,
        baseDts: this._baseDts,
        delta
      })
    }
    if (Number.isFinite(delta) && Math.abs(delta) > this._largeGapThreshold) {
      largeGap = true
    }
    this._useSeparateTrackBaseDts = this._forceFixLargeGap && largeGap
    if (this._useSeparateTrackBaseDts && Number.isFinite(videoBaseDts)) {
      // Keep shared _baseDts on the video timeline so metadata/SEI stay aligned.
      this._baseDts = videoBaseDts
    }
    this._baseDtsInited = true
    return true
  }

  private _resetBaseDtsWhenStreamBreaked() {
    if (this._baseDtsInited && this._videoTimestampBreak && this._audioTimestampBreak) {
      /**
       * timestamp breaked
       *                     _audioNextDts
       *  ---------------------|
       * (_baseDts)          _videoNextDts
       * ----------------------|
       *                        <----------------
       *                                       nextVideo.dts
       * ----------------------------------------|
       *                                       nextAudio.dts
       * ---------------------------------------|
       */

      // calc baseDts base on new samples
      const calc = this._calculateBaseDts(this.audioTrack, this.videoTrack)

      if (!calc) return

      // consider the expect dts for next frame
      const nextBase = Math.min(
        this._audioNextPts as number,
        this._videoNextDts as number
      )
      if (this._useSeparateTrackBaseDts) {
        this._baseVideoDts -= this._videoNextDts as number
        this._baseAudioDts -= this._audioNextPts as number
        this._baseDts = this._baseVideoDts
      } else {
        this._baseDts -= nextBase
        this._baseAudioDts -= nextBase
        this._baseVideoDts -= nextBase
      }
      this._videoTimestampBreak = false
      this._audioTimestampBreak = false
    }
  }

  private _doFixAudioInternal(
    audioTrack: AudioTrack,
    samples: AudioSample[],
    timescale: number
  ) {
    if (!audioTrack.sampleDuration)
      audioTrack.sampleDuration = AAC.getFrameDuration(audioTrack.timescale, timescale)
    const refSampleDuration = audioTrack.sampleDuration

    if (this._audioNextPts === undefined) {
      const samp0 = samples[0]
      this._audioNextPts = samp0.pts
    }

    for (let i = 0; i < samples.length; i++) {
      const nextPts = this._audioNextPts
      const sample = samples[i]
      const delta = sample.pts - nextPts

      // fill frames
      // delta >= 3 * refSampleDurationInt
      // delta <= 500s
      if (
        !this._audioTimestampBreak &&
        delta >= AUDIO_GAP_OVERLAP_THRESHOLD_COUNT * refSampleDuration &&
        delta <= MAX_SILENT_FRAME_DURATION &&
        !isSafari
      ) {
        const silentFrame =
          AAC.getSilentFrame(
            audioTrack.parsedCodec || audioTrack.codec,
            audioTrack.channelCount
          ) || sample.data.subarray()
        const count = Math.floor(delta / refSampleDuration)

        if (
          Math.abs(sample.pts - this._lastAudioExceptionGapDot) >
          AUDIO_EXCETION_LOG_EMIT_DURATION
        ) {
          this._lastAudioExceptionGapDot = sample.pts
        }

        audioTrack.warnings.push({
          type: WarningType.AUDIO_FILLED,
          reason: 'frame_gap',
          pts: sample.pts / 90,
          originPts: sample.originPts,
          count,
          nextPts: nextPts / 90,
          refSampleDuration
        })

        const silentSamples = this._createSilentAudioSamples(
          nextPts,
          count,
          refSampleDuration,
          silentFrame
        )
        samples.splice(i, 0, ...silentSamples)
        this._audioNextPts += count * refSampleDuration
        i += count - 1
        // delta  <= -3 * refSampleDurationInt
        // delta  >= -500ms
      } else if (
        delta <= -AUDIO_GAP_OVERLAP_THRESHOLD_COUNT * refSampleDuration &&
        delta >= -1 * MAX_SILENT_FRAME_DURATION
      ) {
        // need discard frames
        if (
          Math.abs(sample.pts - this._lastAudioExceptionOverlapDot) >
          AUDIO_EXCETION_LOG_EMIT_DURATION
        ) {
          this._lastAudioExceptionOverlapDot = sample.pts
          audioTrack.warnings.push({
            type: WarningType.AUDIO_DROPPED,
            pts: sample.pts / 90,
            originPts: sample.originPts,
            nextPts: nextPts / 90,
            refSampleDuration
          })
        }
        samples.splice(i, 1)
        i--
      } else {
        if (Math.abs(delta) >= MAX_SILENT_FRAME_DURATION) {
          this._audioTimestampBreak = true

          if (
            Math.abs(sample.pts - this._lastAudioExceptionLargeGapDot) >
            AUDIO_EXCETION_LOG_EMIT_DURATION
          ) {
            this._lastAudioExceptionLargeGapDot = sample.pts
            audioTrack.warnings.push({
              type: WarningType.LARGE_AUDIO_GAP,
              time: sample.pts / 1000,
              pts: sample.pts / 90,
              originPts: sample.originPts,
              nextPts: nextPts / 90,
              sampleDuration: delta,
              refSampleDuration
            })
          }
        }

        sample.dts = sample.pts = nextPts
        this._audioNextPts += refSampleDuration
      }
    }
  }
}
