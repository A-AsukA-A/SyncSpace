import React from 'react';
import { MathFormula } from './math-render';

function renderInline(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const regex = /(\$\$[^$\n]+?\$\$|\\\[[^\]\n]+?\\\]|\\\([^)\n]+?\\\)|\$(?!\s)[^$\n]*?[^\s\\]\$(?!\d)|`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g;
  let lastIndex = 0;
  let m: RegExpExecArray | null;
  let k = 0;

  while ((m = regex.exec(text)) !== null) {
    if (m.index > lastIndex) {
      nodes.push(text.slice(lastIndex, m.index));
    }
    const token = m[0];
    if (token.startsWith('$$') && token.endsWith('$$') && token.length >= 5) {
      nodes.push(<MathFormula key={k++} tex={token.slice(2, -2)} display={false} />);
    } else if ((token.startsWith('\\(') && token.endsWith('\\)')) || (token.startsWith('\\[') && token.endsWith('\\]'))) {
      nodes.push(<MathFormula key={k++} tex={token.slice(2, -2)} display={token.startsWith('\\[')} />);
    } else if (token.startsWith('$') && token.endsWith('$') && token.length >= 3) {
      nodes.push(<MathFormula key={k++} tex={token.slice(1, -1)} display={false} />);
    } else if (token.startsWith('`')) {
      nodes.push(<code key={k++}>{token.slice(1, -1)}</code>);
    } else if (token.startsWith('**')) {
      nodes.push(<strong key={k++}>{renderInline(token.slice(2, -2))}</strong>);
    } else if (token.startsWith('*')) {
      nodes.push(<em key={k++}>{renderInline(token.slice(1, -1))}</em>);
    }
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

type UlItem = { text: string; children: string[] };

type BlockItem =
  | { kind: 'pre'; code: string }
  | { kind: 'hr' }
  | { kind: 'math'; tex: string }
  | { kind: 'h'; level: 1 | 2 | 3; text: string }
  | { kind: 'quote'; text: string }
  | { kind: 'table'; headers: string[]; rows: string[][] }
  | { kind: 'ul'; items: UlItem[] }
  | { kind: 'ol'; start: number; items: string[] }
  | { kind: 'p'; text: string };

/**
 * Lightweight inline rich-text renderer (math `$...$`, bold `**...**`, italic `*...*`,
 * inline code) that inherits its parent element's font-size, weight, and color cleanly.
 */
export const InlineRichText: React.FC<{ text: string; streaming?: boolean }> = ({
  text,
  streaming = false,
}) => {
  const lines = text.split('\n');
  return (
    <>
      {lines.map((line, idx) => (
        <React.Fragment key={idx}>
          {idx > 0 && <br />}
          {renderInline(line)}
        </React.Fragment>
      ))}
      {streaming && <span className="con-gpt-orb" aria-hidden="true" />}
    </>
  );
};

/**
 * Editorial Markdown + MathML renderer for AI Doc Frames & open-paper teaching steps.
 * Supports inline `$...$` and display `$$...$$` math, nested unordered lists, plus an
 * optional trailing ChatGPT-style breathing ink orb (`streaming`).
 */
