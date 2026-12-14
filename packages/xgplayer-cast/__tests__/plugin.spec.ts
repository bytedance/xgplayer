import { CastPlugin } from '../src/plugin'

// Minimal plugin stub for unit testing activation logic
function createPluginStub(overrides = {}) {
  const plugin = Object.create(CastPlugin.prototype)
  plugin.player = {
    paused: false,
    currentTime: 0,
    play: jest.fn().mockResolvedValue(undefined),
    pause: jest.fn()
  }
  plugin.config = {}
  plugin._castHandshakeInProgress = false
  plugin._handoffState = null
  plugin._castAvailability = { airplay: 'not-available', chromecast: 'not-available' }
  plugin._castAdapters = {}
  plugin.show = jest.fn()
  plugin.hide = jest.fn()
  plugin.emit = jest.fn()
  plugin.find = jest.fn(() => null)
  plugin.icons = {}
  // Bind the actual methods from the prototype
  plugin._playForCastHandshake = CastPlugin.prototype._playForCastHandshake.bind(plugin)
  plugin._handleCastActivated = CastPlugin.prototype._handleCastActivated.bind(plugin)
  plugin._onCastAvailabilityChange = CastPlugin.prototype._onCastAvailabilityChange.bind(plugin)
  plugin._onLoadStart = CastPlugin.prototype._onLoadStart.bind(plugin)
  plugin._updateCastIconVisibility = CastPlugin.prototype._updateCastIconVisibility.bind(plugin)
  plugin._updateCastIcon = CastPlugin.prototype._updateCastIcon.bind(plugin)
  plugin.requestCast = CastPlugin.prototype.requestCast.bind(plugin)
  plugin.getCastRemoteState = CastPlugin.prototype.getCastRemoteState.bind(plugin)
  plugin.controlCastRemote = CastPlugin.prototype.controlCastRemote.bind(plugin)
  plugin.controlCast = CastPlugin.prototype.controlCast.bind(plugin)
  plugin._getPreferredCastProtocol = CastPlugin.prototype._getPreferredCastProtocol.bind(plugin)
  plugin._getProtocolOrder = CastPlugin.prototype._getProtocolOrder.bind(plugin)
  plugin._captureHandoffState = CastPlugin.prototype._captureHandoffState.bind(plugin)
  plugin._getCastAutoplay = CastPlugin.prototype._getCastAutoplay.bind(plugin)
  plugin._suspendMSEPlugin = CastPlugin.prototype._suspendMSEPlugin.bind(plugin)
  plugin._resumeMSEPlugin = CastPlugin.prototype._resumeMSEPlugin.bind(plugin)
  Object.assign(plugin, overrides)
  return plugin
}

