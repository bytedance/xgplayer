import { isSafeInlineTagName, normalizeSafeInlineTagName } from './xss/safeInlineTags'

const VTT_CHECK = /^\uFEFF?WEBVTT/i
const SRT_CHECK = /^\uFEFF?\d+\r?\n\d{2}:\d{2}:\d{2},\d{3}\s*-->/m
const VTT_NOTE = /^NOTE(?:[ \t]|$)/
const VTT_STYLE = /^STYLE+$/
// eslint-disable-next-line no-useless-escape
const VTT_CUE = /^\:\:cue/
const VTT_CUE_RULE =
  /^\s*::cue\s*(?:\(((?:[^(){}]|\([^(){}]*\))*)\)\s*)?(?:,[^{}]*)?\{([^{}]*)$/
const CSS_COMMENT = /\/\*.*?(?:\*\/|$)/g
const ASS_CHECK = /^\uFEFF?\[Script Info\].*/

// const HTML_REGEX = /<[a-zA-Z]+.*?>([\s\S]*?)<\/[a-zA-Z]*?>/  匹配html标签

// String a1 = "[0-9]{4}[0-9]{2}[0-9]{2}[0-9]{2}[0-9]{2}[0-9]{2}";//yyyyMMddHHmmss
// String a2 = "[0-9]{4}[0-9]{2}[0-9]{2}";//yyyyMMdd
// String a3 = "[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}";//yyyy-MM-dd HH:mm:ss
// String a4 = "[0-9]{4}-[0-9]{2}-[0-9]{2}";//yyyy-MM-dd
// String a5= "[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}";
// const TIME_REGEX = /[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}-->[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}/

// WebVTT allows each timestamp to omit the hours field independently.
const VTT_TIMESTAMP = /\d{1,3}:(?:\d{2}:)?\d{2}\.\d{1,3}/.source
const TIME_REGEX_LIST = [
  new RegExp(`${VTT_TIMESTAMP}-->${VTT_TIMESTAMP}`),
  /[0-9]{1,3}\.[0-9]{1,3}-->[0-9]{1,2}\.[0-9]{1,3}/,
  /[0-9]{1,3}:[0-9]{2}:[0-9]{2},[0-9]{1,3}\s*-->\s*[0-9]{1,3}:[0-9]{2}:[0-9]{2},[0-9]{1,3}/
]
// const LANG_REGEX = /^(<?.+?>(([\s\S])*?)<\/?.+?>)$/

const GROUP_SIZE = 50

const ASS_FORMAT = /^Format:\s/
const ASS_STYLE = /^Style:\s/
const ASS_DIALOGUE = /^Dialogue:\s/
const ASS_WRAP_STYLE = /^WrapStyle:\s*([0-3])\s*$/i
// const ASS_EVENTS = /^\[Events\]:\s/

const MillSecondsSplitReg = /^([0-5]?\d)[.,](\d{1,3})$/

function parseSecond (str) {
  const match = MillSecondsSplitReg.exec(str)
  if (match) {
    return Number(`${match[1]}.${match[2]}`)
  }
  return 0
}

function getSecond (arr) {
  const len = arr.length
  if (len === 3) {
    return (Number(arr[0]) * 60 + Number(arr[1])) * 60 + parseSecond(arr[2])
  } else if (len === 2) {
    return Number(arr[0]) * 60 + parseSecond(arr[1])
  } else {
    return parseSecond(arr[0])
  }
}

/**
 * 校验是否是数字
 * @param {String} str
 */
function isNumber (str) {
  // eslint-disable-next-line no-useless-escape
  return /^(\-|\+)?\d+(\.\d+)?$/.test(str)
}

/**
 * 对html内容进行转义，避免使用innerHTML的时候出现DOM XSS漏洞
 * @param  {[type]} e [description]
 * @return {[type]}   [description]
 */
function htmlEncodeAll (e) {
  return e === null || e === undefined
    ? ''
    : String(e)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
}

function getByIndex (i, arr) {
  if (i >= 0 && i < arr.length) {
    return arr[i]
  }
  return ''
}

function isSafeInlineTag (tag) {
  return isSafeInlineTagName(normalizeSafeInlineTagName(tag))
}

function appendCue (groups, cue) {
  const group = groups[groups.length - 1]
  // Lookup selects one group at a time, so never split overlapping cues.
  if (!group || (group.list.length >= GROUP_SIZE && cue.start >= group.end)) {
    groups.push({ start: cue.start, end: cue.end, list: [cue] })
    return
  }
  group.list.push(cue)
  group.end = Math.max(group.end, cue.end)
}

export default class SubTitleParser {
  /**
   * 解析json数据进行分组
   * @param {Array<{
   *    start: number,
   *    end: number,
   *    text: Array<string>
   * }>} list
   * @returns
   */
  static parseJson (list) {
    const ret = []
    for (let i = 0; i < list.length; i++) {
      appendCue(ret, list[i])
    }
    return ret
  }

  static parse (str, fun) {
    const format = SubTitleParser.checkFormat(str)
    try {
      let ret
      if (format === 'ass') {
        ret = SubTitleParser.parseASS(str)
      } else {
        ret = SubTitleParser.parseVTT(str)
      }
      fun({ format, list: ret.list, styles: ret.styles })
    } catch (error) {
      console.error(error)
      fun({ format }, error)
    }
  }

  static parseASSItem (str = '', mode = [], wrapStyle = 0) {
    const values = str.split(',')
    const item = {}
    let text = ''
    try {
      const len = values.length - mode.length
      if (len > 0) {
        text = values.splice(mode.length - 1, len + 1).join(',') + ''
      } else {
        text = values[values.length - 1] + ''
      }
      // ASS soft breaks are spaces except in wrap mode 2. The renderer
      // already handles hard breaks (\N) without injecting HTML.
      text = text.replace(/\{[^}]*\}|\\[nh]/g, token => {
        if (token === '\\h') return '\u00a0'
        if (token === '\\n') return wrapStyle === 2 ? '\\N' : ' '
        const override = /\\q([0-3])/.exec(token)
        if (override) wrapStyle = Number(override[1])
        return ''
      })
      text = htmlEncodeAll(text)
      values[mode.length - 1] = text
      mode.map((key, index) => {
        if (key === 'end' || key === 'start') {
          item[key] = getSecond(values[index].split(':'))
        } else if (key === 'text') {
          item[key] = [values[index]]
        } else if (key === 'layer') {
          item[key] = [values[index]]
          item.textTag = [values[index]]
        } else if (key === 'style') {
          item[key] = [values[index]]
        } else {
          item[key] = Number(values[index]) ? Number(values[index]) : values[index]
        }
      })
      return item
    } catch (error) {
      console.error(error)
      return {}
    }
  }

  static parseASS (str) {
    const arr = str.split(/\r\n?|\n/)
    const cues = []
    let i = 0
    const styles = []
    let mode = []
    let wrapStyle = 0
    let lastSubTitle = null
    while (i < arr.length) {
      const wrap = ASS_WRAP_STYLE.exec(arr[i])
      if (wrap) {
        wrapStyle = Number(wrap[1])
      } else if (ASS_FORMAT.test(arr[i])) {
        mode = arr[i].replace(ASS_FORMAT, '').replace(/\s+/g, '').split(',')
        mode = mode.map(item => {
          return item.toLocaleLowerCase()
        })
      } else if (ASS_STYLE.test(arr[i])) {
        styles.push(arr[i].replace(ASS_STYLE, '').replace(/\s+/g, ''))
      } else if (ASS_DIALOGUE.test(arr[i])) {
        const subTitle = SubTitleParser.parseASSItem(arr[i].replace(ASS_DIALOGUE, ''), mode, wrapStyle)
        if (!lastSubTitle || !(subTitle.start === lastSubTitle.start && subTitle.end === lastSubTitle.end)) {
          lastSubTitle = subTitle
          cues.push(lastSubTitle)
        } else {
          try {
            const { text, textTag, style } = lastSubTitle
            text.push(subTitle.text[0])
            textTag.push(subTitle.textTag[0])
            style.push(subTitle.style[0])
          } catch (error) {
            console.error(error)
          }
        }
      }
      i++
    }
    // ASS dialogue can be out of order, but group and cue lookup assume chronological starts.
    cues.sort((a, b) => a.start - b.start)
    return {
      list: SubTitleParser.parseJson(cues),
      styles: []
    }
  }

  static parseVTTStyle (str, style) {
    const arr = str.split(':')
    if (arr.length > 1) {
      const keyArr = arr[0].trim().split('-')
      let key = ''
      if (keyArr.length > 1) {
        keyArr.map((item, index) => {
          key += index === 0 ? item : item.charAt(0).toUpperCase() + item.slice(1)
        })
      } else {
        key = keyArr[0]
      }
      style[key] = arr[1].trim().replace(/;$/, '')
    }
    return style
  }

  static parseVTT (str) {
    const isWebVTT = VTT_CHECK.test(str)
    str = str.replace(VTT_CHECK, '')
    const arr = str.split(/\r\n?|\n/)
    const retData = []
    let i = 0
    let lastSubTitle = null
    // let lastTime = null
    let isLastSpace = false
    const styles = []
    while (i < arr.length) {
      const str = getByIndex(i, arr).trim()
      // Only a NOTE at the start of a WebVTT block introduces a comment.
      if (isWebVTT && isLastSpace && VTT_NOTE.test(arr[i])) {
        while (i < arr.length && arr[i].trim()) {
          i++
        }
        continue
      }
      // A style block ends at a blank line or the next cue, wherever its braces are.
      if (VTT_STYLE.test(str) && VTT_CUE.test(getByIndex(i + 1, arr).trim())) {
        let css = ''
        i++
        // Two invalid forms are still accepted: a blank line inside the first rule,
        // and a "STYLE" line without a blank line before it.
        while (
          i < arr.length &&
          !arr[i].includes('-->') &&
          !VTT_STYLE.test(arr[i].trim()) &&
          (arr[i].trim() || !css.includes('}'))
        ) {
          css += arr[i].trim()
          i++
        }
        // Stop at any other rule: "::cue" rules nested in "@media" depend on its condition.
        for (const rule of css.replace(CSS_COMMENT, '').split('}')) {
          const match = VTT_CUE_RULE.exec(rule)
          if (!match) {
            break
          }
          styles.push({ key: match[1] || '', style: match[2] })
        }
        continue
      }
      // A WebVTT block can start with a named identifier immediately before its timings.
      const isCueId =
        isWebVTT &&
        isLastSpace &&
        str &&
        !str.includes('-->') &&
        SubTitleParser.checkIsTime(getByIndex(i + 1, arr))
      if (!str || isCueId || (isLastSpace && isNumber(str))) {
        isLastSpace = !str
      } else if (str) {
        isLastSpace = false
        const time = this.checkIsTime(arr[i])
        if (time) {
          const subTitle = this.parseVttTime(time)
          if (!lastSubTitle || !(subTitle.start === lastSubTitle.start && subTitle.end === lastSubTitle.end)) {
            lastSubTitle = subTitle
            lastSubTitle.text = []
            lastSubTitle.textTag = []
            appendCue(retData, lastSubTitle)
          }
        } else {
          if (lastSubTitle) {
            const { text, textTag } = lastSubTitle
            const ret = this.parseVttText(arr[i])
            /**
                         * 兼容多种方式的多语言字幕
                         * demo1 每个语言独立时间标记
                         * =============================
                         * 00:00:06.470 --> 00:00:06.890
                         * Hello,
                         * 00:00:06.470 --> 00:00:06.890
                         * 你好，
                         * =============================
                         *
                         * demo2 多个语言公用一个时间标记，由尖括号组成的tag包裹
                         * =============================
                         * <cmn-Hans-CN>你好，</cmn-Hans-CN>
                         * <eng-US>hello,</eng-US>
                         * =============================
                         */
            // if (textTag.length === 0 || lastTime || (ret.tag && ret.tag !== textTag[textTag.length - 1])) {
            //   text.push(ret.text)
            //   textTag.push(ret.tag)
            // } else {
            //   text[textTag.length - 1] += ret.text
            // }
            text.push(ret.text)
            textTag.push(ret.tag)
          }
        }
        // lastTime = time
        isLastSpace = false
      }
      i++
      continue
    }
    return {
      list: retData,
      styles: styles
    }
  }

  static checkIsTime (str) {
    str = str.replace(/\s+/g, '')
    let i = 0
    let match = null
    while (i < TIME_REGEX_LIST.length) {
      match = TIME_REGEX_LIST[i].exec(str)
      if (match) {
        break
      }
      i++
    }
    return match ? match[0] : null
  }

  static parseVttText (text) {
    // 检测是否有语言标记包裹
    const langMatch = /^(<.+?>)/g.exec(text)
    let retText = ''; let tag = 'default'
    if (langMatch) {
      // eslint-disable-next-line no-useless-escape
      tag = langMatch[0].replace(/\<|\>|\&/g, '')
      if (isSafeInlineTag(tag)) {
        return {
          tag: 'default',
          text: htmlEncodeAll(text.replace(/\\n+/g, '<br/>'))
        }
      }
      // 动态构造语言匹配规则
      // eslint-disable-next-line no-useless-escape
      const newReg = RegExp(`^<${tag}>(([\\s\\S])*?)<\/${tag}>$`)
      const textMatch = newReg.exec(text)
      if (textMatch) {
        retText = textMatch[1]
      } else {
        retText = text
        tag = ''
      }
    } else {
      retText = text
    }
    const tagsReg = /<(\w+)\.(\w+)>/g
    let re = tagsReg.exec(retText)
    // console.log(' re[0]', re)
    while (re && re.length > 2) {
      // const tags = re[0].split('.')
      retText = retText.replace(re[0], `<${re[1]} class="${re[2]}">`)
      re = tagsReg.exec(retText)
    }
    return {
      tag: tag,
      text: htmlEncodeAll(retText.replace(/\\n+/g, '<br/>'))
    }
  }

  static parseVttTime (str) {
    const arr = str.split('-->')
    let start = 0; let end = 0
    if (arr.length === 2) {
      const aArr = arr[0].split(':')
      const bArr = arr[1].split(':')
      start = getSecond(aArr)
      end = getSecond(bArr)
    }
    return {
      start,
      end,
      time: str
    }
  }

  static isVTT (str) {
    return VTT_CHECK.test(str)
  }

  static isASS (str) {
    return ASS_CHECK.test(str)
  }

  static checkFormat (str) {
    if (!str) {
      return ''
    }
    if (VTT_CHECK.test(str)) {
      return 'vtt'
    } else if (ASS_CHECK.test(str)) {
      return 'ass'
    } else if (SRT_CHECK.test(str)) {
      return 'srt'
    }
    return ''
  }
}
