/**
 * A fake NotionSource for E2E tests. It returns raw, Notion-shaped property
 * data and runs it through the real normalizer, so E2E covers the same code
 * path as production minus the network. All data is fictional.
 */
import { extractNotionId } from '@notionhq/client';
import { AppError } from '../../src/errors.js';
import type { NotionSource, ResolvedSource, SourceSnapshot } from '../../src/notion/source.js';
import { toCells, toSchema, type RawProperty } from '../../src/notion/normalize.js';
import type { StoredRow } from '../../src/store.js';

export const JOB_SEARCH_DB_ID = '1f2e3d4c5b6a47988796a5b4c3d2e1f0';
export const JOB_SEARCH_DS_ID = 'aaaabbbb-cccc-4ddd-8eee-ffff00001111';
/** The related Contacts data source, shared with the connection. */
export const CONTACTS_DS_ID = 'cccc0000-1111-4222-8333-444455556666';
export const CONTACTS = [
  { id: 'c0', title: 'Ada Lovelace' },
  { id: 'c1', title: 'Grace Hopper' },
  { id: 'c2', title: 'Alan Turing' },
];
/** A valid-looking ID the integration "can't see". */
export const UNSHARED_DB_ID = '00000000000000000000000000000bad';

// ---- Timeline fixtures (#69): a made-up league. Eras are the bars, Games the markers, Teams the lanes. ----
export const ERAS_DB_ID = '2e2e2e2e2e2e4e2e8e2e2e2e2e2e2e2e';
export const ERAS_DS_ID = 'eeee0000-1111-4222-8333-eeeeeeee0001';
export const GAMES_DB_ID = '3a3a3a3a3a3a4a3a8a3a3a3a3a3a3a3a';
export const GAMES_DS_ID = 'aaaa0000-1111-4222-8333-aaaaaaaa0001';
/** The related Teams data source (not connected, only its titles are read). */
export const TEAMS_DS_ID = 'tttt0000-1111-4222-8333-tttttttt0001';
export const TEAMS = [
  { id: 'team-hawks', title: 'Riverton Hawks', color: '#1d3a8a', order: 2 },
  { id: 'team-bears', title: 'Port Ellis Bears', color: '#ffcc00', order: 1 },
  { id: 'team-owls', title: 'Gray Owls', color: '#6b7280', order: 3 },
];

const statusOptions = [
  { id: 's1', name: 'Applied', color: 'blue' },
  { id: 's2', name: 'Interviewing', color: 'yellow' },
  { id: 's3', name: 'Offer', color: 'green' },
  { id: 's4', name: 'Rejected', color: 'red' },
];

const properties: Record<string, RawProperty> = {
  Status: { id: 'stat', name: 'Status', type: 'status', status: { options: statusOptions } },
  Company: { id: 'title', name: 'Company', type: 'title', title: {} },
  Role: { id: 'role', name: 'Role', type: 'rich_text', rich_text: {} },
  Salary: { id: 'sal', name: 'Salary', type: 'number', number: { format: 'dollar' } },
  Applied: { id: 'appl', name: 'Applied', type: 'date', date: {} },
  Remote: { id: 'rem', name: 'Remote', type: 'checkbox', checkbox: {} },
  Posting: { id: 'url', name: 'Posting', type: 'url', url: {} },
  Tags: {
    id: 'tags',
    name: 'Tags',
    type: 'multi_select',
    multi_select: { options: [{ id: 't1', name: 'Frontend', color: 'purple' }, { id: 't2', name: 'Full stack', color: 'pink' }] },
  },
  'Days Since Applied': { id: 'days', name: 'Days Since Applied', type: 'formula', formula: { expression: '' } },
  Contacts: { id: 'rel', name: 'Contacts', type: 'relation', relation: { data_source_id: CONTACTS_DS_ID } },
  Resume: { id: 'file', name: 'Resume', type: 'files', files: {} },
  Action: { id: 'btn', name: 'Action', type: 'button', button: {} },
};

const text = (s: string) => [{ type: 'text', plain_text: s, text: { content: s } }];

