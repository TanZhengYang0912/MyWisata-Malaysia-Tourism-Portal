import { describe, expect, it, vi } from 'vitest';
import {
  processClaimedTranslationJob,
  processEntityTranslationBatch,
  splitTranslationText,
  type TranslationJob,
} from '../worker';
import { sourceHash } from '@/lib/recommendations/content-localization';

const job: TranslationJob = {
  id: 'job-1', entity_type: 'review', entity_key: 'review-1', field: 'body', locale: 'zh-CN',
  source_hash: sourceHash('A nice visit'), attempts: 1, lease_token: 'lease-1',
};
const completionMarker = '[[TRANSLATION_COMPLETE]]';

function dependencies(overrides: Partial<Parameters<typeof processClaimedTranslationJob>[1]> = {}) {
  return {
    loadSource: vi.fn().mockResolvedValue({ entityType: 'review', entityId: 'review-1', field: 'body', sourceText: 'A nice visit' }),
    generate: vi.fn().mockResolvedValue({ available: true, provider: 'qwencloud', model: 'test', content: `愉快的体验${completionMarker}` }),
    reserveGlobalBudget: vi.fn().mockResolvedValue(true),
    complete: vi.fn().mockResolvedValue(true),
    defer: vi.fn().mockResolvedValue(true),
    supersede: vi.fn().mockResolvedValue(true),
    releaseForBudget: vi.fn().mockResolvedValue(true),
    ...overrides,
  };
}

