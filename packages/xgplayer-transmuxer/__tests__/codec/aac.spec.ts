import { AAC } from '../../src/codec'

const parseADTS = AAC.parseADTS as (
  data: Uint8Array,
  pts?: number
) => ReturnType<typeof AAC.parseADTS>

describe('AAC', () => {

  test('invalid aac data', () => {
    const result = parseADTS(new Uint8Array([
      11, 2, 3, 421, 125, 1, 5, 2, 5
    ]))!

    expect(result).toBeDefined()
    expect(result.skip).toBe(7)
    expect(result.remaining).toEqual(new Uint8Array([2, 5]))
    expect(result.frames.length).toBe(0)

    expect(AAC.parseAudioSpecificConfig(new Uint8Array([999]))).toBe(undefined)

    expect(parseADTS(new Uint8Array())).toBe(undefined)
    expect(AAC.parseAudioSpecificConfig(new Uint8Array())).toBe(undefined)
  })

  test('parseADTS', () => {
    const frame1 = [222, 4, 0, 0, 108, 105, 98, 102, 97, 97, 99, 32, 49, 46, 50, 56, 0, 0, 66, 0, 147, 32, 4, 50, 0, 71]
    const frame2 = [33, 32, 73, 144, 2, 25, 0, 35, 128]

    const data = new Uint8Array([
      255, 241, 80, 128, 4, 63, 252, // header 1
      ...frame1,
      255, 241, 80, 128, 2, 31, 252, // header 2
      ...frame2
    ])

    const result = AAC.parseADTS(data, 900909)!

    expect(result).toBeDefined()

    expect(result.skip).toBe(0)
    expect(result.remaining).toBe(undefined)
    expect(result.frames.length).toBe(2)
    expect(result.frames[0].pts).toBe(900909)
    expect(result.frames[1].pts).toBe(902998.7959183673)
    expect(result.frames[0].data).toEqual(new Uint8Array(frame1))
    expect(result.frames[1].data).toEqual(new Uint8Array(frame2))
    expect(result.config).toEqual([42, 18, 8, 0])
    expect(result.codec).toBe('mp4a.40.5')
    expect(result.originCodec).toBe('mp4a.40.2')
    expect(result.channelCount).toBe(2)
    expect(result.objectType).toBe(2)
    expect(result.sampleRate).toBe(44100)
  })

  test('parseADTS drops malformed frames and keeps scanning for valid frames', () => {
    // Frames whose declared length does not extend past the ADTS header have no AAC payload.
    // Drop them and keep scanning so later valid frames can still be demuxed.
    const frame2 = [33, 32, 73, 144, 2, 25, 0, 35, 128]
    const data = new Uint8Array([
      // frameLength = 0: invalid length, no payload.
      0xff, 0xf1, 0x50, 0x80, 0x00, 0x00, 0xfc,
      // frameLength = 6: shorter than the 7-byte ADTS header.
      0xff, 0xf1, 0x50, 0x80, 0x00, 0xc0, 0xfc,
      // frameLength = 7: header only, no payload.
      0xff, 0xf1, 0x50, 0x80, 0x00, 0xe0, 0xfc,
      // frameLength = 16: header + 9 bytes payload.
      0xff, 0xf1, 0x50, 0x80, 0x02, 0x1f, 0xfc,
      ...frame2
    ])

    const result = AAC.parseADTS(data, 1000)!

    expect(result).toBeDefined()

    expect(result.droppedFrames).toBe(3)
    expect(result.frames.length).toBe(1)
    expect(result.frames[0].data).toEqual(new Uint8Array(frame2))
    expect(result.frames[0].pts).toBe(1000)
  })

  test('parseADTS counts a terminal header-only frame as dropped', () => {
    const result = AAC.parseADTS(new Uint8Array([
      // frameLength = 7: header only, no payload.
      0xff, 0xf1, 0x50, 0x80, 0x00, 0xe0, 0xfc
    ]), 1000)!

    expect(result).toBeDefined()

    expect(result.droppedFrames).toBe(1)
    expect(result.remaining).toBe(undefined)
    expect(result.frames.length).toBe(0)
  })

  test('parseAudioSpecificConfig', () => {
    const data = new Uint8Array([18, 16])

    const result = AAC.parseAudioSpecificConfig(data)!

    expect(result).toBeDefined()

    expect(result.channelCount).toBe(2)
    expect(result.objectType).toBe(2)
    expect(result.codec).toBe('mp4a.40.5')
    expect(result.originCodec).toBe('mp4a.40.2')
    expect(result.sampleRate).toBe(44100)
    expect(result.config).toEqual([42, 18, 8, 0])
  })

  test('getFrameDuration', () => {
    expect(AAC.getFrameDuration(44100)).toBe(1024 * 90000 / 44100)
    expect(AAC.getFrameDuration(22050, 1000)).toBe(1024 * 1000 / 22050)
  })

  test('getSilentFrame', () => {
    expect(AAC.getSilentFrame('mp4a.40.2', 1)).toEqual(new Uint8Array([0x00, 0xc8, 0x00, 0x80, 0x23, 0x80]))
    expect(AAC.getSilentFrame()).toBe(undefined)
  })

})
