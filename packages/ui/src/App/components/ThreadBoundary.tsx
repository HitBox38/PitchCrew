import { Component, type ReactNode } from 'react';
import { Button } from '@pitchcrew/design-system/button';
import { useDevicePreferences } from '@/lib/device-preferences.ts';
import { LoadFailure } from '@/LoadRecovery/index.tsx';

export class ThreadBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
  state = { error: null as unknown };
  static getDerivedStateFromError(error: unknown) {
    return { error: error ?? new Error('Could not open the thread workspace.') };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="boot">
        <LoadFailure
          subject="Thread workspace"
          error={this.state.error}
          onRetry={() => this.setState({ error: null })}
        />
        <Button
          variant="outline"
          onClick={() => useDevicePreferences.getState().setThreadWorkspace(false)}
        >
          Return to classic layout
        </Button>
      </div>
    );
  }
}
