import { moovToSegments } from '../src/utils'

function createSyntheticMoov ({
  videoFrameCount = 100,
  videoFps = 25,
  videoGopSize = 50,
  audioFrameCount = 178,
  audioSampleRate = 44100,
  audioFrameSamples = 1024,
  includeVideo = true,
  includeStss = true,
  constantVideoSize = false
} = {}) {
  const trak: Array<Record<string, unknown>> = []
  let offset = 1000

  if (includeVideo) {
    const videoTimescale = videoFps * 100
    const videoDelta = 100
    const stssEntries: number[] = []
    const stszSizes: number[] = []
    const stcoEntries: number[] = []
    for (let i = 0; i < videoFrameCount; i++) {
      if (i % videoGopSize === 0) {
        stssEntries.push(i + 1)
      }
      stszSizes.push(200)
      stcoEntries.push(offset)
      offset += 200
    }
    trak.push({
      mdia: {
        hdlr: { handlerType: 'vide' },
        mdhd: { timescale: videoTimescale },
        minf: {
          stbl: {
            stts: { entries: [{ count: videoFrameCount, delta: videoDelta }] },
            stsc: { entries: [{ firstChunk: 1, samplesPerChunk: 1 }] },
            stsz: constantVideoSize
              ? { entrySizes: [], sampleSize: 200 }
              : { entrySizes: stszSizes, sampleSize: 0 },
            stco: { entries: stcoEntries },
            ...(includeStss && { stss: { entries: stssEntries } })
          }
        }
      }
    })
  }

  const audioSizes: number[] = []
  const audioOffsets: number[] = []
  for (let i = 0; i < audioFrameCount; i++) {
    audioSizes.push(50)
    audioOffsets.push(offset)
    offset += 50
  }
  trak.push({
    mdia: {
      hdlr: { handlerType: 'soun' },
      mdhd: { timescale: audioSampleRate },
      minf: {
        stbl: {
          stts: { entries: [{ count: audioFrameCount, delta: audioFrameSamples }] },
          stsc: { entries: [{ firstChunk: 1, samplesPerChunk: 1 }] },
          stsz: { entrySizes: audioSizes, sampleSize: 0 },
          stco: { entries: audioOffsets }
        }
      }
    }
  })

  return { trak }
}

describe('moovToSegments sync samples', () => {
  test.each([true, false])(
    'can regroup the same track after a memory-optimized pass (memoryOpt=%s)',
    (memoryOpt) => {
      const track = { videoFrameCount: 100, videoGopSize: 10 }
      const moov = createSyntheticMoov(track)
      const options = { segmentDuration: 2, fixEditListOffset: false, memoryOpt }
      const expected = moovToSegments(createSyntheticMoov(track), options)
      expect(expected!.videoSegments.length).toBeGreaterThan(1)

      moovToSegments(moov, { ...options, segmentDuration: 1, memoryOpt: true })
      expect(moovToSegments(moov, options)).toEqual(expected)
    }
  )
})

