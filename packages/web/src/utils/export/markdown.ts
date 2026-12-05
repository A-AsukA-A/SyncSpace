import type { BoardElement, BoardState } from '@syncspace/protocol';
import {
  getWidgetTableRows,
  isSandboxedContext,
  sanitizeFilename,
  sortElementsReadingOrder,
  triggerBlobDownload,
} from './shared';

export function exportBoardToMarkdown(state: BoardState): string {
  const title = (state.title || 'SyncSpace 讲义').trim();
  const sections: string[] = [`# ${title}`];

  const ordered = sortElementsReadingOrder(
    state.order
      .map((id) => state.elements[id])
      .filter((el): el is BoardElement => Boolean(el))
  );

  for (const el of ordered) {
    switch (el.type) {
      case 'text': {
        const content = el.text.trim();
        if (!content) break;
        if (el.size === 'l' && el.variant === 'plain') {
          if (content !== title) {
            sections.push(`# ${content}`);
          }
        } else if (el.variant === 'margin' || el.variant === 'callout') {
          sections.push(`> ${content.replace(/\n/g, '\n> ')}`);
        } else if (el.variant === 'pill') {
          sections.push(`**${content}**`);
        } else {
          sections.push(content);
        }
        break;
      }

      case 'formula': {
        const tex = el.tex.trim();
        if (!tex) break;
        const block = `$$\n${tex}\n$$`;
        const caption = el.caption?.trim();
        sections.push(caption ? `${block}\n\n*${caption}*` : block);
        break;
      }

      case 'step': {
        const heading = `### ${el.indexLabel ? `${el.indexLabel} · ` : ''}${el.title.trim()}`;
        const body = el.body.trim();
        sections.push(body ? `${heading}\n\n${body}` : heading);
        break;
      }

      case 'card': {
        const heading = `### ${el.title.trim()}`;
        const body = el.body.trim();
        sections.push(body ? `${heading}\n\n${body}` : heading);
        break;
      }

      case 'box':
      case 'ellipse': {
        const label = el.label.trim();
        if (label) {
          sections.push(`- **${label}**`);
        }
        break;
      }

      case 'image': {
        const caption = el.caption?.trim() || el.query?.trim();
        if (el.sourceUrl && /^https?:\/\//i.test(el.sourceUrl)) {
          const alt = caption || 'Image';
          sections.push(
            caption ? `![${alt}](${el.sourceUrl})\n\n*${caption}*` : `![${alt}](${el.sourceUrl})`
          );
        } else if (caption) {
          sections.push(`> [图片] ${caption}`);
        }
        break;
      }

      case 'svg': {
        const figTitle = el.title?.trim();
        if (figTitle) {
          sections.push(`> [图示] ${figTitle}`);
        }
        break;
      }

      case 'widget': {
        const wTitle = el.title?.trim() || '交互组件';
        if (el.spec.kind === 'plot') {
          const lines: string[] = [`### ${wTitle}`];
          const params = el.spec.params
            .map((p) => `${p.label || p.name}=${el.state.params?.[p.name] ?? p.defaultValue}`)
            .join(', ');
          if (params) lines.push(`- 参数：${params}`);
          for (const c of el.spec.curves) {
            lines.push(`- 曲线 \`${c.label || 'y'}\`: \`${c.expr}\``);
          }
          if (el.spec.caption) lines.push(`*${el.spec.caption}*`);
          sections.push(lines.join('\n\n'));
        } else if (el.spec.kind === 'table') {
          const tblSpec = el.spec;
          const rows = getWidgetTableRows(tblSpec, el.state);
          const header = `| ${tblSpec.columns.map((c) => c.label).join(' | ')} |`;
          const sep = `| ${tblSpec.columns.map((c) => (c.align === 'right' || c.numeric ? '---:' : c.align === 'center' ? ':---:' : ':---')).join(' | ')} |`;
          const bodyRows = rows.map(
            (r) => `| ${tblSpec.columns.map((c) => String(r[c.key] ?? '').replace(/\|/g, '\\|')).join(' | ')} |`
          );
          const parts = [`### ${wTitle}`, [header, sep, ...bodyRows].join('\n')];
          if (tblSpec.caption) parts.push(`*${tblSpec.caption}*`);
          sections.push(parts.join('\n\n'));
        } else if (el.spec.kind === 'stepper') {
          const activeIdx = Math.max(0, Math.min(el.spec.steps.length - 1, el.state.stepIndex ?? 0));
          const stepLines = el.spec.steps.map((s, idx) => {
            const prefix = idx === activeIdx ? '**[当前]** ' : '';
            const num = s.label || String(idx + 1).padStart(2, '0');
            const hl = s.highlights?.length
              ? ` (${s.highlights.map((h) => `${h.key}=${h.value}`).join(', ')})`
              : '';
            const fml = s.formula ? ` — $${s.formula}$` : '';
            return `${idx + 1}. ${prefix}\`${num}\` **${s.title}**：${s.body}${fml}${hl}`;
          });
          sections.push(`### ${wTitle}\n\n${stepLines.join('\n')}`);
        }
        break;
      }

      case 'frame': {
        if (el.kind === 'doc' || el.kind === 'reply') {
          const parts: string[] = [];
          if (el.title?.trim()) {
            parts.push(`## ${el.title.trim()}`);
          }
          if (el.markdown?.trim()) {
            parts.push(el.markdown.trim());
          }
          if (parts.length > 0) {
            sections.push(parts.join('\n\n'));
          }
        } else if (el.title?.trim()) {
          sections.push(`## ${el.title.trim()}`);
        }
        break;
      }

      default:
        break;
    }
  }

  return `${sections.join('\n\n')}\n`;
}

export function downloadMarkdownFile(state: BoardState): void {
  const md = exportBoardToMarkdown(state);
  const filename = `${sanitizeFilename(state.title)}.md`;
  const copyFallback = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(md).catch(() => {});
    }
  };

  if (typeof document === 'undefined') {
    copyFallback();
    return;
  }

  const sandboxed = isSandboxedContext();
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
  const triggered = triggerBlobDownload(blob, filename);
  if (!triggered || sandboxed) {
    copyFallback();
  }
}
