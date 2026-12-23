import { Component, type ReactNode, type ErrorInfo } from "react";
import i18n from "@/i18n/i18n";

export class AppErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[ErrorBoundary]', error, info.componentStack);
  }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 24, color: '#f87171', background: '#111827', minHeight: '100vh', fontFamily: 'monospace' }}>
          <h2 style={{ fontSize: 18, marginBottom: 12 }}>{i18n.t('screenLoad.crashTitle')}</h2>
          <pre style={{ fontSize: 12, whiteSpace: 'pre-wrap', color: '#fca5a5' }}>{this.state.error.message}</pre>
          <pre style={{ fontSize: 10, whiteSpace: 'pre-wrap', color: '#6b7280', marginTop: 8 }}>{this.state.error.stack}</pre>
          {/* 1356: Inline-Styles bleiben — wenn React mid-render crashed,
              ist Tailwind nicht garantiert geladen. minHeight 44 für EAA. */}
          <button onClick={() => { this.setState({ error: null }); window.location.reload(); }}
            style={{ marginTop: 16, padding: '12px 20px', minHeight: 44, background: '#2563eb', color: 'white', border: 'none', borderRadius: 8, cursor: 'pointer', fontSize: 14, fontWeight: 600 }}>
            {i18n.t('screenLoad.reload')}
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
