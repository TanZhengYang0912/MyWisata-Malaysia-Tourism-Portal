import {
  createOutletPageBlock,
  type OutletPageBlock,
  type OutletPageBlockType,
} from '@/lib/vendor/outlet-page-schema';

export type BuilderViewport = 'desktop' | 'tablet' | 'mobile';
export type BuilderPreviewMode = 'draft' | 'published';
export type BuilderConfirmationAction = 'publish' | 'discard' | 'reset';

export const OUTLET_BUILDER_CLOSE_TRANSITION_MS = 180;

export interface OutletBuilderOperationState {
  saving: boolean;
  publishing: boolean;
  discarding: boolean;
  closing: boolean;
}

export interface BuilderViewportConfig {
  label: string;
  width: number;
  canvasClassName: string;
  frameClassName: string;
}

const BUILDER_VIEWPORTS: Record<BuilderViewport, BuilderViewportConfig> = {
  desktop: {
    label: 'Desktop 1120px',
    width: 1120,
    canvasClassName: 'w-[1120px] max-w-full',
    frameClassName: 'rounded-[16px] border border-[#E5E7EB] bg-white shadow-sm',
  },
  tablet: {
    label: 'Tablet 768px',
    width: 768,
    canvasClassName: 'w-[768px] max-w-full',
    frameClassName: 'rounded-[20px] border border-[#E5E7EB] bg-white shadow-sm',
  },
  mobile: {
    label: 'Mobile 390px',
    width: 390,
    canvasClassName: 'w-[390px]',
    frameClassName:
      'rounded-[32px] border-[8px] border-[#0F1B4C] bg-white shadow-xl',
  },
};

export function getBuilderViewportConfig(
  view: BuilderViewport,
): BuilderViewportConfig {
  return BUILDER_VIEWPORTS[view];
}

export function getBuilderPreviewLabel(mode: BuilderPreviewMode) {
  return mode === 'draft' ? 'Draft preview' : 'Published version';
}

export function isOutletBuilderBusy(state: OutletBuilderOperationState) {
  return (
    state.saving ||
    state.publishing ||
    state.discarding ||
    state.closing
  );
}

export function getPublishedOutletFeedback(
  outletName: string,
  publishedVersion: string | number,
) {
  return `${outletName} shop page published successfully. Customer shop now uses version ${publishedVersion}.`;
}

export function getBuilderBlockLabel(type: OutletPageBlockType) {
  if (type === 'image' || type === 'image_text') return 'Photo card';
  const labels: Record<OutletPageBlockType, string> = {
    intro: 'Outlet introduction',
    text: 'Rich text',
    image: 'Photo card',
    image_text: 'Photo & story',
    product_grid: 'Product showcase',
    gallery: 'Gallery',
    video_embed: 'Short video',
    hours: 'Hours & policies',
    contact: 'Map & location',
    amenities: 'Amenities',
    voucher_banner: 'Voucher banner',
    cta: 'Smart CTA',
    quick_actions: 'Quick action bar',
    review_highlight: 'Traveller reviews',
    social_proof: 'Social proof',
    faq: 'FAQ accordion',
    spacer: 'Spacer',
    divider: 'Divider',
    announcement_pill: 'Announcement pill',
    unknown: 'Unsupported block',
  };
  return labels[type] || type.replaceAll('_', ' ');
}

export function getBuilderConfirmationCopy(action: BuilderConfirmationAction) {
  if (action === 'publish') {
    return {
      title: 'Publish this draft?',
      body: 'Customers will see these changes immediately on the public shop.',
      confirm: 'Publish now',
    };
  }
  if (action === 'reset') {
    return {
      title: 'Reset to published version?',
      body: 'Unsaved edits will be replaced by your currently live storefront.',
      confirm: 'Reset draft',
    };
  }
  return {
    title: 'Discard this draft?',
    body: 'Your draft will be replaced by the currently published version.',
    confirm: 'Discard draft',
  };
}

export function duplicateOutletPageBlock(block: OutletPageBlock): OutletPageBlock {
  const fresh = createOutletPageBlock(block.type);
  return {
    ...fresh,
    ...block,
    id: fresh.id,
    mobile: block.mobile ? { ...block.mobile } : undefined,
    surface: block.surface ? { ...block.surface } : undefined,
    style: block.style ? { ...block.style } : undefined,
    overrides: block.overrides ? { ...block.overrides } : undefined,
    quickActions: block.quickActions ? { ...block.quickActions } : undefined,
    faqItems: block.faqItems ? block.faqItems.map((item) => ({ ...item })) : undefined,
    productIds: block.productIds ? [...block.productIds] : undefined,
  };
}
