import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
  fallbackTitle?: string;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || 'Render error' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('FORMA boundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="h-full w-full flex flex-col items-center justify-center p-6 bg-[#121214] text-zinc-300 text-center gap-3">
          <div className="text-sm font-semibold text-white">{this.props.fallbackTitle ?? 'Viewport Unavailable'}</div>
          <p className="text-xs text-zinc-500 max-w-xs">{this.state.message}</p>
          <button
            onClick={() => this.setState({ hasError: false, message: '' })}
            className="px-3 py-1.5 rounded-md bg-zinc-100 text-zinc-950 text-xs font-medium hover:bg-white transition"
          >
            Retry
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
