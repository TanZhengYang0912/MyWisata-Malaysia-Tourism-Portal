import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
import { ListingChanges } from '../listing-changes';

const render = (live: Record<string, unknown>, proposed: Record<string, unknown>) => renderToStaticMarkup(
  <ListingChanges live={live} proposed={proposed} productTypeLabel={(value) => `type:${value}`} typeSlugLabel={(value) => `slug:${value}`} />,
);

describe('ListingChanges', () => {
  it('shows old and new for the changed fields only', () => {
    const markup = render({ name: 'Walk', description: 'Same', categories: { name: 'Tours' } }, { name: 'Night walk', category_id: 'c', categories: { name: 'Food' } });
    for (const text of ['Walk', 'Night walk', 'Tours', 'Food', 'listingChanges.live', 'listingChanges.proposed']) expect(markup).toContain(text);
    expect(markup).not.toContain('listingChanges.fields.description');
  });

  it('marks an emptied field and shows the photos to add', () => {
    const markup = render({ description: 'Old' }, { description: null, gallery: [{ url: 'https://x/new.jpg' }] });
    expect(markup).toContain('listingChanges.empty');
    expect(markup).toContain('src="https://x/new.jpg"');
  });

  it('never turns a download address of another kind into a link', () => {
    expect(render({}, { digital_asset_url: 'javascript:alert(1)', digital_asset_name: 'file.pdf' })).not.toContain('href');
    expect(render({ digital_asset_url: 'https://x/a.pdf', digital_asset_name: 'a.pdf' }, { digital_asset_name: 'guide.pdf' })).toContain('guide.pdf');
  });
});
