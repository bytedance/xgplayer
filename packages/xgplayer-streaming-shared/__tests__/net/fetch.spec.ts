import {
  type DynamicTimeoutInstance,
  getSharedDynamicTimeoutIns
} from '../../src/net/dynamic-timeout'
import { FetchLoader } from '../../src/net/fetch'
import { ResponseType } from '../../src/net/types'

const logger = {
  debug: jest.fn()
}

function createHeaders(headers: Record<string, string>) {
  return {
    get: jest.fn((key: string) => headers[key.toLowerCase()] || null)
  }
}

interface FetchLoadOptions {
  url: string
  logger: typeof logger
  range: [number, number]
  responseType: ResponseType
  rangeRequestMustReturn206?: boolean
  dynamicTimeoutIns?: DynamicTimeoutInstance
  headers?: HeadersInit
}

function loadWithFetch(options: FetchLoadOptions) {
  return new FetchLoader().load(options as unknown as Parameters<FetchLoader['load']>[0])
}

function mockFetch(impl: () => Promise<Record<string, unknown>>) {
  global.fetch = jest.fn(impl) as unknown as typeof fetch
}

describe('FetchLoader', () => {
  const realFetch = global.fetch
  const realHeaders = global.Headers

  beforeEach(() => {
    logger.debug.mockClear()
  })

  afterEach(() => {
    global.fetch = realFetch
    global.Headers = realHeaders
  })

  test('rejects range request when status is not 206 and response is not redirected', async () => {
    const arrayBuffer = jest.fn(async () => new ArrayBuffer(10))
    mockFetch(async () => ({
      ok: true,
      status: 200,
      redirected: false,
      url: 'https://example.com/video.mp4',
      headers: createHeaders({ 'content-length': '10' }),
      arrayBuffer
    }))

    await expect(loadWithFetch({
      url: 'https://example.com/video.mp4',
      logger,
      range: [0, 0],
      responseType: ResponseType.ARRAY_BUFFER,
      rangeRequestMustReturn206: true
    })).rejects.toMatchObject({
      message: 'bad response,range request must return 206 unless redirected',
      response: {
        status: 200,
        redirected: false
      }
    })
    expect(arrayBuffer).not.toHaveBeenCalled()
  })

  test('allows range request when redirected', async () => {
    mockFetch(async () => ({
      ok: true,
      status: 200,
      redirected: true,
      url: 'https://redirected.example.com/video.mp4',
      headers: createHeaders({ 'content-length': '10' }),
      arrayBuffer: async () => new ArrayBuffer(10)
    }))

    const res = await loadWithFetch({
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
    mockFetch(async () => ({
      ok: true,
      status: 206,
      redirected: false,
      url: 'https://example.com/video.mp4',
      headers: createHeaders({
        'content-length': '10',
        'content-range': 'bytes 0-9/100'
      }),
      arrayBuffer: async () => new ArrayBuffer(10)
    }))

    const res = await loadWithFetch({
      url: 'https://example.com/video.mp4',
      logger,
      range: [0, 0],
      responseType: ResponseType.ARRAY_BUFFER,
      rangeRequestMustReturn206: true
    })

    expect(res.response.status).toBe(206)
  })

  test('rejects range request when content-range and content-length do not match request range', async () => {
    const arrayBuffer = jest.fn(async () => new ArrayBuffer(10))
    mockFetch(async () => ({
      ok: true,
      status: 206,
      redirected: false,
      url: 'https://example.com/video.mp4',
      headers: createHeaders({
        'content-length': '10',
        'content-range': 'bytes 1-10/100'
      }),
      arrayBuffer
    }))

    await expect(loadWithFetch({
      url: 'https://example.com/video.mp4',
      logger,
      range: [0, 9],
      responseType: ResponseType.ARRAY_BUFFER,
      rangeRequestMustReturn206: true
    })).rejects.toMatchObject({
      message: 'bad response,response range start does not match request range',
      response: {
        status: 206,
        redirected: false
      }
    })
    expect(arrayBuffer).not.toHaveBeenCalled()
  })

  test('supports dynamicTimeoutIns without getClampedTimeout (e.g. EWMA type 1)', async () => {
    mockFetch(async () => ({
      ok: true,
      status: 206,
      redirected: false,
      url: 'https://example.com/video.mp4',
      headers: createHeaders({
        'content-length': '10',
        'content-range': 'bytes 0-9/100'
      }),
      arrayBuffer: async () => new ArrayBuffer(10)
    }))

    const loader = new FetchLoader()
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
    expect(loader.curTimeout).toBe(2500)
  })

  test('replaces existing Range header case-insensitively when headers is a tuple array without mutating caller input', async () => {
    const fetchMock = jest.fn(async () => ({
      ok: true,
      status: 206,
      redirected: false,
      url: 'https://example.com/video.mp4',
      headers: createHeaders({
        'content-length': '10',
        'content-range': 'bytes 0-9/100'
      }),
      arrayBuffer: async () => new ArrayBuffer(10)
    }))
    global.fetch = fetchMock as unknown as typeof fetch

    const headers: [string, string][] = [
      ['X-Custom', 'abc'],
      ['rAnGe', 'bytes=0-1']
    ]
    await loadWithFetch({
      url: 'https://example.com/video.mp4',
      logger,
      range: [0, 9],
      responseType: ResponseType.ARRAY_BUFFER,
      headers
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const callInit = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1]
    expect(callInit.headers).toEqual([
      ['X-Custom', 'abc'],
      ['Range', 'bytes=0-9']
    ])
    expect(headers).toEqual([
      ['X-Custom', 'abc'],
      ['rAnGe', 'bytes=0-1']
    ])
  })

  test('sends only the requested range when requests share a Headers instance', async () => {
    // The Headers class of jsdom drops Range, a Map keeps it like browsers do.
    global.Headers = Map as unknown as typeof Headers
    const fetchMock = jest.fn(async (_url: string, _init: RequestInit) => ({
      ok: true,
      status: 206,
      redirected: false,
      url: 'https://example.com/video.mp4',
      headers: createHeaders({}),
      arrayBuffer: async () => new ArrayBuffer(10)
    }))
    global.fetch = fetchMock as unknown as typeof fetch

    const headers = new Headers([['X-Custom', 'abc']])
    const request = {
      url: 'https://example.com/video.mp4',
      logger,
      responseType: ResponseType.ARRAY_BUFFER,
      headers
    }
    await loadWithFetch({ ...request, range: [0, 9] })
    await loadWithFetch({ ...request, range: [10, 19] })

    const sent = fetchMock.mock.calls.map(([, init]) => init.headers as Headers)
    expect(sent.map((x) => x.get('Range'))).toEqual(['bytes=0-9', 'bytes=10-19'])
    expect(sent.map((x) => x.get('X-Custom'))).toEqual(['abc', 'abc'])
    expect(headers.has('Range')).toBe(false)
  })
})
