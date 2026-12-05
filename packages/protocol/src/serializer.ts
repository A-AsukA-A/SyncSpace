import type {
  BoardElement,
  BoardState,
  HistoryCard,
  UserActionEvent,
} from './types.js';

function truncate(str: string, max: number): string {
  const oneLine = str.replace(/\s+/g, ' ').trim();
  return oneLine.length > max ? `${oneLine.slice(0, max - 1)}…` : oneLine;
}

/**
 * Serializes the active board into ultra-compact semantic notation (~50-250 tokens)
 * so LLMs understand IDs, spatial layout, text, arrows, images, and raster layers
 * without burning huge prompt tokens.
 */
export function serializeBoardCompact(state: BoardState, detailedIds?: Set<string>): string {
  const lines: string[] = [];
  lines.push(
    `BOARD "${state.title}" v${state.version} stage=${state.stageRect.w}x${state.stageRect.h}`
  );

  const lockedEntries = Object.entries(state.locks);
  if (lockedEntries.length > 0) {
    lines.push(
      `LOCKED_BY_HUMAN: ${lockedEntries
        .filter(([, who]) => who === 'human')
        .map(([id]) => id)
        .join(', ')}`
    );
  }

  const orderedElements = state.order
    .map((id) => state.elements[id])
    .filter((el): el is BoardElement => Boolean(el));

  if (orderedElements.length === 0) {
    lines.push('(empty stage)');
    return lines.join('\n');
  }

  for (const el of orderedElements) {
    const pos = `@${Math.round(el.x)},${Math.round(el.y)} ${Math.round(el.w)}x${Math.round(el.h)}`;
    const tag = el.author === 'human' ? '[H]' : '[A]';
    const detailed = detailedIds?.has(el.id);

    switch (el.type) {
      case 'text':
        lines.push(`${tag} t ${el.id} "${truncate(el.text, detailed ? 400 : 100)}" ${pos} #${el.color}`);
        break;
      case 'card':
        lines.push(
          `${tag} card ${el.id} "${truncate(el.title, 60)}" "${truncate(el.body, detailed ? 400 : 90)}" ${pos} #${el.color}`
        );
        break;
      case 'frame': {
        const mdPreview = el.markdown
          ? ` md="${truncate(el.markdown, detailed ? 800 : 120)}"`
          : '';
        lines.push(
          `${tag} frame ${el.id} kind=${el.kind} "${truncate(el.title, 60)}" ${pos}${mdPreview}`
        );
        break;
      }
      case 'box':
        lines.push(`${tag} box ${el.id} "${truncate(el.label, 60)}" ${pos} #${el.color}`);
        break;
      case 'ellipse':
        lines.push(`${tag} ell ${el.id} "${truncate(el.label, 60)}" ${pos} #${el.color}`);
        break;
      case 'connector':
        lines.push(
          `${tag} ${el.bidirectional ? '<->' : '->'} ${el.fromId} ${el.toId}${
            el.label ? ` "${truncate(el.label, 40)}"` : ''
          } (id=${el.id})`
        );
        break;
      case 'annotation':
        lines.push(
          `${tag} ${el.kind} ${el.id} ${el.targetId ? `target=${el.targetId}` : pos}${
            el.label ? ` "${truncate(el.label, 50)}"` : ''
          } #${el.color}`
        );
        break;
      case 'path':
        lines.push(
          `${tag} path ${el.id} pts=${el.points.length} ${pos} #${el.color}`
        );
        break;
      case 'image':
        lines.push(
          `${tag} img ${el.id} ${pos} nat=${el.naturalW}x${el.naturalH}${
            el.caption ? ` "${truncate(el.caption, 60)}"` : ''
          }${el.masks?.length ? ` masks=${el.masks.length}` : ''}`
        );
        break;
      case 'raster':
        lines.push(
          `${tag} rlayer ${el.id} ${pos} ops=${el.ops.length} z=${el.layerPosition}`
        );
        break;
      case 'formula':
        lines.push(
          `${tag} formula ${el.id} "${truncate(el.tex, detailed ? 240 : 80)}" ${pos} #${el.color}`
        );
        break;
      case 'svg':
        lines.push(
          `${tag} svg ${el.id} "${truncate(el.title || 'illustration', 60)}" ${pos} len=${el.markup.length}`
        );
        break;
      case 'step':
        lines.push(
          `${tag} step ${el.id} "${el.indexLabel}" "${truncate(el.title, 60)}" "${truncate(el.body, detailed ? 320 : 80)}" ${pos} #${el.color}`
        );
        break;
      case 'widget': {
        let stateInfo = '';
        if (el.widgetKind === 'plot' && el.spec.kind === 'plot') {
          const paramPairs = Object.entries(el.state.params ?? {})
            .map(([k, v]) => `${k}=${v}`)
            .join(',');
          stateInfo = `curves=${el.spec.curves.length}${paramPairs ? ` params={${paramPairs}}` : ''}`;
        } else if (el.widgetKind === 'table' && el.spec.kind === 'table') {
          stateInfo = `rows=${el.spec.rows.length}${el.state.sortKey ? ` sort=${el.state.sortKey}:${el.state.sortDir ?? 'asc'}` : ''}${
            el.state.filterQuery ? ` filter="${truncate(el.state.filterQuery, 24)}"` : ''
          }`;
        } else if (el.widgetKind === 'stepper' && el.spec.kind === 'stepper') {
          stateInfo = `step=${(el.state.stepIndex ?? 0) + 1}/${el.spec.steps.length}`;
        }
        lines.push(
          `${tag} widget ${el.id} ${el.widgetKind} "${truncate(el.title, 60)}" ${pos} ${stateInfo} #${el.color}`
        );
        break;
      }
    }
  }

  return lines.join('\n');
}

export function serializeActionsCompact(actions: UserActionEvent[]): string {
  if (actions.length === 0) return '(no recent user actions)';
  return actions
    .map((a) => {
      const targets = a.targetIds?.length ? ` targets=[${a.targetIds.join(',')}]` : '';
      const txt = a.text ? ` text="${truncate(a.text, 220)}"` : '';
      return `- ${a.kind}${targets}${txt} :: ${a.summary}`;
    })
    .join('\n');
}

export function serializeHistoryCompact(history: HistoryCard[]): string {
  if (history.length === 0) return '(no history cards yet)';
  return history
    .slice(0, 12)
    .map(
      (h) =>
        `- ${h.id} [${h.kind}] "${truncate(h.title, 60)}" (${h.elementCount} items) ${
          h.summary ? `— ${truncate(h.summary, 90)}` : ''
        }`
    )
    .join('\n');
}