describe('CastPlugin protocol-aware activation', () => {
  test('airplay: runs local handshake without owning MSE handoff', async () => {
    const plugin = createPluginStub()
    plugin._suspendMSEPlugin = jest.fn()
    plugin._resumeMSEPlugin = jest.fn()
    plugin._onCastTargetChange = CastPlugin.prototype._onCastTargetChange.bind(plugin)

    await plugin._onCastTargetChange({ isCasting: true, protocol: 'airplay' })

    expect(plugin._suspendMSEPlugin).not.toHaveBeenCalled()
    expect(plugin.player.play).toHaveBeenCalled()
  })

  test('airplay: preserves pre-cast paused state when autoplayOnCast is not configured', async () => {
    const player = {
      paused: true,
      play: jest.fn().mockResolvedValue(undefined),
      pause: jest.fn()
    }
    const plugin = createPluginStub({ player })
    plugin._onCastTargetChange = CastPlugin.prototype._onCastTargetChange.bind(plugin)
    plugin.requestCast('airplay')

    await plugin._onCastTargetChange({ isCasting: true, protocol: 'airplay' })

    expect(player.play).toHaveBeenCalled()
    expect(player.pause).toHaveBeenCalled()
  })

  test('airplay: preserves pre-cast playing state when autoplayOnCast is not configured', async () => {
    const player = {
      paused: false,
      play: jest.fn().mockResolvedValue(undefined),
      pause: jest.fn()
    }
    const plugin = createPluginStub({ player })
    plugin._onCastTargetChange = CastPlugin.prototype._onCastTargetChange.bind(plugin)
    plugin.requestCast('airplay')

    await plugin._onCastTargetChange({ isCasting: true, protocol: 'airplay' })

    expect(player.play).toHaveBeenCalled()
    expect(player.pause).not.toHaveBeenCalled()
  })

  test('airplay: explicit autoplayOnCast overrides the pre-cast state', async () => {
    const player = {
      paused: true,
      play: jest.fn().mockResolvedValue(undefined),
      pause: jest.fn()
    }
    const plugin = createPluginStub({
      player,
      config: { autoplayOnCast: true }
    })
    plugin._onCastTargetChange = CastPlugin.prototype._onCastTargetChange.bind(plugin)
    plugin.requestCast('airplay')

    await plugin._onCastTargetChange({ isCasting: true, protocol: 'airplay' })

    expect(player.play).toHaveBeenCalled()
    expect(player.pause).not.toHaveBeenCalled()
  })

  test('chromecast: does NOT suspend MSE plugin and does NOT call local play()', async () => {
    const plugin = createPluginStub()
    plugin._suspendMSEPlugin = jest.fn()
    plugin._resumeMSEPlugin = jest.fn()
    plugin._onCastTargetChange = CastPlugin.prototype._onCastTargetChange.bind(plugin)

    await plugin._onCastTargetChange({ isCasting: true, protocol: 'chromecast' })

    expect(plugin._suspendMSEPlugin).not.toHaveBeenCalled()
    expect(plugin.player.play).not.toHaveBeenCalled()
  })

  test('airplay disconnect: clears handshake state without owning MSE restore', async () => {
    const plugin = createPluginStub()
    plugin._suspendMSEPlugin = jest.fn()
    plugin._resumeMSEPlugin = jest.fn()
    plugin._castHandshakeInProgress = true
    plugin._onCastTargetChange = CastPlugin.prototype._onCastTargetChange.bind(plugin)

    await plugin._onCastTargetChange({ isCasting: false, protocol: 'airplay' })

    expect(plugin._resumeMSEPlugin).not.toHaveBeenCalled()
    expect(plugin._castHandshakeInProgress).toBe(false)
  })

  test('chromecast disconnect: does NOT call resumeMSEPlugin', async () => {
    const plugin = createPluginStub()
    plugin._suspendMSEPlugin = jest.fn()
    plugin._resumeMSEPlugin = jest.fn()
    plugin._onCastTargetChange = CastPlugin.prototype._onCastTargetChange.bind(plugin)

    await plugin._onCastTargetChange({ isCasting: false, protocol: 'chromecast' })

    expect(plugin._resumeMSEPlugin).not.toHaveBeenCalled()
  })
})

describe('CastPlugin source changes', () => {
  test('asks Chromecast adapter to reload media on loadstart', () => {
    const reloadMedia = jest.fn()
    const plugin = createPluginStub({
      _chromecast: { reloadMedia }
    })

    plugin._onLoadStart()

    expect(reloadMedia).toHaveBeenCalled()
  })

  test('does not crash on loadstart without Chromecast adapter', () => {
    const plugin = createPluginStub()

    expect(() => plugin._onLoadStart()).not.toThrow()
  })
})

