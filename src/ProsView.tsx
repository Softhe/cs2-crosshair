import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Download, Link, Pencil, Search, Star, Users } from 'lucide-react';
import { Preview } from './Preview';
import { Select } from './components/Choice';
import type { Settings } from './model';
import { settingsKey } from './storage';
import { ALL_ROLES, filterPros, proSettings, roleList, type ProCrosshair } from './pro-crosshairs';
import data from './pro-crosshairs.json';

/** Below this width the detail panel sits under the list (style.css `.collection-layout`). */
const SINGLE_COLUMN = '(max-width: 820px)';

/** Rows drawn at a time. Each row has its own canvas, so the full list of ~1000 is not drawn at once. */
export const PAGE_SIZE = 40;

const { players, source, updated } = data as { players: ProCrosshair[]; source: string; updated: string };
const roles = roleList(players);
const roleOptions = [
  { value: ALL_ROLES, label: 'All roles' },
  ...roles.map((role, i) => ({ value: i + 1, label: role })),
];
const sourceName = new URL(source).hostname;
const updatedLabel = new Date(updated + 'T00:00:00Z').toLocaleDateString('en', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  timeZone: 'UTC',
});

type Props = {
  onCopy: (text: string, label: string) => void;
  onCopyLink: (settings: Settings) => void;
  onDownload: (name: string, settings: Settings) => void;
  onCompare: (s: Settings) => void;
  onEdit: (name: string, settings: Settings) => void;
  onSave: (name: string, settings: Settings) => void;
  /** Settings keys of crosshairs already in the library, to mark saved pros. */
  savedKeys: ReadonlySet<string>;
};

