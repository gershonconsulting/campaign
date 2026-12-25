/** Reads the text of a marketing document in the browser. The file itself is never uploaded. */
export const materialTypes = '.pdf,.docx,.pptx,.txt,.md,.csv';
export const minChars = 40;
export const maxChars = 60000;

const decodeXml = (s: string) =>
  s
    .replace(/&#(x?)([0-9a-f]+);/gi, (_m, hex, n) =>
      String.fromCodePoint(parseInt(n, hex ? 16 : 10)),
    )
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
/** Word and PowerPoint keep their text in <w:t> and <a:t>, one paragraph per <w:p> or <a:p>. */
export const officeXmlText = (xml: string) =>
  xml
    .split(/<\/[wa]:p>/)
    .map((p) =>
      [...p.matchAll(/<[wa]:t(?: [^>]*)?>([^<]*)<\/[wa]:t>|<(?:w:tab|w:br|a:br)\b[^>]*>/g)]
        .map((m) => (m[1] === undefined ? ' ' : decodeXml(m[1])))
        .join(''),
    )
    .filter((line) => line.trim())
    .join('\n');

async function officeText(bytes: Uint8Array, extension: string) {
  const { unzipSync, strFromU8 } = await import('fflate');
  const wanted =
    extension === 'docx' ? /^word\/document\.xml$/ : /^ppt\/(slides|notesSlides)\/\w+\.xml$/;
  let total = 0;
  const files = unzipSync(bytes, {
    filter: (f) => {
      if (!wanted.test(f.name)) return false;
      total += f.originalSize;
      if (total > 50_000_000) throw new Error('This document is too large to read.');
      return true;
    },
  });
  const order = (name: string) => Number(name.match(/(\d+)\.xml$/)?.[1] || 0);
  return Object.keys(files)
    .sort((a, b) => order(a) - order(b) || b.localeCompare(a))
    .map((name) => officeXmlText(strFromU8(files[name])))
    .join('\n\n');
}
async function pdfText(bytes: Uint8Array) {
  const pdf = await import('pdfjs-dist');
  pdf.GlobalWorkerOptions.workerSrc = (
    await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
  ).default;
  const task = pdf.getDocument({ data: bytes });
  try {
    const document = await task.promise;
    const pages: string[] = [];
    for (let i = 1; i <= document.numPages; i++) {
      const { items } = await (await document.getPage(i)).getTextContent();
      pages.push(items.map((x) => ('str' in x ? x.str + (x.hasEOL ? '\n' : '') : '')).join(''));
    }
    return pages.join('\n\n');
  } finally {
    await task.destroy();
  }
}
export function cleanText(text: string): string {
  const clean = text
    .replace(/\0/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (clean.length < minChars)
    throw new Error('No text could be read. If it is a scan or pictures, paste the text instead.');
  if (clean.length > maxChars)
    throw new Error(
      `This is ${clean.length.toLocaleString('en-US')} characters; the limit is ${maxChars.toLocaleString('en-US')}. Split it or keep the parts that matter.`,
    );
  return clean;
}
export async function fileText(file: File): Promise<string> {
  if (file.size > 25_000_000) throw new Error('The file is over 25 MB.');
  const extension = file.name.toLowerCase().split('.').pop() || '';
  if (!materialTypes.split(',').includes(`.${extension}`))
    throw new Error('Use a PDF, Word (.docx), PowerPoint (.pptx) or text file.');
  if (['txt', 'md', 'csv'].includes(extension)) return cleanText(await file.text());
  const bytes = new Uint8Array(await file.arrayBuffer());
  let text: string;
  try {
    text = extension === 'pdf' ? await pdfText(bytes) : await officeText(bytes, extension);
  } catch (e) {
    console.error('Document could not be read', e);
    throw new Error('This file could not be opened. Paste its text instead.');
  }
  return cleanText(text);
}
