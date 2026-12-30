import type { MP4LoaderConfig } from './config'
import GopItem from './gopItem'

export type SegmentRange = [number, number] | [number, '']

export interface SegmentFrame {
  index: number
  dts: number
  pts: number
  duration: number
  size: number
  offset: number
  startTime?: number
  keyframe?: boolean
  gopId?: number
}

export interface MediaSegment {
  index: number
  startTime: number
  endTime: number
  duration: number
  range: SegmentRange
  frames: SegmentFrame[]
}

export interface TrackSegmentsResult {
  videoSegments: MediaSegment[]
  audioSegments: MediaSegment[]
}

export interface MP4Meta {
  kid: string | null
  videoCodec: string
  audioCodec: string
  width: number
  height: number
  videoTimescale: number
  audioChannelCount: number
  audioSampleRate: number
  duration: number
  audioTimescale: number
  moov: any
  isFragmentMP4?: boolean
}

interface CttsCursorInfo {
  offset?: number
  usedCttsIdx?: number
  beforeFrameNum?: number
}

interface TrafSegmentFrame extends SegmentFrame {
  startTime: number
}

const TFHDFlag = {
  BASE_DATA_OFFSET: 1,
  SAMPLE_DESC: 2,
  SAMPLE_DUR: 8,
  SAMPLE_SIZE: 16,
  SAMPLE_FLAG: 32,
  DUR_EMPTY: 65536,
  DEFAULT_BASE_IS_MOOF: 131072
}
const TRUNFlag = {
  DATA_OFFSET: 1,
  FIRST_FLAG: 4,
  DURATION: 256,
  SIZE: 512,
  FLAG: 1024,
  CTS_OFFSET: 2048
}
const SampleFlag = {
  DEGRADATION_PRIORITY_MASK: 65535,
  IS_NON_SYNC: 65536,
  PADDING_MASK: 917504,
  REDUNDANCY_MASK: 3145728,
  DEPENDED_MASK: 12582912,
  DEPENDS_MASK: 50331648,
  DEPENDS_NO: 33554432,
  DEPENDS_YES: 16777216
}

