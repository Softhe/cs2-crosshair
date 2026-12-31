import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { defaults } from '../src/model';
import type { CloudEntry } from '../src/library-sync';

// Several tabs of one account, with a mocked API that checks revisions like the server does. Requests are counted:
// an edit made in one tab must reach the server once, and must still get there when the tab that sends it is gone.
const account = '76561198000000001',
  queue = 'delli.v3.steam-library.' + account;
const favorites: CloudEntry[] = ['One', 'Two', 'Three'].map((name, i) => ({
  id: 'favorite-' + i,
  name,
  settings: { ...defaults, cl_crosshair_length: 5 + i },
}));

async function mockAccount(context: BrowserContext) {
  const state = {
    entries: favorites,
    revision: 1,
    user: account,
    calls: [] as string[],
    /** Answers a save instead of the server; undefined lets it through. */
    onSave: null as ((sender: Page) => Promise<number | undefined>) | null,
  };
  await context.route('**/entrance.js*', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: '' }),
  );
  await context.route('**/api/**', async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname;
    // A tab that closed meanwhile cannot be answered.
    const send = (status: number, json: unknown, headers = {}) =>
      route.fulfill({ status, json, headers }).catch(() => {});
    if (path === '/api/preferences') return send(200, { preferences: null, revision: 0 });
    state.calls.push(`${request.method()} ${path.replace('/api/', '')}`);
    if (path === '/api/session') return send(200, { user: { steamId: state.user }, csrfToken: state.user });
    if (request.method() === 'GET') {
      // Another account's library is empty here, so a favorite found in it can only have leaked.
      return send(
        200,
        state.user === account
          ? { revision: state.revision, entries: state.entries }
          : { revision: 0, entries: [] },
      );
    }
    const body = request.postDataJSON() as { revision: number; entries: CloudEntry[] };
    const status = await state.onSave?.(request.frame().page());
    if (status) return send(status, {}, status === 429 ? { 'Retry-After': '2' } : {});
    if (request.headers()['x-csrf-token'] !== state.user) return send(403, {});
    if (body.revision !== state.revision)
      return send(409, { revision: state.revision, entries: state.entries });
    state.entries = body.entries;
    state.revision++;
    return send(200, { revision: state.revision, entries: state.entries });
  });
  const names = () => state.entries.map((entry) => entry.name);
  const saves = () => state.calls.filter((call) => call === 'PUT library').length;
  return { state, names, saves };
}
const status = (page: Page) => page.getByLabel('Library sync status', { exact: true });
async function openTabs(context: BrowserContext, count: number) {
  const tabs: Page[] = [];
  for (let i = 0; i < count; i++) {
    const page = await context.newPage();
    await page.goto('/?view=library');
    await expect(status(page)).toHaveText('Synced');
    tabs.push(page);
  }
  return tabs;
}
async function rename(page: Page, from: string, to: string) {
  await page.getByRole('button', { name: `Rename ${from}`, exact: true }).click();
  const input = page.getByLabel('Rename crosshair', { exact: true });
  await input.fill(to);
  await input.press('Enter');
}
const shows = (page: Page, name: string) =>
  expect(page.getByRole('button', { name: `Rename ${name}`, exact: true })).toBeVisible();
/** Tabs waiting for their turn to sync. */
const waiting = (page: Page) =>
  page.evaluate(async () => (await navigator.locks.query()).pending?.length ?? 0);
/** Holds saves until released, and tells when the first one arrives. */
function gate() {
  let open = () => {},
    arrive = () => {};
  const opened = new Promise<void>((resolve) => (open = resolve)),
    arrived = new Promise<void>((resolve) => (arrive = resolve));
  return { open, arrived, wait: () => (arrive(), opened) };
}

test('an edit is sent once however many tabs are open, and every tab shows it as synced', async ({
  context,
}) => {
  const { state, names } = await mockAccount(context);
  const tabs = await openTabs(context, 4);
  state.calls = [];
  await rename(tabs[0]!, 'One', 'Edited');
  for (const tab of tabs) {
    await shows(tab, 'Edited');
    await expect(status(tab)).toHaveText('Synced');
  }
  await tabs[0]!.waitForTimeout(700);
  expect(names()).toEqual(['Edited', 'Two', 'Three']);
  expect(state.calls).toEqual(['GET session', 'GET library', 'PUT library']);
  // A tab that took over the result builds its own edit on it, without a conflict.
  await rename(tabs[2]!, 'Two', 'Edited later');
  await expect.poll(names).toEqual(['Edited', 'Edited later', 'Three']);
  await tabs[0]!.waitForTimeout(700);
  expect(state.calls.filter((call) => call.startsWith('PUT'))).toHaveLength(2);
});

