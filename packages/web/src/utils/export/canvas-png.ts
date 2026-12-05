import {
  resolveColor,
  type BoardElement,
  type BoardState,
  type Point,
  type Rect,
  type WidgetElement,
} from '@syncspace/protocol';
import { renderRasterLayerToCanvas } from '../raster-renderer';
import { sanitizeSvgMarkup } from '../svg-sanitize';
import {
  computeBoardExportBounds,
  formatFormulaForCanvas,
  getElementBounds,
  getWidgetTableRows,
  loadImage,
  sampleWidgetPlot,
  sanitizeFilename,
  setSvgExplicitSize,
  stripMarkdownDecorators,
  triggerBlobDownload,
} from './shared';

function wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  const paragraphs = text.split('\n');
  for (const para of paragraphs) {
    if (!para.trim()) {
      lines.push('');
      continue;
    }
    let current = '';
    for (const ch of para) {
      const candidate = current + ch;
      if (ctx.measureText(candidate).width > maxWidth && current.length > 0) {
        lines.push(current);
        current = ch === ' ' ? '' : ch;
      } else {
        current = candidate;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines?: number
): number {
  const lines = wrapTextLines(ctx, text, maxWidth);
  const limit = maxLines !== undefined ? Math.min(lines.length, maxLines) : lines.length;
  for (let i = 0; i < limit; i++) {
    let line = lines[i];
    if (i === limit - 1 && lines.length > limit && line.length > 2) {
      line = `${line.slice(0, -1)}…`;
    }
    ctx.fillText(line, x, y + i * lineHeight);
  }
  return y + limit * lineHeight;
}

function strokeSmoothPath(ctx: CanvasRenderingContext2D, pts: Point[]): void {
  if (pts.length === 0) return;
  ctx.beginPath();
  if (pts.length === 1) {
    ctx.arc(pts[0].x, pts[0].y, ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fillStyle = ctx.strokeStyle;
    ctx.fill();
    return;
  }
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length - 1; i++) {
    const midX = (pts[i].x + pts[i + 1].x) / 2;
    const midY = (pts[i].y + pts[i + 1].y) / 2;
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last.x, last.y);
  ctx.stroke();
}

function drawArrowHead(
  ctx: CanvasRenderingContext2D,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  size = 8
): void {
  const angle = Math.atan2(toY - fromY, toX - fromX);
  ctx.beginPath();
  ctx.moveTo(toX, toY);
  ctx.lineTo(toX - size * Math.cos(angle - Math.PI / 6), toY - size * Math.sin(angle - Math.PI / 6));
  ctx.lineTo(toX - size * Math.cos(angle + Math.PI / 6), toY - size * Math.sin(angle + Math.PI / 6));
  ctx.closePath();
  ctx.fill();
}

async function renderBoardElementsToCanvas(
  ctx: CanvasRenderingContext2D,
  state: BoardState,
  elements: BoardElement[],
  apiBase = ''
): Promise<void> {
  const fontSans = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif';
  const fontDisplay = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "PingFang SC", sans-serif';
  const fontMono = '"SF Mono", ui-monospace, Menlo, monospace';
  const fontMath = '"STIX Two Math", Georgia, "Times New Roman", serif';
  const normalizedApiBase = apiBase.replace(/\/+$/, '');

  for (const el of elements) {
    ctx.save();
    ctx.globalAlpha = el.opacity ?? 1;

    switch (el.type) {
      case 'raster': {
        const tmp = document.createElement('canvas');
        renderRasterLayerToCanvas(tmp, el);
        ctx.drawImage(tmp, el.x, el.y, el.w, el.h);
        break;
      }

      case 'frame': {
        const isDoc = el.kind === 'doc';
        const isReply = el.kind === 'reply';
        const isSheet = isDoc || isReply;
        ctx.beginPath();
        ctx.roundRect(el.x, el.y, el.w, el.h, isReply ? 20 : 24);
        ctx.fillStyle = isSheet ? '#FFFFFF' : 'rgba(248, 249, 252, 0.84)';
        ctx.fill();
        ctx.strokeStyle = isDoc ? 'rgba(33, 34, 38, 0.08)' : 'rgba(33, 34, 38, 0.065)';
        ctx.lineWidth = 1;
        ctx.stroke();

        if (isSheet) {
          ctx.save();
          ctx.beginPath();
          ctx.roundRect(el.x, el.y, el.w, el.h, isReply ? 20 : 24);
          ctx.clip();

          const hasTitle = Boolean(el.title?.trim());
          let bodyTopOffset = 20;

          if (isDoc) {
            ctx.fillStyle = '#F8F9FC';
            ctx.fillRect(el.x, el.y, el.w, 46);
            ctx.strokeStyle = 'rgba(33, 34, 38, 0.055)';
            ctx.beginPath();
            ctx.moveTo(el.x, el.y + 46);
            ctx.lineTo(el.x + el.w, el.y + 46);
            ctx.stroke();

            ctx.fillStyle = '#0F1115';
            ctx.font = `600 15px ${fontDisplay}`;
            ctx.textBaseline = 'middle';
            ctx.fillText(el.title || '文档', el.x + 20, el.y + 23, el.w - 40);
            bodyTopOffset = 62;
          } else if (hasTitle) {
            ctx.fillStyle = '#0F1115';
            ctx.font = `600 16px ${fontDisplay}`;
            ctx.textBaseline = 'top';
            ctx.fillText(el.title, el.x + 24, el.y + 18, el.w - 48);
            bodyTopOffset = 48;
          }

          if (el.markdown) {
            ctx.fillStyle = '#242933';
            ctx.font = `400 ${isReply ? 14 : 13.5}px ${fontSans}`;
            ctx.textBaseline = 'top';
            const cleanBody = stripMarkdownDecorators(el.markdown);
            const padX = isReply ? 24 : 20;
            const maxLines = Math.max(1, Math.floor((el.h - bodyTopOffset - 14) / 22));
            drawWrappedText(ctx, cleanBody, el.x + padX, el.y + bodyTopOffset, el.w - padX * 2, 22, maxLines);
          }
          ctx.restore();
        } else if (el.title) {
          ctx.fillStyle = '#45474D';
          ctx.font = `600 11.5px ${fontSans}`;
          ctx.textBaseline = 'top';
          ctx.fillText(el.title, el.x + 16, el.y + 13, el.w - 32);
        }
        break;
      }

      case 'box':
      case 'ellipse': {
        const token = resolveColor(el.color, 'ink');
        const isSolid = el.fillStyle === 'solid';
        const isNone = el.fillStyle === 'none';
        const radius = el.type === 'ellipse' ? Math.min(el.w, el.h) / 2 : el.radius ?? 16;

        ctx.beginPath();
        ctx.roundRect(el.x, el.y, el.w, el.h, radius);
        if (!isNone) {
          ctx.fillStyle = isSolid ? token.hex : token.softBg;
          ctx.fill();
        }
        ctx.strokeStyle = isSolid
          ? 'rgba(255, 255, 255, 0.08)'
          : isNone
          ? 'rgba(33, 34, 38, 0.16)'
          : token.border;
        ctx.lineWidth = el.strokeWidth || 1;
        ctx.stroke();

        ctx.fillStyle = isSolid ? '#FFFFFF' : '#121317';
        ctx.font = `500 15px ${fontSans}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(el.label, el.x + el.w / 2, el.y + el.h / 2, el.w - 28);
        break;
      }

      case 'card': {
        const token = resolveColor(el.color, 'slate');
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(el.x, el.y, el.w, el.h, 20);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
        ctx.strokeStyle = 'rgba(33, 34, 38, 0.075)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.clip();

        ctx.fillStyle = '#F8F9FC';
        ctx.fillRect(el.x, el.y, el.w, 42);
        ctx.strokeStyle = 'rgba(33, 34, 38, 0.055)';
        ctx.beginPath();
        ctx.moveTo(el.x, el.y + 42);
        ctx.lineTo(el.x + el.w, el.y + 42);
        ctx.stroke();

        ctx.fillStyle = '#0F1115';
        ctx.font = `600 15px ${fontDisplay}`;
        ctx.textBaseline = 'middle';
        ctx.fillText(el.title, el.x + 18, el.y + 21, el.w - 48);

        if (token.name !== 'ink' && token.name !== 'slate') {
          ctx.fillStyle = token.hex;
          ctx.beginPath();
          ctx.arc(el.x + el.w - 20, el.y + 21, 3.2, 0, Math.PI * 2);
          ctx.fill();
        }

        if (el.body) {
          ctx.fillStyle = '#373C46';
          ctx.font = `400 13.5px ${fontSans}`;
          ctx.textBaseline = 'top';
          const cleanBody = stripMarkdownDecorators(el.body);
          const maxLines = Math.max(1, Math.floor((el.h - 62) / 21));
          drawWrappedText(ctx, cleanBody, el.x + 18, el.y + 54, el.w - 36, 21, maxLines);
        }
        ctx.restore();
        break;
      }

      case 'step': {
        const token = resolveColor(el.color, 'ink');
        const isNeutral = token.name === 'ink' || token.name === 'slate';
        const stripeColor = isNeutral ? '#3279F9' : token.hex;
        const badgeBg =
          token.name === 'ink'
            ? '#121317'
            : token.name === 'blue'
            ? '#3279F9'
            : token.name === 'slate'
            ? '#EFF2F7'
            : token.softBg;
        const badgeColor =
          token.name === 'ink' || token.name === 'blue'
            ? '#FFFFFF'
            : token.name === 'slate'
            ? '#121317'
            : token.text;

        ctx.save();
        ctx.beginPath();
        ctx.roundRect(el.x, el.y, el.w, el.h, 14);
        ctx.fillStyle = '#F8FAFC';
        ctx.fill();
        ctx.strokeStyle = 'rgba(18, 19, 23, 0.07)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.clip();

        ctx.fillStyle = stripeColor;
        ctx.fillRect(el.x, el.y, 3, el.h);

        // Step index badge
        ctx.font = `600 12px ${fontMono}`;
        const labelText = el.indexLabel || '01';
        const badgeW = Math.max(30, ctx.measureText(labelText).width + 18);
        ctx.beginPath();
        ctx.roundRect(el.x + 18, el.y + 14, badgeW, 22, 999);
        ctx.fillStyle = badgeBg;
        ctx.fill();

        ctx.fillStyle = badgeColor;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(labelText, el.x + 18 + badgeW / 2, el.y + 25);

        ctx.fillStyle = '#0F1115';
        ctx.font = `600 16px ${fontDisplay}`;
        ctx.textAlign = 'left';
        ctx.fillText(el.title, el.x + 26 + badgeW, el.y + 25, el.w - badgeW - 44);

        if (el.body) {
          ctx.fillStyle = '#373C46';
          ctx.font = `400 14px ${fontSans}`;
          ctx.textBaseline = 'top';
          const cleanBody = stripMarkdownDecorators(el.body);
          const maxLines = Math.max(1, Math.floor((el.h - 56) / 21));
          drawWrappedText(ctx, cleanBody, el.x + 18, el.y + 46, el.w - 36, 21, maxLines);
        }
        ctx.restore();
        break;
      }

      case 'formula': {
        ctx.beginPath();
        ctx.roundRect(el.x, el.y, el.w, el.h, 18);
        ctx.fillStyle = '#F8F9FC';
        ctx.fill();
        ctx.strokeStyle = 'rgba(33, 34, 38, 0.065)';
        ctx.lineWidth = 1;
        ctx.stroke();

        const readable = formatFormulaForCanvas(el.tex);
        const hasCaption = Boolean(el.caption?.trim());
        ctx.fillStyle = '#121317';
        ctx.font = `italic 600 18px ${fontMath}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const eqY = hasCaption ? el.y + el.h * 0.38 : el.y + el.h / 2;
        ctx.fillText(readable, el.x + el.w / 2, eqY, el.w - 40);

        if (el.caption?.trim()) {
          ctx.fillStyle = '#4B505C';
          ctx.font = `400 13px ${fontSans}`;
          ctx.fillText(el.caption.trim(), el.x + el.w / 2, el.y + el.h * 0.74, el.w - 40);
        }
        break;
      }

      case 'svg': {
        const token = resolveColor(el.color, 'slate');
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(el.x, el.y, el.w, el.h, 22);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
        ctx.strokeStyle = 'rgba(33, 34, 38, 0.075)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.clip();

        let headerH = 0;
        if (el.title) {
          headerH = 40;
          ctx.fillStyle = '#F8F9FC';
          ctx.fillRect(el.x, el.y, el.w, headerH);
          ctx.strokeStyle = 'rgba(33, 34, 38, 0.055)';
          ctx.beginPath();
          ctx.moveTo(el.x, el.y + headerH);
          ctx.lineTo(el.x + el.w, el.y + headerH);
          ctx.stroke();

          ctx.fillStyle = token.name === 'slate' || token.name === 'ink' ? '#3279F9' : token.hex;
          ctx.beginPath();
          ctx.arc(el.x + 19, el.y + 20, 3, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = '#242933';
          ctx.font = `600 13.5px ${fontSans}`;
          ctx.textBaseline = 'middle';
          ctx.fillText(el.title, el.x + 29, el.y + 20, el.w - 46);
        }

        const plotW = Math.max(88, el.w - 24);
        const plotH = Math.max(64, el.h - headerH - 20);
        const sanitized = sanitizeSvgMarkup(el.markup, plotW, plotH);
        if (sanitized) {
          const sizedSvg = setSvgExplicitSize(sanitized, plotW, plotH);
          const svgBlob = new Blob([sizedSvg], { type: 'image/svg+xml;charset=utf-8' });
          const svgUrl = URL.createObjectURL(svgBlob);
          try {
            const svgImg = await loadImage(svgUrl);
            ctx.drawImage(svgImg, el.x + 12, el.y + headerH + 10, plotW, plotH);
          } catch {
            // Skip failed SVG rasterization without aborting export
          } finally {
            URL.revokeObjectURL(svgUrl);
          }
        }
        ctx.restore();
        break;
      }

      case 'widget': {
        const wEl = el as WidgetElement;
        const token = resolveColor(wEl.color, 'blue');
        const kindBadge =
          wEl.widgetKind === 'plot' ? '参数曲线' : wEl.widgetKind === 'table' ? '数据表' : '步进推演';

        ctx.save();
        ctx.beginPath();
        ctx.roundRect(wEl.x, wEl.y, wEl.w, wEl.h, 20);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
        ctx.strokeStyle = 'rgba(33, 34, 38, 0.08)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.clip();

        // Header bar
        ctx.fillStyle = '#F8F9FC';
        ctx.fillRect(wEl.x, wEl.y, wEl.w, 40);
        ctx.strokeStyle = 'rgba(33, 34, 38, 0.055)';
        ctx.beginPath();
        ctx.moveTo(wEl.x, wEl.y + 40);
        ctx.lineTo(wEl.x + wEl.w, wEl.y + 40);
        ctx.stroke();

        ctx.fillStyle = token.name === 'slate' || token.name === 'ink' ? '#3279F9' : token.hex;
        ctx.beginPath();
        ctx.arc(wEl.x + 19, wEl.y + 20, 3, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#242933';
        ctx.font = `600 13.5px ${fontSans}`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(wEl.title, wEl.x + 29, wEl.y + 20, wEl.w - 110);

        ctx.font = `600 10.5px ${fontSans}`;
        const badgeW = Math.max(48, ctx.measureText(kindBadge).width + 14);
        ctx.beginPath();
        ctx.roundRect(wEl.x + wEl.w - badgeW - 14, wEl.y + 10, badgeW, 20, 999);
        ctx.fillStyle = '#F3F7FF';
        ctx.fill();
        ctx.fillStyle = '#1A5FD1';
        ctx.textAlign = 'center';
        ctx.fillText(kindBadge, wEl.x + wEl.w - badgeW / 2 - 14, wEl.y + 20);

        const bodyX = wEl.x + 14;
        const bodyY = wEl.y + 50;
        const bodyW = Math.max(80, wEl.w - 28);
        const bodyH = Math.max(60, wEl.h - 62);

        if (wEl.spec.kind === 'plot') {
          const { params, series, yMin, yMax } = sampleWidgetPlot(wEl.spec, wEl.state);
          const paramH = wEl.spec.params.length > 0 ? 34 : 0;
          const plotH = Math.max(60, bodyH - paramH - 8);
          ctx.beginPath();
          ctx.roundRect(bodyX, bodyY, bodyW, plotH, 10);
          ctx.fillStyle = '#F8F9FC';
          ctx.fill();
          ctx.strokeStyle = 'rgba(33, 34, 38, 0.06)';
          ctx.stroke();

          const [xMin, xMax] = wEl.spec.xRange;
          const xSpan = Math.abs(xMax - xMin) < 1e-9 ? 1 : xMax - xMin;
          const toX = (x: number) => bodyX + 12 + ((x - xMin) / xSpan) * (bodyW - 24);
          const toY = (y: number) => bodyY + plotH - 12 - ((y - yMin) / (yMax - yMin)) * (plotH - 24);

          ctx.save();
          ctx.beginPath();
          ctx.roundRect(bodyX, bodyY, bodyW, plotH, 10);
          ctx.clip();
          for (const s of series) {
            ctx.strokeStyle = s.color;
            ctx.lineWidth = 2;
            ctx.setLineDash(s.dashed ? [6, 4] : []);
            ctx.beginPath();
            let started = false;
            for (const pt of s.pts) {
              if (!pt) {
                started = false;
                continue;
              }
              const cx = toX(pt.x);
              const cy = toY(pt.y);
              if (!started) {
                ctx.moveTo(cx, cy);
                started = true;
              } else {
                ctx.lineTo(cx, cy);
              }
            }
            ctx.stroke();
          }
          ctx.setLineDash([]);
          ctx.restore();

          if (paramH > 0) {
            const pText = wEl.spec.params
              .map((p) => `${p.label || p.name}: ${params[p.name]}`)
              .join('  ·  ');
            ctx.fillStyle = '#45474D';
            ctx.font = `500 11.5px ${fontMono}`;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(pText, bodyX + 4, bodyY + plotH + 18, bodyW - 8);
          }
        } else if (wEl.spec.kind === 'table') {
          const rows = getWidgetTableRows(wEl.spec, wEl.state);
          const cols = wEl.spec.columns;
          const colW = bodyW / Math.max(1, cols.length);
          ctx.fillStyle = '#F8F9FC';
          ctx.fillRect(bodyX, bodyY, bodyW, 28);
          ctx.font = `600 11.5px ${fontSans}`;
          ctx.fillStyle = '#242933';
          ctx.textBaseline = 'middle';
          cols.forEach((c, idx) => {
            ctx.textAlign = c.align === 'right' || c.numeric ? 'right' : 'left';
            const tx = c.align === 'right' || c.numeric ? bodyX + (idx + 1) * colW - 8 : bodyX + idx * colW + 8;
            ctx.fillText(c.label, tx, bodyY + 14, colW - 14);
          });
          const maxRows = Math.max(1, Math.floor((bodyH - 30) / 26));
          rows.slice(0, maxRows).forEach((row, rIdx) => {
            const ry = bodyY + 28 + rIdx * 26;
            ctx.strokeStyle = 'rgba(33, 34, 38, 0.05)';
            ctx.beginPath();
            ctx.moveTo(bodyX, ry);
            ctx.lineTo(bodyX + bodyW, ry);
            ctx.stroke();
            ctx.font = `400 11.5px ${fontSans}`;
            ctx.fillStyle = '#242933';
            cols.forEach((c, cIdx) => {
              ctx.textAlign = c.align === 'right' || c.numeric ? 'right' : 'left';
              const tx =
                c.align === 'right' || c.numeric ? bodyX + (cIdx + 1) * colW - 8 : bodyX + cIdx * colW + 8;
              ctx.fillText(String(row[c.key] ?? ''), tx, ry + 13, colW - 14);
            });
          });
        } else if (wEl.spec.kind === 'stepper') {
          const activeIdx = Math.max(0, Math.min(wEl.spec.steps.length - 1, wEl.state.stepIndex ?? 0));
          const stage = wEl.spec.steps[activeIdx];
          if (stage) {
            ctx.fillStyle = '#3279F9';
            ctx.font = `600 11.5px ${fontMono}`;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            const stepTag = `Step ${stage.label || activeIdx + 1} / ${wEl.spec.steps.length}`;
            ctx.fillText(stepTag, bodyX, bodyY);

            ctx.fillStyle = '#0F1115';
            ctx.font = `600 14.5px ${fontDisplay}`;
            ctx.fillText(stage.title, bodyX, bodyY + 20, bodyW);

            ctx.fillStyle = '#242933';
            ctx.font = `400 13px ${fontSans}`;
            const nextY = drawWrappedText(ctx, stage.body, bodyX, bodyY + 46, bodyW, 20, Math.max(2, Math.floor((bodyH - 76) / 20)));
            if (stage.formula) {
              ctx.fillStyle = '#121317';
              ctx.font = `italic 600 14px ${fontMath}`;
              ctx.fillText(formatFormulaForCanvas(stage.formula), bodyX, Math.min(bodyY + bodyH - 22, nextY + 8), bodyW);
            }
          }
        }

        ctx.restore();
        break;
      }

      case 'image': {
        const src =
          el.dataUrl ||
          (el.blobHash ? `${normalizedApiBase}/api/blobs/${state.id}/${el.blobHash}` : '');

        ctx.save();
        ctx.beginPath();
        ctx.roundRect(el.x, el.y, el.w, el.h, 14);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.085)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.clip();

        const isSvgThumb = Boolean(el.sourceUrl && /\.svg(?:\.png)?(?:\?|$)/i.test(el.sourceUrl));
        const isCutoutFormat = isSvgThumb || Boolean(el.blobHash && /\.(?:png|webp)$/i.test(el.blobHash));
        const captionBarH = el.caption ? 30 : 0;
        const imgBoxH = Math.max(48, el.h - captionBarH);
        const boxRatio = el.w / imgBoxH;

        let loadedImg: HTMLImageElement | null = null;
        if (src) {
          try {
            loadedImg = await loadImage(src);
          } catch {
            loadedImg = null;
          }
        }

        const iw = loadedImg?.naturalWidth || el.naturalW || 0;
        const ih = loadedImg?.naturalHeight || el.naturalH || 0;
        const natRatio = iw > 0 && ih > 0 ? iw / ih : null;
        const ratioDiff = natRatio ? Math.max(natRatio / boxRatio, boxRatio / natRatio) : 1;
        const useStudioContain =
          Boolean(src) && (isSvgThumb || (isCutoutFormat && ratioDiff > 1.15) || ratioDiff > 1.42);

        if (loadedImg) {
          const drawIw = Math.max(1, iw || el.w);
          const drawIh = Math.max(1, ih || el.h);
          if (useStudioContain) {
            ctx.fillStyle = '#F8F9FC';
            ctx.fillRect(el.x, el.y, el.w, imgBoxH);
            const availW = Math.max(1, el.w - 20);
            const availH = Math.max(1, imgBoxH - 16);
            const scaleContain = Math.min(availW / drawIw, availH / drawIh);
            const drawW = drawIw * scaleContain;
            const drawH = drawIh * scaleContain;
            const dx = el.x + 10 + (availW - drawW) / 2;
            const dy = el.y + 8 + (availH - drawH) / 2;
            ctx.drawImage(loadedImg, dx, dy, drawW, drawH);
          } else {
            const scaleCover = Math.max(el.w / drawIw, el.h / drawIh);
            const drawW = drawIw * scaleCover;
            const drawH = drawIh * scaleCover;
            const dx = el.x + (el.w - drawW) / 2;
            const dy = el.y + (el.h - drawH) * (natRatio && natRatio < 0.9 ? 0.2 : 0.5);
            ctx.drawImage(loadedImg, dx, dy, drawW, drawH);
          }
        } else {
          ctx.fillStyle = '#F8F9FC';
          ctx.fillRect(el.x, el.y, el.w, el.h);
          ctx.fillStyle = el.loadStatus === 'error' ? '#D93025' : '#717580';
          ctx.font = `500 12.5px ${fontSans}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(
            el.loadStatus === 'error' ? el.loadError || '图片加载失败' : el.caption || '图片',
            el.x + el.w / 2,
            el.y + el.h / 2,
            el.w - 24
          );
        }

        const revealMask = el.masks?.find((m) => m.mode === 'reveal');
        if (revealMask) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(el.x, el.y, el.w, el.h);
          ctx.roundRect(
            el.x + revealMask.x,
            el.y + revealMask.y,
            revealMask.w,
            revealMask.h,
            revealMask.r ?? 12
          );
          ctx.clip('evenodd');
          ctx.fillStyle = 'rgba(15, 23, 42, 0.44)';
          ctx.fillRect(el.x, el.y, el.w, el.h);
          ctx.restore();

          ctx.beginPath();
          ctx.roundRect(
            el.x + revealMask.x,
            el.y + revealMask.y,
            revealMask.w,
            revealMask.h,
            revealMask.r ?? 12
          );
          ctx.strokeStyle = '#0071E3';
          ctx.lineWidth = 2;
          ctx.stroke();
        }

        const dimMasks = el.masks?.filter((m) => m.mode === 'dim') ?? [];
        for (const dm of dimMasks) {
          ctx.beginPath();
          ctx.roundRect(el.x + dm.x, el.y + dm.y, dm.w, dm.h, dm.r ?? 10);
          ctx.fillStyle = 'rgba(15, 23, 42, 0.5)';
          ctx.fill();
        }

        if (el.caption) {
          if (useStudioContain) {
            const barY = el.y + el.h - 30;
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(el.x, barY, el.w, 30);
            ctx.strokeStyle = 'rgba(33, 34, 38, 0.06)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(el.x, barY);
            ctx.lineTo(el.x + el.w, barY);
            ctx.stroke();

            ctx.fillStyle = '#121317';
            ctx.font = `500 12px ${fontSans}`;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(el.caption, el.x + 10, barY + 15, el.w - 20);
          } else {
            ctx.font = `500 12px ${fontSans}`;
            const capW = Math.min(el.w - 20, ctx.measureText(el.caption).width + 20);
            ctx.beginPath();
            ctx.roundRect(el.x + 10, el.y + el.h - 34, capW, 24, 8);
            ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
            ctx.fill();
            ctx.strokeStyle = 'rgba(0, 0, 0, 0.08)';
            ctx.stroke();

            ctx.fillStyle = '#121317';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(el.caption, el.x + 20, el.y + el.h - 22, capW - 20);
          }
        }
        ctx.restore();
        break;
      }

      case 'text': {
        const token = resolveColor(el.color, 'ink');
        const isPlain = el.variant === 'plain';
        const isPill = el.variant === 'pill';
        const isMargin = el.variant === 'margin';
        const bounds = getElementBounds(el);

        if (isMargin) {
          ctx.beginPath();
          ctx.roundRect(el.x, el.y, bounds.w, bounds.h, [0, 12, 12, 0]);
          ctx.fillStyle = token.name === 'ink' || token.name === 'slate' ? '#F6F8FB' : token.softBg;
          ctx.fill();
          ctx.fillStyle = token.name === 'ink' ? '#3279F9' : token.hex;
          ctx.fillRect(el.x, el.y, 3, bounds.h);
        } else if (isPill) {
          ctx.beginPath();
          ctx.roundRect(el.x, el.y, bounds.w, Math.max(30, bounds.h), 999);
          ctx.fillStyle = token.name === 'ink' ? '#121317' : token.softBg;
          ctx.fill();
          if (token.name !== 'ink') {
            ctx.strokeStyle = token.border;
            ctx.lineWidth = 1;
            ctx.stroke();
          }
        } else if (!isPlain) {
          ctx.beginPath();
          ctx.roundRect(el.x, el.y, bounds.w, bounds.h, 14);
          ctx.fillStyle = '#FFFFFF';
          ctx.fill();
          ctx.strokeStyle = 'rgba(33, 34, 38, 0.08)';
          ctx.lineWidth = 1;
          ctx.stroke();
        }

        const fontSize = el.size === 'l' ? 34 : el.size === 's' ? 15 : isMargin ? 14 : isPill ? 13 : 15.5;
        const fontWeight = el.size === 'l' ? 700 : isPill ? 500 : 400;
        ctx.font = `${fontWeight} ${fontSize}px ${el.size === 'l' ? fontDisplay : fontSans}`;
        ctx.fillStyle = isMargin
          ? token.name === 'ink' || token.name === 'slate'
            ? '#373C46'
            : token.text
          : isPlain
          ? token.name === 'slate'
            ? '#525763'
            : token.name === 'ink'
            ? '#0F1115'
            : token.text
          : isPill
          ? token.name === 'ink'
            ? '#FFFFFF'
            : token.text
          : '#0F1115';
        ctx.textBaseline = 'top';
        const padX = isPlain ? 4 : isPill ? 14 : 15;
        const padY = isPlain ? 2 : isPill ? 7 : 11;
        drawWrappedText(ctx, stripMarkdownDecorators(el.text), el.x + padX, el.y + padY, bounds.w - padX * 2, fontSize * 1.45);
        break;
      }

      case 'path': {
        ctx.strokeStyle = resolveColor(el.color, 'ink').hex;
        ctx.lineWidth = el.strokeWidth || 2;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.translate(el.x, el.y);
        strokeSmoothPath(ctx, el.points);
        break;
      }

      case 'connector': {
        const fromEl = state.elements[el.fromId];
        const toEl = state.elements[el.toId];
        if (!fromEl || !toEl) break;
        const fb = getElementBounds(fromEl);
        const tb = getElementBounds(toEl);
        const fx = fb.x + fb.w / 2;
        const fy = fb.y + fb.h / 2;
        const tx = tb.x + tb.w / 2;
        const ty = tb.y + tb.h / 2;
        const token = resolveColor(el.color, 'slate');

        ctx.strokeStyle = token.hex;
        ctx.fillStyle = token.hex;
        ctx.lineWidth = 1.8;
        if (el.lineStyle === 'dash') {
          ctx.setLineDash([6, 5]);
        }
        ctx.beginPath();
        ctx.moveTo(fx, fy);
        ctx.lineTo(tx, ty);
        ctx.stroke();
        ctx.setLineDash([]);
        drawArrowHead(ctx, fx, fy, tx, ty, 8);
        if (el.bidirectional) {
          drawArrowHead(ctx, tx, ty, fx, fy, 8);
        }
        if (el.label) {
          const mx = (fx + tx) / 2;
          const my = (fy + ty) / 2;
          ctx.font = `500 12px ${fontSans}`;
          const lw = ctx.measureText(el.label).width + 14;
          ctx.beginPath();
          ctx.roundRect(mx - lw / 2, my - 11, lw, 22, 999);
          ctx.fillStyle = '#FFFFFF';
          ctx.fill();
          ctx.strokeStyle = 'rgba(33, 34, 38, 0.10)';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.fillStyle = '#45474D';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(el.label, mx, my);
        }
        break;
      }

      case 'annotation': {
        const token = resolveColor(el.color, 'red');
        ctx.strokeStyle = token.hex;
        ctx.lineWidth = 2.5;
        if (el.kind === 'circle') {
          ctx.beginPath();
          ctx.ellipse(el.x + el.w / 2, el.y + el.h / 2, el.w / 2, el.h / 2, 0, 0, Math.PI * 2);
          ctx.stroke();
        } else if (el.kind === 'underline') {
          ctx.beginPath();
          ctx.moveTo(el.x, el.y + el.h);
          ctx.lineTo(el.x + el.w, el.y + el.h);
          ctx.stroke();
        } else if (el.kind === 'highlight') {
          ctx.fillStyle = token.softBg;
          ctx.beginPath();
          ctx.roundRect(el.x, el.y, el.w, el.h, 8);
          ctx.fill();
        }
        break;
      }
    }

    ctx.restore();
  }
}

export async function exportBoardToPng(state: BoardState, apiBase = ''): Promise<boolean> {
  if (typeof document === 'undefined') return false;

  const { elements, minX, minY, contentW, contentH, pad: PAD } = computeBoardExportBounds(state);

  const maxDim = 8192;
  const scale = Math.min(2, maxDim / Math.max(contentW, contentH));

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(contentW * scale));
  canvas.height = Math.max(1, Math.round(contentH * scale));

  const ctx = canvas.getContext('2d');
  if (!ctx) return false;

  // White studio background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.save();
  ctx.scale(scale, scale);
  ctx.translate(PAD - minX, PAD - minY);
  await renderBoardElementsToCanvas(ctx, state, elements, apiBase);
  ctx.restore();

  return await new Promise<boolean>((resolve) => {
    try {
      canvas.toBlob((blob) => {
        if (!blob) {
          resolve(false);
          return;
        }
        const ok = triggerBlobDownload(blob, `${sanitizeFilename(state.title)}.png`);
        resolve(ok);
      }, 'image/png');
    } catch {
      resolve(false);
    }
  });
}

/**
 * Renders a faithful Canvas2D ROI screenshot (cards, steps, SVG figures, formulas, frames, connectors, images)
 * for multimodal perception (`board_peek` & post-turn visual self-check).
 */
export async function captureBoardRoiHighFidelity(
  state: BoardState,
  rect: Rect,
  apiBase = '',
  maxDim = 768
): Promise<string> {
  if (typeof document === 'undefined') return '';
  const safeW = Math.max(64, rect.w);
  const safeH = Math.max(64, rect.h);
  const scale = Math.min(1, maxDim / Math.max(safeW, safeH));
  const outW = Math.max(64, Math.round(safeW * scale));
  const outH = Math.max(64, Math.round(safeH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, outW, outH);

  ctx.save();
  ctx.scale(scale, scale);
  ctx.translate(-rect.x, -rect.y);

  const elements = state.order
    .map((id) => state.elements[id])
    .filter((el): el is BoardElement => Boolean(el))
    .sort((a, b) => a.z - b.z);

  await renderBoardElementsToCanvas(ctx, state, elements, apiBase);
  ctx.restore();

  const webp = canvas.toDataURL('image/webp', 0.80);
  if (webp && webp.startsWith('data:image/webp')) {
    return webp;
  }
  return canvas.toDataURL('image/png');
}
