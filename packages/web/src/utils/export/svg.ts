import { resolveColor, type BoardState, type WidgetElement } from '@syncspace/protocol';
import { renderRasterLayerToCanvas } from '../raster-renderer';
import { sanitizeSvgMarkup } from '../svg-sanitize';
import {
  buildSmoothSvgPathD,
  computeBoardExportBounds,
  escapeXml,
  estimateTextPx,
  fetchAsDataUrl,
  formatFormulaForCanvas,
  getElementBounds,
  getWidgetTableRows,
  isSandboxedContext,
  loadImage,
  positionNestedSvg,
  renderSvgWrappedText,
  sampleWidgetPlot,
  sanitizeFilename,
  stripMarkdownDecorators,
  triggerBlobDownload,
} from './shared';

export async function exportBoardToSvg(state: BoardState, apiBase = ''): Promise<string> {
  const { elements, minX, minY, contentW, contentH, pad } = computeBoardExportBounds(state);
  const normalizedApiBase = apiBase.replace(/\/+$/, '');
  const fontSans = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif';
  const fontDisplay = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "PingFang SC", sans-serif';
  const fontMono = '"SF Mono", ui-monospace, Menlo, monospace';
  const fontMath = '"STIX Two Math", Georgia, "Times New Roman", serif';

  const defs: string[] = [
    `<marker id="syncspace-arrow" markerWidth="10" markerHeight="10" refX="7.5" refY="3.5" orient="auto" markerUnits="strokeWidth"><path d="M 0 0.5 L 8 3.5 L 0 6.5 z" fill="context-stroke"/></marker>`,
  ];
  const body: string[] = [];

  for (const el of elements) {
    const opacity = el.opacity ?? 1;
    const groupAttrs = opacity < 1 ? ` opacity="${opacity}"` : '';

    switch (el.type) {
      case 'raster': {
        if (typeof document !== 'undefined') {
          const tmp = document.createElement('canvas');
          renderRasterLayerToCanvas(tmp, el);
          const dataUrl = tmp.toDataURL('image/png');
          body.push(
            `<g${groupAttrs}><image href="${escapeXml(dataUrl)}" x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" preserveAspectRatio="none"/></g>`
          );
        }
        break;
      }

      case 'frame': {
        const isDoc = el.kind === 'doc';
        const isReply = el.kind === 'reply';
        const isSheet = isDoc || isReply;
        const r = isReply ? 20 : 24;
        const clipId = `clip_frame_${escapeXml(el.id)}`;
        defs.push(`<clipPath id="${clipId}"><rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx="${r}"/></clipPath>`);
        const fill = isSheet ? '#FFFFFF' : 'rgba(248, 249, 252, 0.84)';
        const stroke = isDoc ? 'rgba(33, 34, 38, 0.08)' : 'rgba(33, 34, 38, 0.065)';
        const parts: string[] = [
          `<rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx="${r}" fill="${fill}" stroke="${stroke}" stroke-width="1"/>`,
        ];

        if (isSheet) {
          const inner: string[] = [];
          const hasTitle = Boolean(el.title?.trim());
          let bodyTopOffset = 20;
          if (isDoc) {
            inner.push(`<rect x="${el.x}" y="${el.y}" width="${el.w}" height="46" fill="#F8F9FC"/>`);
            inner.push(`<line x1="${el.x}" y1="${el.y + 46}" x2="${el.x + el.w}" y2="${el.y + 46}" stroke="rgba(33, 34, 38, 0.055)" stroke-width="1"/>`);
            inner.push(
              `<text x="${el.x + 20}" y="${el.y + 23}" font-family="${escapeXml(fontDisplay)}" font-size="15" font-weight="600" fill="#0F1115" dominant-baseline="central">${escapeXml(el.title || '文档')}</text>`
            );
            bodyTopOffset = 62;
          } else if (hasTitle) {
            inner.push(
              `<text x="${el.x + 24}" y="${el.y + 18}" font-family="${escapeXml(fontDisplay)}" font-size="16" font-weight="600" fill="#0F1115" dominant-baseline="hanging">${escapeXml(el.title)}</text>`
            );
            bodyTopOffset = 48;
          }
          if (el.markdown) {
            const padX = isReply ? 24 : 20;
            const fs = isReply ? 14 : 13.5;
            const maxLines = Math.max(1, Math.floor((el.h - bodyTopOffset - 14) / 22));
            inner.push(
              renderSvgWrappedText(
                stripMarkdownDecorators(el.markdown),
                el.x + padX,
                el.y + bodyTopOffset,
                el.w - padX * 2,
                fs,
                22,
                '#242933',
                { fontFamily: fontSans, maxLines }
              )
            );
          }
          parts.push(`<g clip-path="url(#${clipId})">${inner.join('')}</g>`);
        } else if (el.title) {
          parts.push(
            `<text x="${el.x + 16}" y="${el.y + 13}" font-family="${escapeXml(fontSans)}" font-size="11.5" font-weight="600" fill="#45474D" dominant-baseline="hanging">${escapeXml(el.title)}</text>`
          );
        }
        body.push(`<g${groupAttrs}>${parts.join('')}</g>`);
        break;
      }

      case 'box':
      case 'ellipse': {
        const token = resolveColor(el.color, 'ink');
        const isSolid = el.fillStyle === 'solid';
        const isNone = el.fillStyle === 'none';
        const radius = el.type === 'ellipse' ? Math.min(el.w, el.h) / 2 : el.radius ?? 16;
        const fill = isNone ? 'none' : isSolid ? token.hex : token.softBg;
        const stroke = isSolid
          ? 'rgba(255, 255, 255, 0.08)'
          : isNone
          ? 'rgba(33, 34, 38, 0.16)'
          : token.border;
        const textColor = isSolid ? '#FFFFFF' : '#121317';
        body.push(
          `<g${groupAttrs}>` +
            `<rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx="${radius}" fill="${fill}" stroke="${stroke}" stroke-width="${el.strokeWidth || 1}"/>` +
            `<text x="${el.x + el.w / 2}" y="${el.y + el.h / 2}" font-family="${escapeXml(fontSans)}" font-size="15" font-weight="500" fill="${textColor}" text-anchor="middle" dominant-baseline="central">${escapeXml(el.label)}</text>` +
            `</g>`
        );
        break;
      }

      case 'card': {
        const token = resolveColor(el.color, 'slate');
        const clipId = `clip_card_${escapeXml(el.id)}`;
        defs.push(`<clipPath id="${clipId}"><rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx="20"/></clipPath>`);
        const inner: string[] = [
          `<rect x="${el.x}" y="${el.y}" width="${el.w}" height="42" fill="#F8F9FC"/>`,
          `<line x1="${el.x}" y1="${el.y + 42}" x2="${el.x + el.w}" y2="${el.y + 42}" stroke="rgba(33, 34, 38, 0.055)" stroke-width="1"/>`,
          `<text x="${el.x + 18}" y="${el.y + 21}" font-family="${escapeXml(fontDisplay)}" font-size="15" font-weight="600" fill="#0F1115" dominant-baseline="central">${escapeXml(el.title)}</text>`,
        ];
        if (token.name !== 'ink' && token.name !== 'slate') {
          inner.push(`<circle cx="${el.x + el.w - 20}" cy="${el.y + 21}" r="3.2" fill="${token.hex}"/>`);
        }
        if (el.body) {
          const maxLines = Math.max(1, Math.floor((el.h - 62) / 21));
          inner.push(
            renderSvgWrappedText(
              stripMarkdownDecorators(el.body),
              el.x + 18,
              el.y + 54,
              el.w - 36,
              13.5,
              21,
              '#373C46',
              { fontFamily: fontSans, maxLines }
            )
          );
        }
        body.push(
          `<g${groupAttrs}>` +
            `<rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx="20" fill="#FFFFFF" stroke="rgba(33, 34, 38, 0.075)" stroke-width="1"/>` +
            `<g clip-path="url(#${clipId})">${inner.join('')}</g>` +
            `</g>`
        );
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
        const labelText = el.indexLabel || '01';
        const badgeW = Math.max(30, Math.round(estimateTextPx(labelText, 12) + 18));
        const clipId = `clip_step_${escapeXml(el.id)}`;
        defs.push(`<clipPath id="${clipId}"><rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx="14"/></clipPath>`);
        const inner: string[] = [
          `<rect x="${el.x}" y="${el.y}" width="3" height="${el.h}" fill="${stripeColor}"/>`,
          `<rect x="${el.x + 18}" y="${el.y + 14}" width="${badgeW}" height="22" rx="11" fill="${badgeBg}"/>`,
          `<text x="${el.x + 18 + badgeW / 2}" y="${el.y + 25}" font-family="${escapeXml(fontMono)}" font-size="12" font-weight="600" fill="${badgeColor}" text-anchor="middle" dominant-baseline="central">${escapeXml(labelText)}</text>`,
          `<text x="${el.x + 26 + badgeW}" y="${el.y + 25}" font-family="${escapeXml(fontDisplay)}" font-size="16" font-weight="600" fill="#0F1115" dominant-baseline="central">${escapeXml(el.title)}</text>`,
        ];
        if (el.body) {
          const maxLines = Math.max(1, Math.floor((el.h - 56) / 21));
          inner.push(
            renderSvgWrappedText(
              stripMarkdownDecorators(el.body),
              el.x + 18,
              el.y + 46,
              el.w - 36,
              14,
              21,
              '#373C46',
              { fontFamily: fontSans, maxLines }
            )
          );
        }
        body.push(
          `<g${groupAttrs}>` +
            `<rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx="14" fill="#F8FAFC" stroke="rgba(18, 19, 23, 0.07)" stroke-width="1"/>` +
            `<g clip-path="url(#${clipId})">${inner.join('')}</g>` +
            `</g>`
        );
        break;
      }

      case 'formula': {
        const readable = formatFormulaForCanvas(el.tex);
        const hasCaption = Boolean(el.caption?.trim());
        const eqY = hasCaption ? el.y + el.h * 0.38 : el.y + el.h / 2;
        const parts: string[] = [
          `<rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx="18" fill="#F8F9FC" stroke="rgba(33, 34, 38, 0.065)" stroke-width="1"/>`,
          `<text x="${el.x + el.w / 2}" y="${eqY}" font-family="${escapeXml(fontMath)}" font-size="18" font-weight="600" font-style="italic" fill="#121317" text-anchor="middle" dominant-baseline="central">${escapeXml(readable)}</text>`,
        ];
        if (el.caption?.trim()) {
          parts.push(
            `<text x="${el.x + el.w / 2}" y="${el.y + el.h * 0.74}" font-family="${escapeXml(fontSans)}" font-size="13" fill="#4B505C" text-anchor="middle" dominant-baseline="central">${escapeXml(el.caption.trim())}</text>`
          );
        }
        body.push(`<g${groupAttrs}>${parts.join('')}</g>`);
        break;
      }

      case 'svg': {
        const token = resolveColor(el.color, 'slate');
        const clipId = `clip_svg_${escapeXml(el.id)}`;
        defs.push(`<clipPath id="${clipId}"><rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx="22"/></clipPath>`);
        const inner: string[] = [];
        let headerH = 0;
        if (el.title) {
          headerH = 40;
          const dotColor = token.name === 'slate' || token.name === 'ink' ? '#3279F9' : token.hex;
          inner.push(`<rect x="${el.x}" y="${el.y}" width="${el.w}" height="${headerH}" fill="#F8F9FC"/>`);
          inner.push(`<line x1="${el.x}" y1="${el.y + headerH}" x2="${el.x + el.w}" y2="${el.y + headerH}" stroke="rgba(33, 34, 38, 0.055)" stroke-width="1"/>`);
          inner.push(`<circle cx="${el.x + 19}" cy="${el.y + 20}" r="3" fill="${dotColor}"/>`);
          inner.push(
            `<text x="${el.x + 29}" y="${el.y + 20}" font-family="${escapeXml(fontSans)}" font-size="13.5" font-weight="600" fill="#242933" dominant-baseline="central">${escapeXml(el.title)}</text>`
          );
        }
        const plotW = Math.max(88, el.w - 24);
        const plotH = Math.max(64, el.h - headerH - 20);
        const sanitized = sanitizeSvgMarkup(el.markup, plotW, plotH);
        if (sanitized) {
          inner.push(positionNestedSvg(sanitized, el.x + 12, el.y + headerH + 10, plotW, plotH));
        }
        body.push(
          `<g${groupAttrs}>` +
            `<rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx="22" fill="#FFFFFF" stroke="rgba(33, 34, 38, 0.075)" stroke-width="1"/>` +
            `<g clip-path="url(#${clipId})">${inner.join('')}</g>` +
            `</g>`
        );
        break;
      }

      case 'widget': {
        const wEl = el as WidgetElement;
        const token = resolveColor(wEl.color, 'blue');
        const dotColor = token.name === 'slate' || token.name === 'ink' ? '#3279F9' : token.hex;
        const kindBadge =
          wEl.widgetKind === 'plot' ? '参数曲线' : wEl.widgetKind === 'table' ? '数据表' : '步进推演';
        const clipId = `clip_widget_${escapeXml(wEl.id)}`;
        defs.push(`<clipPath id="${clipId}"><rect x="${wEl.x}" y="${wEl.y}" width="${wEl.w}" height="${wEl.h}" rx="20"/></clipPath>`);

        const inner: string[] = [
          `<rect x="${wEl.x}" y="${wEl.y}" width="${wEl.w}" height="40" fill="#F8F9FC"/>`,
          `<line x1="${wEl.x}" y1="${wEl.y + 40}" x2="${wEl.x + wEl.w}" y2="${wEl.y + 40}" stroke="rgba(33, 34, 38, 0.055)" stroke-width="1"/>`,
          `<circle cx="${wEl.x + 19}" cy="${wEl.y + 20}" r="3" fill="${dotColor}"/>`,
          `<text x="${wEl.x + 29}" y="${wEl.y + 20}" font-family="${escapeXml(fontSans)}" font-size="13.5" font-weight="600" fill="#242933" dominant-baseline="central">${escapeXml(wEl.title)}</text>`,
          `<rect x="${wEl.x + wEl.w - 72}" y="${wEl.y + 10}" width="58" height="20" rx="10" fill="#F3F7FF"/>`,
          `<text x="${wEl.x + wEl.w - 43}" y="${wEl.y + 20}" font-family="${escapeXml(fontSans)}" font-size="10.5" font-weight="600" fill="#1A5FD1" text-anchor="middle" dominant-baseline="central">${escapeXml(kindBadge)}</text>`,
        ];

        const bx = wEl.x + 14;
        const by = wEl.y + 50;
        const bw = Math.max(80, wEl.w - 28);
        const bh = Math.max(60, wEl.h - 62);

        if (wEl.spec.kind === 'plot') {
          const { params, series, yMin, yMax } = sampleWidgetPlot(wEl.spec, wEl.state);
          const paramH = wEl.spec.params.length > 0 ? 32 : 0;
          const ph = Math.max(60, bh - paramH - 8);
          inner.push(`<rect x="${bx}" y="${by}" width="${bw}" height="${ph}" rx="10" fill="#F8F9FC" stroke="rgba(33, 34, 38, 0.06)"/>`);
          const [xMin, xMax] = wEl.spec.xRange;
          const xSpan = Math.abs(xMax - xMin) < 1e-9 ? 1 : xMax - xMin;
          const toX = (x: number) => bx + 12 + ((x - xMin) / xSpan) * (bw - 24);
          const toY = (y: number) => by + ph - 12 - ((y - yMin) / (yMax - yMin)) * (ph - 24);

          for (const s of series) {
            let cur: string[] = [];
            const flushSeg = () => {
              if (cur.length >= 2) {
                inner.push(
                  `<polyline points="${cur.join(' ')}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"${s.dashed ? ' stroke-dasharray="6 4"' : ''}/>`
                );
              }
              cur = [];
            };
            for (const pt of s.pts) {
              if (!pt) {
                flushSeg();
                continue;
              }
              const sy = toY(pt.y);
              if (sy < by - 200 || sy > by + ph + 200) {
                flushSeg();
                continue;
              }
              cur.push(`${toX(pt.x).toFixed(1)},${sy.toFixed(1)}`);
            }
            flushSeg();
          }
          if (paramH > 0) {
            const pText = wEl.spec.params.map((p) => `${p.label || p.name}=${params[p.name]}`).join(' · ');
            inner.push(
              `<text x="${bx + 4}" y="${by + ph + 18}" font-family="${escapeXml(fontMono)}" font-size="11.5" fill="#45474D" dominant-baseline="central">${escapeXml(pText)}</text>`
            );
          }
        } else if (wEl.spec.kind === 'table') {
          const rows = getWidgetTableRows(wEl.spec, wEl.state);
          const cols = wEl.spec.columns;
          const colW = bw / Math.max(1, cols.length);
          inner.push(`<rect x="${bx}" y="${by}" width="${bw}" height="28" fill="#F8F9FC"/>`);
          cols.forEach((c, idx) => {
            const isRight = c.align === 'right' || c.numeric;
            const tx = isRight ? bx + (idx + 1) * colW - 8 : bx + idx * colW + 8;
            inner.push(
              `<text x="${tx}" y="${by + 14}" font-family="${escapeXml(fontSans)}" font-size="11.5" font-weight="600" fill="#242933" text-anchor="${isRight ? 'end' : 'start'}" dominant-baseline="central">${escapeXml(c.label)}</text>`
            );
          });
          const maxRows = Math.max(1, Math.floor((bh - 30) / 26));
          rows.slice(0, maxRows).forEach((row, rIdx) => {
            const ry = by + 28 + rIdx * 26;
            inner.push(`<line x1="${bx}" y1="${ry}" x2="${bx + bw}" y2="${ry}" stroke="rgba(33, 34, 38, 0.05)" stroke-width="1"/>`);
            cols.forEach((c, cIdx) => {
              const isRight = c.align === 'right' || c.numeric;
              const tx = isRight ? bx + (cIdx + 1) * colW - 8 : bx + cIdx * colW + 8;
              inner.push(
                `<text x="${tx}" y="${ry + 13}" font-family="${escapeXml(fontSans)}" font-size="11.5" fill="#242933" text-anchor="${isRight ? 'end' : 'start'}" dominant-baseline="central">${escapeXml(String(row[c.key] ?? ''))}</text>`
              );
            });
          });
        } else if (wEl.spec.kind === 'stepper') {
          const activeIdx = Math.max(0, Math.min(wEl.spec.steps.length - 1, wEl.state.stepIndex ?? 0));
          const stage = wEl.spec.steps[activeIdx];
          if (stage) {
            const stepTag = `Step ${stage.label || activeIdx + 1} / ${wEl.spec.steps.length}`;
            inner.push(
              `<text x="${bx}" y="${by}" font-family="${escapeXml(fontMono)}" font-size="11.5" font-weight="600" fill="#3279F9" dominant-baseline="hanging">${escapeXml(stepTag)}</text>`
            );
            inner.push(
              `<text x="${bx}" y="${by + 20}" font-family="${escapeXml(fontDisplay)}" font-size="14.5" font-weight="600" fill="#0F1115" dominant-baseline="hanging">${escapeXml(stage.title)}</text>`
            );
            inner.push(
              renderSvgWrappedText(stage.body, bx, by + 46, bw, 13, 20, '#242933', {
                fontFamily: fontSans,
                maxLines: Math.max(2, Math.floor((bh - 70) / 20)),
              })
            );
          }
        }

        body.push(
          `<g${groupAttrs}>` +
            `<rect x="${wEl.x}" y="${wEl.y}" width="${wEl.w}" height="${wEl.h}" rx="20" fill="#FFFFFF" stroke="rgba(33, 34, 38, 0.08)" stroke-width="1"/>` +
            `<g clip-path="url(#${clipId})">${inner.join('')}</g>` +
            `</g>`
        );
        break;
      }

      case 'image': {
        const rawSrc =
          el.dataUrl ||
          (el.blobHash ? `${normalizedApiBase}/api/blobs/${state.id}/${el.blobHash}` : '');
        const inlinedSrc = rawSrc ? await fetchAsDataUrl(rawSrc) : null;
        const href = inlinedSrc || rawSrc;

        let iw = el.naturalW || 0;
        let ih = el.naturalH || 0;
        if ((!iw || !ih) && href && typeof Image !== 'undefined') {
          try {
            const img = await loadImage(href);
            iw = img.naturalWidth || iw;
            ih = img.naturalHeight || ih;
          } catch {
            // keep defaults
          }
        }

        const isSvgThumb = Boolean(el.sourceUrl && /\.svg(?:\.png)?(?:\?|$)/i.test(el.sourceUrl));
        const isCutoutFormat = isSvgThumb || Boolean(el.blobHash && /\.(?:png|webp)$/i.test(el.blobHash));
        const captionBarH = el.caption ? 30 : 0;
        const imgBoxH = Math.max(48, el.h - captionBarH);
        const boxRatio = el.w / imgBoxH;
        const natRatio = iw > 0 && ih > 0 ? iw / ih : null;
        const ratioDiff = natRatio ? Math.max(natRatio / boxRatio, boxRatio / natRatio) : 1;
        const useStudioContain =
          Boolean(href) && (isSvgThumb || (isCutoutFormat && ratioDiff > 1.15) || ratioDiff > 1.42);

        const clipId = `clip_img_${escapeXml(el.id)}`;
        defs.push(`<clipPath id="${clipId}"><rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx="14"/></clipPath>`);
        const inner: string[] = [];

        if (href) {
          if (useStudioContain) {
            inner.push(`<rect x="${el.x}" y="${el.y}" width="${el.w}" height="${imgBoxH}" fill="#F8F9FC"/>`);
            inner.push(
              `<image href="${escapeXml(href)}" x="${el.x + 10}" y="${el.y + 8}" width="${Math.max(1, el.w - 20)}" height="${Math.max(1, imgBoxH - 16)}" preserveAspectRatio="xMidYMid meet"/>`
            );
          } else {
            inner.push(
              `<image href="${escapeXml(href)}" x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" preserveAspectRatio="xMidYMid slice"/>`
            );
          }
        } else {
          inner.push(`<rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" fill="#F8F9FC"/>`);
          inner.push(
            `<text x="${el.x + el.w / 2}" y="${el.y + el.h / 2}" font-family="${escapeXml(fontSans)}" font-size="12.5" font-weight="500" fill="${el.loadStatus === 'error' ? '#D93025' : '#717580'}" text-anchor="middle" dominant-baseline="central">${escapeXml(el.loadStatus === 'error' ? el.loadError || '图片加载失败' : el.caption || '图片')}</text>`
          );
        }

        const revealMask = el.masks?.find((m) => m.mode === 'reveal');
        if (revealMask) {
          const maskId = `mask_reveal_${escapeXml(el.id)}`;
          defs.push(
            `<mask id="${maskId}"><rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" fill="white"/><rect x="${el.x + revealMask.x}" y="${el.y + revealMask.y}" width="${revealMask.w}" height="${revealMask.h}" rx="${revealMask.r ?? 12}" fill="black"/></mask>`
          );
          inner.push(`<rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" fill="rgba(15, 23, 42, 0.44)" mask="url(#${maskId})"/>`);
          inner.push(`<rect x="${el.x + revealMask.x}" y="${el.y + revealMask.y}" width="${revealMask.w}" height="${revealMask.h}" rx="${revealMask.r ?? 12}" fill="none" stroke="#0071E3" stroke-width="2"/>`);
        }
        for (const dm of el.masks?.filter((m) => m.mode === 'dim') ?? []) {
          inner.push(`<rect x="${el.x + dm.x}" y="${el.y + dm.y}" width="${dm.w}" height="${dm.h}" rx="${dm.r ?? 10}" fill="rgba(15, 23, 42, 0.5)"/>`);
        }

        if (el.caption) {
          if (useStudioContain) {
            const barY = el.y + el.h - 30;
            inner.push(`<rect x="${el.x}" y="${barY}" width="${el.w}" height="30" fill="#FFFFFF"/>`);
            inner.push(`<line x1="${el.x}" y1="${barY}" x2="${el.x + el.w}" y2="${barY}" stroke="rgba(33, 34, 38, 0.06)" stroke-width="1"/>`);
            inner.push(
              `<text x="${el.x + 10}" y="${barY + 15}" font-family="${escapeXml(fontSans)}" font-size="12" font-weight="500" fill="#121317" dominant-baseline="central">${escapeXml(el.caption)}</text>`
            );
          } else {
            const capW = Math.min(el.w - 20, Math.round(estimateTextPx(el.caption, 12) + 20));
            inner.push(`<rect x="${el.x + 10}" y="${el.y + el.h - 34}" width="${capW}" height="24" rx="8" fill="rgba(255, 255, 255, 0.92)" stroke="rgba(0, 0, 0, 0.08)" stroke-width="1"/>`);
            inner.push(
              `<text x="${el.x + 20}" y="${el.y + el.h - 22}" font-family="${escapeXml(fontSans)}" font-size="12" font-weight="500" fill="#121317" dominant-baseline="central">${escapeXml(el.caption)}</text>`
            );
          }
        }

        body.push(
          `<g${groupAttrs}>` +
            `<rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx="14" fill="#FFFFFF" stroke="rgba(0, 0, 0, 0.085)" stroke-width="1"/>` +
            `<g clip-path="url(#${clipId})">${inner.join('')}</g>` +
            `</g>`
        );
        break;
      }

      case 'text': {
        const token = resolveColor(el.color, 'ink');
        const isPlain = el.variant === 'plain';
        const isPill = el.variant === 'pill';
        const isMargin = el.variant === 'margin';
        const bounds = getElementBounds(el);
        const parts: string[] = [];

        if (isMargin) {
          const marginBg = token.name === 'ink' || token.name === 'slate' ? '#F6F8FB' : token.softBg;
          const stripeFill = token.name === 'ink' ? '#3279F9' : token.hex;
          parts.push(`<rect x="${el.x}" y="${el.y}" width="${bounds.w}" height="${bounds.h}" rx="10" fill="${marginBg}"/>`);
          parts.push(`<rect x="${el.x}" y="${el.y}" width="3" height="${bounds.h}" fill="${stripeFill}"/>`);
        } else if (isPill) {
          const pillFill = token.name === 'ink' ? '#121317' : token.softBg;
          const pillStroke = token.name === 'ink' ? 'none' : token.border;
          parts.push(`<rect x="${el.x}" y="${el.y}" width="${bounds.w}" height="${Math.max(30, bounds.h)}" rx="999" fill="${pillFill}" stroke="${pillStroke}" stroke-width="1"/>`);
        } else if (!isPlain) {
          parts.push(`<rect x="${el.x}" y="${el.y}" width="${bounds.w}" height="${bounds.h}" rx="14" fill="#FFFFFF" stroke="rgba(33, 34, 38, 0.08)" stroke-width="1"/>`);
        }

        const fontSize = el.size === 'l' ? 34 : el.size === 's' ? 15 : isMargin ? 14 : isPill ? 13 : 15.5;
        const fontWeight = el.size === 'l' ? 700 : isPill ? 500 : 400;
        const textFill = isMargin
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
        const padX = isPlain ? 4 : isPill ? 14 : 15;
        const padY = isPlain ? 2 : isPill ? 7 : 11;
        parts.push(
          renderSvgWrappedText(
            stripMarkdownDecorators(el.text),
            el.x + padX,
            el.y + padY,
            bounds.w - padX * 2,
            fontSize,
            fontSize * 1.45,
            textFill,
            { fontWeight, fontFamily: el.size === 'l' ? fontDisplay : fontSans }
          )
        );
        body.push(`<g${groupAttrs}>${parts.join('')}</g>`);
        break;
      }

      case 'path': {
        const stroke = resolveColor(el.color, 'ink').hex;
        const d = buildSmoothSvgPathD(el.points);
        if (d) {
          body.push(
            `<g${groupAttrs} transform="translate(${el.x}, ${el.y})"><path d="${d}" fill="none" stroke="${stroke}" stroke-width="${el.strokeWidth || 2}" stroke-linecap="round" stroke-linejoin="round"/></g>`
          );
        }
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
        const dashAttr = el.lineStyle === 'dash' ? ` stroke-dasharray="6 5"` : '';
        const markerStart = el.bidirectional ? ` marker-start="url(#syncspace-arrow)"` : '';
        const parts: string[] = [
          `<line x1="${fx}" y1="${fy}" x2="${tx}" y2="${ty}" stroke="${token.hex}" stroke-width="1.8"${dashAttr} marker-end="url(#syncspace-arrow)"${markerStart}/>`,
        ];
        if (el.label) {
          const mx = (fx + tx) / 2;
          const my = (fy + ty) / 2;
          const lw = Math.round(estimateTextPx(el.label, 12) + 16);
          parts.push(`<rect x="${mx - lw / 2}" y="${my - 11}" width="${lw}" height="22" rx="11" fill="#FFFFFF" stroke="rgba(33, 34, 38, 0.10)" stroke-width="1"/>`);
          parts.push(
            `<text x="${mx}" y="${my}" font-family="${escapeXml(fontSans)}" font-size="12" font-weight="500" fill="#45474D" text-anchor="middle" dominant-baseline="central">${escapeXml(el.label)}</text>`
          );
        }
        body.push(`<g${groupAttrs}>${parts.join('')}</g>`);
        break;
      }

      case 'annotation': {
        const token = resolveColor(el.color, 'red');
        if (el.kind === 'circle') {
          body.push(
            `<ellipse${groupAttrs} cx="${el.x + el.w / 2}" cy="${el.y + el.h / 2}" rx="${el.w / 2}" ry="${el.h / 2}" fill="none" stroke="${token.hex}" stroke-width="2.5"/>`
          );
        } else if (el.kind === 'underline') {
          body.push(
            `<line${groupAttrs} x1="${el.x}" y1="${el.y + el.h}" x2="${el.x + el.w}" y2="${el.y + el.h}" stroke="${token.hex}" stroke-width="2.5" stroke-linecap="round"/>`
          );
        } else if (el.kind === 'highlight') {
          body.push(
            `<rect${groupAttrs} x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx="8" fill="${token.softBg}"/>`
          );
        }
        break;
      }
    }
  }

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${contentW} ${contentH}" width="${contentW}" height="${contentH}">` +
    `<defs>${defs.join('')}</defs>` +
    `<rect width="${contentW}" height="${contentH}" fill="#FFFFFF"/>` +
    `<g transform="translate(${pad - minX}, ${pad - minY})">${body.join('')}</g>` +
    `</svg>`
  );
}

export async function downloadSvgFile(state: BoardState, apiBase = ''): Promise<boolean> {
  const svgMarkup = await exportBoardToSvg(state, apiBase);
  const filename = `${sanitizeFilename(state.title)}.svg`;
  if (typeof document === 'undefined') return false;
  const sandboxed = isSandboxedContext();
  const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  const ok = triggerBlobDownload(blob, filename);
  if ((!ok || sandboxed) && typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(svgMarkup).catch(() => {});
  }
  return ok;
}
