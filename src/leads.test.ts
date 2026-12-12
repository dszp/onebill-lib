import { describe, expect, it } from 'vitest';
import { OneBillReadClient } from './readClient.js';
import { TEST_CONFIG, mockFetch } from './testkit.js';

const B = TEST_CONFIG.baseUrl;
const client = (mock: ReturnType<typeof mockFetch>) =>
  new OneBillReadClient({ ...TEST_CONFIG, fetchImpl: mock.fetchImpl });

describe('getLead', () => {
  it('reads one lead by account number', async () => {
    const mock = mockFetch({ responses: [{ body: { accountNumber: 'CLI00001', emailId: 'pat@example.com' } }] });
    await expect(client(mock).getLead('CLI00001')).resolves.toMatchObject({ emailId: 'pat@example.com' });
    expect(mock.apiCalls[0]!.url).toBe(`${B}/rest/SubscriberService/v1/leads/CLI00001`);
  });
});

describe('listAllLeads', () => {
  it('walks pages by resultSize alone (no totalCount) and reads rows under `subscriber`', async () => {
    const row = (i: number) => ({ accountNumber: `CLI${String(i).padStart(5, '0')}` });
    const mock = mockFetch({
      responses: [
        { body: { subscriber: [row(1), row(2)], resultSize: 2 } },
        { body: { subscriber: [row(3)], resultSize: 1 } },
      ],
    });
    const leads = await client(mock).listAllLeads({ pageSize: 2 });
    expect(leads.map((l) => l.accountNumber)).toEqual(['CLI00001', 'CLI00002', 'CLI00003']);
    expect(mock.apiCalls).toHaveLength(2);
    const second = new URL(mock.apiCalls[1]!.url);
    expect(second.pathname).toBe('/rest/SubscriberService/v1/leads');
    expect(second.searchParams.get('startCount')).toBe('2');
  });

  it('returns [] when the search has no rows', async () => {
    const mock = mockFetch({ responses: [{ body: { resultSize: 0 } }] });
    await expect(client(mock).listAllLeads()).resolves.toEqual([]);
  });
});