describe('moovToSegments audio grouping and tail merging', () => {
  test('keeps legacy tail audio split when enableSeekEndFix is disabled by default', () => {
    // Video: 4.000s (2 GOPs of 2s each); Audio: 178 * 1024 / 44100 ≈ 4.133s (+133ms tail)
    const moov = createSyntheticMoov({
      videoFrameCount: 100,
      videoFps: 25,
      videoGopSize: 50,
      audioFrameCount: 178
    })

    const result = moovToSegments(moov, {
      segmentDuration: 3,
      fixEditListOffset: false,
      memoryOpt: false
    })
    expect(result).toBeDefined()
    const { videoSegments, audioSegments } = result!

    expect(videoSegments).toHaveLength(2)
    expect(audioSegments).toHaveLength(3)
  })

  test.each([
    [false, 3],
    [true, 3],
    [false, 0]
  ])(
    'merges a short audio tail into the last video-aligned audio segment when enableSeekEndFix is enabled (memoryOpt=%s, segDur=%i)',
    (memoryOpt, segmentDuration) => {
      // Video: 4.000s (2 GOPs of 2s each); Audio: 178 * 1024 / 44100 ≈ 4.133s (+133ms tail)
      const moov = createSyntheticMoov({
        videoFrameCount: 100,
        videoFps: 25,
        videoGopSize: 50,
        audioFrameCount: 178
      })

      const result = moovToSegments(moov, {
        segmentDuration,
        fixEditListOffset: false,
        memoryOpt,
        enableSeekEndFix: true
      })
      expect(result).toBeDefined()
      const { videoSegments, audioSegments } = result!

      expect(videoSegments).toHaveLength(2)
      expect(audioSegments).toHaveLength(videoSegments.length)
      const lastAudio = audioSegments[audioSegments.length - 1]
      expect(lastAudio.frames[lastAudio.frames.length - 1].index).toBe(177)
      expect(lastAudio.endTime).toBeCloseTo((178 * 1024) / 44100, 6)
      // Segment duration should be per-segment (~2.1s), never cumulative (~4.1s)
      expect(lastAudio.duration).toBeCloseTo(lastAudio.endTime - lastAudio.startTime, 5)
    }
  )

  test('aligns audio segments to video GOP endTime without cumulative drift regardless of legacy audioGroupingStrategy', () => {
    // 10 GOPs of 2s each (20s video); audio matches 20s
    const moov = createSyntheticMoov({
      videoFrameCount: 500,
      videoFps: 25,
      videoGopSize: 50,
      audioFrameCount: 862
    })

    const resDefault = moovToSegments(moov, {
      segmentDuration: 1,
      fixEditListOffset: false,
      memoryOpt: false
    })!
    const resLegacy2 = moovToSegments(moov, {
      segmentDuration: 1,
      audioGroupingStrategy: 2,
      fixEditListOffset: false,
      memoryOpt: false
    })!
    expect(resDefault).toBeDefined()
    expect(resLegacy2).toBeDefined()

    expect(resDefault.audioSegments.map((s) => s.startTime)).toEqual(
      resLegacy2.audioSegments.map((s) => s.startTime)
    )
    resDefault.videoSegments.forEach((videoSeg, idx) => {
      expect(Math.abs(resDefault.audioSegments[idx].startTime - videoSeg.startTime)).toBeLessThan(0.05)
    })
  })

  test('does not merge multi-second audio tails (> 1s) even when enableSeekEndFix is enabled', () => {
    // Video: 4.000s (2 GOPs); Audio: 260 * 1024 / 44100 ≈ 6.037s (+2.037s excess > 1s cap)
    const moov = createSyntheticMoov({
      videoFrameCount: 100,
      videoFps: 25,
      videoGopSize: 50,
      audioFrameCount: 260
    })

    const result = moovToSegments(moov, {
      segmentDuration: 3,
      fixEditListOffset: false,
      memoryOpt: false,
      enableSeekEndFix: true
    })
    expect(result).toBeDefined()
    const { videoSegments, audioSegments } = result!

    expect(videoSegments).toHaveLength(2)
    expect(audioSegments.length).toBeGreaterThan(videoSegments.length)
    const lastAudio = audioSegments[audioSegments.length - 1]
    expect(lastAudio.frames[lastAudio.frames.length - 1].index).toBe(259)
  })

  test.each([
    [false, false],
    [false, true],
    [true, false],
    [true, true]
  ])(
    'treats every video frame as a key frame without stss box (memoryOpt=%s, constantVideoSize=%s)',
    (memoryOpt, constantVideoSize) => {
      const moov = createSyntheticMoov({
        videoFrameCount: 100,
        includeStss: false,
        constantVideoSize
      })

      const result = moovToSegments(moov, {
        segmentDuration: 2,
        fixEditListOffset: false,
        memoryOpt
      })
      expect(result).toBeDefined()
      const videoFrames = result!.videoSegments.flatMap(({ frames }) => frames)

      expect(videoFrames).toHaveLength(100)
      expect(videoFrames.every(({ keyframe }) => keyframe)).toBe(true)
      expect(videoFrames.every(({ size }) => size === 200)).toBe(true)
      expect(result!.videoSegments[result!.videoSegments.length - 1].endTime).toBeCloseTo(4)
    }
  )

  test('preserves audio-only segmentation when there is no video track', () => {
    // Audio-only: 300 * 1024 / 44100 ≈ 6.966s, segDuration = 2s -> multiple segments
    const moov = createSyntheticMoov({
      includeVideo: false,
      audioFrameCount: 300
    })

    const result = moovToSegments(moov, {
      segmentDuration: 2,
      fixEditListOffset: false,
      memoryOpt: false,
      enableSeekEndFix: true
    })
    expect(result).toBeDefined()
    const { videoSegments, audioSegments } = result!

    expect(videoSegments).toHaveLength(0)
    expect(audioSegments.length).toBeGreaterThan(1)
  })
})