test('without Web Locks every tab still syncs by itself and nothing is lost', async ({ context }) => {
  await context.addInitScript(() =>
    Object.defineProperty(Navigator.prototype, 'locks', { value: undefined, configurable: true }),
  );
  const { state, names, saves } = await mockAccount(context);
  const [first, second] = await openTabs(context, 2);
  state.calls = [];
  await rename(first!, 'One', 'Edited');
  await expect.poll(names).toEqual(['Edited', 'Two', 'Three']);
  await rename(second!, 'Two', 'Edited too');
  await expect.poll(names).toEqual(['Edited', 'Edited too', 'Three']);
  for (const tab of [first!, second!]) await expect(status(tab)).toHaveText('Synced');
  expect(saves()).toBeGreaterThanOrEqual(2);
});

test('another tab sends the edit when the syncing tab closes mid-save', async ({ context }) => {
  const { state, names, saves } = await mockAccount(context);
  const [first, second] = await openTabs(context, 2);
  const save = gate();
  let sent = 0;
  // The first save never reaches the server: its tab dies while it is on the way.
  let owner: Page;
  state.onSave = async (sender) => {
    if (sent++) return undefined;
    owner = sender;
    await save.wait();
    return 503;
  };
  await rename(first!, 'One', 'Orphan');
  await save.arrived;
  await expect.poll(() => waiting(second!)).toBe(1);
  expect(saves()).toBe(1);
  // Either tab can acquire the Web Lock first, including the tab that did not edit.
  const survivor = owner! === first ? second! : first!;
  await owner!.close();
  await expect.poll(names, { timeout: 4000 }).toEqual(['Orphan', 'Two', 'Three']);
  await expect(status(survivor)).toHaveText('Synced');
  save.open();
});

test('a tab that never ends its turn is taken over and does not hold up later edits', async ({ context }) => {
  test.setTimeout(60_000);
  const { names } = await mockAccount(context);
  const [stuck, tab] = await openTabs(context, 2);
  await stuck!.evaluate((name) => {
    void navigator.locks.request(name, () => new Promise(() => {})).catch(() => {});
  }, 'delli-sync.' + account);
  await rename(tab!, 'One', 'Delayed');
  await expect.poll(names, { timeout: 25_000 }).toEqual(['Delayed', 'Two', 'Three']);
  await expect(status(tab!)).toHaveText('Synced');
  await rename(tab!, 'Two', 'Prompt');
  await expect.poll(names, { timeout: 4000 }).toEqual(['Delayed', 'Prompt', 'Three']);
});

test('an edit made in a waiting tab is sent after the running sync', async ({ context }) => {
  const { state, names } = await mockAccount(context);
  const [first, second] = await openTabs(context, 2);
  const save = gate();
  state.onSave = async () => {
    await save.wait();
    return undefined;
  };
  await rename(first!, 'One', 'From first');
  await save.arrived;
  await shows(second!, 'From first');
  await rename(second!, 'Two', 'From second');
  await shows(first!, 'From second');
  save.open();
  await expect.poll(names).toEqual(['From first', 'From second', 'Three']);
  for (const tab of [first!, second!]) await expect(status(tab)).toHaveText('Synced');
});

test('the same favorite edited in another tab during a save is not kept twice', async ({ context }) => {
  const { state, names } = await mockAccount(context);
  const [first, second] = await openTabs(context, 2);
  const save = gate();
  state.onSave = async () => {
    await save.wait();
    return undefined;
  };
  await rename(first!, 'One', 'Version one');
  await save.arrived;
  await shows(second!, 'Version one');
  await rename(second!, 'Version one', 'Version two');
  await shows(first!, 'Version two');
  save.open();
  await expect.poll(names).toEqual(['Version two', 'Two', 'Three']);
  for (const tab of [first!, second!]) await expect(status(tab)).toHaveText('Synced');
  expect(names()).toEqual(['Version two', 'Two', 'Three']);
});

test('an edit overwritten by the result of another tab is put back and sent', async ({ context }) => {
  const { state, names } = await mockAccount(context);
  const [first, second] = await openTabs(context, 2);
  const before = await first!.evaluate((key) => localStorage.getItem(key)!, queue);
  const save = gate();
  let sent = 0;
  state.onSave = async () => {
    if (sent++) return undefined;
    await save.wait();
    return 503;
  };
  await rename(second!, 'Two', 'Unseen');
  await save.arrived;
  // What the first tab writes when its sync ends in the same millisecond, before it can see that edit.
  state.entries = state.entries.map((entry) => (entry.name === 'One' ? { ...entry, name: 'Synced' } : entry));
  state.revision++;
  await first!.evaluate(
    ([key, before, snapshot]) => {
      const base = JSON.parse(snapshot!);
      localStorage.setItem(key!, JSON.stringify({ ...JSON.parse(before!), base, entries: base.entries }));
    },
    [queue, before, JSON.stringify({ revision: state.revision, entries: state.entries })],
  );
  await shows(second!, 'Synced');
  await shows(second!, 'Unseen');
  save.open();
  await expect.poll(names, { timeout: 9000 }).toEqual(['Synced', 'Unseen', 'Three']);
  for (const tab of [first!, second!]) await shows(tab, 'Unseen');
});

