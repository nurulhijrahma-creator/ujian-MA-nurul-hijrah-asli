import React, { useMemo } from 'react';
import { isSafeMediaUrl, sanitizeRichHtml } from '../../utils/richContent';

interface RichContentProps {
  html?: string;
  plainText?: string;
  gambarUrl?: string;
  imageAlt?: string;
  className?: string;
  imageClassName?: string;
}

function renderDomNode(node: ChildNode, key: string): React.ReactNode {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return null;
  }

  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  const dirAttr = el.getAttribute('dir');
  const dir = dirAttr === 'rtl' || dirAttr === 'ltr' || dirAttr === 'auto' ? dirAttr : undefined;
  const align = el.getAttribute('data-align');
  const alignClass =
    align === 'center' ? 'text-center' : align === 'right' ? 'text-right' : '';

  const children = Array.from(el.childNodes).map((child, idx) =>
    renderDomNode(child, `${key}_${idx}`)
  );

  switch (tag) {
    case 'br':
      return <br key={key} />;
    case 'hr':
      return <hr key={key} className="my-3 border-slate-200" />;
    case 'img': {
      const src = el.getAttribute('src') ?? '';
      if (!isSafeMediaUrl(src)) return null;
      const alt = el.getAttribute('alt') ?? 'Gambar soal';
      return (
        <img
          key={key}
          src={src}
          alt={alt}
          draggable={false}
          referrerPolicy="no-referrer"
          className="my-2 max-h-72 max-w-full rounded-lg border border-slate-200 bg-white object-contain p-1"
        />
      );
    }
    case 'table':
      return (
        <div
          key={key}
          className="my-2.5 overflow-x-auto rounded-lg border border-slate-300 bg-white shadow-xs"
        >
          <table className="w-full border-collapse text-xs sm:text-sm text-slate-900">
            {children}
          </table>
        </div>
      );
    case 'thead':
      return (
        <thead key={key} className="bg-slate-100 text-slate-900 font-bold">
          {children}
        </thead>
      );
    case 'tbody':
      return <tbody key={key}>{children}</tbody>;
    case 'tfoot':
      return (
        <tfoot key={key} className="bg-slate-50 font-semibold">
          {children}
        </tfoot>
      );
    case 'tr':
      return (
        <tr key={key} className="border-b border-slate-200 last:border-b-0">
          {children}
        </tr>
      );
    case 'th': {
      const colSpan = Number(el.getAttribute('colspan')) || undefined;
      const rowSpan = Number(el.getAttribute('rowspan')) || undefined;
      return (
        <th
          key={key}
          colSpan={colSpan}
          rowSpan={rowSpan}
          dir={dir}
          className={`border border-slate-300 bg-slate-100 px-3 py-2 font-bold text-slate-900 align-top ${alignClass || 'text-left'}`}
        >
          {children}
        </th>
      );
    }
    case 'td': {
      const colSpan = Number(el.getAttribute('colspan')) || undefined;
      const rowSpan = Number(el.getAttribute('rowspan')) || undefined;
      return (
        <td
          key={key}
          colSpan={colSpan}
          rowSpan={rowSpan}
          dir={dir}
          className={`border border-slate-300 px-3 py-2 text-slate-800 align-top ${alignClass}`}
        >
          {children}
        </td>
      );
    }
    case 'p':
      return (
        <p key={key} dir={dir} className={`my-1.5 first:mt-0 last:mb-0 leading-relaxed ${alignClass}`}>
          {children}
        </p>
      );
    case 'div':
      return (
        <div key={key} dir={dir} className={`my-1 ${alignClass}`}>
          {children}
        </div>
      );
    case 'h3':
      return (
        <h3 key={key} dir={dir} className="my-2 text-base font-bold text-slate-900">
          {children}
        </h3>
      );
    case 'h4':
      return (
        <h4 key={key} dir={dir} className="my-1.5 text-sm font-bold text-slate-900">
          {children}
        </h4>
      );
    case 'strong':
    case 'b':
      return (
        <strong key={key} className="font-bold text-slate-950">
          {children}
        </strong>
      );
    case 'em':
    case 'i':
      return (
        <em key={key} className="italic">
          {children}
        </em>
      );
    case 'u':
      return (
        <u key={key} className="underline underline-offset-2">
          {children}
        </u>
      );
    case 's':
    case 'strike':
      return (
        <s key={key} className="line-through text-slate-500">
          {children}
        </s>
      );
    case 'sup':
      return (
        <sup key={key} className="text-[0.75em] align-super leading-none">
          {children}
        </sup>
      );
    case 'sub':
      return (
        <sub key={key} className="text-[0.75em] align-sub leading-none">
          {children}
        </sub>
      );
    case 'ul':
      return (
        <ul key={key} className="my-2 list-disc pl-5 space-y-1">
          {children}
        </ul>
      );
    case 'ol':
      return (
        <ol key={key} className="my-2 list-decimal pl-5 space-y-1">
          {children}
        </ol>
      );
    case 'li':
      return (
        <li key={key} className="leading-relaxed">
          {children}
        </li>
      );
    case 'blockquote':
      return (
        <blockquote
          key={key}
          dir={dir}
          className="my-2 border-l-4 border-emerald-600 bg-emerald-50/70 px-3.5 py-2 italic text-slate-700 rounded-r-lg"
        >
          {children}
        </blockquote>
      );
    case 'code':
      return (
        <code key={key} className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[0.9em] text-slate-900">
          {children}
        </code>
      );
    case 'pre':
      return (
        <pre
          key={key}
          className="my-2 overflow-x-auto rounded-lg border border-slate-200 bg-slate-900 p-3 font-mono text-xs text-slate-100"
        >
          {children}
        </pre>
      );
    case 'span':
      return (
        <span key={key} dir={dir}>
          {children}
        </span>
      );
    default:
      return <React.Fragment key={key}>{children}</React.Fragment>;
  }
}

export const RichContent: React.FC<RichContentProps> = ({
  html,
  plainText,
  gambarUrl,
  imageAlt = 'Ilustrasi soal',
  className = 'text-sm text-slate-900 leading-relaxed',
  imageClassName = 'max-h-72 rounded-lg border border-slate-200 object-contain bg-white p-1',
}) => {
  const safeImage = gambarUrl && isSafeMediaUrl(gambarUrl) ? gambarUrl : undefined;

  const renderedHtmlNodes = useMemo(() => {
    if (!html || !html.trim()) return null;
    const sanitized = sanitizeRichHtml(html);
    if (!sanitized) return null;
    if (typeof DOMParser === 'undefined') return null;

    const doc = new DOMParser().parseFromString(`<div>${sanitized}</div>`, 'text/html');
    const wrapper = doc.body.firstElementChild;
    if (!wrapper) return null;
    return Array.from(wrapper.childNodes).map((node, i) => renderDomNode(node, `rc_${i}`));
  }, [html]);

  return (
    <div className="space-y-2.5">
      {safeImage && (
        <img
          src={safeImage}
          alt={imageAlt}
          draggable={false}
          referrerPolicy="no-referrer"
          className={imageClassName}
        />
      )}
      {renderedHtmlNodes && renderedHtmlNodes.length > 0 ? (
        <div className={className}>{renderedHtmlNodes}</div>
      ) : plainText ? (
        <div className={`${className} whitespace-pre-line`}>{plainText}</div>
      ) : null}
    </div>
  );
};
