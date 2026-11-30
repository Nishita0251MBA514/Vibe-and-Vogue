import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected error occurred in the studio.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('Studio ErrorBoundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#FAF7F2] text-[#1F171A] flex items-center justify-center p-6">
          <div className="max-w-lg w-full p-8 rounded-2xl bg-white border border-[#E2D9CE] space-y-4">
            <div className="flex items-center gap-2.5 text-[#991B1B]">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <h1 className="text-xl font-serif font-medium">Studio Workspace Interrupted</h1>
            </div>
            <p className="text-sm text-[#6B5D62] leading-relaxed">
              We encountered a runtime or permission error while syncing with Firebase. Details are shown below for diagnostics.
            </p>
            <pre className="p-3 rounded-lg bg-[#FAF7F2] border border-[#E2D9CE] text-xs font-mono text-[#1F171A] overflow-x-auto whitespace-pre-wrap break-all">
              {this.state.errorMessage}
            </pre>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#4A102A] hover:bg-[#380A1F] text-white text-sm font-medium transition-colors"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Reload Studio</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