export function trafToSegments(
  traf: any,
  trex: any = {},
  moofOffset: number,
  segDuration: number,
  timescale: number
): MediaSegment[] {
  const { tfhd, trun, tfdt } = traf
  const { samples: trunSamples, flags: trunFlags } = trun
  const { flags: tfhdFlags } = tfhd

  // const defaultSampleDescriptionIndex = tfhdFlags & TFHDFlag.SAMPLE_DESC ? tfhd.sampleDescriptionIndex : (trex.defaultSampleDescriptionIndex || 1)
  const defaultSampleDuration =
    tfhdFlags & TFHDFlag.SAMPLE_DUR
      ? tfhd.defaultSampleDuration
      : trex.defaultSampleDuration || 0
  const defaultSampleSize =
    tfhdFlags & TFHDFlag.SAMPLE_SIZE
      ? tfhd.defaultSampleSize
      : trex.defaultSampleSize || 0
  const defaultSampleFlags =
    tfhdFlags & TFHDFlag.SAMPLE_FLAG
      ? tfhd.defaultSampleFlags
      : trex.defaultSampleFlags || 0
  const startOffset =
    tfhdFlags & TFHDFlag.BASE_DATA_OFFSET
      ? tfhd.baseDataOffset
      : tfhdFlags & TFHDFlag.DEFAULT_BASE_IS_MOOF
        ? moofOffset
        : 0

  const frames: TrafSegmentFrame[] = []
  const gops: TrafSegmentFrame[][] = []

  for (
    let lastDts = 0, startTime = 0, gopId = 0, totalOffset = startOffset, i = 0;
    i < trunSamples.length;
    i++
  ) {
    const size = trunFlags & TRUNFlag.SIZE ? trunSamples[i].size : defaultSampleSize
    const duration =
      trunFlags & TRUNFlag.DURATION ? trunSamples[i].duration : defaultSampleDuration
    const dts = lastDts > 0 ? lastDts : tfdt ? tfdt.baseMediaDecodeTime : 0
    const frameStartTime = startTime
    const pts = trunFlags & TRUNFlag.CTS_OFFSET ? dts + trunSamples[i].cts : dts
    lastDts = dts + duration
    startTime += duration

    let sampleFlags = defaultSampleFlags
    if (trunFlags & TRUNFlag.FLAG) {
      sampleFlags = trunSamples[i].flags
    } else if (0 === i && trunFlags & TRUNFlag.FIRST_FLAG) {
      sampleFlags = trun.firstSampleFlag
    }
    const keyframe = !(sampleFlags & (SampleFlag.IS_NON_SYNC | SampleFlag.DEPENDS_YES))
    if (keyframe) {
      gopId++
    }
    const frame: TrafSegmentFrame = {
      index: i,
      size,
      duration,
      dts,
      startTime: frameStartTime,
      pts,
      offset: totalOffset,
      keyframe,
      gopId
    }
    totalOffset += frame.size
    frames.push(frame)
    if (frame.keyframe) {
      gops.push([frame])
    } else if (gops.length) {
      gops[gops.length - 1].push(frame)
    }
  }

  const len = frames.length
  if (!len || !frames[0].keyframe) return []

  let time = 0
  let lastFrame: TrafSegmentFrame
  const segments: MediaSegment[] = []
  const scaledDuration = segDuration * timescale
  let segmentFrames: TrafSegmentFrame[] = []

  // 合并gop至segments，以segDuration作为参考
  for (let i = 0, len = gops.length; i < len; i++) {
    time += gops[i].reduce((wret, w) => wret + w.duration, 0)
    segmentFrames = segmentFrames.concat(gops[i])

    if (time >= scaledDuration || i === gops.length - 1) {
      lastFrame = segmentFrames[segmentFrames.length - 1]
      segments.push({
        index: segments.length,
        startTime:
          segments[segments.length - 1]?.endTime ||
          segmentFrames[0].startTime / timescale,
        endTime: (lastFrame.startTime + lastFrame.duration) / timescale,
        duration: time / timescale,
        range: [segmentFrames[0].offset, lastFrame.offset + lastFrame.size],
        frames: segmentFrames
      })
      time = 0
      segmentFrames = []
    }
  }

  return segments
}

export function sidxToSegments(moov: any, sidx?: any): TrackSegmentsResult | undefined {
  const tracks: any[] | undefined = moov.trak
  if (!tracks || !tracks.length) return
  const videoTrack = tracks.find((t) => t.mdia?.hdlr?.handlerType === 'vide')
  const audioTrack = tracks.find((t) => t.mdia?.hdlr?.handlerType === 'soun')
  if (!videoTrack && !audioTrack) return

  let audioSegments: MediaSegment[] = []
  let videoSegments: MediaSegment[] = []
  if (sidx) {
    const segments: MediaSegment[] = []
    let prevTime = 0
    let prevOffset = sidx.start + sidx.size
    sidx.references.forEach((ref: any, i: number) => {
      segments.push({
        index: i,
        startTime: prevTime,
        endTime: prevTime + ref.subsegment_duration / sidx.timescale,
        duration: ref.subsegment_duration / sidx.timescale,
        range: [prevOffset, prevOffset + ref.referenced_size - 1],
        frames: []
      })
      prevTime += ref.subsegment_duration / sidx.timescale
      prevOffset += ref.referenced_size
    })
    audioSegments = segments
    videoSegments = segments
  } else {
    // 如果sidx不存在，则代表后续的segments无法通过seek读取
    // 把整段fmp4当作一个segment，使用开区间range即可
    const getTrakSegments = (box: any): MediaSegment[] => {
      if (!box) return []
      return [
        {
          index: 0,
          startTime: 0,
          endTime: box.duration / box.timescale,
          duration: box.duration / box.timescale,
          range: [moov.start + moov.size, ''],
          frames: []
        }
      ]
    }
    videoSegments = getTrakSegments(
      moov.mvhd.duration ? moov.mvhd : videoTrack.mdia?.mdhd
    )
    audioSegments = getTrakSegments(
      moov.mvhd.duration ? moov.mvhd : audioTrack.mdia?.mdhd
    )
  }

  return {
    videoSegments,
    audioSegments
  }
}