export default function ProsView(p: Props) {
  const [search, setSearch] = useState('');
  const [role, setRole] = useState(ALL_ROLES);
  const [shown, setShown] = useState(PAGE_SIZE);
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  // Typing filters ~1000 rows; deferring keeps the field responsive on slow phones.
  const query = useDeferredValue(search);
  // In one column the details are below the whole list; picking a player takes the user to them.
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const [reveal, setReveal] = useState(0);
  useEffect(() => {
    if (!reveal || !matchMedia(SINGLE_COLUMN).matches) return;
    const heading = detailHeading.current;
    if (!heading) return;
    heading.scrollIntoView({
      block: 'start',
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
    heading.focus({ preventScroll: true });
  }, [reveal]);
  const visible = useMemo(() => filterPros(players, query, roles[role - 1] ?? null), [query, role]);
  const selected =
    visible.find((pro) => pro.slug === selectedSlug) ??
    players.find((pro) => pro.slug === selectedSlug) ??
    visible[0];
  const selectedSettings = selected ? proSettings(selected) : null;
  const isSaved = (settings: Settings) => p.savedKeys.has(settingsKey(settings));

  function filterChanged(update: () => void) {
    update();
    setShown(PAGE_SIZE);
  }

  return (
    <main className="collection-page pros-page" aria-label="Pro crosshairs">
      <div className="collection-heading">
        <div>
          <p className="eyebrow">Pro players</p>
          <h1>Pro crosshairs</h1>
          <p className="intro">
            CS2 share codes for {players.length} professional players. Preview one, copy its code, or open it
            in the editor.
          </p>
        </div>
        <span className="collection-count">{players.length} players</span>
      </div>
      <div className="collection-layout">
        <section className="collection-list-panel" aria-label="Pro player list">
          <div className="library-tools">
            <div className="search-box">
              <Search size={16} />
              <input
                type="search"
                aria-label="Search pro players"
                value={search}
                onChange={(e) => filterChanged(() => setSearch(e.target.value))}
                placeholder="Search player or team"
              />
            </div>
            <div className="pros-role-filter">
              <Select
                id="pros-role"
                label="Role filter"
                value={role}
                options={roleOptions}
                onChange={(value) => filterChanged(() => setRole(value))}
              />
            </div>
          </div>
          <p className="section-note" aria-live="polite">
            {visible.length === players.length
              ? `Showing all ${players.length} players, in ${sourceName}'s order.`
              : `${visible.length} of ${players.length} players match.`}
          </p>
          <div className="collection-list">
            {visible.slice(0, shown).map((pro) => {
              const decoded = proSettings(pro);
              const settings = 'settings' in decoded ? decoded.settings : null;
              return (
                <article
                  className={`library-item ${selected?.slug === pro.slug ? 'selected' : ''}`}
                  key={pro.slug}
                >
                  <button
                    className="library-preview"
                    aria-label={`Preview ${pro.player}`}
                    aria-pressed={selected?.slug === pro.slug}
                    onClick={() => {
                      setSelectedSlug(pro.slug);
                      setReveal((n) => n + 1);
                    }}
                  >
                    {settings && <Preview settings={settings} zoom={2} decorative fit />}
                  </button>
                  <div className="library-info">
                    <strong>{pro.player}</strong>
                    <span className="pro-meta">
                      {[pro.team, pro.role].filter(Boolean).join(' · ')}
                      {settings && isSaved(settings) && <span className="library-badge favorite">Saved</span>}
                    </span>
                  </div>
                  {settings && (
                    <div className="library-item-actions">
                      <button
                        aria-label={`Edit ${pro.player}'s crosshair`}
                        title="Open in the editor"
                        onClick={() => p.onEdit(pro.player, settings)}
                      >
                        Edit
                      </button>
                      <button
                        className="icon-button"
                        aria-label={`Copy ${pro.player}'s code`}
                        title="Copy CS2 code"
                        onClick={() => p.onCopy(pro.code, `${pro.player}'s code`)}
                      >
                        <Copy size={16} />
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
            {!visible.length && (
              <div className="empty-library">
                <Users size={32} />
                <h2>No matching players.</h2>
                <p>Try another nickname or team, or clear the filters.</p>
                <button
                  onClick={() =>
                    filterChanged(() => {
                      setSearch('');
                      setRole(ALL_ROLES);
                    })
                  }
                >
                  Clear filters
                </button>
              </div>
            )}
          </div>
          {visible.length > shown && (
            <button className="quiet-button full pros-more" onClick={() => setShown((n) => n + PAGE_SIZE)}>
              Show {Math.min(PAGE_SIZE, visible.length - shown)} more ({visible.length - shown} left)
            </button>
          )}
          <p className="section-note pros-source">
            Player list from{' '}
            <a href={source} target="_blank" rel="noopener noreferrer">
              {sourceName}
            </a>
            , updated {updatedLabel}. Pros publish old CSGO codes; these were converted to CS2 codes assuming
            a 1080p screen, so pixel sizes are approximate. Check the result in game.
          </p>
        </section>
        <section className="selected-crosshair" aria-label="Selected pro crosshair">
          {selected && selectedSettings && 'settings' in selectedSettings ? (
            <>
              <h2 ref={detailHeading} tabIndex={-1}>
                {selected.player}
              </h2>
              <p className="pro-selected-meta">
                {[selected.team, selected.role].filter(Boolean).join(' · ')}
              </p>
              <div className="collection-map">
                <Preview settings={selectedSettings.settings} zoom={2} fit paused />
              </div>
              <label className="field-label" htmlFor="pro-code">
                CS2 share code
              </label>
              <textarea
                id="pro-code"
                className="selected-code"
                aria-label="Selected pro crosshair code"
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.currentTarget.focus();
                  e.currentTarget.select();
                }}
                onFocus={(e) => e.currentTarget.select()}
                value={selected.code}
                readOnly
              />
              <button className="primary-button full" onClick={() => p.onCopy(selected.code, 'Share code')}>
                <Copy size={16} />
                Copy code
              </button>
              <div className="split-actions selected-exports">
                <button onClick={() => p.onCopyLink(selectedSettings.settings)}>
                  <Link size={15} />
                  Copy link
                </button>
                <button onClick={() => p.onDownload(selected.player, selectedSettings.settings)}>
                  <Download size={15} />
                  Download .cfg
                </button>
              </div>
              <div className="split-actions pros-selected-actions">
                <button
                  disabled={isSaved(selectedSettings.settings)}
                  onClick={() => p.onSave(selected.player, selectedSettings.settings)}
                >
                  <Star size={15} />
                  {isSaved(selectedSettings.settings) ? 'In your library' : 'Save to library'}
                </button>
                <button onClick={() => p.onEdit(selected.player, selectedSettings.settings)}>
                  <Pencil size={15} />
                  Edit crosshair
                </button>
              </div>
              <button className="quiet-button full" onClick={() => p.onCompare(selectedSettings.settings)}>
                Compare with current
              </button>
            </>
          ) : (
            <p className="section-note">Select a player to preview their crosshair here.</p>
          )}
        </section>
      </div>
    </main>
  );
}
