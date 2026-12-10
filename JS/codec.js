/** Lossless word-based cat codec. See README.md for the format. */
const Psp = (() => {
  'use strict';

  /* -- the pieces ---------------------------------------------------------- */
  const T = 't';
  const NYA = 'nya';
  const MEOW = 'meow';
  const PURR = 'purr';        // a capitalisation mask follows
  const HISS = 'hiss';        // a non-ASCII character follows
  const SENTENCE_END = new Set(['.', '!', '?']);

  const isContent = c => c === 'p' || c === 's';

  /* -- patterns, prettiest first -------------------------------------------
     "Prettiness" is how many times the pattern switches between p and s. For a
     given length only two patterns alternate perfectly, so the clean ones are
     dealt to the most frequent words and the clumpy ones to the rare ones.
     Beyond PRETTY_MAX lengths we stop enumerating (2^40 patterns is absurd)
     and fall back to plain binary order, which only ever affects long
     spelled-out words. */
  const PRETTY_MAX = 13;
  const patternsByLen = new Map();     // len -> array of patterns, prettiest first
  const rankByPattern = new Map();     // pattern -> index within its length

  function alternations(s) {
    let n = 0;
    for (let i = 1; i < s.length; i++) if (s[i] !== s[i - 1]) n++;
    return n;
  }

  for (let len = 1; len <= PRETTY_MAX; len++) {
    const all = [];
    for (let v = 0; v < (1 << len); v++) {
      let s = '';
      for (let b = len - 1; b >= 0; b--) s += (v >> b) & 1 ? 's' : 'p';
      all.push(s);
    }
    /* most alternating first; ties broken toward p-leading, which reads better */
    all.sort((a, b) => (alternations(b) - alternations(a)) || (a < b ? -1 : a > b ? 1 : 0));
    patternsByLen.set(len, all);
    all.forEach((p, i) => rankByPattern.set(p, i));
  }

  /* -- code <-> content ----------------------------------------------------
     Bijective base 2: a pattern of length L holds exactly 2^L codes, and the
     lengths are dealt out shortest-first, so codes 0 and 1 are one character,
     codes 2..5 are two, and so on. The length is just the length of the string,
     so there is no leading-zero ambiguity.

     BigInt throughout: a spelled-out word like "environment" needs 51 bits of
     content, and JavaScript's bitwise operators silently truncate at 32. */
  const B2 = 2n;

  function codeToContent(code) {
    let c = BigInt(code);
    let len = 1;
    let base = 0n;
    for (;;) {
      const count = B2 ** BigInt(len);
      if (c < base + count) break;
      base += count;
      len++;
    }
    const index = c - base;
    if (len <= PRETTY_MAX) return patternsByLen.get(len)[Number(index)];
    let s = '';
    for (let b = len - 1; b >= 0; b--) s += (index >> BigInt(b)) & 1n ? 's' : 'p';
    return s;
  }

  function contentToCode(content) {
    const len = content.length;
    let base = 0n;
    for (let l = 1; l < len; l++) base += B2 ** BigInt(l);
    if (len <= PRETTY_MAX) {
      const index = rankByPattern.get(content);
      if (index === undefined) return null;
      return base + BigInt(index);
    }
    let index = 0n;
    for (const c of content) index = index * B2 + (c === 's' ? 1n : 0n);
    return base + index;
  }

  /* -- dictionary ----------------------------------------------------------
     Frequency order IS the code order, so the most common words are the
     shortest. No hashing is needed: the rank is the code, and both phones
     share the same frozen list. */
  const DICT = DICT_SRC.split(' ');
  const wordToCode = new Map();
  const codeToWord = new Map();
  DICT.forEach((w, i) => {
    if (!wordToCode.has(w)) {
      wordToCode.set(w, BigInt(i));
      codeToWord.set(BigInt(i), w);
    }
  });
  const CODE_OFFSET = BigInt(DICT.length);   // first code that means "spelled out"

  /* -- spelled-out words: base 27 over a-z and apostrophe ------------------- */
  const ALPHABET = "abcdefghijklmnopqrstuvwxyz'";
  const A = 27;
  const CHAR_RANK = Object.create(null);
  [...ALPHABET].forEach((c, i) => { CHAR_RANK[c] = i + 1; });

  const A_BIG = BigInt(A);
  function lettersToCode(letters) {
    let n = 0n;
    for (const ch of letters) {
      const v = CHAR_RANK[ch];
      if (v === undefined) return null;
      n = n * A_BIG + BigInt(v);
    }
    return n;
  }
  function codeToLetters(code, len) {
    if (len < 1 || len > 4096) return null;
    let n = code, out = '';
    for (let i = 0; i < len; i++) {
      if (n <= 0n) return null;
      /* Bijective numeration: digits run 1..27, so a zero remainder means the
         digit 27 rather than an invalid code. */
      const r = Number((n - 1n) % A_BIG) + 1;
      out = ALPHABET[r - 1] + out;
      n = (n - BigInt(r)) / A_BIG;
    }
    return n === 0n ? out : null;
  }
  const digitCount27 = code => {
    let n = code, d = 0;
    while (n > 0n) { n = (n - 1n) / A_BIG; d++; }
    return d;
  };

  /* -- capitalisation ------------------------------------------------------ */
  const hasCase = c => c.toLowerCase() !== c.toUpperCase();

  function analyseCase(word) {
    let li = 0, upper = 0, letters = 0, mask = 0n;
    for (const c of word) {
      if (!hasCase(c)) continue;
      letters++;
      if (c === c.toUpperCase()) { upper++; mask |= 1n << BigInt(li); }
      li++;
    }
    if (letters === 0 || upper === 0) return { kind: 'lower', mask: 0n };
    if (upper === 1 && mask === 1n) return { kind: 'title', mask: 0n };
    if (upper === letters) return { kind: 'upper', mask };
    return { kind: 'mixed', mask };
  }

  function applyCase(lower, kind, mask) {
    if (kind === 'lower') return lower;
    if (kind === 'title') {
      /* Capitalise the first letter that HAS a case, not the first character.
         A word like "'Sa" starts with an apostrophe, and uppercasing that does
         nothing, so the S would silently come back lowercase. */
      let done = false, out = '';
      for (const c of lower) {
        if (!done && hasCase(c)) { out += c.toUpperCase(); done = true; }
        else out += c;
      }
      return out;
    }
    if (kind === 'upper') return lower.toUpperCase();
    let li = 0n, out = '';
    for (const c of lower) {
      if (!hasCase(c)) { out += c; continue; }
      out += (mask >> li++) & 1n ? c.toUpperCase() : c.toLowerCase();
    }
    return out;
  }

  /* -- tokenising ---------------------------------------------------------- */
  const isLetter = c => (c >= 'a' && c <= 'z') || c === "'";
  const ASCII_KEEP = new Set(".,!?:;\"'`~@#$%^&*()-_=+[]{}\\|/<> \t\n\r\f\v".split(''));
  const isLoneSurrogate = c => {
    if (c.length !== 1) return false;
    const k = c.charCodeAt(0);
    return k >= 0xd800 && k <= 0xdfff;
  };

  function tokenise(text) {
    const tokens = [];
    let run = '', kind = null;
    const flush = () => { if (run) { tokens.push({ word: kind, text: run }); run = ''; } };
    for (const ch of text) {
      const wordy = isLetter(ch.toLowerCase());
      const keepy = !wordy && (ASCII_KEEP.has(ch) || isLoneSurrogate(ch));
      const bucket = wordy ? true : (keepy ? false : null);
      if (bucket !== kind) { flush(); kind = bucket; }
      run += ch;
    }
    flush();
    return tokens;
  }

  /* Does the next visible character end a sentence? Used to decide whether the
     word closes with nya. Purely a flourish — the period still travels through
     verbatim — but it costs two characters a sentence and reads like a cat. */
  function endsSentence(tokens, i) {
    for (let j = i + 1; j < tokens.length; j++) {
      const t = tokens[j];
      if (t.word === true) return false;
      for (const ch of t.text) {
        if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') continue;
        return SENTENCE_END.has(ch);
      }
    }
    return false;
  }

  /* -- encode -------------------------------------------------------------- */
  function encodeWord(rawWord, sentenceEnd) {
    const lower = rawWord.toLowerCase();
    if (!lower.length) return '';
    const { kind, mask } = analyseCase(rawWord);

    const slot = wordToCode.get(lower);
    const code = slot !== undefined ? slot : (() => {
      const spelled = lettersToCode(lower);
      return spelled === null ? null : CODE_OFFSET + spelled;
    })();
    if (code === null) return '';

    let out = codeToContent(code);

    if (kind === 'mixed' || kind === 'upper') {
      out += T + PURR + codeToContent(mask) + T;
    } else {
      out += kind === 'title' ? MEOW : T;
    }
    if (sentenceEnd) out += NYA;
    return out;
  }

  function encodeOther(text) {
    if ([...text].every(c => ASCII_KEEP.has(c) || isLoneSurrogate(c))) return text;
    const parts = [];
    for (const ch of text) {
      parts.push(HISS + codeToContent(ch.codePointAt(0)) + T);
    }
    return parts.join('');
  }

  function encode(text) {
    if (!text) return '';
    const tokens = tokenise(text);
    const parts = [];
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      let enc;
      if (t.word === true) enc = encodeWord(t.text, endsSentence(tokens, i));
      else if (t.word === false) enc = encodeOther(t.text);
      else enc = encodeOther(t.text);
      if (enc !== '') parts.push(enc);
    }
    return parts.join('');
  }

  /* -- decode -------------------------------------------------------------- */
  /* Reads p/s content, then the terminator that follows it. Because content is
     strictly p and s and no terminator contains either, the split is exact. */
  function readWord(str, start) {
    let i = start;
    while (i < str.length && isContent(str[i])) i++;
    if (i === start) return null;
    const content = str.slice(start, i);

    const rest = str.slice(i);
    let kind = 'lower', consumed = 0, mask = 0, sentenceEnd = false;

    if (rest.startsWith(MEOW + NYA)) { kind = 'title'; sentenceEnd = true; consumed = (MEOW + NYA).length; }
    else if (rest.startsWith(MEOW)) { kind = 'title'; consumed = MEOW.length; }
    else if (rest.startsWith(NYA)) { sentenceEnd = true; consumed = NYA.length; }
    else if (rest.startsWith(T + PURR)) {
      consumed = (T + PURR).length;
      let j = i + consumed;
      while (j < str.length && isContent(str[j])) j++;
      if (j === i + consumed) return null;
      const maskContent = str.slice(i + consumed, j);
      if (!str.slice(j).startsWith(T)) return null;
      const m = contentToCode(maskContent);
      if (m === null) return null;
      mask = m;
      kind = 'mixed';
      consumed = (j - i) + T.length;
      if (str.slice(i + consumed).startsWith(NYA)) { sentenceEnd = true; consumed += NYA.length; }
    }
    else if (rest.startsWith(T + NYA)) { sentenceEnd = true; consumed = (T + NYA).length; }
    else if (rest.startsWith(T)) { consumed = T.length; }
    else return null;

    return { content, kind, mask, sentenceEnd, end: i + consumed };
  }

  function decode(text) {
    if (!text) return '';
    const raw = String(text).replace(/\r\n?/g, '\n');
    let out = '', i = 0;

    while (i < raw.length) {
      const ch = raw[i];

      if (isContent(ch)) {
        const got = readWord(raw, i);
        if (!got) { out += ch; i++; continue; }
        const code = contentToCode(got.content);
        if (code === null) { out += ch; i++; continue; }
        if (code < CODE_OFFSET) {
          const word = codeToWord.get(code);
          if (word === undefined) { out += ch; i++; continue; }
          out += applyCase(word, got.kind, got.mask);
        } else {
          const body = code - CODE_OFFSET;
          const letters = codeToLetters(body, digitCount27(body));
          if (letters === null) { out += ch; i++; continue; }
          out += applyCase(letters, got.kind, got.mask);
        }
        i = got.end;
        continue;
      }

      if (raw.startsWith(HISS, i)) {
        let j = i + HISS.length;
        while (j < raw.length && isContent(raw[j])) j++;
        if (j > i + HISS.length && raw[j] === T) {
          const cp = contentToCode(raw.slice(i + HISS.length, j));
          if (cp !== null && cp > 0n && cp <= 0x10FFFFn) {
            out += String.fromCodePoint(Number(cp));
            i = j + 1;
            continue;
          }
        }
        out += ch; i++; continue;
      }

      /* Anything else — punctuation, spaces, or English someone pasted into the
         cat side — passes straight through untouched. */
      out += ch;
      i++;
    }
    return out;
  }

  /* -- helpers for the UI --------------------------------------------------- */
  function looksLikeCat(text) {
    return /[ps]+(t|nya|meow)/.test(String(text));
  }

  function syllableCount(catText) {
    /* Count p/s characters — that is the payload, which is what the length of a
       message is really driven by. */
    let n = 0;
    for (const c of String(catText)) if (isContent(c)) n++;
    return n;
  }

  function stats(text) {
    const enc = encode(text);
    const words = tokenise(text).filter(t => t.word === true).length;
    const payload = syllableCount(enc);
    return {
      encoded: enc,
      words,
      syllables: payload,
      perWord: words ? payload / words : 0,
      ratio: text.length ? enc.length / text.length : 0,
    };
  }

  function selfTest(extra) {
    const cases = (extra || []).slice();
    for (const w of DICT) {
      cases.push(w, w.toUpperCase(), w.charAt(0).toUpperCase() + w.slice(1));
    }
    const failures = [];
    for (const s of cases) {
      const enc = encode(s);
      const dec = decode(enc);
      if (dec !== s) failures.push({ input: s, enc, dec });
      if (failures.length >= 10) break;
    }
    return { checked: cases.length, failures };
  }

  return {
    encode, decode, encodeWord, tokenise, stats, selfTest,
    looksLikeCat, syllableCount, codeToContent, contentToCode,
    DICT_SIZE: DICT.length, T, NYA, MEOW, PURR, HISS,
  };
})();
