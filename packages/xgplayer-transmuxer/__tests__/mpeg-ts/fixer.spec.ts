import { AudioTrack, MetadataTrack, VideoTrack, VideoSample, AudioSample, WarningType } from '../../src'
import { TsFixer } from '../../src/mpeg-ts/fixer'

describe('TsFixer', () => {
  const videoTrack = new VideoTrack()
  const audioTrack = new AudioTrack()
  const metadataTrack = new MetadataTrack()

  const FakeData = new Uint8Array([])

  let fixer: TsFixer

  beforeEach(() => {
    videoTrack.reset()
    audioTrack.reset()
    metadataTrack.reset()
    videoTrack.timescale = metadataTrack.timescale = 1000
    videoTrack.fpsNum = 2000
    videoTrack.fpsDen = 2
    audioTrack.timescale = audioTrack.sampleRate = 48000
    audioTrack.channelCount = 2
    audioTrack.codec = 'mp4a.40.2'
    fixer = new TsFixer(videoTrack, audioTrack, metadataTrack)
  })

  test('large av delta of first frame detect', () => {
    videoTrack.samples.push(new VideoSample(5108000, 5108000))
    videoTrack.samples.push(new VideoSample(5108050, 5108050))
    videoTrack.samples.push(new VideoSample(5108083, 5108083))
    audioTrack.samples.push(new AudioSample(5108910, FakeData))
    audioTrack.samples.push(new AudioSample(5108932, FakeData))
    audioTrack.samples.push(new AudioSample(5108953, FakeData))

    fixer.fix()

    expect(videoTrack.samples[0].dts).toBe(0)
    expect(audioTrack.samples[0].pts).toBe(910)
    expect(audioTrack.samples[0].duration).toBe(1024)
  })

  test('video sample dts gap > 1000ms', () => {
    videoTrack.samples.push(new VideoSample(5108000, 5108000))
    videoTrack.samples.push(new VideoSample(5108040, 5108040))
    videoTrack.samples.push(new VideoSample(5109080, 5109080))
    videoTrack.samples.push(new VideoSample(5109120, 5109120))
    videoTrack.samples.push(new VideoSample(5109160, 5109160))
    audioTrack.samples.push(new AudioSample(5108010, FakeData))
    audioTrack.samples.push(new AudioSample(5108032, FakeData))
    audioTrack.samples.push(new AudioSample(5108053, FakeData))
    audioTrack.samples.push(new AudioSample(5108074, FakeData))
    audioTrack.samples.push(new AudioSample(5108096, FakeData))

    fixer.fix()

    expect(videoTrack.samples[0].dts).toBe(0)
    expect(videoTrack.samples[1].dts).toBe(40)
    expect(videoTrack.samples[2].dts).toBe(1080)
    expect(videoTrack.samples[3].dts).toBe(1120)
    expect(audioTrack.samples[0].pts).toBe(10)
  })

  test("audio sample dts gap >= 1000ms", () => {
    videoTrack.samples.push(new VideoSample(5108000, 5108000))
    videoTrack.samples.push(new VideoSample(5108040, 5108040))
    videoTrack.samples.push(new VideoSample(5108080, 5108080))
    videoTrack.samples.push(new VideoSample(5108120, 5108120))
    videoTrack.samples.push(new VideoSample(5108160, 5108160))
    audioTrack.samples.push(new AudioSample(5108010, FakeData))
    audioTrack.samples.push(new AudioSample(5108031, FakeData))
    audioTrack.samples.push(new AudioSample(5109053, FakeData))
    audioTrack.samples.push(new AudioSample(5109074, FakeData))
    audioTrack.samples.push(new AudioSample(5109117, FakeData))

    fixer.fix()

    expect(audioTrack.sampleDuration).toBe(1920)
    expect(audioTrack.samples[0].pts).toBe(10)
    expect(audioTrack.samples[1].pts).toBe(10 + audioTrack.sampleDuration)
    expect(audioTrack.samples[2].pts).toBe(10 + audioTrack.sampleDuration * 2)
    expect(audioTrack.samples[3].pts).toBe(10 + audioTrack.sampleDuration * 3)
  })

  test('drop audio frame when overlap', () => {
    videoTrack.samples.push(new VideoSample(0, 0))
    videoTrack.samples.push(new VideoSample(10, 10))
    videoTrack.samples.push(new VideoSample(20, 20))
    audioTrack.samples.push(new AudioSample(0, FakeData))
    audioTrack.samples.push(new AudioSample(10, FakeData))
    audioTrack.samples.push(new AudioSample(-2000, FakeData))

    fixer.fix()

    expect(audioTrack.samples.length).toBe(2)
  })

  test('fill audio frame when have gap', () => {
    videoTrack.samples.push(new VideoSample(0, 0))
    videoTrack.samples.push(new VideoSample(10, 10))
    videoTrack.samples.push(new VideoSample(20, 20))
    audioTrack.samples.push(new AudioSample(0, FakeData))
    audioTrack.samples.push(new AudioSample(10, FakeData))
    audioTrack.samples.push(new AudioSample(1920 * 5, FakeData))

    fixer.fix()

    expect(audioTrack.samples.length).toBe(6)
    expect(audioTrack.warnings.filter(x => x.type === WarningType.AUDIO_FILLED)[0].count).toBe(3)
  })

  test('preserves non-contiguous seek timestamps within the same continuity counter', () => {
    videoTrack.timescale = 90000
    videoTrack.fpsNum = 25
    videoTrack.fpsDen = 1
    audioTrack.timescale = audioTrack.sampleRate = 24000
    fixer = new TsFixer(videoTrack, audioTrack, metadataTrack, {
      forceFixLargeGap: true,
      largeGapThreshold: 5
    })

    // Initial segment at t=0s
    videoTrack.samples = [
      new VideoSample(900000, 900000),
      new VideoSample(903600, 903600)
    ]
    audioTrack.samples = [
      new AudioSample(900000, FakeData),
      new AudioSample(903840, FakeData)
    ]
    fixer.fix(0, true, false)
    expect(videoTrack.samples[0].dts).toBe(0)
    expect(audioTrack.samples[0].pts).toBe(0)

    // Same-cc non-contiguous seek to t=30s (discontinuity=false, contiguous=false)
    const offset30s = 30 * 90000
    videoTrack.samples = [
      new VideoSample(900000 + offset30s, 900000 + offset30s),
      new VideoSample(903600 + offset30s, 903600 + offset30s)
    ]
    audioTrack.samples = [
      new AudioSample(900000 + offset30s, FakeData),
      new AudioSample(903840 + offset30s, FakeData)
    ]
    fixer.fix(30, false, false)

    expect(videoTrack.samples[0].dts).toBe(offset30s)
    expect(audioTrack.samples[0].pts).toBe(offset30s)
  })

  test('honors forceFixLargeGap across discontinuities and resets continuity state', () => {
    videoTrack.timescale = 90000
    videoTrack.fpsNum = 25
    videoTrack.fpsDen = 1
    audioTrack.timescale = audioTrack.sampleRate = 24000
    audioTrack.parsedCodec = 'mp4a.40.2'
    fixer = new TsFixer(videoTrack, audioTrack, metadataTrack, {
      forceFixLargeGap: true,
      largeGapThreshold: 5
    })

    // Segment 0: video-only (must not disable forceFixLargeGap for later discontinuities)
    videoTrack.samples = [
      new VideoSample(100 * 90000, 100 * 90000),
      new VideoSample(100 * 90000 + 3600, 100 * 90000 + 3600)
    ]
    audioTrack.samples = []
    fixer.fix(0, true, false)

    // Segment 1 (discontinuity): audio PTS far ahead + sparse audio (2 frames vs 3s video)
    videoTrack.samples = Array.from({ length: 75 }, (_, i) =>
      new VideoSample(140 * 90000 + i * 3600, 140 * 90000 + i * 3600)
    )
    audioTrack.samples = [
      new AudioSample(50000 * 90000, FakeData),
      new AudioSample(50000 * 90000 + 3840, FakeData)
    ]
    fixer.fix(40, true, false)

    expect(videoTrack.samples[0].dts).toBe(40 * 90000)
    expect(audioTrack.samples[0].pts).toBe(40 * 90000)
    // Segment 1 itself is not speculatively tail-padded; Segment 2 backfills the exact gap.
    expect(audioTrack.samples).toHaveLength(2)
    const seg1AudioEnd = audioTrack.samples[1].pts + audioTrack.sampleDuration

    // Segment 2 (discontinuity, contiguous): normal synced A/V at t=43s backfills [seg1AudioEnd, 43s]
    videoTrack.samples = [
      new VideoSample(143 * 90000, 143 * 90000),
      new VideoSample(143 * 90000 + 3600, 143 * 90000 + 3600)
    ]
    audioTrack.samples = [
      new AudioSample(143 * 90000 + 1800, FakeData),
      new AudioSample(143 * 90000 + 5640, FakeData)
    ]
    audioTrack.warnings = []
    fixer.fix(43, true, true)

    expect(videoTrack.samples[0].dts).toBe(43 * 90000)
    // Backfilled silent frames start right near seg1AudioEnd and real audio stays at 43s + 1800
    expect(Math.abs(audioTrack.samples[0].pts - seg1AudioEnd)).toBeLessThan(
      audioTrack.sampleDuration
    )
    expect(audioTrack.samples[audioTrack.samples.length - 2].pts).toBe(43 * 90000 + 1800)
    expect(audioTrack.warnings.map(w => w.type)).toEqual([WarningType.AUDIO_FILLED])
  })

  test('does not force per-track baseDts when forceFixLargeGap is false', () => {
    videoTrack.timescale = 90000
    audioTrack.timescale = audioTrack.sampleRate = 24000
    fixer = new TsFixer(videoTrack, audioTrack, metadataTrack, {
      forceFixLargeGap: false,
      largeGapThreshold: 5
    })

    videoTrack.samples = [
      new VideoSample(100 * 90000, 100 * 90000),
      new VideoSample(100 * 90000 + 3600, 100 * 90000 + 3600)
    ]
    audioTrack.samples = [
      new AudioSample(120 * 90000, FakeData),
      new AudioSample(120 * 90000 + 3840, FakeData)
    ]
    fixer.fix(40, true, false)

    expect(videoTrack.samples[0].dts).toBe(40 * 90000)
    expect(audioTrack.samples[0].pts).toBe(60 * 90000)
  })

  test('does not falsely pad normal A/V interleaving skew >1s across continuous segments', () => {
    videoTrack.timescale = 90000
    videoTrack.fpsNum = 25
    videoTrack.fpsDen = 1
    audioTrack.timescale = audioTrack.sampleRate = 24000
    audioTrack.parsedCodec = 'mp4a.40.2'
    fixer = new TsFixer(videoTrack, audioTrack, metadataTrack)

    // Segment 0: video [0s, 4s], audio delayed by 1.5s at tail -> [0s, 2.5s]
    videoTrack.samples = Array.from({ length: 100 }, (_, i) =>
      new VideoSample(i * 3600, i * 3600)
    )
    audioTrack.samples = Array.from({ length: 58 }, (_, i) =>
      new AudioSample(i * 3840, FakeData)
    )
    fixer.fix(0, true, false)
    expect(audioTrack.samples).toHaveLength(58)

    // Segment 1: video [4s, 8s], audio continues seamlessly from 2.5s -> zero silent padding!
    const seg0AudioEnd = 58 * 3840
    videoTrack.samples = Array.from({ length: 100 }, (_, i) =>
      new VideoSample(4 * 90000 + i * 3600, 4 * 90000 + i * 3600)
    )
    audioTrack.samples = Array.from({ length: 100 }, (_, i) =>
      new AudioSample(seg0AudioEnd + i * 3840, FakeData)
    )
    audioTrack.warnings = []
    fixer.fix(4, false, true)

    expect(audioTrack.samples).toHaveLength(100)
    expect(audioTrack.samples[0].pts).toBe(seg0AudioEnd)
    expect(audioTrack.warnings).toEqual([])
  })

  test('backfills real inter-segment audio shortage on continuous segments including long segments (>30s)', () => {
    videoTrack.timescale = 90000
    videoTrack.fpsNum = 25
    videoTrack.fpsDen = 1
    audioTrack.timescale = audioTrack.sampleRate = 24000
    audioTrack.parsedCodec = 'mp4a.40.2'
    audioTrack.config = [0x13, 0x10]
    fixer = new TsFixer(videoTrack, audioTrack, metadataTrack)

    // Segment 0: 45s long segment with only 2 audio frames at start
    videoTrack.samples = Array.from({ length: 25 * 45 }, (_, i) =>
      new VideoSample(i * 3600, i * 3600)
    )
    audioTrack.samples = [
      new AudioSample(0, FakeData),
      new AudioSample(3840, FakeData)
    ]
    fixer.fix(0, true, false)

    // Segment 1 (discontinuity=false): audio resumes at 45s aligned with video -> backfills [~0.085s, 45s]
    videoTrack.samples = Array.from({ length: 100 }, (_, i) =>
      new VideoSample(45 * 90000 + i * 3600, 45 * 90000 + i * 3600)
    )
    audioTrack.samples = Array.from({ length: 94 }, (_, i) =>
      new AudioSample(45 * 90000 + i * 3840, FakeData)
    )
    fixer.fix(45, false, true)

    expect(audioTrack.samples[0].pts).toBe(2 * 3840)
    expect(
      Math.abs(audioTrack.samples[audioTrack.samples.length - 94].pts - 45 * 90000)
    ).toBeLessThan(3840)
  })

  test('backfills head-missing audio on initial/seek segments without padding corrupt video jumps', () => {
    videoTrack.timescale = 90000
    videoTrack.fpsNum = 25
    videoTrack.fpsDen = 1
    audioTrack.timescale = audioTrack.sampleRate = 24000
    audioTrack.parsedCodec = 'mp4a.40.2'
    fixer = new TsFixer(videoTrack, audioTrack, metadataTrack)

    // Head missing: video [0s, 4s], audio starts late at 3s..4s
    videoTrack.samples = Array.from({ length: 100 }, (_, i) =>
      new VideoSample(i * 3600, i * 3600)
    )
    audioTrack.samples = Array.from({ length: 24 }, (_, i) =>
      new AudioSample(3 * 90000 + i * 3840, FakeData)
    )
    fixer.fix(0, true, false)

    expect(audioTrack.samples[0].pts).toBeLessThan(3840)
    expect(audioTrack.baseMediaDecodeTime / audioTrack.timescale).toBeLessThan(0.05)

    // Corrupt 2-frame 40s video DTS jump with 2-frame audio must not synthesize unbounded silence
    fixer = new TsFixer(videoTrack, audioTrack, metadataTrack)
    videoTrack.samples = [
      new VideoSample(0, 0),
      new VideoSample(40 * 90000, 40 * 90000)
    ]
    audioTrack.samples = [
      new AudioSample(0, FakeData),
      new AudioSample(3840, FakeData)
    ]
    fixer.fix(0, true, false)
    expect(audioTrack.samples).toHaveLength(2)
  })

  test('synthesizes silent AAC across multi-segment outages when initial segment established AAC', () => {
    videoTrack.timescale = 90000
    videoTrack.fpsNum = 25
    videoTrack.fpsDen = 1
    audioTrack.timescale = audioTrack.sampleRate = 24000
    audioTrack.parsedCodec = 'mp4a.40.2'
    audioTrack.config = [0x13, 0x10]
    fixer = new TsFixer(videoTrack, audioTrack, metadataTrack)

    // Initial dual-track segment establishes AAC track (matching 2-SB MSE lifecycle)
    videoTrack.samples = Array.from({ length: 100 }, (_, i) =>
      new VideoSample(4 * 90000 + i * 3600, 4 * 90000 + i * 3600)
    )
    audioTrack.samples = Array.from({ length: 94 }, (_, i) =>
      new AudioSample(4 * 90000 + i * 3840, FakeData)
    )
    fixer.fix(4, true, false)
    expect(audioTrack.samples.length).toBe(94)

    // Subsequent discontinuity (audioTrack.reset() wiped metadata) + 10 empty-audio segments (40s outage)
    audioTrack.reset()
    let prevAudioEnd = 0
    for (let seg = 0; seg < 10; seg++) {
      const segStartSec = 8 + seg * 4
      videoTrack.samples = Array.from({ length: 100 }, (_, i) =>
        new VideoSample(segStartSec * 90000 + i * 3600, segStartSec * 90000 + i * 3600)
      )
      audioTrack.samples = []
      fixer.fix(segStartSec, seg === 0, seg > 0)

      expect(audioTrack.exist()).toBe(true)
      expect(audioTrack.samples.length).toBeGreaterThan(90)
      const segAudioStart = audioTrack.samples[0].pts
      const segAudioEnd =
        audioTrack.samples[audioTrack.samples.length - 1].pts + audioTrack.sampleDuration
      if (seg > 0) {
        expect(Math.abs(segAudioStart - prevAudioEnd)).toBeLessThan(2)
      }
      prevAudioEnd = segAudioEnd
    }

    // Real audio resumes seamlessly at t=48s
    videoTrack.samples = Array.from({ length: 100 }, (_, i) =>
      new VideoSample(48 * 90000 + i * 3600, 48 * 90000 + i * 3600)
    )
    audioTrack.samples = Array.from({ length: 94 }, (_, i) =>
      new AudioSample(48 * 90000 + i * 3840, FakeData)
    )
    fixer.fix(48, false, true)
    expect(Math.abs(audioTrack.samples[0].pts - prevAudioEnd)).toBeLessThan(2)
  })

  test('does not synthesize audio on a video-only timeline after preloading a later dual-track segment', () => {
    videoTrack.timescale = 90000
    videoTrack.fpsNum = 25
    videoTrack.fpsDen = 1
    audioTrack.timescale = audioTrack.sampleRate = 24000
    audioTrack.parsedCodec = 'mp4a.40.2'
    audioTrack.config = [0x13, 0x10]
    fixer = new TsFixer(videoTrack, audioTrack, metadataTrack)

    // Initial segment is video-only -> MSE only creates 1 SourceBuffer (video)
    videoTrack.samples = Array.from({ length: 100 }, (_, i) =>
      new VideoSample(i * 3600, i * 3600)
    )
    audioTrack.samples = []
    fixer.fix(0, true, false)
    expect(audioTrack.samples).toHaveLength(0)

    // Preload sees a later dual-track segment
    videoTrack.samples = Array.from({ length: 100 }, (_, i) =>
      new VideoSample(40 * 90000 + i * 3600, 40 * 90000 + i * 3600)
    )
    audioTrack.samples = Array.from({ length: 94 }, (_, i) =>
      new AudioSample(40 * 90000 + i * 3840, FakeData)
    )
    fixer.fix(40, false, true)

    // Seeking back to video-only segment 0 before switching MSE must NOT invent audio
    audioTrack.reset()
    videoTrack.samples = Array.from({ length: 100 }, (_, i) =>
      new VideoSample(i * 3600, i * 3600)
    )
    audioTrack.samples = []
    fixer.fix(0, true, false)
    expect(audioTrack.samples).toHaveLength(0)
  })

  test('does not synthesize missing audio when fillMissingAudio is explicitly disabled', () => {
    videoTrack.timescale = 90000
    videoTrack.fpsNum = 25
    videoTrack.fpsDen = 1
    audioTrack.timescale = audioTrack.sampleRate = 24000
    audioTrack.parsedCodec = 'mp4a.40.2'
    audioTrack.config = [0x13, 0x10]
    fixer = new TsFixer(videoTrack, audioTrack, metadataTrack, {
      fillMissingAudio: false
    })

    videoTrack.samples = Array.from({ length: 100 }, (_, i) =>
      new VideoSample(i * 3600, i * 3600)
    )
    audioTrack.samples = Array.from({ length: 24 }, (_, i) =>
      new AudioSample(3 * 90000 + i * 3840, FakeData)
    )
    fixer.fix(0, true, false)
    expect(audioTrack.samples).toHaveLength(24)

    audioTrack.reset()
    videoTrack.samples = Array.from({ length: 100 }, (_, i) =>
      new VideoSample(4 * 90000 + i * 3600, 4 * 90000 + i * 3600)
    )
    audioTrack.samples = []
    fixer.fix(4, true, false)
    expect(audioTrack.samples).toHaveLength(0)
  })

})