describe('processClaimedTranslationJob', () => {
  it('sends mixed-language public copy to the translation provider', async () => {
    const sourceText = '槟城岛 Admission excludes meals and hotel transfers.';
    const mixedJob = { ...job, source_hash: sourceHash(sourceText) };
    const deps = dependencies({
      loadSource: vi.fn().mockResolvedValue({ entityType: 'review', entityId: 'review-1', field: 'body', sourceText }),
    });

    await processClaimedTranslationJob(mixedJob, deps);

    expect(deps.generate).toHaveBeenCalledOnce();
    expect(deps.complete).toHaveBeenCalledOnce();
    expect(deps.supersede).not.toHaveBeenCalled();
  });

  it('skips provider work for content already written in the target language', async () => {
    const sourceText = '门票包含往返接送和午餐。';
    const chineseJob = { ...job, source_hash: sourceHash(sourceText) };
    const deps = dependencies({
      loadSource: vi.fn().mockResolvedValue({ entityType: 'review', entityId: 'review-1', field: 'body', sourceText }),
    });

    await processClaimedTranslationJob(chineseJob, deps);

    expect(deps.generate).not.toHaveBeenCalled();
    expect(deps.supersede).toHaveBeenCalledOnce();
  });

  it('never calls the provider if current public source no longer matches the leased hash', async () => {
    const deps = dependencies({ loadSource: vi.fn().mockResolvedValue({ sourceText: 'edited review' }) });
    await processClaimedTranslationJob(job, deps);
    expect(deps.generate).not.toHaveBeenCalled();
    expect(deps.supersede).toHaveBeenCalledOnce();
  });

  it('does not send review PII for translation and retires the unsafe job', async () => {
    const deps = dependencies({
      loadSource: vi.fn().mockResolvedValue({ entityType: 'review', entityId: 'review-1', field: 'body', sourceText: 'Call 012-3456789 for details' }),
      generate: vi.fn().mockResolvedValue({ available: true, provider: 'qwencloud', model: 'test', content: `请拨打0123456789${completionMarker}` }),
    });
    await expect(processClaimedTranslationJob({ ...job, source_hash: sourceHash('Call 012-3456789 for details') }, deps)).resolves.toBe('sensitive_input');
    expect(deps.generate).not.toHaveBeenCalled();
    expect(deps.supersede).toHaveBeenCalledOnce();
    expect(deps.complete).not.toHaveBeenCalled();
    expect(deps.defer).not.toHaveBeenCalled();
  });

  it('translates valid content under the global provider budget and completes against the current hash', async () => {
    const deps = dependencies();
    await processClaimedTranslationJob(job, deps);
    expect(deps.reserveGlobalBudget).toHaveBeenCalledOnce();
    expect(deps.generate).toHaveBeenCalledOnce();
    expect(deps.complete).toHaveBeenCalledWith(job, '愉快的体验', 'qwencloud', 'test');
    expect(deps.defer).not.toHaveBeenCalled();
  });

  it('rechecks visibility and source hash after the provider returns before writing cache', async () => {
    const deps = dependencies({
      loadSource: vi.fn()
        .mockResolvedValueOnce({ entityType: 'review', entityId: 'review-1', field: 'body', sourceText: 'A nice visit' })
        .mockResolvedValueOnce(null),
    });
    await processClaimedTranslationJob(job, deps);
    expect(deps.generate).toHaveBeenCalledOnce();
    expect(deps.complete).not.toHaveBeenCalled();
    expect(deps.supersede).toHaveBeenCalledOnce();
  });

  it('releases a job without consuming an attempt when the global provider budget is exhausted', async () => {
    const deps = dependencies({ reserveGlobalBudget: vi.fn().mockResolvedValue(false) });
    await processClaimedTranslationJob(job, deps);
    expect(deps.generate).not.toHaveBeenCalled();
    expect(deps.releaseForBudget).toHaveBeenCalledOnce();
  });

  it('never caches Chinese as the English or Malay version of a Latin name', async () => {
    const englishJob: TranslationJob = { ...job, entity_type: 'outlet', field: 'name', locale: 'en', source_hash: sourceHash('Hilton Kuching') };
    const deps = dependencies({
      loadSource: vi.fn().mockResolvedValue({ entityType: 'outlet', entityId: 'review-1', field: 'name', sourceText: 'Hilton Kuching' }),
      generate: vi.fn().mockResolvedValue({ available: true, provider: 'gemini', model: 'test', content: `古晋希尔顿酒店\n${completionMarker}` }),
    });

    await processClaimedTranslationJob(englishJob, deps);

    expect(deps.complete).not.toHaveBeenCalled();
    expect(deps.defer).toHaveBeenCalledWith(englishJob, 'invalid_translation_output');
    const prompt = vi.mocked(deps.generate).mock.calls[0][0].prompt;
    expect(prompt.system).not.toMatch(/\p{Script=Han}/u);
  });

  it('keeps long source descriptions complete across bounded chunks', async () => {
    const sourceText = `${'A family-friendly nature activity with local guides. '.repeat(40)}Final restrictions apply through the last day.`;
    const longJob = { ...job, source_hash: sourceHash(sourceText) };
    const complete = vi.fn().mockResolvedValue(true);
    const deps = dependencies({
      complete,
      loadSource: vi.fn().mockResolvedValue({ entityType: 'review', entityId: 'review-1', field: 'body', sourceText }),
      generate: vi.fn().mockImplementation(async () => ({
        available: true, provider: 'qwencloud', model: 'test', content: `譯文${completionMarker}`,
      })),
    });

    await processClaimedTranslationJob(longJob, deps);

    expect(splitTranslationText(sourceText).length).toBeGreaterThan(1);
    expect(deps.generate).toHaveBeenCalledTimes(splitTranslationText(sourceText).length);
    expect(complete).toHaveBeenCalledOnce();
    expect(complete.mock.calls[0][1]).not.toContain(completionMarker);
    expect(deps.defer).not.toHaveBeenCalled();
  });

  it('does not publish a chunk if its completion marker is missing', async () => {
    const sourceText = 'A long translated description. '.repeat(50);
    const longJob = { ...job, source_hash: sourceHash(sourceText) };
    const deps = dependencies({
      loadSource: vi.fn().mockResolvedValue({ entityType: 'review', entityId: 'review-1', field: 'body', sourceText }),
      generate: vi.fn().mockResolvedValue({ available: true, provider: 'qwencloud', model: 'test', content: 'partial' }),
    });

    await expect(processClaimedTranslationJob(longJob, deps)).resolves.toBe('deferred');
    expect(deps.complete).not.toHaveBeenCalled();
    expect(deps.defer).toHaveBeenCalledWith(longJob, 'translation_incomplete');
  });

  it('splits at bounded text boundaries without dropping the final sentence', () => {
    for (const length of [2001, 5000]) {
      const finalSentence = 'Final restriction: children require adult supervision.';
      const prefix = 'Local Penang food and culture. '.repeat(300);
      const sourceText = prefix.slice(0, length - finalSentence.length) + finalSentence;
      const chunks = splitTranslationText(sourceText);
      expect(chunks.every((chunk) => chunk.length <= 900)).toBe(true);
      expect(chunks.join('')).toBe(sourceText);
      expect(chunks.at(-1)).toContain('Final restriction');
    }
  });
});