test('tabs wait out a 429 together and then save once', async ({ context }) => {
  const { state, names, saves } = await mockAccount(context);
  const tabs = await openTabs(context, 3);
  let refused = 0;
  state.onSave = async () => (refused++ ? undefined : 429);
  await rename(tabs[0]!, 'One', 'Patient');
  await expect.poll(() => refused).toBe(1);
  await tabs[0]!.waitForTimeout(1000);
  expect(saves()).toBe(1);
  await expect.poll(names, { timeout: 6000 }).toEqual(['Patient', 'Two', 'Three']);
  for (const tab of tabs) await expect(status(tab)).toHaveText('Synced');
  expect(saves()).toBe(2);
});

test('an edit undone after a lost reply is not mistaken for a finished sync', async ({ context }) => {
  const { state, names } = await mockAccount(context);
  const [first, second] = await openTabs(context, 2);
  // The server stores the save, but only answers with an error.
  let lost = 0;
  state.onSave = async () => {
    if (lost++) return undefined;
    state.entries = state.entries.map((entry) =>
      entry.name === 'One' ? { ...entry, name: 'Regretted' } : entry,
    );
    state.revision++;
    return 503;
  };
  // Only the first tab is left to send it, as when the others are asleep.
  await second!.close();
  await rename(first!, 'One', 'Regretted');
  await expect.poll(() => lost).toBe(1);
  await expect(status(first!)).not.toHaveText('Synced');
  await rename(first!, 'Regretted', 'One');
  await expect.poll(names).toEqual(['One', 'Two', 'Three']);
  await expect(status(first!)).toHaveText('Synced');
});

test('a save the browser sends twice does not conflict with itself', async ({ context }) => {
  const { state, names } = await mockAccount(context);
  const [tab] = await openTabs(context, 1);
  const save = gate();
  let sent = 0;
  // The first copy was stored but its reply was lost, so the second one meets a newer revision: its own.
  state.onSave = async () => {
    if (sent++) return undefined;
    state.entries = state.entries.map((entry) =>
      entry.name === 'One' ? { ...entry, name: 'Version one' } : entry,
    );
    state.revision++;
    await save.wait();
    return undefined;
  };
  await rename(tab!, 'One', 'Version one');
  await save.arrived;
  await rename(tab!, 'Version one', 'Version two');
  save.open();
  await expect.poll(names).toEqual(['Version two', 'Two', 'Three']);
  await expect(status(tab!)).toHaveText('Synced');
  expect(names()).toEqual(['Version two', 'Two', 'Three']);
});

test('switching accounts while a tab waits for its turn does not mix the libraries', async ({ context }) => {
  const { state } = await mockAccount(context);
  // Changes left from an earlier visit make the second tab wait right after its session check.
  const [first] = await openTabs(context, 1);
  const save = gate();
  state.onSave = async () => {
    await save.wait();
    return 503;
  };
  await rename(first!, 'One', 'Private');
  await save.arrived;
  const second = await context.newPage();
  await second.goto('/?view=library');
  await expect.poll(() => waiting(second)).toBe(1);
  await second.waitForTimeout(200);
  state.user = '76561198000000002';
  state.onSave = null;
  const before = state.revision;
  save.open();
  await first!.close();
  // The tab checks the session again, finds the other account and leaves the first one's queue alone.
  await expect(second.getByRole('button', { name: 'Rename Private', exact: true })).toHaveCount(0);
  const stored = await second.evaluate((key) => JSON.parse(localStorage.getItem(key)!), queue);
  expect(stored.entries.map((entry: CloudEntry) => entry.name)).toEqual(['Private', 'Two', 'Three']);
  expect(state.revision).toBe(before);
});

test('two tabs writing different edits from the same revision keep both before upload', async ({
  context,
}) => {
  const { names } = await mockAccount(context);
  const [writer, tab] = await openTabs(context, 2);
  const before = await writer!.evaluate(
    async ([key, lock]) => {
      await new Promise<void>((resolve) => {
        void navigator.locks.request(lock!, () => {
          resolve();
          return new Promise<void>(() => {});
        });
      });
      return localStorage.getItem(key!)!;
    },
    [queue, 'delli-sync.' + account],
  );
  await rename(tab!, 'Two', 'Second edit');
  // Simulate a competing write based on the snapshot read before the rename.
  await writer!.evaluate(
    ([key, raw]) => {
      const stale = JSON.parse(raw!);
      stale.entries[0].name = 'First edit';
      stale.versions = { [stale.entries[0].id]: 1 };
      localStorage.setItem(key!, JSON.stringify(stale));
    },
    [queue, before],
  );
  await shows(tab!, 'First edit');
  await shows(tab!, 'Second edit');
  await writer!.close();
  await expect.poll(names).toEqual(['First edit', 'Second edit', 'Three']);
});
