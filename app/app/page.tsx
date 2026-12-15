import type { Metadata } from 'next';
import { WorkspaceEntry } from './workspace';

export const metadata: Metadata = { title: 'Document workspace' };

export default function WorkspacePage() {
  return <WorkspaceEntry />;
}
