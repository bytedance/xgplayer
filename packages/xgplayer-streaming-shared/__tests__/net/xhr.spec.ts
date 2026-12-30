import { getSharedDynamicTimeoutIns } from '../../src/net/dynamic-timeout'
import { ResponseType } from '../../src/net/types'
import { XhrLoader } from '../../src/net/xhr'

const logger = {
  debug: jest.fn()
}

interface MockXhrResponse {
  status?: number
  headers?: string
  responseURL?: string
  response?: ArrayBuffer
}

class MockXMLHttpRequest {
  static nextResponse: MockXhrResponse = {}
  static lastInstance: MockXMLHttpRequest | null = null

  headers: Record<string, string> = {}
  requestHeaders: Record<string, string> = {}
  method = ''
  url = ''
  timeout = 0
  readyState = 0
  status = 200
  statusText = 'OK'
  responseURL = 'https://example.com/video.mp4'
  response = new ArrayBuffer(0)
  responseType = ''
  aborted = false
  onreadystatechange?: (event: { target: MockXMLHttpRequest }) => void
  onload?: (event: { target: MockXMLHttpRequest }) => void

  open(method: string, url: string) {
    MockXMLHttpRequest.lastInstance = this
    this.method = method
    this.url = url
  }

  setRequestHeader(key: string, value: string) {
    this.requestHeaders[key] = value
  }

  getAllResponseHeaders() {
    return MockXMLHttpRequest.nextResponse.headers || ''
  }

  send() {
    Object.assign(this, MockXMLHttpRequest.nextResponse)
    this.readyState = 2
    this.onreadystatechange?.({ target: this })
    if (!this.aborted) {
      this.readyState = 4
      this.onload?.({ target: this })
    }
  }

  abort() {
    this.aborted = true
  }
}