function page(
  id: string,
  created: string,
  v: { company: string; role: string; status: string; salary: number | null; applied: string; remote: boolean; url: string | null; tags: string[]; days: number; contacts: number },
) {
  const opt = statusOptions.find((o) => o.name === v.status)!;
  const props: Record<string, RawProperty> = {
    Company: { id: 'title', type: 'title', title: text(v.company) },
    Role: { id: 'role', type: 'rich_text', rich_text: text(v.role) },
    Status: { id: 'stat', type: 'status', status: opt },
    Salary: { id: 'sal', type: 'number', number: v.salary },
    Applied: { id: 'appl', type: 'date', date: { start: v.applied, end: null, time_zone: null } },
    Remote: { id: 'rem', type: 'checkbox', checkbox: v.remote },
    Posting: { id: 'url', type: 'url', url: v.url },
    Tags: {
      id: 'tags',
      type: 'multi_select',
      multi_select: v.tags.map((t) => (t === 'Frontend' ? { id: 't1', name: t, color: 'purple' } : { id: 't2', name: t, color: 'pink' })),
    },
    'Days Since Applied': { id: 'days', type: 'formula', formula: { type: 'number', number: v.days } },
    Contacts: { id: 'rel', type: 'relation', relation: Array.from({ length: v.contacts }, (_, i) => ({ id: `c${i}` })), has_more: false },
    Action: { id: 'btn', type: 'button', button: {} },
    Resume: {
      id: 'file',
      type: 'files',
      files: id === 'p-1' ? [{ name: 'resume.pdf', type: 'file', file: { url: 'https://files.example.com/resume.pdf?sig=0', expiry_time: '' } }] : [],
    },
  };
  return { id, url: `https://www.notion.so/${id.replace(/-/g, '')}`, created_time: created, last_edited_time: created, properties: props };
}

const BASE_PAGES = [
  page('p-1', '2026-10-01T15:00:00.000Z', {
    company: 'Northwind Labs', role: 'Senior Frontend Engineer', status: 'Interviewing', salary: 145000,
    applied: '2026-10-01', remote: true, url: 'https://jobs.example.com/northwind', tags: ['Frontend'], days: 47, contacts: 2,
  }),
  page('p-2', '2026-10-12T15:00:00.000Z', {
    company: 'Contoso Analytics', role: 'Full Stack Developer', status: 'Applied', salary: null,
    applied: '2026-10-12', remote: false, url: null, tags: ['Full stack', 'Frontend'], days: 36, contacts: 0,
  }),
];

const LATER_PAGE = page('p-3', '2026-11-15T15:00:00.000Z', {
  company: 'Fabrikam Health', role: 'Software Engineer II', status: 'Applied', salary: 120000,
  applied: '2026-11-15', remote: true, url: 'https://jobs.example.com/fabrikam', tags: [], days: 2, contacts: 1,
});

const eraProperties: Record<string, RawProperty> = {
  Era: { id: 'title', name: 'Era', type: 'title', title: {} },
  'Start Year': { id: 'start', name: 'Start Year', type: 'number', number: { format: 'number' } },
  'End Year': { id: 'end', name: 'End Year', type: 'number', number: { format: 'number' } },
  Team: { id: 'team', name: 'Team', type: 'relation', relation: { data_source_id: TEAMS_DS_ID } },
  City: { id: 'city', name: 'City', type: 'rich_text', rich_text: {} },
  'Team Name': { id: 'tname', name: 'Team Name', type: 'rich_text', rich_text: {} },
  'Primary Color': { id: 'pcolor', name: 'Primary Color', type: 'rollup', rollup: {} },
  'Line Order': { id: 'lorder', name: 'Line Order', type: 'rollup', rollup: {} },
  Marker: { id: 'marker', name: 'Marker', type: 'formula', formula: { expression: '' } },
};

function eraPage(id: string, v: { start: number; end: number | null; team: string; city: string; name: string; marker?: string }) {
  const team = TEAMS.find((t) => t.id === v.team)!;
  const props: Record<string, RawProperty> = {
    Era: { id: 'title', type: 'title', title: text(`${v.city} ${v.name}`) },
    'Start Year': { id: 'start', type: 'number', number: v.start },
    'End Year': { id: 'end', type: 'number', number: v.end },
    Team: { id: 'team', type: 'relation', relation: [{ id: team.id }], has_more: false },
    City: { id: 'city', type: 'rich_text', rich_text: text(v.city) },
    'Team Name': { id: 'tname', type: 'rich_text', rich_text: text(v.name) },
    // Rollups of the team's Primary Color and Line Order ("show original": a list).
    'Primary Color': { id: 'pcolor', type: 'rollup', rollup: { type: 'array', array: [{ type: 'rich_text', rich_text: text(team.color) }] } },
    'Line Order': { id: 'lorder', type: 'rollup', rollup: { type: 'array', array: [{ type: 'number', number: team.order }] } },
    Marker: { id: 'marker', type: 'formula', formula: { type: 'string', string: v.marker ?? '' } },
  };
  return { id, url: `https://www.notion.so/${id}`, created_time: '2026-11-01T12:00:00.000Z', last_edited_time: '2026-11-01T12:00:00.000Z', properties: props };
}

