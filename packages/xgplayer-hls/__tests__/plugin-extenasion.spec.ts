jest.mock('../src/plugin')

import { HlsPlugin } from '../src/plugin'
import PluginExtension from '../src/plugin-extension'

function createMockHlsPlugin() {
  return new (HlsPlugin as unknown as new () => HlsPlugin)()
}

describe('HlsPluginExtension', () => {

  const media = document.createElement('video')

  test('init', () => {
    const addEvent = jest.spyOn(media, 'addEventListener')

    new PluginExtension({
      media,
      innerDegrade: 1,
      preloadTime: 2
    }, createMockHlsPlugin())

    expect(media.getAttribute('innerdegrade')).toBe('1')
    expect(media.getAttribute('preloadtime')).toBe('2')
    expect(addEvent.mock.calls[0][0]).toBe('lowdecode')
  })

  test('forceDegradeToVideo', () => {
    const plugin = createMockHlsPlugin() as unknown as Omit<HlsPlugin, 'player'> & {
      player: {
        video: { TAG: string; degradeVideo: Record<string, unknown>; degrade: jest.Mock }
        config: { url?: string }
        root: { replaceChild: jest.Mock; firstChild: Record<string, unknown> }
        unRegisterPlugin: jest.Mock
        once: jest.Mock
      }
    }
    const video = {
      TAG: 'MVideo',
      degradeVideo: {},
      degrade: jest.fn()
    }
    plugin.player = { video, config: {}, root: { replaceChild: jest.fn(), firstChild: {} }, unRegisterPlugin: jest.fn(), once: jest.fn() }
    ;(HlsPlugin as unknown as { pluginName: string }).pluginName = 'name'
    const opts = { media, innerDegrade: 2 }
    const ext = new PluginExtension(opts, plugin as unknown as HlsPlugin)

    ext.forceDegradeToVideo('url')
    expect(video.degrade).not.toHaveBeenCalled()
    opts.innerDegrade = 1
    ext.forceDegradeToVideo('url')
    expect(video.degrade).toHaveBeenCalled()
    expect(plugin.player.config.url).toBe('url')
  })

  test('destroy', () => {
    const removeEvent = jest.spyOn(media, 'addEventListener')

    const ext = new PluginExtension({ media }, createMockHlsPlugin())
    ext.destroy()

    expect(removeEvent.mock.calls[0][0]).toBe('lowdecode')
  })

})