function isEdtsApplicable(): boolean {
  let flag = true
  const userAgent = navigator.userAgent || ''
  const isFirefox = /Firefox\//i.test(userAgent)
  if (isFirefox) {
    return false
  }
  const isChrome = /Chrome/gi.test(userAgent) && !/Edge\//gi.test(userAgent)

  // M75+ 开始支持负的 dts
  // https://bugs.chromium.org/p/chromium/issues/detail?id=398141
  if (isChrome) {
    const result = userAgent.match(/Chrome\/(\d+)/i)
    const chromeVersion = result ? parseInt(result[1], 10) : 0
    flag = !!chromeVersion && chromeVersion >= 75
  }
  return flag
}

export function moovToSegments(
  moov: any,
  config: MP4LoaderConfig
): TrackSegmentsResult | undefined {
  const { segmentDuration } = config
  const tracks: any[] | undefined = moov.trak
  if (!tracks || !tracks.length) return
  const videoTrack = tracks.find((t) => t.mdia?.hdlr?.handlerType === 'vide')
  const audioTrack = tracks.find((t) => t.mdia?.hdlr?.handlerType === 'soun')
  if (!videoTrack && !audioTrack) return

  let videoSegments: MediaSegment[] = []
  let audioSegments: MediaSegment[] = []

  let segmentDurations: number[] | undefined
  if (videoTrack) {
    videoSegments = getSegments('video', videoTrack, segmentDuration as number, config)
    segmentDurations = videoSegments.map((x) => x.duration)
  }
  if (audioTrack) {
    audioSegments = getSegments(
      'audio',
      audioTrack,
      segmentDuration as number,
      config,
      segmentDurations,
      videoSegments
    )
  }
  return {
    videoSegments,
    audioSegments
  }
}