describe('XhrLoader', () => {
  const RealXMLHttpRequest = global.XMLHttpRequest

  beforeEach(() => {
    global.XMLHttpRequest = MockXMLHttpRequest as unknown as typeof XMLHttpRequest
    MockXMLHttpRequest.nextResponse = {}
    MockXMLHttpRequest.lastInstance = null
    logger.debug.mockClear()
  })

  afterAll(() => {
    global.XMLHttpRequest = RealXMLHttpRequest
  })

  test('rejects range request when status is not 206 and response is not redirected', async () => {
    MockXMLHttpRequest.nextResponse = {
      status: 200,
      headers: 'content-length: 10',
      responseURL: 'https://example.com/video.mp4',
      response: new ArrayBuffer(10)
    }

    await expect(new XhrLoader().load({
      url: 'https://example.com/video.mp4',
      logger,
      range: [0, 0],
      responseType: ResponseType.ARRAY_BUFFER,
      rangeRequestMustReturn206: true
    })).rejects.toMatchObject({
      message: 'bad response,range request must return 206 unless redirected',
      response: {
        status: 200,
        url: 'https://example.com/video.mp4'
      }
    })
  })

  test('allows range request when redirected', async () => {
    MockXMLHttpRequest.nextResponse = {
      status: 200,
      headers: 'content-length: 10',
      responseURL: 'https://redirected.example.com/video.mp4',
      response: new ArrayBuffer(10)
    }

    const res = await new XhrLoader().load({
      url: 'https://example.com/video.mp4',
      logger,
      range: [0, 0],
      responseType: ResponseType.ARRAY_BUFFER,
      rangeRequestMustReturn206: true
    })

    expect(res.response.status).toBe(200)
    expect(res.response.url).toBe('https://redirected.example.com/video.mp4')
  })

  test('allows range request when status is 206', async () => {
    MockXMLHttpRequest.nextResponse = {
      status: 206,
      headers: 'content-length: 10\r\ncontent-range: bytes 0-9/100',
      responseURL: 'https://example.com/video.mp4',
      response: new ArrayBuffer(10)
    }

    const res = await new XhrLoader().load({
      url: 'https://example.com/video.mp4',
      logger,
      range: [0, 0],
      responseType: ResponseType.ARRAY_BUFFER,
      rangeRequestMustReturn206: true
    })

    expect(res.response.status).toBe(206)
  })

  test('rejects range request when content-range and content-length do not match request range', async () => {
    MockXMLHttpRequest.nextResponse = {
      status: 206,
      headers: 'content-length: 10\r\ncontent-range: bytes 1-10/100',
      responseURL: 'https://example.com/video.mp4',
      response: new ArrayBuffer(10)
    }

    await expect(new XhrLoader().load({
      url: 'https://example.com/video.mp4',
      logger,
      range: [0, 9],
      responseType: ResponseType.ARRAY_BUFFER,
      rangeRequestMustReturn206: true
    })).rejects.toMatchObject({
      message: 'bad response,response range start does not match request range',
      response: {
        status: 206,
        url: 'https://example.com/video.mp4'
      }
    })
  })

  test('supports dynamicTimeoutIns without getClampedTimeout (e.g. EWMA type 1)', async () => {
    MockXMLHttpRequest.nextResponse = {
      status: 206,
      headers: 'content-length: 10\r\ncontent-range: bytes 0-9/100',
      responseURL: 'https://example.com/video.mp4',
      response: new ArrayBuffer(10)
    }

    const loader = new XhrLoader()
    const dynamicTimeoutIns = getSharedDynamicTimeoutIns({
      type: 1,
      initialTimeout: 2500
    })

    const res = await loader.load({
      url: 'https://example.com/video.mp4',
      logger,
      range: [0, 9],
      responseType: ResponseType.ARRAY_BUFFER,
      dynamicTimeoutIns
    })

    expect(res.response.status).toBe(206)
    expect(MockXMLHttpRequest.lastInstance?.timeout).toBe(2500)
    expect(loader.curTimeout).toBe(2500)
  })

  test('sends custom headers and Range when headers is a Headers instance', async () => {
    MockXMLHttpRequest.nextResponse = {
      status: 206,
      headers: 'content-length: 10\r\ncontent-range: bytes 0-9/100',
      responseURL: 'https://example.com/video.mp4',
      response: new ArrayBuffer(10)
    }

    const realHeaders = global.Headers
    if (typeof global.Headers === 'undefined') {
      class MockHeaders {
        private _map = new Map<string, string>()
        constructor(init?: [string, string][]) {
          if (init) {
            for (const [k, v] of init) {
              this._map.set(k.toLowerCase(), v)
            }
          }
        }
        forEach(cb: (value: string, key: string) => void) {
          this._map.forEach((value, key) => cb(value, key))
        }
      }
      global.Headers = MockHeaders as unknown as typeof Headers
    }

    try {
      const headers = new Headers([
        ['X-Custom', 'abc'],
        ['Range', 'bytes=0-1']
      ])

      await new XhrLoader().load({
        url: 'https://example.com/video.mp4',
        logger,
        range: [0, 9],
        responseType: ResponseType.ARRAY_BUFFER,
        headers
      })

      const sent = MockXMLHttpRequest.lastInstance?.requestHeaders || {}
      expect(sent['x-custom'] ?? sent['X-Custom']).toBe('abc')
      expect(sent.Range).toBe('bytes=0-9')
    } finally {
      global.Headers = realHeaders
    }
  })

  test('sends custom headers and Range when headers is a tuple array without mutating caller input', async () => {
    MockXMLHttpRequest.nextResponse = {
      status: 206,
      headers: 'content-length: 10\r\ncontent-range: bytes 0-9/100',
      responseURL: 'https://example.com/video.mp4',
      response: new ArrayBuffer(10)
    }

    const headers: [string, string][] = [
      ['X-Custom', 'abc'],
      ['Range', 'bytes=0-1']
    ]

    await new XhrLoader().load({
      url: 'https://example.com/video.mp4',
      logger,
      range: [0, 9],
      responseType: ResponseType.ARRAY_BUFFER,
      headers
    })

    expect(MockXMLHttpRequest.lastInstance?.requestHeaders).toEqual({
      'X-Custom': 'abc',
      Range: 'bytes=0-9'
    })
    expect(headers).toEqual([
      ['X-Custom', 'abc'],
      ['Range', 'bytes=0-1']
    ])
  })
})