export const MarkdownView: React.FC<{ content: string; streaming?: boolean; compact?: boolean }> = ({
  content,
  streaming = false,
  compact = false,
}) => {
  const lines = content.split('\n');
  const parsed: BlockItem[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Code fence
    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // skip closing fence
      parsed.push({ kind: 'pre', code: codeLines.join('\n') });
      continue;
    }

    // Display math $$ ... $$ or \[ ... \]
    if (trimmed.startsWith('$$') || trimmed.startsWith('\\[')) {
      const closeDelim = trimmed.startsWith('$$') ? '$$' : '\\]';
      if (trimmed.length > 4 && trimmed.endsWith(closeDelim)) {
        parsed.push({ kind: 'math', tex: trimmed.slice(2, -2).trim() });
        i++;
        continue;
      }
      const mathLines: string[] = [trimmed.slice(2)];
      i++;
      while (i < lines.length && !lines[i].trim().endsWith(closeDelim)) {
        mathLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) {
        mathLines.push(lines[i].trim().slice(0, -2));
        i++;
      }
      parsed.push({ kind: 'math', tex: mathLines.join('\n').trim() });
      continue;
    }

    // Horizontal rule (`---`, `***`, `___`)
    if (/^(?:[-*_]\s*){3,}$/.test(trimmed)) {
      parsed.push({ kind: 'hr' });
      i++;
      continue;
    }

    // Headings
    const hMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (hMatch) {
      const level = hMatch[1].length as 1 | 2 | 3;
      parsed.push({ kind: 'h', level, text: hMatch[2] });
      i++;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      parsed.push({ kind: 'quote', text: quoteLines.join(' ') });
      continue;
    }

    // Markdown table
    if (trimmed.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|/.test(lines[i + 1])) {
      const parseRow = (r: string) =>
        r
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());
      const headers = parseRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|')) {
        rows.push(parseRow(lines[i]));
        i++;
      }
      parsed.push({ kind: 'table', headers, rows });
      continue;
    }

    // Unordered list (supports 2+ space indented nested sub-bullets)
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: UlItem[] = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        const rawLine = lines[i];
        const indentMatch = rawLine.match(/^(\s*)[-*•]\s+(.+)$/);
        const indentLen = indentMatch ? indentMatch[1].length : 0;
        const itemText = indentMatch ? indentMatch[2].trim() : rawLine.trim().replace(/^[-*•]\s+/, '');
        if (indentLen >= 2 && items.length > 0) {
          items[items.length - 1].children.push(itemText);
        } else {
          items.push({ text: itemText, children: [] });
        }
        i++;
      }
      parsed.push({ kind: 'ul', items });
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const start = Number(trimmed.match(/^(\d+)\./)?.[1] ?? 1);
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i++;
      }
      parsed.push({ kind: 'ol', start, items });
      continue;
    }

    parsed.push({ kind: 'p', text: trimmed });
    i++;
  }

  const orb = streaming ? <span className="con-gpt-orb" aria-hidden="true" /> : null;
  const lastIdx = parsed.length - 1;

  const containerClass = compact ? 'con-markdown con-markdown--compact' : 'con-markdown';

  if (parsed.length === 0 && streaming) {
    return (
      <div className={containerClass}>
        <p style={{ margin: 0 }}>{orb}</p>
      </div>
    );
  }

  const blocks = parsed.map((b, idx) => {
    const isLast = idx === lastIdx;
    switch (b.kind) {
      case 'pre':
        return (
          <React.Fragment key={idx}>
            <pre>
              <code>{b.code}</code>
            </pre>
            {isLast && orb && <p style={{ margin: '4px 0 0' }}>{orb}</p>}
          </React.Fragment>
        );
      case 'hr':
        return (
          <hr
            key={idx}
            style={{
              border: 'none',
              borderTop: '1px solid rgba(18, 19, 23, 0.08)',
              margin: '16px 0',
            }}
          />
        );
      case 'math':
        return (
          <div key={idx} style={{ margin: '10px 0', textAlign: 'center', overflowX: 'auto' }}>
            <MathFormula tex={b.tex} display />
            {isLast && orb}
          </div>
        );
      case 'h': {
        const body = (
          <>
            {renderInline(b.text)}
            {isLast && orb}
          </>
        );
        if (b.level === 1) return <h1 key={idx}>{body}</h1>;
        if (b.level === 2) return <h2 key={idx}>{body}</h2>;
        return <h3 key={idx}>{body}</h3>;
      }
      case 'quote':
        return (
          <blockquote key={idx}>
            {renderInline(b.text)}
            {isLast && orb}
          </blockquote>
        );
      case 'table':
        return (
          <React.Fragment key={idx}>
            <table>
              <thead>
                <tr>
                  {b.headers.map((h, hIdx) => (
                    <th key={hIdx}>{renderInline(h)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {b.rows.map((r, rIdx) => (
                  <tr key={rIdx}>
                    {r.map((c, cIdx) => (
                      <td key={cIdx}>{renderInline(c)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            {isLast && orb && <p style={{ margin: '4px 0 0' }}>{orb}</p>}
          </React.Fragment>
        );
      case 'ul':
        return (
          <ul key={idx}>
            {b.items.map((it, liIdx) => {
              const isLastParent = isLast && liIdx === b.items.length - 1;
              return (
                <li key={liIdx}>
                  {renderInline(it.text)}
                  {isLastParent && it.children.length === 0 && orb}
                  {it.children.length > 0 && (
                    <ul className="con-md-sublist">
                      {it.children.map((sub, subIdx) => (
                        <li key={subIdx}>
                          {renderInline(sub)}
                          {isLastParent && subIdx === it.children.length - 1 && orb}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        );
      case 'ol':
        return (
          <ol key={idx} start={b.start}>
            {b.items.map((it, liIdx) => (
              <li key={liIdx}>
                {renderInline(it)}
                {isLast && liIdx === b.items.length - 1 && orb}
              </li>
            ))}
          </ol>
        );
      case 'p':
        return (
          <p key={idx}>
            {renderInline(b.text)}
            {isLast && orb}
          </p>
        );
    }
  });

  return <div className={containerClass}>{blocks}</div>;
};
