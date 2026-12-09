import React, { useMemo } from 'react';
import katex from 'katex';

export interface MathTextProps {
  text: string;
  className?: string;
  inline?: boolean;
}

interface MathSegment {
  type: 'text' | 'math';
  value: string;
  displayMode?: boolean;
}

const TOKEN_PREFIX = '\uE000MATH_';
const TOKEN_SUFFIX = '\uE001';

/**
 * Splits text into protected math tokens and plain text/Markdown chunks.
 * Supports $$...$$, \[...\], $...$, and \(...\), plus escaped \$.
 */
function extractMathSegments(input: string): {
  tokenizedText: string;
  mathMap: Map<string, { latex: string; displayMode: boolean }>;
} {
  const mathMap = new Map<string, { latex: string; displayMode: boolean }>();
  let result = '';
  let i = 0;
  let tokenIndex = 0;

  const pushMath = (latex: string, displayMode: boolean) => {
    const key = `${TOKEN_PREFIX}${tokenIndex++}${TOKEN_SUFFIX}`;
    mathMap.set(key, { latex, displayMode });
    result += key;
  };

  while (i < input.length) {
    const char = input[i];

    // Escaped dollar sign outside math -> literal $
    if (char === '\\' && input[i + 1] === '$') {
      result += '$';
      i += 2;
      continue;
    }

    // Block math: $$ ... $$
    if (char === '$' && input[i + 1] === '$') {
      const end = input.indexOf('$$', i + 2);
      if (end !== -1) {
        const latex = input.slice(i + 2, end).trim();
        pushMath(latex, true);
        i = end + 2;
        continue;
      }
    }

    // Block math: \[ ... \]
    if (char === '\\' && input[i + 1] === '[') {
      const end = input.indexOf('\\]', i + 2);
      if (end !== -1) {
        const latex = input.slice(i + 2, end).trim();
        pushMath(latex, true);
        i = end + 2;
        continue;
      }
    }

    // Inline math: \( ... \)
    if (char === '\\' && input[i + 1] === '(') {
      const end = input.indexOf('\\)', i + 2);
      if (end !== -1) {
        const latex = input.slice(i + 2, end).trim();
        pushMath(latex, false);
        i = end + 2;
        continue;
      }
    }

    // Inline math: $ ... $ (single line, non-empty, handles escaped \$ inside)
    if (char === '$') {
      let j = i + 1;
      let foundEnd = -1;
      while (j < input.length) {
        if (input[j] === '\n') {
          break;
        }
        if (input[j] === '\\' && j + 1 < input.length) {
          j += 2;
          continue;
        }
        if (input[j] === '$') {
          foundEnd = j;
          break;
        }
        j += 1;
      }

      if (foundEnd !== -1 && foundEnd > i + 1) {
        const latex = input.slice(i + 1, foundEnd).trim();
        // Avoid treating plain currency ranges like "$5 - $10" if empty/invalid
        if (latex.length > 0) {
          pushMath(latex, false);
          i = foundEnd + 1;
          continue;
        }
      }
    }

    result += char;
    i += 1;
  }

  return { tokenizedText: result, mathMap };
}

function renderKatexHtml(latex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(latex, {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false,
    });
  } catch {
    return '';
  }
}

function splitMathTokens(
  text: string,
  mathMap: Map<string, { latex: string; displayMode: boolean }>,
): MathSegment[] {
  if (mathMap.size === 0) {
    return [{ type: 'text', value: text }];
  }

  const segments: MathSegment[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    const start = text.indexOf(TOKEN_PREFIX, cursor);
    if (start === -1) {
      segments.push({ type: 'text', value: text.slice(cursor) });
      break;
    }

    if (start > cursor) {
      segments.push({ type: 'text', value: text.slice(cursor, start) });
    }

    const end = text.indexOf(TOKEN_SUFFIX, start + TOKEN_PREFIX.length);
    if (end === -1) {
      segments.push({ type: 'text', value: text.slice(start) });
      break;
    }

    const token = text.slice(start, end + TOKEN_SUFFIX.length);
    const entry = mathMap.get(token);
    if (entry) {
      segments.push({
        type: 'math',
        value: entry.latex,
        displayMode: entry.displayMode,
      });
    } else {
      segments.push({ type: 'text', value: token });
    }

    cursor = end + TOKEN_SUFFIX.length;
  }

  return segments;
}

/**
 * Renders inline formatting (**bold**, *italic*, `code`) plus protected math tokens.
 */
