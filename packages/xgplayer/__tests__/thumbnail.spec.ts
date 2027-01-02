jest.mock('../src/index', () => ({}))

import Thumbnail from '../src/plugins/common/thumbnail'

function pictureAt(time: number, duration: number, config: { pic_num: number; interval?: number }) {
  const thumbnail = new Thumbnail({
    player: { duration, config: {} },
    config: { ...Thumbnail.defaultConfig, urls: ['a.jpg', 'b.jpg'], row: 10, col: 10, ...config }
  })
  const { urlIndex, rowIndex, colIndex } = thumbnail.getPosition(time)
  return urlIndex * 100 + rowIndex * 10 + colIndex + 1
}

describe('thumbnail picture for a time', () => {
  test.each([
    { name: 'spacing of 1.4s', duration: 180, pic_num: 128, time: 45, picture: 32 },
    { name: 'spacing below 0.5s', duration: 60, pic_num: 128, time: 30, picture: 64 },
    { name: 'end of the video', duration: 180, pic_num: 128, time: 180, picture: 128 },
    { name: 'single picture', duration: 180, pic_num: 1, time: 90, picture: 1 },
    { name: 'cut every 5s, short rest dropped', duration: 182, pic_num: 36, time: 175.5, picture: 36 },
    { name: 'cut every 5s, long rest kept', duration: 184, pic_num: 37, time: 175, picture: 35 },
    { name: 'configured interval', duration: 180, pic_num: 36, interval: 4, time: 100, picture: 25 }
  ])('$name', ({ duration, pic_num, interval, time, picture }) => {
    expect(pictureAt(time, duration, { pic_num, interval })).toBe(picture)
  })
})
