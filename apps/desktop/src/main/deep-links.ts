// Deep links `mynote://workspace/<workspaceId>/block/<blockId>` (ARCHITECTURE.md §9.1): parsed
// strictly, delivered from launch arguments or the single-instance handoff, queued until the
// renderer is ready, and refused when they name another workspace.
import { findBlockLinkArgument, type BlockLink } from '@mynote/model';
import type { DeepLinkEvent } from '../shared/bridge';

export interface DeepLinkRouterOptions {
  /** Resolves to the open workspace's ID (null when no workspace could be opened). */
  workspaceId(): Promise<string | null>;
  deliver(event: DeepLinkEvent): void;
}

export class DeepLinkRouter {
  private ready = false;
  private readonly queue: BlockLink[] = [];

  constructor(private readonly options: DeepLinkRouterOptions) {}

  /** Takes the first `mynote://` argument, if any; anything malformed is ignored. */
  handleArgv(argv: readonly string[]): void {
    const link = findBlockLinkArgument(argv);
    if (!link) {
      if (argv.some((arg) => arg.toLowerCase().startsWith('mynote:'))) {
        console.error('[main] ignoring a malformed mynote:// link');
      }
      return;
    }
    this.queue.push(link);
    if (this.ready) void this.drain();
  }

  /** The renderer registered its handler: deliver what is queued. */
  markReady(): void {
    this.ready = true;
    void this.drain();
  }

  /** The window went away (reload, crash): queue again until the renderer says it is ready. */
  markNotReady(): void {
    this.ready = false;
  }

  private async drain(): Promise<void> {
    const workspaceId = await this.options.workspaceId();
    while (this.ready && this.queue.length > 0) {
      const link = this.queue.shift()!;
      this.options.deliver(
        workspaceId !== null && link.workspaceId === workspaceId
          ? { kind: 'open', blockId: link.blockId }
          : { kind: 'foreign' },
      );
    }
  }
}