function renderInlineContent(
  text: string,
  mathMap: Map<string, { latex: string; displayMode: boolean }>,
  keyPrefix: string,
): React.ReactNode[] {
  const segments = splitMathTokens(text, mathMap);
  const nodes: React.ReactNode[] = [];

  segments.forEach((seg, segIdx) => {
    if (seg.type === 'math') {
      const html = renderKatexHtml(seg.value, Boolean(seg.displayMode));
      if (!html) {
        nodes.push(
          <code
            key={`${keyPrefix}-m-${segIdx}`}
            className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[0.9em] text-rose-600 dark:bg-slate-800 dark:text-rose-400"
          >
            {seg.displayMode ? `$$${seg.value}$$` : `$${seg.value}$`}
          </code>,
        );
      } else if (seg.displayMode) {
        nodes.push(
          <span
            key={`${keyPrefix}-m-${segIdx}`}
            className="my-2 block overflow-x-auto text-center"
            dangerouslySetInnerHTML={{ __html: html }}
          />,
        );
      } else {
        nodes.push(
          <span
            key={`${keyPrefix}-m-${segIdx}`}
            className="inline-block align-baseline"
            dangerouslySetInnerHTML={{ __html: html }}
          />,
        );
      }
      return;
    }

    // Parse inline markdown: `code`, **bold**, *italic*
    const inlineRegex = /(`[^`\n]+`|\*\*[^*\n]+?\*\*|\*[^*\n]+?\*)/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    let partIdx = 0;

    while ((match = inlineRegex.exec(seg.value)) !== null) {
      if (match.index > lastIndex) {
        nodes.push(seg.value.slice(lastIndex, match.index));
      }

      const token = match[0];
      if (token.startsWith('`') && token.endsWith('`')) {
        nodes.push(
          <code
            key={`${keyPrefix}-c-${segIdx}-${partIdx++}`}
            className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[0.88em] text-slate-800 dark:bg-slate-800 dark:text-slate-200"
          >
            {token.slice(1, -1)}
          </code>,
        );
      } else if (token.startsWith('**') && token.endsWith('**')) {
        nodes.push(
          <strong
            key={`${keyPrefix}-b-${segIdx}-${partIdx++}`}
            className="font-semibold text-slate-900 dark:text-white"
          >
            {token.slice(2, -2)}
          </strong>,
        );
      } else if (token.startsWith('*') && token.endsWith('*')) {
        nodes.push(
          <em key={`${keyPrefix}-i-${segIdx}-${partIdx++}`} className="italic">
            {token.slice(1, -1)}
          </em>,
        );
      }

      lastIndex = match.index + token.length;
    }

    if (lastIndex < seg.value.length) {
      nodes.push(seg.value.slice(lastIndex));
    }
  });

  return nodes;
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|') && !trimmed.includes('-')) return false;
  const cells = splitTableRow(trimmed);
  if (cells.length === 0) return false;
  return cells.every((cell) => /^:?-{2,}:?$/.test(cell.trim()));
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  return trimmed.split('|').map((c) => c.trim());
}

function getColumnAlignments(separatorLine: string): Array<'left' | 'center' | 'right'> {
  return splitTableRow(separatorLine).map((cell) => {
    const t = cell.trim();
    if (t.startsWith(':') && t.endsWith(':')) return 'center';
    if (t.endsWith(':')) return 'right';
    return 'left';
  });
}

function renderLinesWithBreaks(
  lines: string[],
  mathMap: Map<string, { latex: string; displayMode: boolean }>,
  keyPrefix: string,
): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  lines.forEach((line, idx) => {
    if (idx > 0) {
      nodes.push(<br key={`${keyPrefix}-br-${idx}`} />);
    }
    nodes.push(...renderInlineContent(line, mathMap, `${keyPrefix}-l-${idx}`));
  });
  return nodes;
}

/**
 * Renders Vietnamese text with LaTeX ($...$ / $$...$$) via KaTeX
 * and basic Markdown (paragraphs, bold, italic, code, lists, blockquotes, tables).
 */
export function MathText({ text, className = '', inline = false }: MathTextProps) {
  const rendered = useMemo(() => {
    if (!text) return null;

    const normalized = text.replace(/\r\n/g, '\n');
    const { tokenizedText, mathMap } = extractMathSegments(normalized);

    if (inline) {
      const lines = tokenizedText.split('\n');
      return renderLinesWithBreaks(lines, mathMap, 'inline');
    }

    const lines = tokenizedText.split('\n');
    const blocks: React.ReactNode[] = [];
    let i = 0;
    let blockIdx = 0;

    while (i < lines.length) {
      const currentLine = lines[i] ?? '';
      const trimmed = currentLine.trim();

      // Skip blank lines
      if (!trimmed) {
        i += 1;
        continue;
      }

      // Markdown table: header row + separator row
      const nextLine = lines[i + 1];
      if (
        currentLine.includes('|') &&
        nextLine !== undefined &&
        isTableSeparatorLine(nextLine)
      ) {
        const headers = splitTableRow(currentLine);
        const alignments = getColumnAlignments(nextLine);
        const rows: string[][] = [];
        i += 2;

        while (i < lines.length) {
          const rowLine = lines[i] ?? '';
          if (!rowLine.trim() || !rowLine.includes('|')) {
            break;
          }
          rows.push(splitTableRow(rowLine));
          i += 1;
        }

        blocks.push(
          <div
            key={`tbl-${blockIdx++}`}
            className="my-3 overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700"
          >
            <table className="min-w-full border-collapse text-left text-sm">
              <thead className="bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-100">
                <tr>
                  {headers.map((header, colIdx) => (
                    <th
                      key={`th-${colIdx}`}
                      style={{ textAlign: alignments[colIdx] ?? 'left' }}
                      className="border-b border-slate-200 px-3 py-2 font-semibold dark:border-slate-700"
                    >
                      {renderInlineContent(header, mathMap, `th-${blockIdx}-${colIdx}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white dark:divide-slate-700/80 dark:bg-slate-900/60">
                {rows.map((row, rIdx) => (
                  <tr key={`tr-${rIdx}`} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    {headers.map((_, colIdx) => (
                      <td
                        key={`td-${colIdx}`}
                        style={{ textAlign: alignments[colIdx] ?? 'left' }}
                        className="px-3 py-2 text-slate-700 dark:text-slate-200"
                      >
                        {renderInlineContent(
                          row[colIdx] ?? '',
                          mathMap,
                          `td-${blockIdx}-${rIdx}-${colIdx}`,
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>,
        );
        continue;
      }

      // Headings (#, ##, ###)
      const headingMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed);
      if (headingMatch) {
        const level = headingMatch[1]?.length ?? 3;
        const content = headingMatch[2] ?? '';
        const headingClass =
          level === 1
            ? 'mt-3 mb-1.5 text-lg font-bold text-slate-900 dark:text-white'
            : level === 2
              ? 'mt-2.5 mb-1 text-base font-bold text-slate-900 dark:text-white'
              : 'mt-2 mb-1 text-[0.95em] font-semibold text-slate-900 dark:text-slate-100';
        blocks.push(
          <div key={`h-${blockIdx++}`} className={headingClass}>
            {renderInlineContent(content, mathMap, `h-${blockIdx}`)}
          </div>,
        );
        i += 1;
        continue;
      }

      // Blockquote (> ...)
      if (trimmed.startsWith('> ')) {
        const quoteLines: string[] = [];
        while (i < lines.length && (lines[i] ?? '').trim().startsWith('>')) {
          quoteLines.push((lines[i] ?? '').trim().replace(/^>\s?/, ''));
          i += 1;
        }
        blocks.push(
          <blockquote
            key={`bq-${blockIdx++}`}
            className="my-2.5 border-l-4 border-indigo-400 bg-indigo-50/60 px-3.5 py-2 text-slate-700 dark:border-indigo-500 dark:bg-indigo-950/30 dark:text-slate-300"
          >
            {renderLinesWithBreaks(quoteLines, mathMap, `bq-${blockIdx}`)}
          </blockquote>,
        );
        continue;
      }

      // Unordered list (- item or * item)
      if (/^[-*]\s+/.test(trimmed)) {
        const items: string[] = [];
        while (i < lines.length && /^[-*]\s+/.test((lines[i] ?? '').trim())) {
          items.push((lines[i] ?? '').trim().replace(/^[-*]\s+/, ''));
          i += 1;
        }
        blocks.push(
          <ul
            key={`ul-${blockIdx++}`}
            className="my-2 list-disc space-y-1 pl-5 text-inherit"
          >
            {items.map((item, itemIdx) => (
              <li key={`li-${itemIdx}`}>
                {renderInlineContent(item, mathMap, `ul-${blockIdx}-${itemIdx}`)}
              </li>
            ))}
          </ul>,
        );
        continue;
      }

      // Paragraph: collect contiguous non-empty lines until blank line or block boundary
      const paraLines: string[] = [];
      while (i < lines.length) {
        const line = lines[i] ?? '';
        const t = line.trim();
        if (!t) break;
        if (
          paraLines.length > 0 &&
          (/^#{1,3}\s+/.test(t) ||
            t.startsWith('> ') ||
            /^[-*]\s+/.test(t) ||
            (line.includes('|') &&
              lines[i + 1] !== undefined &&
              isTableSeparatorLine(lines[i + 1] ?? '')))
        ) {
          break;
        }
        paraLines.push(line);
        i += 1;
      }

      blocks.push(
        <p key={`p-${blockIdx++}`} className="mb-2 last:mb-0 leading-relaxed">
          {renderLinesWithBreaks(paraLines, mathMap, `p-${blockIdx}`)}
        </p>,
      );
    }

    return blocks;
  }, [inline, text]);

  if (inline) {
    return <span className={className}>{rendered}</span>;
  }

  return <div className={`math-text break-words ${className}`}>{rendered}</div>;
}

export default MathText;