const ERA_PAGES = [
  eraPage('era-1', { start: 1920, end: 1959, team: 'team-hawks', city: 'Riverton', name: 'Hawks' }),
  eraPage('era-2', { start: 1960, end: null, team: 'team-hawks', city: 'Lakeside', name: 'Hawks', marker: 'Moved' }),
  eraPage('era-3', { start: 1933, end: 1969, team: 'team-bears', city: 'Port Ellis', name: 'Bears' }),
  eraPage('era-4', { start: 1970, end: 1999, team: 'team-bears', city: 'Port Ellis', name: 'Grizzlies', marker: 'Renamed' }),
  eraPage('era-5', { start: 1946, end: 1951, team: 'team-owls', city: 'Gray', name: 'Owls' }),
];

const gameTypes = [
  { id: 'gt-final', name: 'Final', color: 'yellow' },
  { id: 'gt-semi', name: 'Semifinal', color: 'gray' },
];
const gameProperties: Record<string, RawProperty> = {
  Game: { id: 'title', name: 'Game', type: 'title', title: {} },
  Season: { id: 'season', name: 'Season', type: 'number', number: { format: 'number' } },
  Winner: { id: 'winner', name: 'Winner', type: 'relation', relation: { data_source_id: TEAMS_DS_ID } },
  Loser: { id: 'loser', name: 'Loser', type: 'relation', relation: { data_source_id: TEAMS_DS_ID } },
  Score: { id: 'score', name: 'Score', type: 'rich_text', rich_text: {} },
  Type: { id: 'type', name: 'Type', type: 'select', select: { options: gameTypes } },
};

function gamePage(id: string, v: { title: string; season: number; winner: string; loser: string; score: string; type: 'gt-final' | 'gt-semi' }) {
  const props: Record<string, RawProperty> = {
    Game: { id: 'title', type: 'title', title: text(v.title) },
    Season: { id: 'season', type: 'number', number: v.season },
    Winner: { id: 'winner', type: 'relation', relation: [{ id: v.winner }], has_more: false },
    Loser: { id: 'loser', type: 'relation', relation: [{ id: v.loser }], has_more: false },
    Score: { id: 'score', type: 'rich_text', rich_text: text(v.score) },
    Type: { id: 'type', type: 'select', select: gameTypes.find((t) => t.id === v.type)! },
  };
  return { id, url: `https://www.notion.so/${id}`, created_time: '2026-11-01T12:00:00.000Z', last_edited_time: '2026-11-01T12:00:00.000Z', properties: props };
}

const GAME_PAGES = [
  gamePage('game-1', { title: 'League Final 1950', season: 1950, winner: 'team-hawks', loser: 'team-bears', score: '21–14', type: 'gt-final' }),
  gamePage('game-2', { title: 'League Final 1966', season: 1966, winner: 'team-bears', loser: 'team-hawks', score: '17–10', type: 'gt-final' }),
  gamePage('game-3', { title: 'Semifinal 1949', season: 1949, winner: 'team-owls', loser: 'team-hawks', score: '7–3', type: 'gt-semi' }),
];

type RawPage = ReturnType<typeof page> & { in_trash?: boolean };

const clone = <T>(v: T): T => structuredClone(v);

function toStored(p: RawPage): StoredRow {
  return { id: p.id, url: p.url, createdTime: p.created_time, lastEditedTime: p.last_edited_time, cells: toCells(p.properties) };
}

interface Source {
  name: string;
  props: Record<string, RawProperty>;
  pages: RawPage[];
}

/**
 * An in-memory Notion for E2E. It starts with two Job Search rows (plus the
 * made-up Eras and Games databases for timelines), applies writes the way
 * Notion does (including creating new select options), and exposes test hooks
 * that change data "in Notion" behind the app's back: `addLaterRow`,
 * `externalEdit` and `externalDelete`.
 */
export class FixtureNotionSource implements NotionSource {
  private sources = new Map<string, Source>();
  private clock = Date.parse('2026-11-18T12:00:00.000Z');
  private nextId = 100;

