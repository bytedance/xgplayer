jest.mock('xgplayer')
jest.mock('../src/hls')

import { HlsPlugin, parseSwitchUrlArgs } from '../src/plugin'
import { Hls } from '../src/hls'

interface MockHlsInstance {
  on?: jest.Mock
  destroy: jest.Mock
  version?: string
  config?: { url: string }
  media?: { currentSrc: string; src: string }
}

type TestHlsPlugin = Omit<HlsPlugin, 'player' | 'hls'> & {
  player: {
    config: { url: string; mediaType: string }
    useHooks: jest.Mock
    switchURL?: unknown
    url?: string
  }
  hls: MockHlsInstance
}

function createPlugin() {
  return new (HlsPlugin as unknown as new () => TestHlsPlugin)()
}

describe('Plugin', () => {
  describe('Named Exports', () => {
    test('parseSwitchUrlArgs', () => {
      const plugin = { player: {} } as unknown as HlsPlugin
      expect(Object.keys(parseSwitchUrlArgs(false, plugin))).toContain('startTime')
      expect(Object.keys(parseSwitchUrlArgs(false, plugin))).toContain('seamless')
      expect(Object.keys(parseSwitchUrlArgs(undefined as unknown as boolean, plugin))).not.toContain('seamless')
    })
  })

  describe('HlsPlugin', () => {
    const { EVENT } = jest.requireActual('xgplayer-streaming-shared')

    test('parseSwitchUrlArgs', () => {
      expect(HlsPlugin.pluginName).toBe('hls')
      expect(HlsPlugin.Hls).toBe(Hls)

      const isSupported = jest.spyOn(Hls, 'isSupported')
      HlsPlugin.isSupported(true)
      expect(isSupported).toHaveBeenLastCalledWith(true, undefined)
    })

    test('static property', () => {
      expect(HlsPlugin.pluginName).toBe('hls')
      expect(HlsPlugin.Hls).toBe(Hls)

      const isSupported = jest.spyOn(Hls, 'isSupported')
      HlsPlugin.isSupported(true)
      expect(isSupported).toHaveBeenLastCalledWith(true, undefined)
    })

    test('instance property', () => {
      const plugin = createPlugin()
      plugin.player = {
        config: {
          url: 'mock url',
          mediaType: 'live-video'
        },
        useHooks: jest.fn()
      }

      jest.spyOn(Hls.prototype, 'load').mockImplementation(async function () {})

      plugin.beforePlayerInit()

      expect(plugin.softDecode).toBe(true)
      expect(plugin.hls).toBeTruthy()
      expect(plugin.hls).toBe(plugin.core)
      expect(plugin.version).toBe(plugin.hls.version)
    })

    test('assign method to player', () => {
      const plugin = createPlugin()
      plugin.player = {
        config: {
          url: 'mock url',
          mediaType: 'live-video'
        },
        useHooks: jest.fn()
      }
      plugin.beforePlayerInit()

      expect(plugin.player.switchURL).toBeTruthy()
    })

    test('player url keeps media element src semantics', () => {
      const { BasePlugin } = require('xgplayer') as {
        BasePlugin: {
          defineGetterOrSetter: jest.Mock<
            void,
            [object, Record<string, PropertyDescriptor>]
          >
        }
      }
      BasePlugin.defineGetterOrSetter.mockImplementationOnce((obj, map) => {
        Object.keys(map).forEach((key) => Object.defineProperty(obj, key, map[key]))
      })
      const plugin = createPlugin()
      plugin.player = {
        config: {
          url: 'https://cdn.example.com/main.m3u8',
          mediaType: 'video'
        },
        useHooks: jest.fn()
      }
      plugin.beforePlayerInit()
      plugin.hls.config = { url: 'https://cdn.example.com/main.m3u8' }
      plugin.hls.media = {
        currentSrc: 'blob:https://example.com/mse',
        src: 'blob:https://example.com/mse'
      }

      expect(plugin.player.url).toBe('blob:https://example.com/mse')
    })

    test('should transfer event and error', () => {
      const plugin = createPlugin()
      plugin.player = {
        config: {
          url: 'mock url',
          mediaType: 'live-video'
        },
        useHooks: jest.fn()
      }
      plugin.hls = { on: jest.fn(), destroy: jest.fn() }
      plugin.beforePlayerInit()
      const calls = plugin.hls.on!.mock.calls as unknown[][]

      expect(calls.find((x) => x[0] === EVENT.ERROR)).toBeTruthy()
      expect(calls.find((x) => x[0] === EVENT.TTFB)).toBeTruthy()
      expect(calls.find((x) => x[0] === EVENT.LOAD_START)).toBeTruthy()
      expect(calls.find((x) => x[0] === EVENT.LOAD_RESPONSE_HEADERS)).toBeTruthy()
      expect(calls.find((x) => x[0] === EVENT.LOAD_COMPLETE)).toBeTruthy()
      expect(calls.find((x) => x[0] === EVENT.LOAD_RETRY)).toBeTruthy()
      expect(calls.find((x) => x[0] === EVENT.KEYFRAME)).toBeTruthy()
      expect(calls.find((x) => x[0] === EVENT.METADATA_PARSED)).toBeTruthy()
      expect(calls.find((x) => x[0] === EVENT.SEI)).toBeTruthy()
      expect(calls.find((x) => x[0] === EVENT.SPEED)).toBeTruthy()
      expect(calls.find((x) => x[0] === EVENT.STREAM_EXCEPTION)).toBeTruthy()
      expect(calls.find((x) => x[0] === EVENT.SWITCH_URL_SUCCESS)).toBeTruthy()
      expect(calls.find((x) => x[0] === EVENT.SWITCH_URL_FAILED)).toBeTruthy()
    })

    test('destroy', () => {
      const plugin = createPlugin()
      const hlsDestroy = jest.fn()
      plugin.player = {
        config: {
          url: 'mock url',
          mediaType: 'live-video'
        },
        useHooks: jest.fn()
      }
      plugin.hls = { destroy: hlsDestroy }
      plugin.beforePlayerInit()
      plugin.destroy()
      expect(hlsDestroy).toHaveBeenCalled()
    })
  })
})
