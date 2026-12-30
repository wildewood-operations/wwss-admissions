// Gets the plain text out of a downloaded Google Doc (.docx, .txt or .md), in the
// browser. The file itself is never uploaded.
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_XML = 40 * 1024 * 1024;

export async function readMeetFile(file) {
  if (file.size > MAX_BYTES) throw new Error('That file is too big. Download just the meeting notes and try again.');
  if (/\.(txt|md)$/i.test(file.name)) return file.text();
  if (/\.docx$/i.test(file.name)) return docxText(await file.arrayBuffer());
  throw new Error('Please use a Word (.docx) or plain text (.txt) file. In Google Docs: File, Download, Microsoft Word.');
}

async function docxText(buffer) {
  const xml = new DOMParser().parseFromString(await zipEntry(buffer, 'word/document.xml'), 'application/xml');
  if (xml.querySelector('parsererror')) throw new Error("That Word file couldn't be read.");
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  return [...xml.getElementsByTagNameNS(W, 'p')].map((p) => [...p.getElementsByTagNameNS(W, '*')].map((n) => (
    n.localName === 't' ? n.textContent : n.localName === 'br' || n.localName === 'cr' ? '\n' : n.localName === 'tab' && n.parentNode.localName === 'r' ? ' ' : ''
  )).join('')).join('\n');
}

// A .docx is a zip. The list of files is at the end.
async function zipEntry(buffer, wanted) {
  const v = new DataView(buffer);
  const bad = () => new Error("That Word file couldn't be read. Try downloading it as plain text instead.");
  let end = buffer.byteLength - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw bad();
  let at = v.getUint32(end + 16, true);
  for (let i = v.getUint16(end + 10, true); i > 0; i--) {
    if (at + 46 > buffer.byteLength || v.getUint32(at, true) !== 0x02014b50) throw bad();
    const nameLen = v.getUint16(at + 28, true);
    if (new TextDecoder().decode(new Uint8Array(buffer, at + 46, nameLen)) === wanted) {
      const [method, size, full, start] = [v.getUint16(at + 10, true), v.getUint32(at + 20, true), v.getUint32(at + 24, true), v.getUint32(at + 42, true)];
      if (full > MAX_XML) throw bad();
      const data = new Uint8Array(buffer, start + 30 + v.getUint16(start + 26, true) + v.getUint16(start + 28, true), size);
      if (method === 0) return new TextDecoder().decode(data);
      if (method !== 8) throw bad();
      return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    }
    at += 46 + nameLen + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
  }
  throw bad();
}
