import EventEmitter from 'eventemitter3'
import util from '../util/index.js'
import XHR from '../util/xhr'
import Xml2Json from './xml2json'

function parseMPD (ctx) {
  let xmlString
  if (typeof ctx === 'string') {
    xmlString = ctx
  }
  if (ctx instanceof ArrayBuffer) {
    const uint8arr = new Uint8Array(ctx)
    xmlString = String.fromCharCode.apply(null, uint8arr)
  }
  if (!xmlString) {
    return null
  }
  /**
   * <ContentProtection schemeIdUri="urn:uuid:5E629AF5-38DA-4063-8977-97FFBD9902D4">
   *  <mas:MarlinContentIds>
   *    <mas:MarlinContentId>urn:marlin:kid:5d92bb7de814a7a972d12cc70003043b</mas:MarlinContentId>
   *  </mas:MarlinContentIds>
   *  <MarlinContentIds>
   *    <MarlinContentIds> xx </MarlinContentIds>
   *  </MarlinContentIds>
   *  标签前有前缀，解析会报错，正则去掉前缀
   */
  // xmlString = xmlString.replace(/<([A-z]*:?)*:/g, '<').replace(/<\/([A-z]*:?)*:/g, '</');
  xmlString = xmlString.replace(/<(\/)?(\w+:)+(\w+)/g, '<$1$3')
  return Xml2Json.parse(xmlString)
}

function toNode (value) {
  if (value instanceof Array) {
    return value[0]
  }
  return value
}

function resolveBaseURL (baseURL, node) {
  const item = toNode(node.BaseURL)
  if (!item) {
    return baseURL
  }
  // a BaseURL with attributes, such as serviceLocation, is an object
  return new URL(item.__text || item, new URL(baseURL, window.location.href)).href
}

function parseRange (value) {
  if (!value || typeof value !== 'string') {
    return null
  }
  const range = value.split('-').map(item => parseInt(item, 10))
  if (range.length !== 2 || Number.isNaN(range[0]) || Number.isNaN(range[1])) {
    return null
  }
  return range
}

function fillTemplate (template, representation, number) {
  return template.replace(/\$(?:(RepresentationID|Bandwidth|Number)(?:%0(\d+)d)?)?\$/g, (match, name, width) => {
    if (!name) return '$'
    const value = { RepresentationID: representation.id, Bandwidth: representation.bandwidth, Number: number }[name]
    if (value === undefined) return match
    return width ? util.padStart(value, width, 0) : value
  })
}

function resolveSegmentURL (baseURL, segmentURL, representation, number) {
  if (!segmentURL) {
    return baseURL
  }
  const path = fillTemplate(segmentURL, representation, number)
  if (/^(https?:)?\/\//.test(path)) {
    return path
  }
  if (path.startsWith('/')) {
    const base = new URL(baseURL, window.location.href)
    if (/^https?:$/.test(base.protocol)) {
      return new URL(path, base).href
    }
  }
  return baseURL + path
}

class MPD extends EventEmitter {
  constructor (url) {
    super()
    this.url = url
    this.mediaList = {
      video: [],
      audio: []
    }
    this.retryMax = 10
    this.retry = 0
    this.type = 'live'
    this.isEnd = false
    this.duration = 0
    this.init(url)
  }

