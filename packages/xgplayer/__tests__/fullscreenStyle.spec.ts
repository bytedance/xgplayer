import { SimplePlayer } from '../src/index'

const INLINE_STYLE = `
  margin: 0 auto !important;
  padding: 1px 2px;
  border: 2px solid red;
  box-shadow: 0 0 10px #000;
  background-image: url(https://example.com/a.png);
  font-family: 'PingFang SC', Arial
`

function declarations({ style }: HTMLElement) {
  return Array.from(style)
    .map((name) => [name, style.getPropertyValue(name), style.getPropertyPriority(name)])
    .sort()
}

describe('inline styles in CSS fullscreen', () => {
  let root: HTMLElement
  let player: SimplePlayer

  beforeEach(() => {
    jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
    jest.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
    root = document.createElement('div')
    root.style.cssText = INLINE_STYLE
    document.body.appendChild(root)
    player = new SimplePlayer({ el: root, url: 'a.mp4' })
  })

  afterEach(() => {
    player.destroy()
    root.remove()
    jest.restoreAllMocks()
  })

  test('come back unchanged each time', () => {
    const before = declarations(root)
    for (let round = 0; round < 2; round++) {
      player.getCssFullscreen()
      expect(root.style.margin).toBe('')
      expect(root.style.boxShadow).toBe('0 0 10px #000')
      player.exitCssFullscreen()
      expect(declarations(root)).toEqual(before)
    }
  })

  test('keep what the page changes meanwhile', () => {
    player.getCssFullscreen()
    root.style.boxShadow = '1px 1px 2px blue'
    player.exitCssFullscreen()
    expect(root.style.boxShadow).toBe('1px 1px 2px blue')
    expect(root.style.margin).toBe('0px auto')
  })
})
