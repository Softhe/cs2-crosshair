import { Component, type ReactNode } from 'react';

/** Shows `fallback` when rendering its children fails, so one broken view does not blank the whole page. */
export class ErrorBoundary extends Component<
  { fallback: (error: unknown) => ReactNode; children: ReactNode },
  { failed: boolean; error?: unknown }
> {
  state: { failed: boolean; error?: unknown } = { failed: false };
  static getDerivedStateFromError(error: unknown) {
    return { failed: true, error };
  }
  render() {
    return this.state.failed ? this.props.fallback(this.state.error) : this.props.children;
  }
}