function getSegments(
  type: 'video' | 'audio',
  track: any,
  segDuration: number,
  config: MP4LoaderConfig,
  segmentDurations: number[] = [],
  videoSegments: MediaSegment[] = []
): MediaSegment[] {
  const { fixEditListOffset, fixEditListOffsetThreshold, memoryOpt, enableSeekEndFix } =
    config
  const stbl = track.mdia?.minf?.stbl
  if (!stbl) {
    return []
  }

  const timescale = track.mdia.mdhd?.timescale
  const { stts, stsc, stsz, stco, stss, ctts } = stbl
  if (!timescale || !stts || !stsc || !stsz || !stco) {
    return []
  }

  // chrome等浏览器内核为了修复B帧引入的CTS偏移时间，对于edts->elst box中的media_time进行了参考
  // 目前chrome仅读取media_time，不支持编辑列表的其他用途，因为它们不常见并且由更高级的协议提供更好的服务。
  // 如果不参考editList信息，一些视频会有音画不同步问题
  let editListOffset = 0
  const editList = track.edts?.elst?.entries
  if (
    fixEditListOffset &&
    isEdtsApplicable() &&
    Array.isArray(editList) &&
    editList.length > 0
  ) {
    const media_time = editList[0].media_time
    const maxAllowedTime = fixEditListOffsetThreshold
      ? fixEditListOffsetThreshold * timescale
      : 5 * timescale
    if (media_time > 0 && media_time < maxAllowedTime) {
      editListOffset = media_time
    }
  }

  const frames: SegmentFrame[] = []
  const gop: (SegmentFrame[] | GopItem)[] = []
  const gopDuration: number[] = []
  let gopMinPtsArr: number[] = [] // 记录每个gop中最小的pts，用于计算每个gop的startTime
  let gopMaxPtsFrameIdxArr: number[] = [] // 记录每个gop中最大的pts，用于计算每个gop的endTime
  const stscEntries = stsc.entries
  const stcoEntries = stco.entries
  const stszEntrySizes = stsz.entrySizes
  const stssEntries = stss?.entries
  const isVideo = type === 'video'
  // A video track without stss box only has key frames
  const isAllKeyframes = isVideo && !stssEntries
  const cttsEntries = ctts?.entries
  const cttsArr: number[] = []
  const keyframeMap: Record<number, boolean> = {}
  if (!memoryOpt) {
    if (cttsEntries) {
      cttsEntries.forEach(({ count, offset }: { count: number; offset: number }) => {
        for (let i = 0; i < count; i++) {
          cttsArr.push(offset)
        }
      })
    }
    if (stssEntries) {
      stssEntries.forEach((x: number) => {
        keyframeMap[x - 1] = true
      })
    }
  }

  let frame: SegmentFrame
  let duration: number
  // let startTime = 0
  let pos = 0
  let chunkIndex = 0
  let chunkRunIndex = 0
  let offsetInChunk = 0
  let lastSampleInChunk = stscEntries.length > 0 ? stscEntries[0].samplesPerChunk : 0
  let lastChunkInRun =
    stscEntries.length > 1 && stscEntries[1] ? stscEntries[1].firstChunk - 1 : Infinity
  let dts = 0
  let gopId = -1
  let editListApplied = false
  const beforeCttsInfo: CttsCursorInfo = {}

  if (cttsEntries?.length > 0 && editListOffset > 0) {
    // 参考chromium原生播放时，ffmpeg_demuxer处理edts后的逻辑：
    // FFmpeg将所有AVPacket dts值根据editListOffset进行偏移，以确保解码器有足够的解码时间(即保持cts不变，dts从负值开始)
    // FFmpeg对于音频的AVPacket dts/pts虽然也进行了偏移，但在chromium中最后给到decoder时又将其偏移修正回0
    // 因此，这里的逻辑是为了触发baseMediaDecodeTime变化，并且只修正视频，不处理音频
    dts -= editListOffset
    editListApplied = true
  }

  track.editListApplied = editListApplied
  let curSyncSampleNum: number | undefined
  if (memoryOpt) {
    curSyncSampleNum = stssEntries?.shift()
  }
  stts.entries.forEach(({ count, delta }: { count: number; delta: number }) => {
    duration = delta // in timescale
    for (let i = 0; i < count; i++) {
      let pts: number | undefined
      // 计算pts
      if (cttsEntries) {
        if (memoryOpt) {
          getCTTSOffset(cttsEntries, pos, beforeCttsInfo)
          pts = dts + (beforeCttsInfo?.offset || 0)
        } else {
          if (cttsArr && pos < cttsArr.length) {
            pts = dts + cttsArr[pos]
          }
        }
      }
      if (editListOffset === 0 && pos === 0) {
        pts = 0
      }
      // 补足音频的pts
      if (pts === undefined) {
        pts = dts
      }
      frame = {
        dts,
        pts,
        duration,
        size: stszEntrySizes[pos] || stsz.sampleSize,
        offset: stcoEntries[chunkIndex] + offsetInChunk,
        index: pos
      }
      if (isVideo) {
        if (isAllKeyframes) {
          frame.keyframe = true
        } else if (memoryOpt) {
          if (pos + 1 === curSyncSampleNum) {
            frame.keyframe = true
            // Because the stss table is arranged in strictly increasing order of sample number,
            // Therefore use array.shift to get the next sync sample number
            curSyncSampleNum = stssEntries.shift()
          }
        } else {
          frame.keyframe = keyframeMap[pos]
        }
        if (frame.keyframe) {
          gopId++
          if (!memoryOpt) {
            ;(gop as SegmentFrame[][]).push([frame])
            gopDuration.push(frame.duration)
          } else {
            const gopItem = new GopItem()
            gopItem.appendFrame(frame)
            ;(gop as GopItem[]).push(gopItem)
          }
        } else {
          if (!memoryOpt) {
            ;(gop as SegmentFrame[][])[gop.length - 1].push(frame)
            gopDuration[gop.length - 1] += frame.duration
          } else {
            ;(gop as GopItem[])[gop.length - 1].appendFrame(frame)
          }
        }
        frame.gopId = gopId
        if (memoryOpt) {
          ;(gop as GopItem[])[gop.length - 1].calMinMaxPts(frame)
        }
      }
      if (!memoryOpt) {
        // 更新当前gop中最小的pts
        if (frame.keyframe) {
          gopMinPtsArr[gopMinPtsArr.length] = frame.pts
          // gopMinPtsArr.push(frame.pts)
        } else {
          if (frame.pts < gopMinPtsArr[gop.length - 1]) {
            gopMinPtsArr[gop.length - 1] = frame.pts
          }
        }
        // 更新当前gop中最大的pts
        if (frame.keyframe) {
          gopMaxPtsFrameIdxArr[gopMaxPtsFrameIdxArr.length] = frame.index
          // gopMaxPtsFrameIdxArr.push(frame.index)
        } else if (gop.length > 0 && gopMaxPtsFrameIdxArr[gop.length - 1] !== undefined) {
          const curMaxPts = frames[gopMaxPtsFrameIdxArr[gop.length - 1]]?.pts
          if (curMaxPts !== undefined && frame.pts > curMaxPts) {
            gopMaxPtsFrameIdxArr[gop.length - 1] = frame.index
          }
        }
      }
      frames[frames.length] = frame
      dts += delta
      pos++

      if (pos < lastSampleInChunk) {
        offsetInChunk += frame.size
      } else {
        chunkIndex++
        offsetInChunk = 0
        if (chunkIndex >= lastChunkInRun) {
          chunkRunIndex++
          lastChunkInRun = stscEntries[chunkRunIndex + 1]
            ? stscEntries[chunkRunIndex + 1].firstChunk - 1
            : Infinity
        }
        lastSampleInChunk += stscEntries[chunkRunIndex].samplesPerChunk
      }
    }
  })

  const l = frames.length
  if (!l || (isVideo && !frames[0].keyframe)) {
    return []
  }

  const segments: MediaSegment[] = []
  let segFrames: SegmentFrame[] = []
  let time = 0
  let segMinPts = 0
  let segMaxPts = 0
  let segLastFrames: SegmentFrame
  let segMaxPtsFrame: SegmentFrame
  const pushSegment = (duration: number, startGopIdx: number, endGopIdx: number) => {
    segLastFrames = segFrames[segFrames.length - 1]
    if (memoryOpt) {
      const gopList = gop as GopItem[]
      segMinPts = gopList?.length > 0 ? gopList[startGopIdx].minPts : segFrames[0].pts
      segMaxPts =
        gopList?.length > 0
          ? gopList[endGopIdx].maxPts
          : segLastFrames.pts + segLastFrames.duration
    } else {
      segMinPts = gopMinPtsArr[startGopIdx]
      segMaxPtsFrame = frames[gopMaxPtsFrameIdxArr[endGopIdx]]
      segMaxPts = segMaxPtsFrame.pts + segMaxPtsFrame.duration
    }
    // 因为强制把视频第一帧的pts改为0 ，所以第一个gop的时长可能和endTime - startTime对应不上
    // 需要修正下,不然音频根据视频gop时长截取的第一个关键帧起始的误差较大
    if (segments.length === 0) {
      const diff = segMaxPts - segMinPts
      duration = diff / timescale
    }
    segments.push({
      index: segments.length,
      startTime: segMinPts / timescale, // (segments[segments.length - 1]?.endTime || segFrames[0].startTime / timescale),
      endTime: segMaxPts / timescale,
      duration: duration,
      range: [segFrames[0].offset, segLastFrames.offset + segLastFrames.size - 1],
      frames: segFrames
    })

    segFrames = []
  }

  let segGopStartIdx = 0
  if (isVideo) {
    const duration = segDuration * timescale
    for (let i = 0, l = gop.length; i < l; i++) {
      if (memoryOpt) {
        const gopItem = gop[i] as GopItem
        time += gopItem.dur
        segFrames.push(...gopItem.frames)
      } else {
        const gopFrames = gop[i] as SegmentFrame[]
        time += gopDuration[i]
        segFrames.push(...gopFrames)
      }
      if (i + 1 < l) {
        if (i === 0 || time > duration) {
          pushSegment(time / timescale, segGopStartIdx, i)
          time = 0
          segGopStartIdx = i + 1
        }
      } else {
        pushSegment(time / timescale, segGopStartIdx, i)
        time = 0
        segGopStartIdx = i + 1
      }
    }
  } else {
    if (!memoryOpt) {
      gopMinPtsArr = []
      gopMaxPtsFrameIdxArr = []
    }
    let duration = segmentDurations[0] || segDuration
    // 当存在视频轨且正在构建最后一个与视频对齐的音频分片时，若剩余音频总时长不超过阈值（上限 1s），
    // 直接并入当前末段，避免因常规编码尾差（通常几十至几百毫秒）拆出孤立的无视频音频尾段；
    // 超过阈值（如数秒纯音频尾巴）仍保持独立分段，避免拉大单段跨度或导致上层 timeRange 失真。
    const lastAudioFrame = frames[l - 1]
    const audioEndTime = (lastAudioFrame.pts + lastAudioFrame.duration) / timescale
    const maxAudioTailMergeDuration = segDuration > 0 ? Math.min(segDuration, 1) : 1
    const shouldMergeAudioTail = (curFrame: SegmentFrame) => {
      if (
        !enableSeekEndFix ||
        !videoSegments?.length ||
        segments.length !== videoSegments.length - 1
      ) {
        return false
      }
      const remainingDuration =
        audioEndTime - (curFrame.pts + curFrame.duration) / timescale
      return remainingDuration <= maxAudioTailMergeDuration
    }

    for (let i = 0, nextEndTime = 0; i < l; i++) {
      const curFrame = frames[i]
      const nextFrame = frames[i + 1]
      const isFinalFrame = i === l - 1
      segFrames.push(curFrame)
      time += curFrame.duration
      const curEndTime = nextEndTime || time / timescale
      // 这里使用下一帧的目的是将每个分组的起始音频帧应该覆盖或包含GOP的开始时间，
      // MSE在remove buffer时会将gop结束时间点的那个音频帧删掉，这个策略就是为了
      // 防止之后再添加新的Coded Frame Group时由于缺少了一帧音频容易产生Buffer gap
      nextEndTime = (nextFrame ? time + nextFrame.duration : 0) / timescale
      if (
        isFinalFrame ||
        (!shouldMergeAudioTail(curFrame) &&
          (videoSegments[segments.length]
            ? nextEndTime >
              videoSegments[segments.length].endTime /* 有视频帧，使用GOP时间戳进行分割 */
            : nextEndTime - segFrames[0].pts / timescale >=
              duration)) /* 无视频帧（包含音频帧大于视频时长的剩余音频帧分组的场景），使用配置的切片时间或最后一个GOP时长进行分割 */
      ) {
        if (!memoryOpt) {
          gopMinPtsArr.push(segFrames[0].pts)
          gopMaxPtsFrameIdxArr.push(segFrames[segFrames.length - 1].index)
        }
        pushSegment(
          curEndTime - segFrames[0].pts / timescale,
          segments.length,
          segments.length
        )
        duration = segmentDurations[segments.length] || segDuration
      }
    }
  }
  return segments
}

