// What the person wrote, without the notes that tools add to a message. Walks the text once, so a very long
// message with thousands of unclosed tags costs no more than any other.
const OPEN = "<system-reminder>", CLOSE = "</system-reminder>";
module.exports = (text) => {
  let out = "", at = 0;
  for (;;) {
    const i = text.indexOf(OPEN, at), j = i < 0 ? -1 : text.indexOf(CLOSE, i);
    if (j < 0) return (out + text.slice(at)).trim();
    out += text.slice(at, i);
    at = j + CLOSE.length;
  }
};
