import { useEffect, useRef, useState } from 'react';
import {
  Bold,
  Code,
  Heading2,
  Heading3,
  Image as ImageIcon,
  Italic,
  Link2,
  List,
  ListOrdered,
  Quote,
  Underline,
} from 'lucide-react';

interface RichTextEditorProps {
  value: string;
  onChange: (html: string) => void;
  onOpenMediaPicker?: (insertCallback: (url: string, alt: string) => void) => void;
}

export function RichTextEditor({
  value,
  onChange,
  onOpenMediaPicker,
}: RichTextEditorProps) {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const [sourceMode, setSourceMode] = useState(false);
  const [linkPromptOpen, setLinkPromptOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('https://');

  useEffect(() => {
    if (!sourceMode && editorRef.current && editorRef.current.innerHTML !== value) {
      editorRef.current.innerHTML = value || '<p></p>';
    }
  }, [value, sourceMode]);

  const exec = (command: string, arg?: string) => {
    editorRef.current?.focus();
    document.execCommand(command, false, arg);
    if (editorRef.current) {
      onChange(editorRef.current.innerHTML);
    }
  };

  const insertHtmlAtCursor = (html: string) => {
    editorRef.current?.focus();
    document.execCommand('insertHTML', false, html);
    if (editorRef.current) {
      onChange(editorRef.current.innerHTML);
    }
  };

  const handleInsertLink = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = linkUrl.trim();
    if (/^(https?:\/\/|mailto:|\/)/i.test(cleaned)) {
      exec('createLink', cleaned);
    }
    setLinkPromptOpen(false);
    setLinkUrl('https://');
  };

  const escapeHtmlText = (raw: string): string =>
    raw
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  const isSafeImageUrl = (raw: string): boolean => {
    const trimmed = raw.trim();
    if (!trimmed) return false;
    if (/^\/api\/media\/[a-z0-9-]+$/i.test(trimmed)) return true;
    try {
      const parsed = new URL(trimmed);
      return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch {
      return false;
    }
  };

  const handleInsertImage = () => {
    if (onOpenMediaPicker) {
      onOpenMediaPicker((url, alt) => {
        const cleanUrl = url.trim();
        if (!isSafeImageUrl(cleanUrl)) return;
        const safeUrl = escapeHtmlText(cleanUrl);
        const safeAlt = escapeHtmlText(alt.trim());
        insertHtmlAtCursor(
          `<figure><img src="${safeUrl}" alt="${safeAlt}" width="1200" height="675" loading="lazy" decoding="async" /><figcaption>${safeAlt}</figcaption></figure><p></p>`,
        );
      });
    }
  };

  const toolbarBtn =
    'min-h-[36px] min-w-[36px] p-2 text-[#1D1D1F] hover:text-[#0071E3] hover:bg-white rounded-lg transition-colors cursor-pointer inline-flex items-center justify-center';

  return (
    <div className="border border-[#D2D2D7] rounded-xl bg-white overflow-hidden">
      <div className="flex flex-wrap items-center gap-1 px-3 py-2 border-b border-[#E5E5EA] bg-[#F5F5F7]">
        <button
          type="button"
          title="Paragraph"
          onClick={() => exec('formatBlock', 'p')}
          className={`${toolbarBtn} text-sm font-semibold px-2.5`}
        >
          P
        </button>
        <button
          type="button"
          title="Heading 2"
          onClick={() => exec('formatBlock', 'h2')}
          className={toolbarBtn}
        >
          <Heading2 className="w-4 h-4" />
        </button>
        <button
          type="button"
          title="Heading 3"
          onClick={() => exec('formatBlock', 'h3')}
          className={toolbarBtn}
        >
          <Heading3 className="w-4 h-4" />
        </button>

        <span className="w-px h-5 bg-[#D2D2D7] mx-1" aria-hidden="true" />

        <button type="button" title="Bold" onClick={() => exec('bold')} className={toolbarBtn}>
          <Bold className="w-4 h-4" />
        </button>
        <button type="button" title="Italic" onClick={() => exec('italic')} className={toolbarBtn}>
          <Italic className="w-4 h-4" />
        </button>
        <button
          type="button"
          title="Underline"
          onClick={() => exec('underline')}
          className={toolbarBtn}
        >
          <Underline className="w-4 h-4" />
        </button>

        <span className="w-px h-5 bg-[#D2D2D7] mx-1" aria-hidden="true" />

        <button
          type="button"
          title="Bullet List"
          onClick={() => exec('insertUnorderedList')}
          className={toolbarBtn}
        >
          <List className="w-4 h-4" />
        </button>
        <button
          type="button"
          title="Numbered List"
          onClick={() => exec('insertOrderedList')}
          className={toolbarBtn}
        >
          <ListOrdered className="w-4 h-4" />
        </button>
        <button
          type="button"
          title="Quote"
          onClick={() => exec('formatBlock', 'blockquote')}
          className={toolbarBtn}
        >
          <Quote className="w-4 h-4" />
        </button>

        <span className="w-px h-5 bg-[#D2D2D7] mx-1" aria-hidden="true" />

        <button
          type="button"
          title="Insert Link"
          onClick={() => setLinkPromptOpen((v) => !v)}
          className={toolbarBtn}
        >
          <Link2 className="w-4 h-4" />
        </button>
        {onOpenMediaPicker && (
          <button
            type="button"
            title="Insert Image"
            onClick={handleInsertImage}
            className={`${toolbarBtn} gap-1.5 text-sm font-medium px-3`}
          >
            <ImageIcon className="w-4 h-4" />
            <span>Image</span>
          </button>
        )}

        <div className="ml-auto">
          <button
            type="button"
            onClick={() => setSourceMode((v) => !v)}
            className={`inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1 text-sm font-medium rounded-lg border cursor-pointer transition-colors ${
              sourceMode
                ? 'bg-[#0071E3] text-white border-[#0071E3]'
                : 'bg-white text-[#1D1D1F] border-[#D2D2D7] hover:bg-[#F5F5F7]'
            }`}
          >
            <Code className="w-4 h-4" />
            <span>{sourceMode ? 'Visual Editor' : 'HTML'}</span>
          </button>
        </div>
      </div>

      {linkPromptOpen && (
        <form
          onSubmit={handleInsertLink}
          className="flex flex-wrap items-center gap-2 px-4 py-3 border-b border-[#E5E5EA] bg-[#F5F5F7]"
        >
          <input
            type="url"
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
            placeholder="https://example.com"
            className="flex-1 min-h-[40px] border border-[#D2D2D7] rounded-lg bg-white px-3 py-1.5 text-[15px] text-[#1D1D1F] focus:outline-none focus:border-[#0071E3]"
          />
          <button
            type="submit"
            className="min-h-[40px] px-4 text-sm font-medium bg-[#0071E3] hover:bg-[#0077ED] text-white rounded-lg cursor-pointer"
          >
            Apply Link
          </button>
          <button
            type="button"
            onClick={() => setLinkPromptOpen(false)}
            className="min-h-[40px] px-3 text-sm font-medium text-[#6E6E73] hover:text-[#1D1D1F] cursor-pointer"
          >
            Cancel
          </button>
        </form>
      )}

      {sourceMode ? (
        <textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          rows={16}
          className="w-full p-5 font-tabular text-[15px] leading-relaxed text-[#1D1D1F] focus:outline-none"
        />
      ) : (
        <div
          ref={editorRef}
          contentEditable
          suppressContentEditableWarning
          onInput={() => {
            if (editorRef.current) {
              onChange(editorRef.current.innerHTML);
            }
          }}
          className="editorial-prose min-h-[360px] max-h-[600px] overflow-y-auto p-6 text-[16px] text-[#1D1D1F] focus:outline-none"
        />
      )}
    </div>
  );
}
