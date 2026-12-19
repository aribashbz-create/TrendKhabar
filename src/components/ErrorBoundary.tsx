import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
  fallbackTitle?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected application error occurred.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('ErrorBoundary caught error:', error, info);
  }

  private isStaleChunkError(message: string): boolean {
    return (
      message.includes('Failed to fetch dynamically imported module') ||
      message.includes('Importing a module script failed') ||
      message.includes('error loading dynamically imported module') ||
      message.includes('ChunkLoadError')
    );
  }

  private handleReset = () => {
    if (this.isStaleChunkError(this.state.errorMessage)) {
      window.location.reload();
      return;
    }
    this.setState({ hasError: false, errorMessage: '' });
  };

  render() {
    if (this.state.hasError) {
      const isStaleChunk = this.isStaleChunkError(this.state.errorMessage);
      let friendlyMessage = isStaleChunk
        ? 'A newer version of Trend Khabar was just published. Reload the page to continue.'
        : this.state.errorMessage;
      if (!isStaleChunk) {
        try {
          const parsed = JSON.parse(this.state.errorMessage) as {
            error?: string;
            operationType?: string;
            path?: string;
          };
          if (parsed && parsed.error) {
            friendlyMessage = `${parsed.error}${
              parsed.operationType ? ` (${parsed.operationType}${parsed.path ? ` on ${parsed.path}` : ''})` : ''
            }`;
          }
        } catch {
          // Non-JSON error message kept as-is
        }
      }

      return (
        <div className="bg-white border border-[#FECDD3] rounded-md p-6 my-4 space-y-4">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded bg-[#FFF1F2] text-[#881337] shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="text-base font-bold text-[#0F172A]">
                {isStaleChunk
                  ? 'Update available'
                  : this.props.fallbackTitle || 'Something went wrong'}
              </h3>
              <p className="text-sm text-[#334155] mt-1 break-words">{friendlyMessage}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={this.handleReset}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-[#6a24d2] hover:bg-[#521bb3] text-white rounded cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{isStaleChunk ? 'Reload Page' : 'Try Again'}</span>
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