describe('CastPlugin AirPlay streaming plugin restore', () => {
  test('unregisters and restores the active streaming plugin lifecycle', async () => {
    class StreamingPlugin {
      static isStreamingPlugin = true
      static pluginName = 'hls'
    }

    const beforePlayerInit = jest.fn().mockResolvedValue(undefined)
    const afterPlayerInit = jest.fn()
    const originalInstance = {
      constructor: StreamingPlugin,
      config: { preferMMS: true }
    }
    const restoredInstance = {
      pluginName: 'hls',
      beforePlayerInit,
      afterPlayerInit
    }
    let activeInstance: unknown = originalInstance

    const plugin = createPluginStub({
      player: {
        plugins: { hls: originalInstance },
        getPlugin: jest.fn(() => activeInstance),
        unRegisterPlugin: jest.fn(() => {
          activeInstance = null
          plugin.player.plugins = {}
        }),
        registerPlugin: jest.fn((PluginCtor: unknown, config: unknown) => {
          expect(PluginCtor).toBe(StreamingPlugin)
          expect(config).toEqual({ preferMMS: true })
          activeInstance = restoredInstance
          plugin.player.plugins = { hls: restoredInstance }
          return restoredInstance
        })
      }
    })

    plugin._suspendMSEPlugin()
    expect(plugin.player.unRegisterPlugin).toHaveBeenCalledWith('hls')
    expect(plugin._msePluginRestore).toEqual(
      expect.objectContaining({
        plugin: StreamingPlugin,
        pluginName: 'hls',
        config: { preferMMS: true }
      })
    )

    await expect(plugin._resumeMSEPlugin()).resolves.toBe(true)

    expect(plugin.player.registerPlugin).toHaveBeenCalled()
    expect(beforePlayerInit).toHaveBeenCalled()
    expect(afterPlayerInit).toHaveBeenCalled()
    expect(plugin._msePluginRestore).toBe(null)
  })

  test('exposes the AirPlay resume time while restoring the streaming plugin', async () => {
    class StreamingPlugin {
      static isStreamingPlugin = true
      static pluginName = 'hls'
    }

    const originalInstance = {
      constructor: StreamingPlugin,
      config: { preferMMS: true }
    }
    const plugin = createPluginStub({
      player: {
        config: { startTime: 5 },
        plugins: { hls: originalInstance },
        getPlugin: jest.fn(() => null),
        unRegisterPlugin: jest.fn(),
        registerPlugin: jest.fn(() => ({
          pluginName: 'hls',
          beforePlayerInit: jest.fn(() => {
            expect(plugin.player.config.startTime).toBe(64)
          }),
          afterPlayerInit: jest.fn(() => {
            expect(plugin.player.config.startTime).toBe(64)
          })
        }))
      }
    })

    plugin._msePluginRestore = {
      plugin: StreamingPlugin,
      pluginName: 'hls',
      config: { preferMMS: true }
    }

    await expect(
      plugin._resumeMSEPlugin({
        protocol: 'airplay',
        paused: false,
        currentTime: 64
      })
    ).resolves.toBe(true)

    expect(plugin.player.config.startTime).toBe(5)
  })

  test('leaves restore token when streaming plugin registration is unavailable', async () => {
    const plugin = createPluginStub({
      player: {
        getPlugin: null,
        registerPlugin: null
      },
      _msePluginRestore: {
        plugin: function StreamingPlugin() {},
        pluginName: 'hls'
      }
    })

    await expect(plugin._resumeMSEPlugin()).resolves.toBe(false)

    expect(plugin._msePluginRestore).toEqual(
      expect.objectContaining({ pluginName: 'hls' })
    )
  })
})

describe('CastPlugin availability aggregation', () => {
  test('shows button when airplay available even if chromecast not-available', () => {
    const plugin = createPluginStub({
      _castAdapters: {
        airplay: {},
        chromecast: {}
      }
    })

    plugin._onCastAvailabilityChange({ protocol: 'airplay', availability: 'available' })
    plugin._onCastAvailabilityChange({ protocol: 'chromecast', availability: 'not-available' })

    expect(plugin.show).toHaveBeenCalled()
    expect(plugin.hide).not.toHaveBeenCalled()
  })

  test('shows button when installed airplay can be requested before availability event arrives', () => {
    const plugin = createPluginStub({
      _castAdapters: {
        airplay: { canRequest: jest.fn(() => true) }
      }
    })

    plugin._onCastAvailabilityChange({ protocol: 'chromecast', availability: 'not-available' })

    expect(plugin.show).toHaveBeenCalled()
    expect(plugin.hide).not.toHaveBeenCalled()
  })

  test('switches icon to preferred protocol when visibility updates', () => {
    const iconRoot = document.createElement('div')
    const chromecastIcon = document.createElement('svg')
    const airplayIcon = document.createElement('svg')
    const plugin = createPluginStub({
      _castAvailability: { airplay: 'not-available', chromecast: 'available' },
      _castAdapters: {
        airplay: {},
        chromecast: {}
      },
      find: jest.fn(() => iconRoot),
      icons: {
        airplay: airplayIcon,
        chromecast: chromecastIcon
      }
    })

    plugin._updateCastIconVisibility()

    expect(iconRoot.firstChild).toBe(chromecastIcon)
    expect(plugin.show).toHaveBeenCalled()
  })

  test('hides button when no protocol available or requestable', () => {
    const plugin = createPluginStub()

    plugin._onCastAvailabilityChange({ protocol: 'airplay', availability: 'not-available' })
    plugin._onCastAvailabilityChange({ protocol: 'chromecast', availability: 'not-available' })

    expect(plugin.hide).toHaveBeenCalled()
  })
})