export function getAudioSampleRate(audioSampleEntry: any): number {
  let sampleRate = 0
  if (audioSampleEntry.type === 'mp4a') {
    if (audioSampleEntry.sampleRate > 0) {
      sampleRate = audioSampleEntry.sampleRate
    } else {
      sampleRate = audioSampleEntry.esds.sampleRate
    }
  } else {
    sampleRate = audioSampleEntry.sampleRate
  }
  return sampleRate || 0
}

function getCTTSOffset(
  cttsEntries: any[] | undefined,
  frameIndex: number,
  beforeCttsInfo: CttsCursorInfo
): void {
  // const ret = {}
  beforeCttsInfo.offset = 0
  const beforeFrameNum = beforeCttsInfo?.beforeFrameNum || 0
  let currentCttsIdx = beforeCttsInfo?.usedCttsIdx || 0
  if (!cttsEntries || cttsEntries?.length <= 0 || currentCttsIdx >= cttsEntries.length) {
    beforeCttsInfo.offset = 0
    beforeCttsInfo.usedCttsIdx = currentCttsIdx
    // curUsedCttsIdx前的count的累计值
    beforeCttsInfo.beforeFrameNum = beforeFrameNum
  } else {
    const curerentCTTS = cttsEntries[currentCttsIdx]
    const count = curerentCTTS?.count || 1
    if (frameIndex < beforeFrameNum + count) {
      beforeCttsInfo.offset = curerentCTTS?.offset || 0
    } else {
      currentCttsIdx++
      const newCTTS = cttsEntries[currentCttsIdx]
      if (!newCTTS) {
        beforeCttsInfo.offset = 0
        beforeCttsInfo.beforeFrameNum = beforeFrameNum + 1
      } else {
        beforeCttsInfo.offset = newCTTS.offset || 0
        beforeCttsInfo.beforeFrameNum = beforeFrameNum + curerentCTTS.count
      }
      beforeCttsInfo.usedCttsIdx = currentCttsIdx
    }
  }
}

