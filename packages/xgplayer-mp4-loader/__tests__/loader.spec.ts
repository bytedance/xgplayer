import { NetLoader } from 'xgplayer-streaming-shared'
import MP4Loader from '../src'

const URL = 'https://example.com/video.mp4'

describe('MP4Loader loadData', () => {
  test('trims downloadInfo when maxDownloadInfoSize is a number', async () => {
    const loader = new MP4Loader({ url: URL, maxDownloadInfoSize: 2 })
    const loadSpy = jest.spyOn(NetLoader.prototype, 'load').mockResolvedValue({
      data: new Uint8Array([1, 2]),
      options: { startTime: 100, endTime: 200 }
    })

    try {
      for (let i = 0; i < 5; i++) {
        await loader.loadData([i * 10, i * 10 + 9])
      }

      expect(loader.downloadInfo).toHaveLength(2)
      expect(loader.downloadInfo.map((item) => item.range)).toEqual([
        [30, 39],
        [40, 49]
      ])
      expect(loader.downloadInfo[0].startTime).toBeUndefined()
      expect(loader.downloadInfo[0].endTime).toBeUndefined()
      await loader.destroy()
    } finally {
      loadSpy.mockRestore()
    }
  })

  test('trims downloadInfo when maxDownloadInfoSize is a numeric string', async () => {
    const loader = new MP4Loader({
      url: URL,
      maxDownloadInfoSize: '2' as unknown as number
    })
    const loadSpy = jest.spyOn(NetLoader.prototype, 'load').mockResolvedValue({
      data: new Uint8Array([1, 2]),
      options: { startTime: 100, endTime: 200 }
    })

    try {
      for (let i = 0; i < 5; i++) {
        await loader.loadData([i * 10, i * 10 + 9])
      }

      expect(loader.downloadInfo).toHaveLength(2)
      expect(loader.downloadInfo.map((item) => item.range)).toEqual([
        [30, 39],
        [40, 49]
      ])
      expect(loader.downloadInfo[0].startTime).toBeUndefined()
      expect(loader.downloadInfo[0].endTime).toBeUndefined()
      await loader.destroy()
    } finally {
      loadSpy.mockRestore()
    }
  })
})
