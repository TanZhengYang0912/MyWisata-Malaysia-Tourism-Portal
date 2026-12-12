import type { ComponentType } from 'react';

/** Any icon component used in portal navigation: lucide and Phosphor icons both satisfy it. */
export type NavIcon = ComponentType<{ size?: number; className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>;
