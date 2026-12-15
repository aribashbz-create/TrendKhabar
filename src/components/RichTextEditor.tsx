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

  const handleInsertImage = () => {
    if (onOpenMediaPicker) {
      onOpenMediaPicker((url, alt) => {
        const safeAlt = alt.replace(/"/g, '&quot;');
        insertHtmlAtCursor(
          `<figure><img src="${url}" alt="${safeAlt}" /><figcaption>${safeAlt}</figcaption></figure><p></p>`,
        );
      });
    }
  };

  const toolbarBtn =
    'p-2 text-[#57534E] hover:text-[#6a24d2] hover:bg-white rounded transition-colors cursor-pointer';

  return (
    <div className="border border-[#E5DFD5] rounded bg-white overflow-hidden">
      <div className="flex flex-wrap items-center gap-1 px-2 py-1.5 border-b border-[#E5DFD5] bg-[#FFFFFF]">
        <button
          type="button"
          title="Paragraph"
          onClick={() => exec('formatBlock', 'p')}
          className={`${toolbarBtn} text-xs font-semibold px-2.5`}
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

        <span className="w-px h-5 bg-[#E5DFD5] mx-1" aria-hidden="true" />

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

        <span className="w-px h-5 bg-[#E5DFD5] mx-1" aria-hidden="true" />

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
          title="Pull Quote"
          onClick={() => exec('formatBlock', 'blockquote')}
          className={toolbarBtn}
        >
          <Quote className="w-4 h-4" />
        </button>

        <span className="w-px h-5 bg-[#E5DFD5] mx-1" aria-hidden="true" />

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
            title="Insert Image from Media Library"
            onClick={handleInsertImage}
            className={`${toolbarBtn} inline-flex items-center gap-1 text-xs font-medium px-2`}
          >
            <ImageIcon className="w-4 h-4" />
            <span>Image</span>
          </button>
        )}

        <div className="ml-auto">
          <button
            type="button"
            onClick={() => setSourceMode((v) => !v)}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded border cursor-pointer ${
              sourceMode
                ? 'bg-[#6a24d2] text-white border-[#6a24d2]'
                : 'bg-white text-[#57534E] border-[#E5DFD5]'
            }`}
          >
            <Code className="w-3.5 h-3.5" />
            <span>{sourceMode ? 'Visual' : 'HTML'}</span>
          </button>
        </div>
      </div>

      {linkPromptOpen && (
        <form
          onSubmit={handleInsertLink}
          className="flex items-center gap-2 px-3 py-2 border-b border-[#E5DFD5] bg-[#FFFFFF]"
        >
          <input
            type="url"
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
            placeholder="https://example.com"
            className="flex-1 border border-[#E5DFD5] rounded bg-white px-2.5 py-1 text-xs focus:outline-none focus:border-[#6a24d2]"
          />
          <button
            type="submit"
            className="px-3 py-1 text-xs font-semibold bg-[#6a24d2] hover:bg-[#521bb3] text-white rounded cursor-pointer"
          >
            Apply Link
          </button>
          <button
            type="button"
            onClick={() => setLinkPromptOpen(false)}
            className="px-2 py-1 text-xs text-[#57534E] cursor-pointer"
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
          className="w-full p-4 font-tabular text-xs leading-relaxed text-[#141210] focus:outline-none"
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
          className="editorial-prose min-h-[360px] max-h-[600px] overflow-y-auto p-5 focus:outline-none"
        />
      )}
    </div>
  );
}