describe('processEntityTranslationBatch', () => {
  it('translates multiple short fields of one entity in a single JSON call and one budget slot', async () => {
    const titleJob: TranslationJob = {
      id: 'job-title',
      entity_type: 'promotion_campaign',
      entity_key: 'camp-1',
      field: 'title',
      locale: 'zh-CN',
      source_hash: sourceHash('Heritage Walk KL'),
      attempts: 1,
      lease_token: 'lease-title',
    };
    const descJob: TranslationJob = {
      id: 'job-desc',
      entity_type: 'promotion_campaign',
      entity_key: 'camp-1',
      field: 'description',
      locale: 'zh-CN',
      source_hash: sourceHash('Walk through old town Kuala Lumpur.'),
      attempts: 1,
      lease_token: 'lease-desc',
    };
    const loadSource = vi.fn(async (target: TranslationJob) => (
      target.field === 'title'
        ? { entityType: 'promotion_campaign' as const, entityId: 'camp-1', field: 'title' as const, sourceText: 'Heritage Walk KL' }
        : { entityType: 'promotion_campaign' as const, entityId: 'camp-1', field: 'description' as const, sourceText: 'Walk through old town Kuala Lumpur.' }
    ));
    const complete = vi.fn().mockResolvedValue(true);
    const deps = dependencies({
      loadSource,
      complete,
      generate: vi.fn().mockResolvedValue({
        available: true,
        provider: 'gemini',
        model: 'gemini-flash-lite-latest',
        content: '```json\n{"title":"吉隆坡古迹漫步","description":"漫步吉隆坡老城区。"}\n```',
      }),
    });

    const outcomes = await processEntityTranslationBatch([titleJob, descJob], deps);

    expect(outcomes).toEqual(['completed', 'completed']);
    expect(deps.reserveGlobalBudget).toHaveBeenCalledTimes(1);
    expect(deps.generate).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledTimes(2);
    expect(complete).toHaveBeenCalledWith(titleJob, '吉隆坡古迹漫步', 'gemini', 'gemini-flash-lite-latest');
    expect(complete).toHaveBeenCalledWith(descJob, '漫步吉隆坡老城区。', 'gemini', 'gemini-flash-lite-latest');
  });

  it('falls back to individual field jobs when batch JSON output is malformed', async () => {
    const titleJob: TranslationJob = {
      id: 'job-title',
      entity_type: 'promotion_campaign',
      entity_key: 'camp-1',
      field: 'title',
      locale: 'zh-CN',
      source_hash: sourceHash('Heritage Walk KL'),
      attempts: 1,
      lease_token: 'lease-title',
    };
    const summaryJob: TranslationJob = {
      id: 'job-summary',
      entity_type: 'promotion_campaign',
      entity_key: 'camp-1',
      field: 'summary',
      locale: 'zh-CN',
      source_hash: sourceHash('City heritage trail.'),
      attempts: 1,
      lease_token: 'lease-summary',
    };
    const loadSource = vi.fn(async (target: TranslationJob) => (
      target.field === 'title'
        ? { entityType: 'promotion_campaign' as const, entityId: 'camp-1', field: 'title' as const, sourceText: 'Heritage Walk KL' }
        : { entityType: 'promotion_campaign' as const, entityId: 'camp-1', field: 'summary' as const, sourceText: 'City heritage trail.' }
    ));
    const complete = vi.fn().mockResolvedValue(true);
    const generate = vi.fn()
      .mockResolvedValueOnce({ available: true, provider: 'gemini', model: 'gemini-flash-lite-latest', content: 'not valid json' })
      .mockResolvedValueOnce({ available: true, provider: 'gemini', model: 'gemini-flash-lite-latest', content: `吉隆坡古迹漫步${completionMarker}` })
      .mockResolvedValueOnce({ available: true, provider: 'gemini', model: 'gemini-flash-lite-latest', content: `城市遗产路线。${completionMarker}` });
    const deps = dependencies({ loadSource, complete, generate });

    const outcomes = await processEntityTranslationBatch([titleJob, summaryJob], deps);

    expect(outcomes).toEqual(['completed', 'completed']);
    expect(complete).toHaveBeenCalledWith(titleJob, '吉隆坡古迹漫步', 'gemini', 'gemini-flash-lite-latest');
    expect(complete).toHaveBeenCalledWith(summaryJob, '城市遗产路线。', 'gemini', 'gemini-flash-lite-latest');
  });
});
