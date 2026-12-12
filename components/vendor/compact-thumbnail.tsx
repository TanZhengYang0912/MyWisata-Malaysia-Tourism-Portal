'use client';

import { ChefHatMinimalisticIcon } from '@solar-icons/react/linear/chef-hat-minimalistic';
import { CompassIcon } from '@solar-icons/react/linear/compass';
import { GalleryIcon } from '@solar-icons/react/linear/gallery';
import { Shop2Icon } from '@solar-icons/react/linear/shop-2';
import { useTranslation } from 'react-i18next';

interface Props { src?: string | null; alt: string; kind?: 'food' | 'experience' | 'outlet' | 'product'; size?: 'sm' | 'md' }

export default function CompactThumbnail({ src, alt, kind = 'product', size = 'sm' }: Props) {
  const { t } = useTranslation('vendor');
  const Icon = kind === 'food' ? ChefHatMinimalisticIcon : kind === 'outlet' ? Shop2Icon : kind === 'experience' ? CompassIcon : GalleryIcon;
  const sizeClass = size === 'md' ? 'h-20 w-24' : 'size-12';
  return (
    <div className={`relative shrink-0 overflow-hidden rounded-xl ring-1 ring-border/80 ${sizeClass} ${kind === 'food' ? 'bg-amber-500/12 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300' : 'bg-secondary/85 text-primary dark:bg-secondary dark:text-secondary-foreground'}`}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={alt} className="h-full w-full object-cover" />
        ) : <div className="flex h-full w-full items-center justify-center"><Icon size={size === 'md' ? 24 : 18} aria-hidden="true" /><span className="sr-only">{alt || t('media.thumbnail')}</span></div>}
    </div>
  );
}
