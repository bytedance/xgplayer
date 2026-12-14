import type { CastMediaResolveContext } from '../src/types'
import { resolveCastMedia } from '../src/platform/cast-media'

const CAST_MEDIA_CONTEXT: CastMediaResolveContext = { protocol: 'airplay' }

describe('resolveCastMedia', () => {
  test('requires an explicit cast protocol context', () => {
    expect(() =>
      resolveCastMedia({}, undefined as unknown as CastMediaResolveContext)
    ).toThrow(
      'Cast media resolution requires a protocol'
    )
  })

  test('uses curDefinition.url first', () => {
    const player = {
      curDefinition: { url: 'https://cdn.example.com/main.m3u8' },
      config: { url: 'https://fallback.example.com/video.mp4' },
      preProcessUrl: (url: string) => ({ url })
    }

    const result = resolveCastMedia(player, CAST_MEDIA_CONTEXT)
    expect(result.url).toBe('https://cdn.example.com/main.m3u8')
    expect(result.contentType).toBe('application/x-mpegURL')
  })

  test('uses active streaming plugin core url before config.url', () => {
    class StreamingPlugin {
      static isStreamingPlugin = true
    }

    const player = {
      curDefinition: null,
      plugins: {
        hls: {
          constructor: StreamingPlugin,
          core: {
            config: {
              url: 'https://cdn.example.com/main.m3u8'
            }
          }
        }
      },
      config: { url: 'https://fallback.example.com/video.mp4' },
      preProcessUrl: (url: string) => ({ url })
    }

    const result = resolveCastMedia(player, CAST_MEDIA_CONTEXT)
    expect(result.url).toBe('https://cdn.example.com/main.m3u8')
    expect(result.contentType).toBe('application/x-mpegURL')
  })

  test('falls back to config.url', () => {
    const player = {
      curDefinition: null,
      url: null,
      config: { url: 'https://cdn.example.com/video.mp4' },
      preProcessUrl: (url: string) => ({ url })
    }

    const result = resolveCastMedia(player, CAST_MEDIA_CONTEXT)
    expect(result.url).toBe('https://cdn.example.com/video.mp4')
    expect(result.contentType).toBe('video/mp4')
  })

  test('ignores player.url and falls back to config.url', () => {
    const player = {
      curDefinition: null,
      url: 'https://cdn.example.com/video.mpd',
      config: { url: 'https://cdn.example.com/main.m3u8' },
      preProcessUrl: (url: string) => ({ url })
    }

    const result = resolveCastMedia(player, CAST_MEDIA_CONTEXT)
    expect(result.url).toBe('https://cdn.example.com/main.m3u8')
    expect(result.contentType).toBe('application/x-mpegURL')
  })

  test('rejects blob URL', () => {
    const player = {
      curDefinition: null,
      url: null,
      config: { url: 'blob:https://example.com/123' },
      preProcessUrl: (url: string) => ({ url })
    }

    expect(() => resolveCastMedia(player, CAST_MEDIA_CONTEXT)).toThrow('got blob URL')
  })

  test('rejects mediastream URL', () => {
    const player = {
      curDefinition: null,
      url: null,
      config: { url: 'mediastream:https://example.com/stream' },
      preProcessUrl: (url: string) => ({ url })
    }

    expect(() => resolveCastMedia(player, CAST_MEDIA_CONTEXT)).toThrow(
      'got mediastream URL'
    )
  })

  test('rejects missing URL', () => {
    const player = {
      curDefinition: null,
      url: null,
      config: {},
      preProcessUrl: (url: string) => ({ url })
    }

    expect(() => resolveCastMedia(player, CAST_MEDIA_CONTEXT)).toThrow(
      'Cast requires a string media URL'
    )
  })

  test('applies preProcessUrl transformation', () => {
    const preProcessUrl = jest.fn((url: string, _opts?: unknown) => ({
      url: url + '?token=abc'
    }))
    const player = {
      curDefinition: null,
      url: null,
      config: { url: 'https://cdn.example.com/video.mp4' },
      preProcessUrl
    }

    const result = resolveCastMedia(player, CAST_MEDIA_CONTEXT)
    expect(result.url).toBe('https://cdn.example.com/video.mp4?token=abc')
    expect(preProcessUrl).toHaveBeenCalledWith(
      'https://cdn.example.com/video.mp4',
      expect.objectContaining({
        scene: 'cast',
        protocol: 'airplay'
      })
    )
  })

  test('passes custom protocol to preProcessUrl', () => {
    const preProcessUrl = jest.fn((url: string) => ({ url }))
    const player = {
      curDefinition: null,
      url: null,
      config: { url: 'https://cdn.example.com/video.mp4' },
      preProcessUrl
    }

    resolveCastMedia(player, { protocol: 'airplay' })

    expect(preProcessUrl).toHaveBeenCalledWith(
      'https://cdn.example.com/video.mp4',
      expect.objectContaining({
        scene: 'cast',
        protocol: 'airplay'
      })
    )
  })

  test('uses explicit contentType from curDefinition for extensionless URLs', () => {
    const player = {
      curDefinition: {
        url: 'https://cdn.example.com/play?id=1',
        contentType: 'application/x-mpegURL'
      },
      preProcessUrl: (url: string) => ({ url })
    }

    const result = resolveCastMedia(player, CAST_MEDIA_CONTEXT)

    expect(result.contentType).toBe('application/x-mpegURL')
  })

  test('uses source array type before falling back to URL extension', () => {
    const player = {
      curDefinition: null,
      url: 'blob:https://example.com/current',
      config: {
        url: [
          { src: 'blob:https://example.com/old', type: 'video/mp4' },
          { src: 'https://cdn.example.com/live', type: 'hls' }
        ]
      },
      preProcessUrl: (url: string) => ({ url })
    }

    const result = resolveCastMedia(player, CAST_MEDIA_CONTEXT)

    expect(result.url).toBe('https://cdn.example.com/live')
    expect(result.contentType).toBe('application/x-mpegURL')
  })

  test('lets preProcessUrl override content type metadata', () => {
    const player = {
      curDefinition: {
        url: 'https://cdn.example.com/play',
        contentType: 'video/mp4'
      },
      preProcessUrl: (url: string) => ({
        url,
        mimeType: 'application/dash+xml'
      })
    }

    const result = resolveCastMedia(player, CAST_MEDIA_CONTEXT)

    expect(result.contentType).toBe('application/dash+xml')
  })

  test('passes optional MediaInfo fields from preProcessUrl', () => {
    const player = {
      curDefinition: null,
      url: null,
      config: { url: 'https://cdn.example.com/main.m3u8' },
      preProcessUrl: (url: string) => ({
        url,
        hlsSegmentFormat: 'FMP4',
        hlsVideoSegmentFormat: 'FMP4',
        customData: { token: 'abc' }
      })
    }

    const result = resolveCastMedia(player, CAST_MEDIA_CONTEXT)

    expect(result).toEqual(
      expect.objectContaining({
        hlsSegmentFormat: 'FMP4',
        hlsVideoSegmentFormat: 'FMP4',
        customData: { token: 'abc' }
      })
    )
  })

  test('throws if preProcessUrl returns non-object', () => {
    const player = {
      curDefinition: null,
      url: null,
      config: { url: 'https://cdn.example.com/video.mp4' },
      preProcessUrl: () => 'invalid'
    }

    expect(() => resolveCastMedia(player, CAST_MEDIA_CONTEXT)).toThrow(
      'preProcessUrl must return an object'
    )
  })

  test('throws if preProcessUrl returns blob url', () => {
    const player = {
      curDefinition: null,
      url: null,
      config: { url: 'https://cdn.example.com/video.mp4' },
      preProcessUrl: () => ({ url: 'blob:https://example.com/123' })
    }

    expect(() => resolveCastMedia(player, CAST_MEDIA_CONTEXT)).toThrow('got blob URL')
  })

  test('rejects data URL', () => {
    const player = {
      curDefinition: null,
      url: null,
      config: { url: 'data:video/mp4;base64,AAAA' },
      preProcessUrl: (url: string) => ({ url })
    }

    expect(() => resolveCastMedia(player, CAST_MEDIA_CONTEXT)).toThrow('got data URL')
  })

  test('infers mp4 content type as default', () => {
    const player = {
      curDefinition: null,
      url: null,
      config: { url: 'https://cdn.example.com/video' },
      preProcessUrl: (url: string) => ({ url })
    }

    const result = resolveCastMedia(player, CAST_MEDIA_CONTEXT)
    expect(result.contentType).toBe('video/mp4')
  })
})
