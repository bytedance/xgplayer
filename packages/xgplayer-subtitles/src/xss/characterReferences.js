// Can't match `<`, so a match never contains a tag
const CHARACTER_REFERENCE = /&(?:#(\d+)|#[xX]([\da-fA-F]+)|([A-Za-z][A-Za-z\d]*));/g

// The names of U+00A0 to U+00FF, in order
const LATIN1_NAMES = (
  'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn ' +
  'sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave ' +
  'Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ' +
  'ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN ' +
  'szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute ' +
  'icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml ' +
  'yacute thorn yuml'
).split(' ')

// The names that WebVTT defines, and other common ones
const NAMED_REFERENCES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', lrm: '\u200E', rlm: '\u200F', zwj: '\u200D',
  zwnj: '\u200C', ensp: '\u2002', emsp: '\u2003', thinsp: '\u2009', hellip: '\u2026',
  ndash: '\u2013', mdash: '\u2014', lsquo: '\u2018', rsquo: '\u2019', sbquo: '\u201A',
  ldquo: '\u201C', rdquo: '\u201D', bdquo: '\u201E', lsaquo: '\u2039', rsaquo: '\u203A',
  bull: '\u2022', dagger: '\u2020', Dagger: '\u2021', permil: '\u2030', prime: '\u2032',
  Prime: '\u2033', trade: '\u2122', euro: '\u20AC', minus: '\u2212', infin: '\u221E', ne: '\u2260',
  le: '\u2264', ge: '\u2265', larr: '\u2190', uarr: '\u2191', rarr: '\u2192', darr: '\u2193',
  OElig: '\u0152', oelig: '\u0153', Scaron: '\u0160', scaron: '\u0161', Yuml: '\u0178',
  fnof: '\u0192', circ: '\u02C6', tilde: '\u02DC'
}
LATIN1_NAMES.forEach((name, index) => {
  NAMED_REFERENCES[name] = String.fromCharCode(0xA0 + index)
})

// HTML reads the numbers 0x80 to 0x9F as windows-1252
const WINDOWS_1252 = (
  '\u20AC\u0081\u201A\u0192\u201E\u2026\u2020\u2021\u02C6\u2030\u0160\u2039\u0152\u008D\u017D\u008F' +
  '\u0090\u2018\u2019\u201C\u201D\u2022\u2013\u2014\u02DC\u2122\u0161\u203A\u0153\u009D\u017E\u0178'
)

function decodeCodePoint (code) {
  if (code === 0 || code > 0x10FFFF || (code >= 0xD800 && code <= 0xDFFF)) {
    return '\uFFFD'
  }
  if (code >= 0x80 && code <= 0x9F) {
    return WINDOWS_1252.charAt(code - 0x80)
  }
  return String.fromCodePoint(code)
}

/**
 * Decodes character references without the DOM. Unknown names stay as written.
 *
 * Only use this on text that is already split from tags, so `&lt;b&gt;` stays text.
 */
export function decodeCharacterReferences (text) {
  if (text.indexOf('&') === -1) {
    return text
  }
  return text.replace(CHARACTER_REFERENCE, (reference, decimal, hex, name) => {
    if (name) {
      return Object.prototype.hasOwnProperty.call(NAMED_REFERENCES, name) ? NAMED_REFERENCES[name] : reference
    }
    return decodeCodePoint(decimal ? parseInt(decimal, 10) : parseInt(hex, 16))
  })
}