export function moovToMeta(moov: any, isFragmentMP4?: boolean): MP4Meta | undefined {
  let videoCodec = ''
  let audioCodec = ''
  let width = 0
  let height = 0
  let audioChannelCount = 0
  let audioSampleRate = 0
  let duration = 0
  let videoTimescale = 0
  let audioTimescale = 0
  if (moov.mvhd) {
    duration = moov.mvhd.duration / moov.mvhd.timescale
  }

  const tracks: any[] | undefined = moov.trak

  if (tracks) {
    const videoTrack = tracks.find((t) => t.mdia?.hdlr?.handlerType === 'vide')
    const audioTrack = tracks.find((t) => t.mdia?.hdlr?.handlerType === 'soun')
    let e1: any = null
    let defaultKID: any
    if (videoTrack) {
      e1 = videoTrack.mdia?.minf?.stbl?.stsd.entries[0]
      if (e1) {
        width = e1.width
        height = e1.height
        videoTimescale = videoTrack.mdia?.mdhd?.timescale
        videoCodec = (e1.avcC || e1.hvcC || e1.av1C || e1.vvcC)?.codec
        if (e1.type === 'encv') {
          defaultKID = e1.sinf?.schi?.tenc.default_KID
        }
      }
    }
    if (audioTrack) {
      e1 = audioTrack.mdia?.minf?.stbl?.stsd.entries[0]
      if (e1) {
        audioChannelCount = e1.channelCount
        audioSampleRate = getAudioSampleRate(e1)
        audioCodec = e1.esds?.codec
        audioTimescale = audioTrack.mdia?.mdhd?.timescale
        if (e1.type === 'enca') {
          defaultKID = defaultKID || e1.sinf?.schi?.tenc.default_KID
        }
      }
    }
    return {
      kid: defaultKID ? defaultKID.join('') : null,
      videoCodec,
      audioCodec,
      width,
      height,
      videoTimescale,
      audioChannelCount,
      audioSampleRate,
      duration,
      audioTimescale,
      moov,
      isFragmentMP4
    }
  }
}

export function isNumber(n: unknown): n is number {
  return typeof n === 'number' && !Number.isNaN(n)
}

export function isSegmentsOk(
  segments: Partial<TrackSegmentsResult> | null | undefined
): boolean {
  if (!segments) {
    return false
  }
  const { audioSegments, videoSegments } = segments
  const v = !videoSegments || videoSegments.length === 0
  const a = !audioSegments || audioSegments.length === 0
  if (v && a) {
    return false
  }
  return true
}
