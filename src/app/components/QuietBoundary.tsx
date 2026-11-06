import { Component, type ErrorInfo, type ReactNode } from "react";

/**
 * 4442: a part of the app whose error must never cover the app. The app's own
 * error page (`AppErrorBoundary`) sits around everything and stays until a
 * person taps „Neu laden" — a part that is only beside the app (the test mode)
 * takes it down with it: chrome-laptop (06.11) showed that page for hours, its
 * screens gone, while the test run went on beneath and every call found no
 * chat. Here such a part shows nothing for a while and is put up again.
 */
export class QuietBoundary extends Component<
  { children: ReactNode; name: string; retryMs?: number },
  { failed: boolean }
> {
  state = { failed: false };
  private timer: ReturnType<typeof setTimeout> | undefined;

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error(`[QuietBoundary] ${this.props.name}`, error, info.componentStack);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.setState({ failed: false }), this.props.retryMs ?? QUIET_RETRY_MS);
  }

  componentWillUnmount(): void {
    clearTimeout(this.timer);
  }

  render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

/** How long a failed part stays away before it is put up again. */
export const QUIET_RETRY_MS = 10_000;
