jest.mock('../src/index', () => ({}))

import getDefaultConfig from '../src/defaultConfig'
import pluginsManager from '../src/plugin/pluginsManager'
import Keyboard from '../src/plugins/keyboard'

function pressLeft(target: HTMLElement) {
  const init = { keyCode: 37, bubbles: true, cancelable: true }
  const event = new KeyboardEvent('keydown', init)
  target.dispatchEvent(event)
  target.dispatchEvent(new KeyboardEvent('keyup', init))
  return event.defaultPrevented
}

describe('keyboard initialization', () => {
  test.each([
    { options: {}, root: true, body: true },
    { options: { keyboard: false }, root: false, body: false },
    { options: { keyboard: { disable: true } }, root: false, body: false },
    { options: { keyShortcut: false, keyboard: true }, root: false, body: false },
    { options: { keyboard: { disableBodyTrigger: true } }, root: true, body: false }
  ])('handles shortcuts according to %j', ({ options, root, body }) => {
    const player = {
      config: { ...getDefaultConfig(), ...options },
      root: document.createElement('div'),
      currentTime: 30,
      emit: jest.fn(),
      emitUserAction: jest.fn(),
      unRegisterPlugin: jest.fn()
    }
    const select = document.createElement('select')
    select.add(new Option('English'))
    select.add(new Option('Spanish'))
    select.selectedIndex = 1
    document.body.appendChild(select)
    pluginsManager.init(player)
    try {
      pluginsManager.register(player, Keyboard)
      select.focus()
      expect(pressLeft(select)).toBe(false)
      expect(player.currentTime).toBe(30)
      expect(pressLeft(player.root)).toBe(root)
      expect(pressLeft(document.body)).toBe(body)
      expect(player.emit).toHaveBeenCalledTimes(Number(root) + Number(body))
    } finally {
      select.remove()
      pluginsManager.destroy(player)
    }
  })
})