  constructor() {
    this.reset();
  }

  reset(): void {
    this.sources = new Map([
      [JOB_SEARCH_DS_ID, { name: 'Job Search Tracker', props: clone(properties), pages: clone(BASE_PAGES) as RawPage[] }],
      [ERAS_DS_ID, { name: 'Eras', props: clone(eraProperties), pages: clone(ERA_PAGES) as RawPage[] }],
      [GAMES_DS_ID, { name: 'Games', props: clone(gameProperties), pages: clone(GAME_PAGES) as RawPage[] }],
    ]);
    this.clock = Date.parse('2026-11-18T12:00:00.000Z');
    this.nextId = 100;
    this.signatures = 0;
  }

  private source(ds: string): Source {
    const src = this.sources.get(ds);
    if (!src) throw new AppError(404, 'notion_not_found', 'not shared');
    return src;
  }

  /** The Job Search source: its schema and pages, as the older test hooks expect. */
  private get schemaProps() {
    return this.source(JOB_SEARCH_DS_ID).props;
  }
  private get pages() {
    return this.source(JOB_SEARCH_DS_ID).pages;
  }

  /** The source a page belongs to. */
  private sourceOf(pageId: string): Source {
    for (const src of this.sources.values()) if (src.pages.some((p) => p.id === pageId)) return src;
    throw new AppError(410, 'row_gone', 'That row no longer exists in Notion. Refresh to update the list.');
  }

  /** Advances the fake clock so each write gets a later last-edited time. */
  private tick(): string {
    this.clock = Math.max(this.clock + 60_000, Date.now());
    return new Date(this.clock).toISOString();
  }

  async resolve(idOrUrl: string): Promise<ResolvedSource> {
    const id = extractNotionId(idOrUrl.trim());
    if (!id) throw new AppError(400, 'invalid_id', 'That doesn’t look like a Notion database link or ID.');
    if (id.replace(/-/g, '') === JOB_SEARCH_DB_ID) return { dataSourceId: JOB_SEARCH_DS_ID, databaseId: JOB_SEARCH_DB_ID };
    if (id.replace(/-/g, '') === ERAS_DB_ID) return { dataSourceId: ERAS_DS_ID, databaseId: ERAS_DB_ID };
    if (id.replace(/-/g, '') === GAMES_DB_ID) return { dataSourceId: GAMES_DS_ID, databaseId: GAMES_DB_ID };
    throw new AppError(
      404,
      'notion_not_found',
      'Notion couldn\'t find that database. Check the ID, and make sure the database is shared with the LensIQ connection in Notion (··· menu → Connections).',
    );
  }

  async fetchSchema(ds: string = JOB_SEARCH_DS_ID): Promise<SourceSnapshot> {
    const src = this.source(ds);
    return { name: src.name, schema: toSchema(src.props) };
  }

  async fetchRows(ds: string = JOB_SEARCH_DS_ID): Promise<StoredRow[]> {
    return this.source(ds).pages.filter((p) => !p.in_trash).map(toStored);
  }

  async fetchChangedRows(ds: string, sinceIso: string): Promise<StoredRow[]> {
    return this.source(ds).pages.filter((p) => !p.in_trash && p.last_edited_time >= sinceIso).map(toStored);
  }

  private find(pageId: string): RawPage {
    const p = this.sourceOf(pageId).pages.find((x) => x.id === pageId);
    if (!p) throw new AppError(410, 'row_gone', 'That row no longer exists in Notion. Refresh to update the list.');
    if (p.in_trash) throw new AppError(410, 'row_trashed', 'That row was deleted in Notion. Refresh to update the list.');
    return p;
  }

  private signatures = 0;

  async fetchRow(pageId: string): Promise<StoredRow> {
    const p = this.find(pageId);
    // Like Notion, every read signs hosted file URLs afresh.
    const files = p.properties.Resume as RawProperty | undefined;
    for (const f of files?.files ?? []) if (f.file) f.file.url = f.file.url.replace(/sig=\d+/, `sig=${++this.signatures}`);
    return toStored(p);
  }

  /** Titles of the related Contacts and Teams data sources; anything else isn't shared. */
  async fetchTitles(dataSourceId: string): Promise<{ id: string; title: string }[]> {
    if (dataSourceId === CONTACTS_DS_ID) return CONTACTS.map((c) => ({ ...c }));
    if (dataSourceId === TEAMS_DS_ID) return TEAMS.map((t) => ({ id: t.id, title: t.title }));
    throw new AppError(404, 'notion_not_found', 'not shared');
  }