describe('CastPlugin requestCast', () => {
  const originalUserAgent = navigator.userAgent

  function setUserAgent(userAgent: string) {
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: userAgent
    })
  }

  afterEach(() => {
    setUserAgent(originalUserAgent)
  })

  test('emits cast_request with airplay protocol when only airplay available', () => {
    const plugin = createPluginStub({
      _castAvailability: { airplay: 'available', chromecast: 'not-available' },
      _castAdapters: {
        airplay: {},
        chromecast: {}
      }
    })

    plugin.requestCast()

    expect(plugin.emit).toHaveBeenCalledWith(
      'cast_request',
      expect.objectContaining({
        protocol: 'airplay',
        autoplay: true,
        handoffState: { protocol: 'airplay', paused: false, currentTime: 0 }
      })
    )
  })

  test('emits cast_request with chromecast protocol when only chromecast available', () => {
    const plugin = createPluginStub({
      _castAvailability: { airplay: 'not-available', chromecast: 'available' },
      _castAdapters: {
        airplay: {},
        chromecast: {}
      }
    })

    plugin.requestCast()

    expect(plugin.emit).toHaveBeenCalledWith(
      'cast_request',
      expect.objectContaining({
        protocol: 'chromecast',
        autoplay: true,
        handoffState: { protocol: 'chromecast', paused: false, currentTime: 0 }
      })
    )
  })

  test('uses adapter protocol order instead of browser userAgent when multiple protocols are available', () => {
    setUserAgent('Mozilla/5.0 Version/17.0 Safari/605.1.15')
    const plugin = createPluginStub({
      _castAvailability: { airplay: 'available', chromecast: 'available' },
      _castAdapters: {
        chromecast: {},
        airplay: {}
      }
    })

    plugin.requestCast()

    expect(plugin.emit).toHaveBeenCalledWith(
      'cast_request',
      expect.objectContaining({
        protocol: 'chromecast',
        autoplay: true,
        handoffState: { protocol: 'chromecast', paused: false, currentTime: 0 }
      })
    )
  })

  test('falls back to requestable airplay adapter before availability event arrives', () => {
    const plugin = createPluginStub({
      _castAdapters: {
        airplay: { canRequest: jest.fn(() => true) }
      }
    })

    plugin.requestCast()

    expect(plugin.emit).toHaveBeenCalledWith(
      'cast_request',
      expect.objectContaining({
        protocol: 'airplay',
        autoplay: true,
        handoffState: { protocol: 'airplay', paused: false, currentTime: 0 }
      })
    )
  })

  test('emits cast_request with explicit protocol override', () => {
    const plugin = createPluginStub({
      _castAvailability: { airplay: 'available', chromecast: 'available' }
    })

    plugin.requestCast('airplay')

    expect(plugin.emit).toHaveBeenCalledWith(
      'cast_request',
      expect.objectContaining({
        protocol: 'airplay',
        autoplay: true,
        handoffState: { protocol: 'airplay', paused: false, currentTime: 0 }
      })
    )
  })

  test('captures pre-cast playback state before emitting cast_request', () => {
    const plugin = createPluginStub({
      player: {
        paused: false,
        currentTime: 42,
        play: jest.fn(),
        pause: jest.fn()
      },
      _castAvailability: { airplay: 'available', chromecast: 'not-available' },
      _castAdapters: {
        airplay: {}
      }
    })

    plugin.requestCast()

    expect(plugin._handoffState).toEqual({
      protocol: 'airplay',
      paused: false,
      currentTime: 42
    })
    expect(plugin.emit).toHaveBeenCalledWith(
      'cast_request',
      expect.objectContaining({
        protocol: 'airplay',
        autoplay: true,
        handoffState: { protocol: 'airplay', paused: false, currentTime: 42 }
      })
    )
  })

  test('does not emit when no protocol available or requestable', () => {
    const plugin = createPluginStub()

    plugin.requestCast()

    expect(plugin.emit).not.toHaveBeenCalled()
  })
})

describe('CastPlugin remote control delegation', () => {
  test('delegates remote state and control to the selected adapter', () => {
    const remoteState = { protocol: 'chromecast', connected: true }
    const chromecast = {
      getRemoteState: jest.fn(() => remoteState),
      controlRemote: jest.fn(() => true)
    }
    const plugin = createPluginStub({
      _castAdapters: { chromecast }
    })

    expect(plugin.getCastRemoteState()).toBe(remoteState)
    expect(plugin.controlCastRemote('seek', { time: 12 })).toBe(true)
    expect(chromecast.controlRemote).toHaveBeenCalledWith('seek', { time: 12 })
  })

  test('keeps controlCast as a compatibility alias for remote control', () => {
    const chromecast = {
      controlRemote: jest.fn(() => true)
    }
    const plugin = createPluginStub({
      _castAdapters: { chromecast }
    })

    expect(plugin.controlCast('pause')).toBe(true)
    expect(chromecast.controlRemote).toHaveBeenCalledWith('pause', undefined)
  })

  test('returns safe defaults when protocol has no remote controller', () => {
    const plugin = createPluginStub()

    expect(plugin.getCastRemoteState()).toBe(null)
    expect(plugin.controlCastRemote('play')).toBe(false)
  })
})
