const ALLOWED_TAGS = new Set([
  'P',
  'DIV',
  'SPAN',
  'H2',
  'H3',
  'H4',
  'STRONG',
  'B',
  'EM',
  'I',
  'U',
  'S',
  'SUB',
  'SUP',
  'CODE',
  'PRE',
  'BLOCKQUOTE',
  'UL',
  'OL',
  'LI',
  'A',
  'IMG',
  'FIGURE',
  'FIGCAPTION',
  'TABLE',
  'THEAD',
  'TBODY',
  'TR',
  'TH',
  'TD',
  'HR',
  'BR',
]);

const DROP_CONTENT_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'IFRAME',
  'OBJECT',
  'EMBED',
  'SVG',
  'MATH',
  'TEMPLATE',
  'NOSCRIPT',
  'VIDEO',
  'AUDIO',
  'SOURCE',
  'TRACK',
  'CANVAS',
]);

export function sanitizeClientHtml(rawHtml: string): string {
  if (!rawHtml) return '';
  if (typeof window === 'undefined' || typeof DOMParser === 'undefined') {
    return rawHtml;
  }

  const doc = new DOMParser().parseFromString(rawHtml, 'text/html');
  const walk = (node: Element) => {
    const children = Array.from(node.children);
    for (const child of children) {
      if (DROP_CONTENT_TAGS.has(child.tagName)) {
        child.remove();
        continue;
      }

      if (!ALLOWED_TAGS.has(child.tagName)) {
        // Pasted content may contain FONT, MARK, or other harmless wrappers.
        // Sanitize their descendants, then unwrap the wrapper so article text survives.
        walk(child);
        child.replaceWith(...Array.from(child.childNodes));
        continue;
      }

      for (const attr of Array.from(child.attributes)) {
        const name = attr.name.toLowerCase();
        const val = attr.value.trim();
        if (name.startsWith('on') || name === 'style') {
          child.removeAttribute(attr.name);
          continue;
        }
        if (child.tagName === 'A') {
          if (name === 'href') {
            if (!/^(https?:\\/\\/|mailto:|\\/)/i.test(val)) {
              child.removeAttribute('href');
            }
          } else if (name !== 'target' && name !== 'rel') {
            child.removeAttribute(attr.name);
          }
        } else if (child.tagName === 'IMG') {
          if (name === 'src') {
            if (!/^(https?:\\/\\/|\\/)/i.test(val)) {
              child.removeAttribute('src');
            }
          } else if (name !== 'alt' && name !== 'title') {
            child.removeAttribute(attr.name);
          }
        } else {
          child.removeAttribute(attr.name);
        }
      }

      walk(child);
    }
  };

  walk(doc.body);
  return doc.body.innerHTML;
}
