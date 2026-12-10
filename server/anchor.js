// Comment anchors, shared by the server (checking a quote when a comment is added) and the editor
// (finding the quote in the page to highlight it).
//
// A comment is pinned to a quote plus a little text before and after it (prefix/suffix), all
// compared as plain text: Markdown syntax removed and runs of whitespace collapsed to one space.
// That way a quote copied from the .md file ("**ship** by March") and the text shown in the editor
// ("ship by March") match.

export const CONTEXT = 32; // characters of prefix/suffix kept with a quote

export const squash = (s) => String(s ?? '').replace(/\s+/g, ' ');

// Markdown → the text a reader sees (roughly; only needs to agree with docText() below).
// Things the editor shows as chips (secrets, page links, images, files) become a space.
export function plain(md) {
  let s = String(md ?? '');
  s = s.replace(/^---\n[\s\S]*?\n---\n/, ''); // front matter
  s = s.replace(/<!--[\s\S]*?-->/g, ' ');
  s = s.replace(/`🔒[^`\n]*`/g, ' '); // secrets
  s = s.replace(/!\[\[[^\]\n]*\]\]/g, ' '); // embeds
  s = s.replace(/!\[[^\]\n]*\]\([^)\n]*\)/g, ' '); // images
  s = s.replace(/\[\[[^\]\n]*\]\]/g, ' '); // page links
  s = s.replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, '$1'); // links → their text
  s = s.replace(/<\/?[a-zA-Z][^>\n]*>/g, ' '); // HTML tags
  s = s.replace(/^\s*```.*$/gm, ' '); // code fences
  s = s.replace(/^[ \t]*(?:#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+\[[ xX]\][ \t]+|[-*+][ \t]+|\d+[.)][ \t]+)+/gm, ''); // block markers
  s = s.replace(/^[ \t]*(?:-{3,}|\*{3,}|_{3,})[ \t]*$/gm, ' '); // rules
  s = s.replace(/^[ \t]*\|?[ \t:|-]+\|[ \t:|-]*$/gm, ' '); // table separator rows
  s = s.replace(/\|/g, ' ');
  s = s.replace(/(\*\*|__|~~|==)/g, '');
  s = s.replace(/(^|[^\\\w])[*_](?=\S)/g, '$1').replace(/(\S)[*_](?=[^\w]|$)/g, '$1');
  s = s.replace(/`/g, '');
  s = s.replace(/\\([\\`*_{}[\]()#+\-.!|~=<>])/g, '$1');
  return squash(s).trim();
}

// Every place `quote` occurs in `text` (both already plain).
export function occurrences(text, quote) {
  const out = [];
  if (!quote) return out;
  for (let i = text.indexOf(quote); i >= 0; i = text.indexOf(quote, i + 1)) out.push(i);
  return out;
}

// Pick the occurrence whose surroundings best match the saved prefix/suffix.
// Returns the index in `text`, or -1.
export function locate(text, { quote, prefix = '', suffix = '' }) {
  const hits = occurrences(text, quote);
  if (hits.length <= 1) return hits.length ? hits[0] : -1;
  let best = -1;
  let bestScore = -1;
  for (const i of hits) {
    const before = text.slice(Math.max(0, i - prefix.length), i);
    const after = text.slice(i + quote.length, i + quote.length + suffix.length);
    let score = 0;
    while (score < prefix.length && before[before.length - 1 - score] === prefix[prefix.length - 1 - score]) score++;
    let s2 = 0;
    while (s2 < suffix.length && after[s2] === suffix[s2]) s2++;
    if (score + s2 > bestScore) {
      bestScore = score + s2;
      best = i;
    }
  }
  return best;
}

export function contextAround(text, index, length) {
  return {
    prefix: text.slice(Math.max(0, index - CONTEXT), index),
    suffix: text.slice(index + length, index + length + CONTEXT),
  };
}