  /** Applies a Notion `properties` payload (keyed by property ID) to a page. */
  private apply(p: RawPage, payload: Record<string, unknown>, props = this.sourceOf(p.id).props): void {
    for (const [propId, value] of Object.entries(payload)) {
      const schemaEntry = Object.entries(props).find(([, sp]) => sp.id === propId);
      if (!schemaEntry) throw new AppError(400, 'notion_validation', `Notion rejected the change: unknown property ${propId}`);
      const [name, sp] = schemaEntry;
      const v = (value as Record<string, any>)[sp.type];
      const resolveOption = (o: { id?: string; name?: string }) => {
        const options: any[] = sp[sp.type].options;
        let opt = options.find((x) => (o.id ? x.id === o.id : x.name === o.name));
        if (!opt) {
          if (sp.type === 'status' || !o.name) throw new AppError(400, 'notion_validation', 'Notion rejected the change: invalid option');
          opt = { id: `opt-${this.nextId++}`, name: o.name, color: 'default' };
          options.push(opt);
        }
        return { ...opt };
      };
      let raw: unknown = v;
      if (sp.type === 'title' || sp.type === 'rich_text') {
        raw = (v as any[]).map((t) => ({
          type: 'text',
          plain_text: t.text.content,
          text: { content: t.text.content },
          ...(t.annotations ? { annotations: t.annotations } : {}),
        }));
      } else if (sp.type === 'select' || sp.type === 'status') {
        raw = v ? resolveOption(v) : null;
      } else if (sp.type === 'multi_select') {
        raw = (v as any[]).map(resolveOption);
      } else if (sp.type === 'relation') {
        raw = (v as { id: string }[]).map((r) => ({ id: r.id }));
      } else if (sp.type === 'date') {
        raw = v ? { start: v.start, end: v.end ?? null, time_zone: null } : null;
      }
      p.properties[name] = { id: propId, type: sp.type, [sp.type]: raw } as RawProperty;
    }
    p.last_edited_time = this.tick();
  }

  async updateRow(pageId: string, props: Record<string, unknown>): Promise<StoredRow> {
    const p = this.find(pageId);
    this.apply(p, props);
    return toStored(p);
  }

  async createRow(ds: string, props: Record<string, unknown>): Promise<StoredRow> {
    if (ds !== JOB_SEARCH_DS_ID) {
      // Other sources: a blank page with the given properties.
      const src = this.source(ds);
      const created = this.tick();
      const p = { id: `p-new-${this.nextId++}`, url: 'https://www.notion.so/new', created_time: created, last_edited_time: created, properties: {} } as unknown as RawPage;
      this.apply(p, props, src.props);
      src.pages.push(p);
      return toStored(p);
    }
    const created = this.tick();
    const p = page(`p-new-${this.nextId++}`, created, {
      company: '', role: '', status: 'Applied', salary: null, applied: '', remote: false, url: null, tags: [], days: 0, contacts: 0,
    }) as RawPage;
    p.properties.Applied = { id: 'appl', type: 'date', date: null } as RawProperty;
    p.properties['Days Since Applied'] = { id: 'days', type: 'formula', formula: { type: 'number', number: null } } as RawProperty;
    this.apply(p, props, this.schemaProps);
    p.created_time = created;
    this.pages.push(p);
    return toStored(p);
  }

  async trashRow(pageId: string): Promise<void> {
    this.find(pageId).in_trash = true;
  }

  // ---- Test hooks: changes made "in Notion", outside LensIQ ----

  /** Adds the Fabrikam row, as if someone added it in Notion. */
  addLaterRow(): void {
    if (this.pages.some((p) => p.id === LATER_PAGE.id)) return;
    const p = clone(LATER_PAGE) as RawPage;
    p.last_edited_time = this.tick();
    this.pages.push(p);
  }

  /** Sets a property by name with a raw Notion value payload (in whichever source holds the page). */
  externalEdit(pageId: string, propName: string, notionValue: unknown): void {
    const sp = this.sourceOf(pageId).props[propName];
    if (!sp) throw new Error(`No property ${propName}`);
    this.apply(this.find(pageId), { [sp.id]: { [sp.type]: notionValue } });
  }

  externalDelete(pageId: string): void {
    this.find(pageId).in_trash = true;
  }
}
