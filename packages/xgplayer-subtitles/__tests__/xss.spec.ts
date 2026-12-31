import Subtitle from '../src'
import SubTitleParser from '../src/parser'
import * as Util from '../src/utils'
import { appendSubtitleText } from '../src/xss/safeInlineRenderer'

describe('xgplayer-subtitles XSS handling', () => {
  test('encodes HTML metacharacters when parsing VTT subtitle text', () => {
    const ret = SubTitleParser.parseVttText('<img src=x onerror="alert(1)">Tom & Jerry')

    expect(ret.text).toBe('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;Tom &amp; Jerry')
  })

  test('encodes HTML metacharacters when parsing ASS subtitle text', () => {
    const ret = SubTitleParser.parseASSItem(
      '0,0:00:00.00,0:00:02.00,Default,,0,0,0,,<svg onload="alert(1)">',
      ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text']
    ) as { text: string[] }

    expect(ret.text[0]).toBe('&lt;svg onload=&quot;alert(1)&quot;&gt;')
  })

  test('renders raw JSON subtitle text as inert text', () => {
    const subtitle = new Subtitle({ subTitles: [] })
    subtitle.innerRoot = document.createElement('div')

    subtitle.__render([
      {
        start: 0,
        end: 2,
        index: 0,
        text: ['<img src=x onerror="alert(1)">']
      }
    ])

    expect(subtitle.innerRoot.querySelector('img')).toBe(null)
    expect(subtitle.innerRoot.textContent).toBe('<img src=x onerror="alert(1)">')
  })

  test('renders parser-encoded subtitle text as visible inert text', () => {
    const subtitle = new Subtitle({ subTitles: [] })
    subtitle.innerRoot = document.createElement('div')

    subtitle.__render([
      {
        start: 0,
        end: 2,
        index: 0,
        text: ['&lt;script&gt;alert(1)&lt;/script&gt;']
      }
    ])

    expect(subtitle.innerRoot.querySelector('script')).toBe(null)
    expect(subtitle.innerRoot.textContent).toBe('<script>alert(1)</script>')
  })

  test('renders allowlisted inline markup as safe DOM', () => {
    const subtitle = new Subtitle({ subTitles: [] })
    const richText = [
      '<b onclick="alert(1)">bold</b>',
      '<i>italic</i>',
      '<u>under</u>',
      '<br>',
      '<span class="ok bad-name ../bad" style="color:red">span</span>',
      '<ruby>字<rt>zi</rt></ruby>'
    ].join('')
    subtitle.innerRoot = document.createElement('div')

    subtitle.__render([
      {
        start: 0,
        end: 2,
        index: 0,
        text: [richText]
      }
    ])

    const bold = subtitle.innerRoot.querySelector('b')
    const span = subtitle.innerRoot.querySelector('span')

    expect(bold).not.toBe(null)
    expect(bold!.getAttribute('onclick')).toBe(null)
    expect(subtitle.innerRoot.querySelector('i')).not.toBe(null)
    expect(subtitle.innerRoot.querySelector('u')).not.toBe(null)
    expect(subtitle.innerRoot.querySelector('br')).not.toBe(null)
    expect(span).not.toBe(null)
    expect(span!.className).toBe('ok bad-name')
    expect(span!.getAttribute('style')).toBe(null)
    expect(subtitle.innerRoot.querySelector('ruby rt')).not.toBe(null)
  })

  test('does not create disallowed URI-bearing or scriptable elements', () => {
    const subtitle = new Subtitle({ subTitles: [] })
    const unsafeText = [
      '<a href="javascript:alert(1)">link</a>',
      '<img src=x onerror="alert(1)">',
      '<svg><animate onbegin="alert(1)"></animate></svg>',
      '<math href="javascript:alert(1)">math</math>'
    ].join('')
    subtitle.innerRoot = document.createElement('div')

    subtitle.__render([
      {
        start: 0,
        end: 2,
        index: 0,
        text: [unsafeText]
      }
    ])

    expect(subtitle.innerRoot.querySelector('a')).toBe(null)
    expect(subtitle.innerRoot.querySelector('img')).toBe(null)
    expect(subtitle.innerRoot.querySelector('svg')).toBe(null)
    expect(subtitle.innerRoot.querySelector('animate')).toBe(null)
    expect(subtitle.innerRoot.querySelector('math')).toBe(null)
    expect(subtitle.innerRoot.textContent).toContain('<a href="javascript:alert(1)">link</a>')
  })

  test('only keeps safe language attributes for allowlisted tags', () => {
    const subtitle = new Subtitle({ subTitles: [] })
    subtitle.innerRoot = document.createElement('div')

    subtitle.__render([
      {
        start: 0,
        end: 2,
        index: 0,
        text: ['<lang en-US>hello</lang><span lang="javascript:alert(1)">bad</span>']
      }
    ])

    const validLang = subtitle.innerRoot.querySelector('span[lang="en-US"]')
    const spans = subtitle.innerRoot.querySelectorAll('span')

    expect(validLang).not.toBe(null)
    expect(spans[1].getAttribute('lang')).toBe(null)
  })

  test('renders parser-encoded allowlisted markup as safe DOM', () => {
    const ret = SubTitleParser.parseVttText('<b class="strong">Bold</b>')
    const subtitle = new Subtitle({ subTitles: [] })
    subtitle.innerRoot = document.createElement('div')

    subtitle.__render([
      {
        start: 0,
        end: 2,
        index: 0,
        text: [ret.text]
      }
    ])

    const bold = subtitle.innerRoot.querySelector('b')

    expect(ret.text).toBe('&lt;b class=&quot;strong&quot;&gt;Bold&lt;/b&gt;')
    expect(bold).not.toBe(null)
    expect(bold!.className).toBe('strong')
    expect(bold!.textContent).toBe('Bold')
  })

  describe('character references in subtitle files', () => {
    function renderFile (source: string, options = {}) {
      const subtitle = new Subtitle({ subTitles: [], ...options })
      subtitle.innerRoot = document.createElement('div')
      SubTitleParser.parse(source, (ret: { format: string, list: Array<{ list: object[] }> }) => {
        subtitle.currentText = { format: ret.format }
        subtitle.__render(ret.list[0].list)
      })
      return subtitle.innerRoot
    }

    test.each([
      ['Tom &amp; Jerry', 'Tom & Jerry'],
      ['<b>AT&amp;T</b>', 'AT&T'],
      ['5 &lt; 7 &gt; 3', '5 < 7 > 3'],
      ['a&nbsp;b', 'a\u00A0b'],
      ['&lrm;(a)&rlm;', '\u200E(a)\u200F'],
      ['it&#39;s &#x1F600;', 'it\'s \u{1F600}'],
      ['&amp;lt;', '&lt;'],
      ['don&rsquo;t&hellip; &copy;', 'don\u2019t\u2026 \u00A9'],
      ['&#0;&#128;', '\uFFFD\u20AC'],
      ['&#xD800;&#x110000;&#x81;', '\uFFFD\uFFFD\u0081'],
      ['&Eacute;t&eacute; &yuml; &frac12;', '\u00C9t\u00E9 \u00FF \u00BD'],
      ['&constructor; &toString;', '&constructor; &toString;'],
      ['R&D &unknown; &notit; AT&T;', 'R&D &unknown; &notit; AT&T;']
    ])('shows WebVTT text %s as %s', (text, expected) => {
      const root = renderFile(`WEBVTT\n\n00:01.000 --> 00:03.000\n${text}\n`)

      expect(root.textContent).toBe(expected)
    })

    test('decodes references without parsing HTML', () => {
      const innerHTML = jest.spyOn(Element.prototype, 'innerHTML', 'set').mockImplementation(() => {
        throw new TypeError('This document requires \'TrustedHTML\' assignment.')
      })
      try {
        const dom = document.createElement('div')
        appendSubtitleText(dom, 'Tom &amp;amp; <b>Jerry&amp;hellip;</b>', true)

        expect(dom.textContent).toBe('Tom & Jerry\u2026')
        expect(innerHTML).not.toHaveBeenCalled()
      } finally {
        innerHTML.mockRestore()
      }
    })

    test('decodes references when words appear one by one', () => {
      jest.useFakeTimers()
      const splitWords = jest.spyOn(Util, 'splitWords')
      try {
        const root = renderFile('WEBVTT\n\n00:01.000 --> 00:03.000\nTom &amp; Jerry\n', { renderMode: 'step' })
        jest.advanceTimersByTime(600)

        expect(root.querySelector('.text-track-space')!.textContent).toBe('Tom & Jerry')
        expect(splitWords).toHaveBeenCalledWith('Tom & Jerry')
      } finally {
        splitWords.mockRestore()
        jest.clearAllTimers()
        jest.useRealTimers()
      }
    })

    test('leaves references in SRT files as written', () => {
      const root = renderFile('1\n00:00:01,000 --> 00:00:03,000\nTom &amp; Jerry\n')

      expect(root.textContent).toBe('Tom &amp; Jerry')
    })

    test.each([
      ['&lt;b&gt;bold&lt;/b&gt;', '<b>bold</b>'],
      ['&lt;img src=x onerror=alert(1)&gt;', '<img src=x onerror=alert(1)>'],
      ['&#60;script&#62;alert(1)&#60;/script&#62;', '<script>alert(1)</script>']
    ])('keeps escaped markup %s as text', (text, expected) => {
      const root = renderFile(`WEBVTT\n\n00:01.000 --> 00:03.000\n${text}\n`)

      expect(root.textContent).toBe(expected)
      expect(root.querySelector('b, img, script')).toBe(null)
    })
  })
})
