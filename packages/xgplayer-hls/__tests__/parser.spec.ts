import { M3U8Parser } from '../src/hls/manifest-loader/parser'
import type { MasterPlaylist, MediaPlaylist } from '../src/hls/manifest-loader/parser/model'

function parseMedia(text: string, url?: string, isLls?: boolean): MediaPlaylist {
  return M3U8Parser.parse(text, url, isLls) as MediaPlaylist
}

function parseMaster(text: string, url?: string): MasterPlaylist {
  return M3U8Parser.parse(text, url) as MasterPlaylist
}

describe('m3u8 parser', () => {

  test.each([
    ['?segment=1.ts', 'https://example.test/live/playlist.m3u8?segment=1.ts'],
    ['?', 'https://example.test/live/playlist.m3u8?'],
    ['?segment=1.ts#part', 'https://example.test/live/playlist.m3u8?segment=1.ts#part'],
    ['?segment=/a/b.ts', 'https://example.test/live/playlist.m3u8?segment=/a/b.ts']
  ])('resolves a query-only media URL: %s', (uri, expected) => {
    const ret = parseMedia(
      '#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\n' + uri,
      'https://example.test/live/playlist.m3u8?old=1#old'
    )
    expect(ret.segments[0].url).toBe(expected)
  })

  test('resolves query-only key and map URLs against the playlist file', () => {
    const ret = parseMedia(
      '#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:4\n' +
      '#EXT-X-KEY:METHOD=AES-128,URI="?key=example",IV=0x00000000000000000000000000000001\n' +
      '#EXT-X-MAP:URI="?init=1.mp4"\n#EXTINF:4,\nseg.m4s',
      'https://example.test/live/playlist.m3u8?old=1#old'
    )
    expect(ret.segments[0].key!.url).toBe('https://example.test/live/playlist.m3u8?key=example')
    expect(ret.segments[0].initSegment!.url).toBe('https://example.test/live/playlist.m3u8?init=1.mp4')
  })

  test('resolves query-only variant and rendition URLs against the master file', () => {
    const ret = parseMaster(
      '#EXTM3U\n' +
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Audio",URI="?audio=1"\n' +
      '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Subtitles",URI="?subs=1"\n' +
      '#EXT-X-STREAM-INF:BANDWIDTH=100000,AUDIO="audio",SUBTITLES="subs"\n?variant=1',
      'https://example.test/live/master.m3u8?old=1#old'
    )
    expect(ret.streams[0].url).toBe('https://example.test/live/master.m3u8?variant=1')
    expect(ret.streams[0].audioStreams[0].url).toBe('https://example.test/live/master.m3u8?audio=1')
    expect(ret.streams[0].subtitleStreams[0].url).toBe('https://example.test/live/master.m3u8?subs=1')
  })

  test('resolves a query-only low-latency part URL against the playlist file', () => {
    const ret = parseMedia(
      '#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXT-X-PART-INF:PART-TARGET=1\n' +
      '#EXT-X-PART:DURATION=1,URI="?part=1",INDEPENDENT=YES',
      'https://example.test/live/playlist.m3u8?old=1#old',
      true
    )
    expect(ret.segments[0].url).toBe('https://example.test/live/playlist.m3u8?part=1')
  })

  test.each([
    ['/live/playlist.m3u8', '720p/seg0.ts', '/live/720p/seg0.ts'],
    ['/live/playlist.m3u8', '/cdn/seg0.ts', '/cdn/seg0.ts'],
    ['/live/playlist.m3u8', '?v=1', '/live/playlist.m3u8?v=1'],
    [
      '/live/playlist.m3u8',
      'https://cdn.example.test/seg0.ts',
      'https://cdn.example.test/seg0.ts'
    ],
    ['/playlist.m3u8?old=1#hash', 'seg0.ts', '/seg0.ts'],
    ['/playlist.m3u8?old=1#hash', '?v=1', '/playlist.m3u8?v=1'],
    ['live/playlist.m3u8', 'seg0.ts', 'live/seg0.ts'],
    ['live/playlist.m3u8', '/cdn/seg0.ts', '/cdn/seg0.ts'],
    ['live/playlist.m3u8', '?v=1', 'live/playlist.m3u8?v=1'],
    ['playlist.m3u8', 'seg0.ts', 'seg0.ts'],
    ['playlist.m3u8', '/cdn/seg0.ts', '/cdn/seg0.ts'],
    ['playlist.m3u8', '?v=1', 'playlist.m3u8?v=1'],
    ['https://example.test', 'seg0.ts', 'https://example.test/seg0.ts'],
    ['https://example.test', '/seg0.ts', 'https://example.test/seg0.ts'],
    ['https://example.test?playlist=1/2', 'seg0.ts', 'https://example.test/seg0.ts'],
    [
      'https://example.test?playlist=1',
      '/cdn/seg0.ts',
      'https://example.test/cdn/seg0.ts'
    ],
    ['//cdn.example.test?id=1', 'seg0.ts', '//cdn.example.test/seg0.ts'],
    ['//cdn.example.test?id=1', '/cdn/seg0.ts', '//cdn.example.test/cdn/seg0.ts']
  ])('resolves media URL against %s (%s)', (parentUrl, uri, expected) => {
    const ret = parseMedia(
      `#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\n${uri}`,
      parentUrl
    )
    expect(ret.segments[0].url).toBe(expected)
  })

  test('resolves variant and rendition URLs for relative and slashless bases', () => {
    const masterText = [
      '#EXTM3U',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Audio",URI="audio/index.m3u8"',
      '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Subs",URI="/subs/en.m3u8"',
      '#EXT-X-STREAM-INF:BANDWIDTH=100000,AUDIO="audio",SUBTITLES="subs"',
      '720p/index.m3u8'
    ].join('\n')

    const fromRootRelative = parseMaster(masterText, '/live/master.m3u8')
    expect(fromRootRelative.streams[0].url).toBe('/live/720p/index.m3u8')
    expect(fromRootRelative.streams[0].audioStreams[0].url).toBe('/live/audio/index.m3u8')
    expect(fromRootRelative.streams[0].subtitleStreams[0].url).toBe('/subs/en.m3u8')

    const fromSlashless = parseMaster(masterText, 'https://example.test?master=1')
    expect(fromSlashless.streams[0].url).toBe('https://example.test/720p/index.m3u8')
    expect(fromSlashless.streams[0].audioStreams[0].url).toBe(
      'https://example.test/audio/index.m3u8'
    )
    expect(fromSlashless.streams[0].subtitleStreams[0].url).toBe(
      'https://example.test/subs/en.m3u8'
    )
  })

  test('resolves key, map, and part URLs for relative and slashless bases', () => {
    const keyMapText = [
      '#EXTM3U',
      '#EXT-X-VERSION:7',
      '#EXT-X-TARGETDURATION:4',
      '#EXT-X-KEY:METHOD=AES-128,URI="enc.key",IV=0x00000000000000000000000000000001',
      '#EXT-X-MAP:URI="/init/main.mp4"',
      '#EXTINF:4,',
      'seg.m4s'
    ].join('\n')

    const fromRootRelative = parseMedia(keyMapText, '/live/playlist.m3u8')
    expect(fromRootRelative.segments[0].key?.url).toBe('/live/enc.key')
    expect(fromRootRelative.segments[0].initSegment?.url).toBe('/init/main.mp4')

    const fromSlashless = parseMedia(keyMapText, 'https://example.test?playlist=1')
    expect(fromSlashless.segments[0].key?.url).toBe('https://example.test/enc.key')
    expect(fromSlashless.segments[0].initSegment?.url).toBe(
      'https://example.test/init/main.mp4'
    )

    const llText = [
      '#EXTM3U',
      '#EXT-X-TARGETDURATION:4',
      '#EXT-X-PART-INF:PART-TARGET=1',
      '#EXT-X-PART:DURATION=1,URI="part0.m4s",INDEPENDENT=YES'
    ].join('\n')

    const llFromRootRelative = parseMedia(llText, '/live/playlist.m3u8', true)
    expect(llFromRootRelative.segments[0].url).toBe('/live/part0.m4s')

    const llFromSlashless = parseMedia(llText, 'https://example.test?playlist=1', true)
    expect(llFromSlashless.segments[0].url).toBe('https://example.test/part0.m4s')
  })

  test('No #EXTM3U', () => {
    expect(() => {
      M3U8Parser.parse('')
    }).toThrow()
  })

  test('Master Playlist', () => {
    const ret = parseMaster(`
    #EXTM3U
    #EXT-X-VERSION:1
    #EXT-X-STREAM-INF:PROGRAM-ID=1,BANDWIDTH=836280,CODECS="mp4a.40.2,avc1.64001f",RESOLUTION=848x360,NAME="480"
    /sec()/mp4_h264_aac_hq.m3u8
    #EXT-X-STREAM-INF:PROGRAM-ID=1,BANDWIDTH=836280,CODECS="mp4a.40.2,avc1.64001f",RESOLUTION=848x360,NAME="480"
    158282701_mp4_h264_aac_hq.m3u8?test=2&test2=3#hh
    #EXT-X-STREAM-INF:PROGRAM-ID=1,BANDWIDTH=246440,CODECS="mp4a.40.5,avc1.42000d",RESOLUTION=320x136,NAME="240"
    http://xg.xg.com/video/107/282/158282701_mp4_h264_aac_ld.m3u8
    #EXT-X-STREAM-INF:PROGRAM-ID=1,BANDWIDTH=246440,CODECS="mp4a.40.5,avc1.42000d",RESOLUTION=320x136,NAME="240"
    https://xg.com/video/107/282/158282701_mp4_h264_aac_ld.m3u8
    #EXT-X-STREAM-INF:PROGRAM-ID=1,BANDWIDTH=460560,CODECS="mp4a.40.5,avc1.420016",RESOLUTION=512x216,NAME="380"
    video/video/158282701_mp4_h264_aac.m3u8
    #EXT-X-STREAM-INF:PROGRAM-ID=1,BANDWIDTH=460560,CODECS="mp4a.40.5,avc1.420016",RESOLUTION=512x216,NAME="380"
    //xg.com/video/107/282/158282701_mp4_h264_aac.m3u8
    `,
    'http://xg.com/video/a.m3u8?query=a#hash')

    expect(ret.version).toBe(1)
    expect(ret.streams.length).toBe(6)

    expect(ret.streams[0].bitrate).toBe(836280)
    expect(ret.streams[1].bitrate).toBe(836280)
    expect(ret.streams[2].bitrate).toBe(246440)
    expect(ret.streams[3].bitrate).toBe(246440)
    expect(ret.streams[4].bitrate).toBe(460560)
    expect(ret.streams[5].bitrate).toBe(460560)

    expect(ret.streams[0].width).toBe(848)
    expect(ret.streams[1].width).toBe(848)
    expect(ret.streams[2].width).toBe(320)
    expect(ret.streams[3].width).toBe(320)
    expect(ret.streams[4].width).toBe(512)
    expect(ret.streams[5].width).toBe(512)

    expect(ret.streams[0].height).toBe(360)
    expect(ret.streams[1].height).toBe(360)
    expect(ret.streams[2].height).toBe(136)
    expect(ret.streams[3].height).toBe(136)
    expect(ret.streams[4].height).toBe(216)
    expect(ret.streams[5].height).toBe(216)

    expect(ret.streams[0].url).toBe('http://xg.com/sec()/mp4_h264_aac_hq.m3u8')
    expect(ret.streams[1].url).toBe('http://xg.com/video/158282701_mp4_h264_aac_hq.m3u8?test=2&test2=3#hh')
    expect(ret.streams[2].url).toBe('http://xg.xg.com/video/107/282/158282701_mp4_h264_aac_ld.m3u8')
    expect(ret.streams[3].url).toBe('https://xg.com/video/107/282/158282701_mp4_h264_aac_ld.m3u8')
    expect(ret.streams[4].url).toBe('http://xg.com/video/video/video/158282701_mp4_h264_aac.m3u8')
    expect(ret.streams[5].url).toBe('//xg.com/video/107/282/158282701_mp4_h264_aac.m3u8')

    expect(ret.streams[0].audioCodec).toBe('mp4a.40.2')
    expect(ret.streams[1].audioCodec).toBe('mp4a.40.2')
    expect(ret.streams[2].audioCodec).toBe('mp4a.40.5')
    expect(ret.streams[3].audioCodec).toBe('mp4a.40.5')
    expect(ret.streams[4].audioCodec).toBe('mp4a.40.5')
    expect(ret.streams[5].audioCodec).toBe('mp4a.40.5')

    expect(ret.streams[0].videoCodec).toBe('avc1.64001f')
    expect(ret.streams[1].videoCodec).toBe('avc1.64001f')
    expect(ret.streams[2].videoCodec).toBe('avc1.42000d')
    expect(ret.streams[3].videoCodec).toBe('avc1.42000d')
    expect(ret.streams[4].videoCodec).toBe('avc1.420016')
    expect(ret.streams[5].videoCodec).toBe('avc1.420016')

    expect(ret.streams[0].textCodec).toBe(undefined)
    expect(ret.streams[1].textCodec).toBe(undefined)
    expect(ret.streams[2].textCodec).toBe(undefined)
    expect(ret.streams[3].textCodec).toBe(undefined)
    expect(ret.streams[4].textCodec).toBe(undefined)
    expect(ret.streams[5].textCodec).toBe(undefined)

    expect(ret.streams[0].name).toBe('480')
    expect(ret.streams[1].name).toBe('480')
    expect(ret.streams[2].name).toBe('240')
    expect(ret.streams[3].name).toBe('240')
    expect(ret.streams[4].name).toBe('380')
    expect(ret.streams[5].name).toBe('380')
  })

  test('reads the video codec of an AV1 variant', () => {
    const ret = parseMaster(
      '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=836280,CODECS="av01.0.05M.08,mp4a.40.2"\nav1.m3u8',
      'https://example.test/live/master.m3u8'
    )
    expect(ret.streams[0].videoCodec).toBe('av01.0.05M.08')
    expect(ret.streams[0].audioCodec).toBe('mp4a.40.2')
  })

  test('Audio and video separation', () => {
    const ret = parseMaster(`
      #EXTM3U
      ## Generated 

      #EXT-X-MEDIA:TYPE=AUDIO,URI="playlist_a-eng-0128k-aac-2c.mp4.m3u8",GROUP-ID="default-audio-group",LANGUAGE="en",NAME="stream_5",DEFAULT=YES,AUTOSELECT=YES,CHANNELS="2"
      #EXT-X-MEDIA:TYPE=AUDIO,URI="playlist_a-deu-0128k-aac-2c.mp4.m3u8",GROUP-ID="default-audio-group",LANGUAGE="de",NAME="stream_4",AUTOSELECT=YES,CHANNELS="2"
      #EXT-X-MEDIA:TYPE=AUDIO,URI="playlist_a-ita-0128k-aac-2c.mp4.m3u8",GROUP-ID="default-audio-group",LANGUAGE="it",NAME="stream_8",AUTOSELECT=YES,CHANNELS="2"
      #EXT-X-MEDIA:TYPE=AUDIO,URI="playlist_a-fra-0128k-aac-2c.mp4.m3u8",GROUP-ID="default-audio-group",LANGUAGE="fr",NAME="stream_7",AUTOSELECT=YES,CHANNELS="2"
      #EXT-X-MEDIA:TYPE=AUDIO,URI="playlist_a-spa-0128k-aac-2c.mp4.m3u8",GROUP-ID="default-audio-group",LANGUAGE="es",NAME="stream_9",AUTOSELECT=YES,CHANNELS="2"
      #EXT-X-MEDIA:TYPE=AUDIO,URI="playlist_a-eng-0384k-aac-6c.mp4.m3u8",GROUP-ID="default-audio-group",LANGUAGE="en",NAME="stream_6",CHANNELS="6"

      #EXT-X-MEDIA:TYPE=SUBTITLES,URI="playlist_s-en.webvtt.m3u8",GROUP-ID="default-text-group",LANGUAGE="en",NAME="stream_0",DEFAULT=YES,AUTOSELECT=YES
      #EXT-X-MEDIA:TYPE=SUBTITLES,URI="playlist_s-el.webvtt.m3u8",GROUP-ID="default-text-group",LANGUAGE="el",NAME="stream_1",AUTOSELECT=YES
      #EXT-X-MEDIA:TYPE=SUBTITLES,URI="playlist_s-fr.webvtt.m3u8",GROUP-ID="default-text-group",LANGUAGE="fr",NAME="stream_2",AUTOSELECT=YES
      #EXT-X-MEDIA:TYPE=SUBTITLES,URI="playlist_s-pt-BR.webvtt.m3u8",GROUP-ID="default-text-group",LANGUAGE="pt-BR",NAME="stream_3",AUTOSELECT=YES

      #EXT-X-STREAM-INF:BANDWIDTH=8062646,AVERAGE-BANDWIDTH=1824731,CODECS="avc1.4d401f,mp4a.40.2",RESOLUTION=768x576,AUDIO="default-audio-group",SUBTITLES="default-text-group"
      playlist_v-0576p-1400k-libx264.mp4.m3u8
      #EXT-X-STREAM-INF:BANDWIDTH=6096050,AVERAGE-BANDWIDTH=1410993,CODECS="avc1.4d401f,mp4a.40.2",RESOLUTION=640x480,AUDIO="default-audio-group",SUBTITLES="default-text-group"
      playlist_v-0480p-1000k-libx264.mp4.m3u8
      #EXT-X-STREAM-INF:BANDWIDTH=4005148,AVERAGE-BANDWIDTH=1146764,CODECS="avc1.4d401f,mp4a.40.2",RESOLUTION=480x360,AUDIO="default-audio-group",SUBTITLES="default-text-group"
      playlist_v-0360p-0750k-libx264.mp4.m3u8
      #EXT-X-STREAM-INF:BANDWIDTH=2190444,AVERAGE-BANDWIDTH=784019,CODECS="avc1.4d401f,mp4a.40.2",RESOLUTION=320x240,AUDIO="default-audio-group",SUBTITLES="default-text-group"
      playlist_v-0240p-0400k-libx264.mp4.m3u8
      #EXT-X-STREAM-INF:BANDWIDTH=827972,AVERAGE-BANDWIDTH=482170,CODECS="avc1.42c01e,mp4a.40.2",RESOLUTION=192x144,AUDIO="default-audio-group",SUBTITLES="default-text-group"
      playlist_v-0144p-0100k-libx264.mp4.m3u8
    `)

    expect(ret.isMaster).toBe(true)
    expect(ret.streams.length).toBe(5)

    expect(ret.streams[0].id).toBe(0)
    expect(ret.streams[0].bitrate).toBe(1824731)
    expect(ret.streams[0].width).toBe(768)
    expect(ret.streams[0].height).toBe(576)
    expect(ret.streams[0].url).toBe('playlist_v-0576p-1400k-libx264.mp4.m3u8')
    expect(ret.streams[0].audioCodec).toBe('mp4a.40.2')
    expect(ret.streams[0].videoCodec).toBe('avc1.4d401f')
    expect(ret.streams[0].audioGroup).toBe('default-audio-group')
    expect(ret.streams[0].audioStreams.length).toBe(6)
    expect(ret.streams[0].audioStreams[0].url).toBe('playlist_a-eng-0128k-aac-2c.mp4.m3u8')
    expect(ret.streams[0].audioStreams[1].url).toBe('playlist_a-deu-0128k-aac-2c.mp4.m3u8')
    expect(ret.streams[0].audioStreams[2].url).toBe('playlist_a-ita-0128k-aac-2c.mp4.m3u8')
    expect(ret.streams[0].audioStreams[3].url).toBe('playlist_a-fra-0128k-aac-2c.mp4.m3u8')
    expect(ret.streams[0].audioStreams[4].url).toBe('playlist_a-spa-0128k-aac-2c.mp4.m3u8')
    expect(ret.streams[0].audioStreams[5].url).toBe('playlist_a-eng-0384k-aac-6c.mp4.m3u8')
    expect(ret.streams[0].audioStreams[0].default).toBe(true)

    expect(ret.streams[1].id).toBe(1)
    expect(ret.streams[1].bitrate).toBe(1410993)
    expect(ret.streams[1].width).toBe(640)
    expect(ret.streams[1].height).toBe(480)
    expect(ret.streams[1].url).toBe('playlist_v-0480p-1000k-libx264.mp4.m3u8')
    expect(ret.streams[1].audioCodec).toBe('mp4a.40.2')
    expect(ret.streams[1].videoCodec).toBe('avc1.4d401f')
    expect(ret.streams[1].audioGroup).toBe('default-audio-group')

    expect(ret.streams[2].id).toBe(2)
    expect(ret.streams[2].bitrate).toBe(1146764)
    expect(ret.streams[2].width).toBe(480)
    expect(ret.streams[2].height).toBe(360)
    expect(ret.streams[2].url).toBe('playlist_v-0360p-0750k-libx264.mp4.m3u8')
    expect(ret.streams[2].audioCodec).toBe('mp4a.40.2')
    expect(ret.streams[2].videoCodec).toBe('avc1.4d401f')
    expect(ret.streams[2].audioGroup).toBe('default-audio-group')

    expect(ret.streams[3].id).toBe(3)
    expect(ret.streams[3].bitrate).toBe(784019)
    expect(ret.streams[3].width).toBe(320)
    expect(ret.streams[3].height).toBe(240)
    expect(ret.streams[3].url).toBe('playlist_v-0240p-0400k-libx264.mp4.m3u8')
    expect(ret.streams[3].audioCodec).toBe('mp4a.40.2')
    expect(ret.streams[3].videoCodec).toBe('avc1.4d401f')
    expect(ret.streams[3].audioGroup).toBe('default-audio-group')

    expect(ret.streams[4].id).toBe(4)
    expect(ret.streams[4].bitrate).toBe(482170)
    expect(ret.streams[4].width).toBe(192)
    expect(ret.streams[4].height).toBe(144)
    expect(ret.streams[4].url).toBe('playlist_v-0144p-0100k-libx264.mp4.m3u8')
    expect(ret.streams[4].audioCodec).toBe('mp4a.40.2')
    expect(ret.streams[4].videoCodec).toBe('avc1.42c01e')
    expect(ret.streams[4].audioGroup).toBe('default-audio-group')
  })

  test('keeps the start metadata when a later date range tag supplies the end', () => {
    const start = '2026-01-01T12:00:00.000Z'
    const end = '2026-01-01T12:00:04.500Z'
    const ret = parseMedia([
      '#EXTM3U',
      '#EXT-X-TARGETDURATION:5',
      `#EXT-X-PROGRAM-DATE-TIME:${start}`,
      `#EXT-X-DATERANGE:ID="break",START-DATE="${start}",CLASS="ad",PLANNED-DURATION=5`,
      '#EXTINF:4.5,',
      'segment.ts',
      `#EXT-X-DATERANGE:ID="break",START-DATE="${start}",END-DATE="${end}",DURATION=4.5`
    ].join('\n'))

    expect(ret.dateRanges.break).toMatchObject({
      CLASS: 'ad',
      'PLANNED-DURATION': '5',
      DURATION: '4.5',
      _startDate: new Date(start),
      _endDate: new Date(end)
    })
  })

  test('keeps the first end date when a repeated date range conflicts', () => {
    const start = '2026-01-01T12:00:00Z'
    const tag = `#EXT-X-DATERANGE:ID="marker",START-DATE="${start}"`
    const ret = parseMedia([
      '#EXTM3U',
      '#EXT-X-TARGETDURATION:5',
      `#EXT-X-PROGRAM-DATE-TIME:${start}`,
      `${tag},END-DATE="${start}"`,
      `${tag},END-DATE="2026-01-01T12:00:04Z"`,
      `#EXT-X-DATERANGE:ID="early",START-DATE="${start}",END-DATE="2026-01-01T11:59:59Z"`,
      `#EXT-X-DATERANGE:ID="invalid",START-DATE="${start}",END-DATE="invalid"`,
      '#EXTINF:5,',
      'segment.ts'
    ].join('\n'))

    expect(ret.dateRanges.marker._endDate).toEqual(new Date(start))
    expect(ret.dateRanges.early).toBeUndefined()
    expect(ret.dateRanges.invalid).toBeUndefined()
  })

  test('Media Playlist', () => {
    const ret = parseMedia(`
    # comment
    #EX-EXT-X-PLAYLIST-TYPE:common
    #EXTM3U
    # comment
    #EXT-X-VERSION:3
    #EXT-X-PLAYLIST-TYPE:VOD
    #EXT-X-MEDIA-SEQUENCE:7794
    #EXT-X-DISCONTINUITY-SEQUENCE:20
    #EXT-X-TARGETDURATION:15
 
    #EXT-X-KEY:METHOD=AES-128,URI="/key.php?r=52",KEYFORMATVERSIONS="1/2",KEYFORMAT="id",IV=0x7c3cb56562d0a10827489996dead35eb
    
    # comment
    # comment
    # comment
    #comment
    #comment
    #EXTINF:2.833,
    #EXT-X-BYTERANGE:143068@1039452
    //xg.com/fileSequence52-A.ts
    #EXT-X-BYTERANGE:96256@943196
    #EXTINF:15.0,
    /fileSequence52-B.ts
    #EXT-X-BYTERANGE:140060@803136
    #EXTINF:13.333,
    fileSequence52-C.ts
    
    #EXT-X-MAP:URI="main.mp4",BYTERANGE="718@0"
    #EXT-X-KEY:METHOD=AES-128,URI="key.php?r=53",KEYFORMATVERSIONS="1"
    #EXT-X-DISCONTINUITY
    #EXT-X-BYTERANGE:96256
    #EXTINF:15.0,
    https://xg.com/fileSequence53-A.ts
    #EXT-X-KEY:METHOD=AES-128,URI="key.php?r=53",KEYFORMATVERSIONS="1"
    #EXT-X-BYTERANGE:143068
    #EXTINF:15.123,title
    fileSequence53-b.ts
    #EXT-X-ENDLIST
    `,
    'https://test/video')

    expect(ret.version).toBe(3)
    expect(ret.type).toBe('VOD')
    expect(ret.live).toBe(false)
    expect(ret.targetDuration).toBe(15)
    expect(ret.totalDuration).toBe(2.833+15+13.333+15+15.123)
    expect(ret.startSN).toBe(7794)
    expect(ret.endSN).toBe(7798)
    expect(ret.startCC).toBe(20)
    expect(ret.endCC).toBe(21)
    expect(ret.segments.length).toBe(5)

    expect(ret.segments[0].sn).toBe(7794)
    expect(ret.segments[1].sn).toBe(7795)
    expect(ret.segments[2].sn).toBe(7796)
    expect(ret.segments[3].sn).toBe(7797)
    expect(ret.segments[4].sn).toBe(7798)

    expect(ret.segments[0].cc).toBe(20)
    expect(ret.segments[1].cc).toBe(20)
    expect(ret.segments[2].cc).toBe(20)
    expect(ret.segments[3].cc).toBe(21)
    expect(ret.segments[4].cc).toBe(21)

    expect(ret.segments[0].duration).toBe(2.833)
    expect(ret.segments[1].duration).toBe(15)
    expect(ret.segments[2].duration).toBe(13.333)
    expect(ret.segments[3].duration).toBe(15)
    expect(ret.segments[4].duration).toBe(15.123)

    expect(ret.segments[0].start).toBe(0)
    expect(ret.segments[1].start).toBe(2.833)
    expect(ret.segments[2].start).toBe(2.833+15)
    expect(ret.segments[3].start).toBe(2.833+15+13.333)
    expect(ret.segments[4].start).toBe(2.833+15+13.333+15)

    expect(ret.segments[0].isLast).toBe(false)
    expect(ret.segments[1].isLast).toBe(false)
    expect(ret.segments[2].isLast).toBe(false)
    expect(ret.segments[3].isLast).toBe(false)
    expect(ret.segments[4].isLast).toBe(true)

    expect(ret.segments[0].url).toBe('//xg.com/fileSequence52-A.ts')
    expect(ret.segments[1].url).toBe('https://test/fileSequence52-B.ts')
    expect(ret.segments[2].url).toBe('https://test/fileSequence52-C.ts')
    expect(ret.segments[3].url).toBe('https://xg.com/fileSequence53-A.ts')
    expect(ret.segments[4].url).toBe('https://test/fileSequence53-b.ts')

    expect(ret.segments[0].byteRange).toEqual([1039452, 1039452+143068 - 1])
    expect(ret.segments[1].byteRange).toEqual([943196, 943196+96256 - 1])
    expect(ret.segments[2].byteRange).toEqual([803136, 803136+140060 - 1])
    expect(ret.segments[3].byteRange).toEqual([803136+140060, 803136+140060+96256 - 1])
    expect(ret.segments[4].byteRange).toEqual([803136+140060+96256, 803136+140060+96256+143068 - 1])

    expect(ret.segments[0].isInitSegment).toBe(false)
    expect(ret.segments[1].isInitSegment).toBe(false)
    expect(ret.segments[2].isInitSegment).toBe(false)
    expect(ret.segments[3].isInitSegment).toBe(false)
    expect(ret.segments[4].isInitSegment).toBe(false)

    expect(ret.segments[0].title).toBe('')
    expect(ret.segments[1].title).toBe('')
    expect(ret.segments[2].title).toBe('')
    expect(ret.segments[3].title).toBe('')
    expect(ret.segments[4].title).toBe('title')

    const initSegment = ret.segments[3].initSegment!
    expect(initSegment.url).toBe('https://test/main.mp4')
    expect(initSegment.isInitSegment).toBe(true)
    expect(initSegment.byteRange).toEqual([0, 718 - 1])

    expect(ret.segments[0].key!.method).toBe('AES-128')
    expect(ret.segments[1].key!.method).toBe('AES-128')
    expect(ret.segments[2].key!.method).toBe('AES-128')
    expect(ret.segments[3].key!.method).toBe('AES-128')
    expect(ret.segments[4].key!.method).toBe('AES-128')

    expect(ret.segments[0].key!.url).toBe('https://test/key.php?r=52')
    expect(ret.segments[1].key!.url).toBe('https://test/key.php?r=52')
    expect(ret.segments[2].key!.url).toBe('https://test/key.php?r=52')
    expect(ret.segments[3].key!.url).toBe('https://test/key.php?r=53')
    expect(ret.segments[4].key!.url).toBe('https://test/key.php?r=53')

    expect(ret.segments[0].key!.keyFormat).toBe('id')
    expect(ret.segments[1].key!.keyFormat).toBe('id')
    expect(ret.segments[2].key!.keyFormat).toBe('id')
    expect(ret.segments[3].key!.keyFormat).toBe('identity')
    expect(ret.segments[4].key!.keyFormat).toBe('identity')

    expect(ret.segments[0].key!.keyFormatVersions).toBe('1/2')
    expect(ret.segments[1].key!.keyFormatVersions).toBe('1/2')
    expect(ret.segments[2].key!.keyFormatVersions).toBe('1/2')
    expect(ret.segments[3].key!.keyFormatVersions).toBe('1')
    expect(ret.segments[4].key!.keyFormatVersions).toBe('1')
    
    const iv = new Uint8Array('7c 3c b5 65 62 d0 a1 08 27 48 99 96 de ad 35 eb'.split(' ').map(x => parseInt(x, 16)))
    expect(ret.segments[0].key!.iv).toEqual(iv)
    expect(ret.segments[1].key!.iv).toEqual(iv)
    expect(ret.segments[2].key!.iv).toEqual(iv)
    expect(ret.segments[3].key!.iv).toEqual(new Uint8Array([...Array(14).fill(0), 0x1e, 0x75])) // 7797
    expect(ret.segments[4].key!.iv).toEqual(new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 30, 118]))
  })

})
