import { LoaderType, NetLoader } from '../../src/net'
import { XhrLoader } from '../../src/net/xhr'

describe('NetLoader error handling', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('rejects a failed relative request and continues processing the queue', async () => {
    const error = new Error('segment unavailable')
    const load = jest
      .spyOn(XhrLoader.prototype, 'load')
      .mockRejectedValueOnce(error)
      .mockResolvedValueOnce('next')
    const loader = new NetLoader({ loaderType: LoaderType.XHR })
    const onError = jest.fn()
    loader.on('networkError', onError)

    const first = loader.load('/segments/1.ts')
    const second = loader.load('/segments/2.ts')

    await expect(first).rejects.toBe(error)
    await expect(second).resolves.toBe('next')
    expect(load).toHaveBeenCalledTimes(2)
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({
        url: '/segments/1.ts',
        domain: location.hostname,
        message: error.message
      })
    )
  })

  it('preserves the request error when there is no valid hostname', async () => {
    const error = new TypeError('invalid request')
    jest.spyOn(XhrLoader.prototype, 'load').mockRejectedValueOnce(error)
    const loader = new NetLoader({ loaderType: LoaderType.XHR })
    const onError = jest.fn()
    loader.on('networkError', onError)

    await expect(loader.load('https://[')).rejects.toBe(error)
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ domain: '' }))
  })

  it('selects the backup when a relative URL fails on the current host', async () => {
    const backup = 'https://backup.example/segment.ts'
    const load = jest
      .spyOn(XhrLoader.prototype, 'load')
      .mockRejectedValueOnce(new Error('failed'))
      .mockResolvedValueOnce('ok')
    const loader = new NetLoader({
      loaderType: LoaderType.XHR,
      retry: 1,
      changeUrlRetry: true,
      urlList: [new URL('segment.ts', document.baseURI).href, backup]
    })

    await expect(loader.load('segment.ts')).resolves.toBe('ok')
    expect(load).toHaveBeenLastCalledWith(expect.objectContaining({ url: backup }))
  })

  it('selects the next backup URL on first retry when url is omitted and page base matches the first backup', async () => {
    const sameHostUrl = new URL('/a', document.baseURI).href
    const cdnUrl = 'https://cdn.invalid/b'
    const load = jest
      .spyOn(XhrLoader.prototype, 'load')
      .mockRejectedValueOnce(new Error('failed'))
      .mockResolvedValueOnce('ok')
    const loader = new NetLoader({
      loaderType: LoaderType.XHR,
      retry: 1,
      changeUrlRetry: true,
      urlList: [sameHostUrl, cdnUrl]
    })
    const onError = jest.fn()
    loader.on('networkError', onError)

    await expect(loader.load()).resolves.toBe('ok')
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ domain: location.hostname })
    )
    expect(load).toHaveBeenLastCalledWith(expect.objectContaining({ url: cdnUrl }))
  })
})
