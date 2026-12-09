// Keeps a page that the editor cannot show from taking the whole window down: without a
// boundary, React unmounts the app on a render error and the window goes blank. The editor never
// mounted, so nothing typed is lost; the notice names the error so it can be reported.
import { Component, type ReactNode } from 'react';
import styles from './PageView.module.css';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

export class EditorBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override componentDidCatch(error: unknown): void {
    const cause = error instanceof Error ? error.cause : undefined;
    console.error('[editor] the page could not be shown', error, cause);
  }

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    const cause = error.cause instanceof Error ? ` (${error.cause.message})` : '';
    return (
      <div className={styles.notice} role="alert" data-testid="editor-failed">
        This page could not be shown: {error.message}
        {cause}
      </div>
    );
  }
}
