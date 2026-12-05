import React from 'react';
import type { BoardElement } from '@syncspace/protocol';

interface AppErrorBoundaryState {
  error: Error | null;
}

/**
 * Top-level error boundary preventing an unexpected UI crash from leaving a blank white screen.
 */
export class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[SyncSpace] Uncaught UI error:', error, info);
  }

  render(): React.ReactNode {
    if (!this.state.error) {
      return this.props.children;
    }

    return (
      <div
        style={{
          width: '100vw',
          height: '100vh',
          background: '#FFFFFF',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 24,
          fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif',
        }}
      >
        <div
          style={{
            width: 'min(440px, 100%)',
            background: '#FFFFFF',
            borderRadius: 20,
            border: '1px solid rgba(33, 34, 38, 0.10)',
            boxShadow: '0 16px 40px rgba(15, 17, 21, 0.08)',
            padding: 24,
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          <div style={{ fontSize: 16, fontWeight: 600, color: '#0F1115' }}>
            SyncSpace 界面遇到异常
          </div>
          <div style={{ fontSize: 13, color: '#45474D', lineHeight: 1.55 }}>
            画板数据保存在本地引擎中，你可以尝试恢复视图或刷新页面。
          </div>
          <div
            style={{
              fontSize: 12,
              fontFamily: '"SF Mono", ui-monospace, Menlo, monospace',
              color: '#B3261E',
              background: '#FEF4F3',
              borderRadius: 10,
              padding: '8px 10px',
              wordBreak: 'break-word',
              maxHeight: 110,
              overflow: 'auto',
            }}
          >
            {this.state.error.message || 'Unknown render error'}
          </div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 4 }}>
            <button
              type="button"
              className="con-btn"
              onClick={() => this.setState({ error: null })}
              style={{
                padding: '7px 14px',
                borderRadius: 10,
                background: '#F3F7FF',
                color: '#1A5FD1',
                fontWeight: 600,
              }}
            >
              重新尝试
            </button>
            <button
              type="button"
              className="con-btn con-pill-primary"
              onClick={() => window.location.reload()}
              style={{ padding: '7px 14px', borderRadius: 10, fontWeight: 600 }}
            >
              刷新页面
            </button>
          </div>
        </div>
      </div>
    );
  }
}

interface CardErrorBoundaryProps {
  element: BoardElement;
  onDelete?: (id: string) => void;
  children: React.ReactNode;
}

interface CardErrorBoundaryState {
  error: Error | null;
  prevElement: BoardElement;
}

/**
 * Isolates rendering faults inside individual canvas cards so other elements remain interactive.
 */
export class CardErrorBoundary extends React.Component<
  CardErrorBoundaryProps,
  CardErrorBoundaryState
> {
  constructor(props: CardErrorBoundaryProps) {
    super(props);
    this.state = { error: null, prevElement: props.element };
  }

  static getDerivedStateFromError(error: Error): Partial<CardErrorBoundaryState> {
    return { error };
  }

  static getDerivedStateFromProps(
    props: CardErrorBoundaryProps,
    state: CardErrorBoundaryState
  ): Partial<CardErrorBoundaryState> | null {
    if (props.element !== state.prevElement) {
      return { error: null, prevElement: props.element };
    }
    return null;
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error(`[SyncSpace] Card "${this.props.element.id}" render error:`, error, info);
  }

  render(): React.ReactNode {
    if (!this.state.error) {
      return this.props.children;
    }

    const { element, onDelete } = this.props;
    const w = Math.max(180, element.w || 220);
    const h = Math.max(82, element.h || 96);

    return (
      <div
        className="board-node"
        data-board-element-id={element.id}
        onPointerDown={(e) => e.stopPropagation()}
        style={{
          position: 'absolute',
          left: element.x,
          top: element.y,
          width: w,
          minHeight: h,
          zIndex: element.z,
          background: '#FEF4F3',
          border: '1px solid rgba(217, 48, 37, 0.24)',
          borderRadius: 14,
          padding: '10px 12px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          gap: 8,
          boxShadow: '0 4px 16px rgba(15, 17, 21, 0.06)',
        }}
      >
        <div>
          <div style={{ fontSize: 12.5, fontWeight: 600, color: '#B3261E' }}>
            该卡片渲染异常 ({element.id})
          </div>
          <div
            style={{
              fontSize: 11,
              color: '#717580',
              marginTop: 3,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
            title={this.state.error.message}
          >
            {this.state.error.message || 'Render error'}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            type="button"
            className="con-btn"
            onClick={() => this.setState({ error: null })}
            style={{
              padding: '4px 9px',
              borderRadius: 8,
              fontSize: 11.5,
              background: '#FFFFFF',
              color: '#121317',
              border: '1px solid rgba(33, 34, 38, 0.10)',
            }}
          >
            重试
          </button>
          {onDelete && (
            <button
              type="button"
              className="con-btn"
              onClick={() => onDelete(element.id)}
              style={{
                padding: '4px 9px',
                borderRadius: 8,
                fontSize: 11.5,
                background: '#D93025',
                color: '#FFFFFF',
              }}
            >
              删除
            </button>
          )}
        </div>
      </div>
    );
  }
}
