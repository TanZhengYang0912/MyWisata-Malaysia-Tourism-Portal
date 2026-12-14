export function getProductDetailsLayoutClasses() {
  return {
    page: 'space-y-5',
    content: 'space-y-5',
    actions: 'sticky top-4 z-20',
    heroMedia: 'aspect-[4/3] min-h-0',
    heroContent: 'flex flex-col justify-center',
    localNav: 'sticky top-[116px] z-10',
    section:
      'rounded-2xl bg-card p-6 ring-1 ring-primary/[0.07] shadow-[0_1px_2px_rgba(1,0,102,0.03)] dark:ring-border dark:shadow-none sm:p-7',
    pricing: 'mt-5 rounded-xl bg-gray-50/60 p-5 dark:bg-muted/35',
  } as const;
}
