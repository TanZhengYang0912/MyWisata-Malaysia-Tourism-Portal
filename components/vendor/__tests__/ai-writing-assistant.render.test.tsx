import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

import AiWritingAssistant from '../ai-writing-assistant';

const FACT_CHECK = 'assistant.factCheck';
const PRIVACY = 'assistant.privacy';

describe('AiWritingAssistant reminders', () => {
  it('tells the user up front that personal details are not sent', () => {
    const markup = renderToStaticMarkup(<AiWritingAssistant onGenerate={() => undefined} />);
    expect(markup).toContain(PRIVACY);
    expect(markup).not.toContain(FACT_CHECK);
  });

  it('shows the fact-check reminder with every draft, before the apply button', () => {
    for (const compact of [false, true]) {
      const markup = renderToStaticMarkup(
        <AiWritingAssistant compact={compact} draft="A draft" onGenerate={() => undefined} onApply={() => undefined} />,
      );
      expect(markup).toContain(FACT_CHECK);
      expect(markup.indexOf(FACT_CHECK)).toBeLessThan(markup.indexOf('assistant.applyDraft'));
    }
  });
});
