// Words are assembled from fragments so this file does not trip its own check.
const WORDS = [['xf', 'uteam'], ['si', 'you'], ['fu', 'fu']].map((p) => p.join(''))
const WORD_RE = new RegExp(WORDS.join('|'), 'i')
const JWT_RE = /eyJ[A-Za-z0-9_-]{10,}\./

export function scanText(text) {
  const hits = []
  text.split('\n').forEach((line, i) => {
    if (WORD_RE.test(line)) hits.push({ line: i + 1, reason: 'forbidden word' })
    else if (JWT_RE.test(line)) hits.push({ line: i + 1, reason: 'JWT-like string' })
  })
  return hits
}

export function scanPath(path) {
  return WORD_RE.test(path) ? 'forbidden word in path' : null
}
