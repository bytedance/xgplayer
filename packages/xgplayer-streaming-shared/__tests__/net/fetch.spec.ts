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
}

function loadWithFetch(options: FetchLoadOptions) {
  return new FetchLoader().load(options as unknown as Parameters<FetchLoader['load']>[0])
}

function mockFetch(impl: () => Promise<Record<string, unknown>>) {
  global.fetch = jest.fn(impl) as unknown as typeof fetch
}

describe('FetchLoader', () => {
  const realFetch = global.fetch

  beforeEach(() => {
    logger.debug.mockClear()
  })

  afterEach(() => {
    global.fetch = realFetch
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
})