  fetch (url) {
    const self = this
    const meta = { TYPE: 'LIVE', ENDLIST: '' }
    const segments = []
    return new Promise((resolve, reject) => {
      new XHR({ type: '', url }).then((res) => {
        const ctx = res.responseText
        if (ctx) {
          const repID = []
          const result = parseMPD(ctx)
          if (result.type === 'static') {
            meta.TYPE = 'VOD'
          }
          if (result.minBufferTime) {
            meta.minBufferTime = util.durationConvert(result.minBufferTime)
          }
          if (result.maxSegmentDuration) {
            meta.maxSegmentDuration = util.durationConvert(result.maxSegmentDuration)
          }
          if (result.mediaPresentationDuration) {
            self.duration = util.durationConvert(result.mediaPresentationDuration)
          }
          const manifestDir = url.split(/[?#]/)[0].replace(/[^/]*$/, '')
          const mpdBaseURL = resolveBaseURL(manifestDir, result)
          const Period = result.Period[0]
          if (!self.duration && Period && Period.duration) {
            self.duration = util.durationConvert(Period.duration)
          }
          meta.duration = self.duration
          const periodBaseURL = resolveBaseURL(mpdBaseURL, Period)
          Period.AdaptationSet.forEach((asItem, asIndex) => {
            let mimeType = 'video/mp4'
            let codecs = 'avc1.64001E'
            let width = '640'
            let height = '360'
            let maxWidth = '640'
            let maxHeight = '360'
            let frameRate = '25'
            let sar = '1:1'
            let startWithSAP = '1'
            let bandwidth = '588633'
            if (asItem.mimeType) {
              mimeType = asItem.mimeType
              if (mimeType === 'video/mp4') {
                codecs = asItem.codecs
                width = parseFloat(asItem.width)
                height = parseFloat(asItem.height)
                maxWidth = parseFloat(asItem.maxWidth)
                maxHeight = parseFloat(asItem.maxHeight)
                frameRate = parseFloat(asItem.frameRate)
                sar = asItem.sar
                startWithSAP = asItem.startWithSAP
                bandwidth = parseFloat(asItem.bandwidth)
              } else if (mimeType === 'audio/mp4') {
                codecs = asItem.codecs
                startWithSAP = asItem.startWithSAP
                bandwidth = parseFloat(asItem.bandwidth)
              }
            }
            const asBaseURL = resolveBaseURL(periodBaseURL, asItem)
            asItem.Representation.forEach((rItem, rIndex) => {
              if (repID.indexOf(rItem.id) > -1) {
                rItem.id = (parseInt(repID[repID.length - 1]) + 1).toString()
              }
              repID.push(rItem.id)
              let initSegment = ''
              let initSegmentRange
              const mediaSegments = []
              let timescale = 0
              let duration = 0
              const baseURL = resolveBaseURL(asBaseURL, rItem)
              if (rItem.mimeType) {
                mimeType = rItem.mimeType
              }
              if (rItem.mimeType) {
                mimeType = rItem.mimeType
              }
              if (mimeType === 'video/mp4') {
                if (rItem.codecs) {
                  codecs = rItem.codecs
                }
                if (rItem.width) {
                  width = parseFloat(rItem.width)
                }
                if (rItem.height) {
                  height = parseFloat(rItem.height)
                }
                if (rItem.maxWidth) {
                  maxWidth = parseFloat(rItem.maxWidth)
                }
                if (rItem.maxHeight) {
                  maxHeight = parseFloat(rItem.maxHeight)
                }
                if (rItem.frameRate) {
                  frameRate = parseFloat(rItem.frameRate)
                }
                if (rItem.sar) {
                  sar = rItem.sar
                }
                if (rItem.startWithSAP) {
                  startWithSAP = rItem.startWithSAP
                }
                if (rItem.bandwidth) {
                  bandwidth = parseFloat(rItem.bandwidth)
                }
              } else if (mimeType === 'audio/mp4') {
                if (rItem.codecs) {
                  codecs = rItem.codecs
                }
                if (rItem.startWithSAP) {
                  startWithSAP = rItem.startWithSAP
                }
                if (rItem.bandwidth) {
                  bandwidth = parseFloat(rItem.bandwidth)
                }
              }
              let ST
              if (asItem.SegmentTemplate && asItem.SegmentTemplate.length > 0) {
                ST = asItem.SegmentTemplate[0]
              }
              if (rItem.SegmentTemplate && rItem.SegmentTemplate.length > 0) {
                ST = rItem.SegmentTemplate[0]
              }
              let SL
              if (asItem.SegmentList && asItem.SegmentList.length > 0) {
                SL = asItem.SegmentList[0]
              }
              if (rItem.SegmentList && rItem.SegmentList.length > 0) {
                SL = rItem.SegmentList[0]
              }
              let encrypted = false
              if (asItem.ContentProtection || rItem.ContentProtection) {
                encrypted = true
              }
              if (ST) {
                initSegment = ST.initialization
                timescale = parseFloat(ST.timescale || 1)
                duration = parseFloat(ST.duration)
                let segmentDuration = duration / timescale
                const start = parseInt(ST.startNumber || 1)
                const end = start + Math.ceil(self.duration / segmentDuration) - 1
                for (let i = start; i <= end; i++) {
                  const startTime = segmentDuration * (i - start)
                  let endTime = segmentDuration * (i - start + 1)
                  if (i === end) {
                    segmentDuration = self.duration - segmentDuration * (end - start)
                    endTime = self.duration
                  }
                  mediaSegments.push({
                    idx: i,
                    start: startTime,
                    end: endTime,
                    url: resolveSegmentURL(baseURL, ST.media, rItem, i),
                    downloaded: false,
                    segmentDuration
                  })
                }
              } else if (SL) {
                timescale = parseFloat(SL.timescale || 1)
                duration = parseFloat(SL.duration || 0)
                const initNode = toNode(SL.Initialization)
                const segmentURLList = SL.SegmentURL || []
                const segmentDuration = timescale ? (duration / timescale) : 0

                initSegment = initNode && initNode.sourceURL
                initSegmentRange = parseRange(initNode && initNode.range)

                segmentURLList.forEach((item, index) => {
                  const mediaRange = parseRange(item.mediaRange)
                  const startTime = segmentDuration * index
                  let endTime = segmentDuration * (index + 1)
                  if (index === segmentURLList.length - 1 && self.duration) {
                    endTime = self.duration
                  }
                  mediaSegments.push({
                    idx: index + 1,
                    start: startTime,
                    end: endTime,
                    url: resolveSegmentURL(baseURL, item.media, rItem),
                    range: mediaRange,
                    downloaded: false,
                    segmentDuration
                  })
                })
              }
              if (mimeType === 'video/mp4') {
                self.mediaList.video.push({
                  id: rItem.id,
                  baseURL,
                  initSegment: resolveSegmentURL(baseURL, initSegment, rItem),
                  initSegmentRange,
                  inited: false,
                  mediaSegments,
                  mimeType,
                  codecs,
                  width,
                  height,
                  maxWidth,
                  maxHeight,
                  frameRate,
                  sar,
                  startWithSAP,
                  bandwidth,
                  timescale,
                  duration,
                  encrypted
                })
              } else if (mimeType === 'audio/mp4') {
                self.mediaList.audio.push({
                  id: rItem.id,
                  baseURL,
                  initSegment: resolveSegmentURL(baseURL, initSegment, rItem),
                  initSegmentRange,
                  inited: false,
                  mediaSegments,
                  mimeType,
                  codecs,
                  startWithSAP,
                  bandwidth,
                  timescale,
                  duration,
                  encrypted
                })
              }
            })
          });
          // console.log(self.mediaList['video'])
          // console.log(self.mediaList['audio'])
          // console.log('66');
          ['video', 'audio'].forEach(mediaType => {
            self.mediaList[mediaType].selectedIdx = 0
            self.mediaList[mediaType].sort((a, b) => {
              return a.bandwidth - b.bandwidth
            })
          })
          resolve({ meta, segments })
        } else {
          reject(new Error('parse error'))
        }
      }).catch((err) => {
        console.error(err)
        reject(err)
      })
    })
  }

  init (url) {
    const self = this
    this.fetch(url).then((res) => {
      self.type = res.meta.TYPE.toLocaleLowerCase()
      self.emit('ready')
    }, () => {
      console.log('mpd init reject');
      ['video', 'audio'].forEach(mediaType => {
        self.mediaList[mediaType] = []
      })
      self.retry++
      if (self.retry < self.retryMax) {
        self.init(url)
      }
    })
  }

  seek (time) {
    const self = this
    const mediaResults = {}

    if (this.type === 'vod' || time !== undefined) {
      ['video', 'audio'].forEach(mediaType => {
        const mo = self.mediaList[mediaType][self.mediaList[mediaType].selectedIdx]
        if (mo) {
          mediaResults[mediaType] = mo.mediaSegments.filter((item) => {
            return ((item.start <= time && time < item.end) || (item.start <= time - item.segmentDuration && time - item.segmentDuration < item.end) || (item.start <= time + item.segmentDuration && time + item.segmentDuration < item.end)) && !item.downloaded
          })
        }
      })
    }
    return mediaResults
  }
}

export default MPD
