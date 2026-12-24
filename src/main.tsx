import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowUpDown, Crosshair, Copy, Download } from 'lucide-react';
import { studioStart, commands, safeAlias, type Settings } from './model';
import { encode } from './codec';
import { downloadConfig } from './config-export';
import { copyText } from './clipboard';
import { read, settingsKey, write, type Saved } from './storage';
import { useLibrarySync } from './library-sync';
import { guestBlocked, GUEST_KEY, loadLibrary, originals } from './library-recovery';
import { usePreferenceSync } from './preference-sync';
import {
  backupFile,
  BACKUP_MAX_BYTES,
  backupMergeMessage,
  mergeBackupDetails,
  parseBackup,
  type BackupMerge,
} from './library-backup';
import { LibraryView } from './LibraryView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { download, initial, message, savedDraft } from './startup';
import { useUndo } from './useUndo';
import { usePreviousDraft } from './usePreviousDraft';
import { useToast } from './useToast';
import { usePreviewState } from './usePreviewState';
import { useFavorites } from './useFavorites';
import { useImport } from './useImport';
import { SHEET_QUERY, useTransferSheet } from './useTransferSheet';
import { Header, type View } from './components/Header';
import { ImportBar } from './components/ImportBar';
import { MapPreview } from './components/MapPreview';
import { SaveFavorite } from './components/SaveFavorite';
import { SettingsList } from './components/SettingsList';
import { Dialogs } from './components/Dialogs';
import { Toast } from './components/Toast';

import './tokens.css';
import './style.css';
import './layout.css';
import './steam-account.css';
import './controls.css';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/jetbrains-mono/latin-400.css';

// The pro list carries ~1000 players' data; load it only when the tab opens.
class DownloadError extends Error {}
const ProsView = lazy(() =>
  import('./ProsView').catch((cause: unknown) => {
    throw new DownloadError('View could not be downloaded.', { cause });
  }),
);

const viewFromUrl = (): View => {
  const view = new URLSearchParams(location.search).get('view');
  return view === 'library' || view === 'pros' ? view : 'editor';
};

function App() {
  const [start] = useState(initial);
  const [s, setSettings] = useState(start.settings);
  const [editingId, setEditingId] = useState<string | null>(null);
  const undoHistory = useUndo(s, editingId);
  const drafts = usePreviousDraft(start.settings, !!start.linked);
  const previous = drafts.previous;
  const [reference, setReference] = useState<Settings | null>(null);
  const [holding, setHolding] = useState(false);
  const [showReference, setShowReference] = useState(false);
  function compare(settings: Settings) {
    undoHistory.endGroup();
    setReference({ ...settings });
    setShowReference(true);
    setView('editor');
    window.scrollTo(0, 0);
  }
  function navigationUrl() {
    const url = new URL(location.href);
    if (/^\/cs/i.test(url.pathname)) url.pathname = '/';
    for (const key of ['code', 'crosshair', 'settings']) url.searchParams.delete(key);
    return url;
  }
  function clearLink() {
    const url = navigationUrl();
    if (url.href !== location.href) history.replaceState(history.state, '', url);
  }
  const edited = useRef(false);
  function beginEdit() {
    if (!edited.current) clearLink();
    edited.current = true;
    setHolding(false);
    setShowReference(false);
  }

  const [alias, setAlias] = useState(() => read<string>('alias', ''));
  let aliasError = '';
  try {
    safeAlias(alias);
  } catch (e) {
    aliasError = message(e);
  }
  const code = useMemo(() => encode(s), [s]);

  const { toast, toastTone, toastAction, notify, setToast } = useToast(() => {
    const steamFailed = new URLSearchParams(location.search).get('steam') === 'failed';
    return {
      text: steamFailed
        ? 'Steam sign-in was not completed. Try again using the Steam button in the header.'
        : (start.error ?? start.note ?? ''),
      tone: start.error || steamFailed ? 'error' : start.note ? 'warning' : 'info',
    };
  });
  const preview = usePreviewState(s.cl_crosshair_screen_height, notify);

  const [modal, setModal] = useState<'help' | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const modalTrigger = useRef<HTMLElement | null>(null);
  function openModal(kind: 'help', trigger: HTMLElement) {
    modalTrigger.current = trigger;
    setModal(kind);
  }
  useEffect(() => {
    if (!modal) return;
    const trigger = modalTrigger.current ?? document.activeElement;
    dialogRef.current?.showModal();
    return () => {
      dialogRef.current?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, [modal]);

  const [guestLibrary, setGuestLibrary] = useState<Saved[]>(loadLibrary);
  const sync = useLibrarySync(guestLibrary, setGuestLibrary);
  const { library, setLibrary } = sync;
  useEffect(() => {
    // Once per problem: a stored copy is announced when it is made, a missing one until it is resolved.
    const blocked = guestBlocked() !== null,
      copies = originals(GUEST_KEY).length;
    if (blocked || copies > read<number>('library-copies-seen', 0))
      notify('Some saved crosshairs could not be read. Open Library to see your options.', 'error');
    write('library-copies-seen', copies);
  }, []);
  const preferenceSync = usePreferenceSync(
    sync.user?.steamId ?? null,
    preview.gameViewPreference,
    preview.setGameViewPreference,
    sync.csrf,
    sync.sessionState === 'checking',
  );

  const [view, setViewState] = useState<View>(viewFromUrl);
  function setView(next: View) {
    if (next === view) return;
    setViewState(next);
    // A forward navigation can be reloaded before popstate runs. Never copy a one-time import into it.
    const url = navigationUrl();
    if (next !== 'editor') url.searchParams.set('view', next);
    else url.searchParams.delete('view');
    history.pushState(null, '', url.pathname + url.search + url.hash);
  }
  useEffect(() => {
    const onPop = () => {
      if (edited.current) clearLink();
      setViewState(viewFromUrl());
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  function change(key: string, value: number) {
    // Grouped by setting, so dragging a slider is one undo step rather than one per pixel.
    beginEdit();
    undoHistory.push(s, key);
    setSettings((prev) => ({ ...prev, [key]: value }));
  }
  /** Replace the crosshair with another one. A favorite being edited is released, so Update cannot overwrite it. */
  function load(settings: Settings) {
    beginEdit();
    drafts.replacing(s);
    undoHistory.push(s, undefined, false, true);
    setSettings({ ...settings });
    setEditingId(null);
  }
  /** Moving across a load restores what was being edited there, unless that favorite is gone by now. */
  function restoreTarget(target: string | null | undefined) {
    if (target === undefined) return;
    setEditingId(library.some((item) => item.favorite && item.id === target) ? target : null);
  }
  function redo() {
    beginEdit();
    undoHistory.redo((value, target) => {
      setSettings(value);
      restoreTarget(target);
    });
  }
  function reset() {
    load({ ...studioStart });
    notify('Crosshair reset to the studio defaults.', 'success');
  }
  function goBack() {
    beginEdit();
    undoHistory.goBack((value, target) => {
      setSettings(value);
      restoreTarget(target);
      if (previous && settingsKey(value) === settingsKey(previous)) drafts.drop(previous);
    });
  }

  const favorites = useFavorites({
    s,
    alias,
    aliasError,
    setAlias,
    editingId,
    setEditingId,
    sync,
    notify,
    load,
    openEditor: () => {
      setView('editor');
      window.scrollTo({ top: 0, behavior: 'instant' });
    },
  });
  const sheet = useTransferSheet();
  // The sheet belongs to the editor. Leaving it (a header tab or browser Back) closes the sheet,
  // which also lifts the inert it put on the header and footer.
  useEffect(() => {
    if (view !== 'editor') sheet.hide();
  }, [view]);
  const imports = useImport({
    s,
    code,
    apply: (settings, review) => {
      load(settings);
      favorites.remember(settings);
      // Show the imported crosshair in the preview instead of keeping the sheet over it,
      // unless the sheet still holds conversion notes or alias choices to read.
      if (!review) sheet.hide();
    },
    onBackup: (text) => restoreBackupText(text),
    setModal,
    notify,
  });

  const [rating, setRating] = useState(() => read<number>('rating', 0));
  const [note, setNote] = useState(() => read<string>('feedback-note', ''));
  const backupInput = useRef<HTMLInputElement>(null);
  const cfgInput = useRef<HTMLInputElement>(null);

  const [draftSaved, setDraftSaved] = useState(() => {
    try {
      return !!window.localStorage;
    } catch {
      return false;
    }
  });
  useEffect(() => {
    if (!edited.current) return;
    let pending = true;
    function flush() {
      if (!pending) return;
      pending = false;
      if (drafts.keep()) setDraftSaved(write('draft', s));
      else if (!drafts.uncopied)
        notify('Your changes are not being saved, to protect your previous draft. See the preview.', 'error');
    }
    if (!(document.activeElement instanceof HTMLInputElement && document.activeElement.type === 'range')) {
      flush();
      return;
    }
    const timer = setTimeout(flush, 200);
    function hide() {
      if (document.hidden) flush();
    }
    window.addEventListener('pagehide', flush);
    window.addEventListener('pointerup', flush);
    window.addEventListener('keyup', flush);
    document.addEventListener('visibilitychange', hide);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('pointerup', flush);
      window.removeEventListener('keyup', flush);
      document.removeEventListener('visibilitychange', hide);
    };
    // Discarding a draft that could not be copied resumes saving without another edit.
  }, [s, drafts.covering]);
  useEffect(() => {
    write('alias', alias);
  }, [alias]);
  useEffect(() => {
    document
      .querySelector('meta[name=theme-color]')
      ?.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--back').trim());
  }, []);

  async function copy(text: string, label: string) {
    if (await copyText(text)) notify(`${label} copied.`, 'success');
    else notify('Clipboard access failed. Select and copy the text manually.', 'error');
  }
  function showAliasField() {
    const panel = document.querySelector<HTMLDetailsElement>('.export-advanced');
    if (panel) panel.open = true;
    document.getElementById('alias')?.focus();
  }
  // In the sheet layout the alias field is hidden until the sheet opens; focus it once it has.
  const aliasFocusPending = useRef(false);
  useEffect(() => {
    if (!sheet.open || !aliasFocusPending.current) return;
    aliasFocusPending.current = false;
    showAliasField();
  }, [sheet.open]);
  /** Save sits under the settings; this opens it from the export row and puts the cursor in the name field. */
  function openSave() {
    sheet.hide();
    // After the sheet has closed and handed focus back, so the name field keeps it.
    requestAnimationFrame(() => {
      const disclosure = document.querySelector<HTMLDetailsElement>('.save-disclosure');
      if (!disclosure) return;
      disclosure.open = true;
      const name = document.getElementById('saved-name') as HTMLInputElement | null;
      name?.focus({ preventScroll: true });
      // The suggested name is selected, so typing replaces it.
      name?.select();
      name?.scrollIntoView({
        block: 'center',
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      });
    });
  }
  function exportCfg() {
    if (aliasError) {
      if (matchMedia(SHEET_QUERY).matches && !sheet.open) {
        aliasFocusPending.current = true;
        sheet.show();
      } else showAliasField();
      notify(aliasError, 'error');
      return;
    }
    download(downloadConfig(s, alias), alias.trim() ? `crosshair_${alias.trim()}.cfg` : 'crosshair.cfg');
    notify('Config downloaded.', 'success');
  }
  function shareLinkFor(settings: Settings) {
    const url = new URL('/', location.origin);
    url.searchParams.set('code', encode(settings));
    url.searchParams.set('settings', JSON.stringify(settings));
    return url.toString();
  }
  const shareLink = () => shareLinkFor(s);
  /** Download a named crosshair as a config named after it, with a matching alias when the name allows one. */
  function exportNamed(name: string, settings: Settings) {
    let itemAlias = name
      .trim()
      .replace(/[^A-Za-z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48);
    if (/^[0-9]/.test(itemAlias)) itemAlias = ('_' + itemAlias).slice(0, 48);
    try {
      safeAlias(itemAlias);
    } catch {
      itemAlias = '';
    }
    download(downloadConfig(settings, itemAlias), itemAlias ? `crosshair_${itemAlias}.cfg` : 'crosshair.cfg');
    notify(itemAlias ? `Config downloaded as crosshair_${itemAlias}.cfg.` : 'Config downloaded.', 'success');
  }
  /** Open a pro's crosshair in the editor as a fresh draft named after the player. */
  function editNamed(name: string, settings: Settings) {
    load(settings);
    // When these settings are already a favorite, the save panel describes that entry, so show its name
    // (set here too, because the sync effect in useFavorites does not re-run if the editor already held them).
    const key = settingsKey(settings);
    favorites.setSavedName(
      library.find((item) => item.favorite && settingsKey(item.settings) === key)?.name ?? name,
    );
    favorites.remember(settings, name);
    setView('editor');
    window.scrollTo({ top: 0, behavior: 'instant' });
    notify(`${name}'s crosshair loaded.`);
  }
  const savedKeys = useMemo(
    () => new Set(library.filter((item) => item.favorite).map((item) => settingsKey(item.settings))),
    [library],
  );

  async function restoreBackup(file: File) {
    try {
      if (file.size > BACKUP_MAX_BYTES) throw Error('Backup is too large.');
      restoreBackupText(await file.text());
    } catch (error) {
      notify(message(error), 'error');
    }
  }
  /** Merge a backup into the library. Throws a message fit to show when the backup is invalid or cannot be saved. */
  function restoreBackupText(text: string) {
    let entries: Saved[], unreadable: number;
    try {
      ({ entries, unreadable } = parseBackup(text));
    } catch (error) {
      throw Error(error instanceof SyntaxError ? 'This backup is not valid JSON.' : message(error));
    }
    let result: BackupMerge | undefined;
    if (
      !setLibrary((prev) => {
        result = mergeBackupDetails(prev, entries);
        return result.library;
      })
    )
      throw Error('Backup could not be saved. Free browser storage and try again.');
    const report = backupMergeMessage(result!, unreadable);
    notify(report.text, report.tone);
  }

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (view !== 'editor' || modal || !(event.ctrlKey || event.metaKey)) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        // In the import box the shortcut belongs to the text typed there, not to the crosshair it would replace.
        const importing =
          imports.importDraft !== null && (event.target as Element | null)?.id === 'import-text';
        if (importing) imports.doImport();
        else void copy(commands(s), 'Console commands');
      } else if (['y', 'z'].includes(event.key.toLowerCase()) && !event.altKey) {
        // Text fields keep their own undo; sliders, selects and the page undo the crosshair.
        const target = event.target;
        const typing =
          target instanceof HTMLTextAreaElement ||
          (target instanceof HTMLInputElement && !['range', 'checkbox', 'color'].includes(target.type)) ||
          (target instanceof HTMLElement && target.isContentEditable);
        const forward = event.shiftKey || event.key.toLowerCase() === 'y';
        if (typing || !(forward ? undoHistory.canRedo : undoHistory.canUndo)) return;
        event.preventDefault();
        if (forward) redo();
        else goBack();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  });

  const validPath =
    location.pathname === '/' ||
    location.pathname === '/custom' ||
    // Chat apps and phones lower-case the prefix of a pasted link.
    (/^\/(CS[A-Za-z0-9]{44}|CSGO(-[A-Za-z0-9]{5}){5})$/i.test(location.pathname) && !start.error);
  useEffect(() => {
    const url = new URL(location.href);
    const legacyPath = url.pathname === '/custom';
    const failedSignIn = url.searchParams.getAll('steam').includes('failed');
    if (!legacyPath && !failedSignIn) return;
    if (legacyPath) url.pathname = '/';
    url.searchParams.delete('steam', 'failed');
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  }, []);
  if (!validPath)
    return (
      <main className="not-found">
        <Crosshair size={52} />
        <h1>Crosshair not found</h1>
        <p>This link does not point to a crosshair.</p>
        <a href="/">Open the studio</a>
      </main>
    );

  return (
    <>
      <Header
        view={view}
        setView={setView}
        favorites={library.filter((item) => item.favorite).length}
        onGuide={(trigger) => openModal('help', trigger)}
        sync={sync}
      />
      {view === 'editor' && (
        <main
          aria-label="Crosshair editor"
          className={`workspace combined-transfer ${preview.previewExpanded ? 'preview-expanded' : ''}`}
        >
          <h1 className="sr-only">Crosshair editor</h1>
          <ImportBar
            code={code}
            importText={imports.importText}
            importDraft={imports.importDraft}
            importError={imports.importError}
            legacyHeight={imports.legacyHeight}
            s={s}
            clipboardRequest={imports.clipboardRequest}
            cfgInput={cfgInput}
            setImportText={imports.setImportText}
            setImportError={imports.setImportError}
            setLegacyHeight={imports.setLegacyHeight}
            setModal={setModal}
            pasteCode={imports.pasteCode}
            importFile={(file) => void imports.importFile(file)}
            aliasChoices={imports.aliasChoices}
            chooseAlias={imports.chooseAlias}
            conversionNotes={imports.conversionNotes}
            setConversionNotes={imports.setConversionNotes}
            doImport={imports.doImport}
            load={load}
            remember={favorites.remember}
            notify={notify}
            copy={copy}
            setToast={setToast}
            alias={alias}
            aliasError={aliasError}
            setAlias={setAlias}
            shareLink={shareLink}
            exportCfg={exportCfg}
            onSave={openSave}
            sheetOpen={sheet.open}
            closeSheet={sheet.hide}
          />
          <MapPreview
            s={(holding ? !showReference : showReference) && reference ? reference : s}
            controls={
              <div className="compare-row">
                {previous && (
                  <button
                    onClick={() => {
                      load(previous);
                      drafts.drop(previous);
                    }}
                  >
                    Restore previous draft
                  </button>
                )}
                {previous && drafts.lasting && (
                  <button onClick={() => drafts.drop(previous)}>Discard previous draft</button>
                )}
                {previous && drafts.uncopied && (
                  <p className="draft-state error-text" role="alert">
                    Browser storage has no room to copy your previous draft. It is still saved, but your new
                    changes are not. Download it, then discard it to save your changes.{' '}
                    <button onClick={() => download(downloadConfig(previous, ''), 'previous-crosshair.cfg')}>
                      Download previous draft
                    </button>
                  </p>
                )}
                {!reference ? (
                  <button
                    onClick={() => {
                      undoHistory.endGroup();
                      setReference({ ...s });
                    }}
                  >
                    Set as reference
                  </button>
                ) : (
                  <>
                    <button aria-pressed={showReference} onClick={() => setShowReference(!showReference)}>
                      {showReference ? 'Showing B · View current A' : 'Showing A · View reference B'}
                    </button>
                    {showReference && <small>Edits and exports use A.</small>}
                    <button
                      onPointerDown={(event) => {
                        event.currentTarget.setPointerCapture(event.pointerId);
                        setHolding(true);
                      }}
                      onLostPointerCapture={() => setHolding(false)}
                      onBlur={() => setHolding(false)}
                      onKeyDown={(event) => {
                        if (event.key === ' ') setHolding(true);
                      }}
                      onKeyUp={() => setHolding(false)}
                    >
                      Hold to compare
                    </button>
                    <button
                      onClick={() => {
                        load(reference);
                        setReference(s);
                      }}
                    >
                      Swap A/B
                    </button>
                    <button
                      onClick={() => {
                        setReference(null);
                        setShowReference(false);
                      }}
                    >
                      End comparison
                    </button>
                  </>
                )}
              </div>
            }
            retry={preferenceSync.retry}
            accept={preferenceSync.accept}
            redo={redo}
            canRedo={undoHistory.canRedo}
            map={preview.map}
            setMap={preview.setMap}
            zoom={preview.zoom}
            setZoom={preview.setZoom}
            effectiveHeight={preview.effectiveHeight}
            stretch={preview.stretch}
            gameView={preview.gameViewPreference}
            setGameView={preferenceSync.edit}
            gameViewSync={preferenceSync.status}
            viewSaved={preview.viewSaved && preferenceSync.pendingSaved}
            display={preview.display}
            dynamic={preview.dynamic}
            previewMode={preview.previewMode}
            setPreviewMode={preview.setPreviewMode}
            fullscreen={preview.fullscreen}
            modal={modal}
            previewStatus={preview.previewStatus}
            mapRef={preview.mapRef}
            setPreviewStatus={preview.setPreviewStatus}
            toggleFullscreen={preview.toggleFullscreen}
            goBack={goBack}
            reset={reset}
            previewExpanded={preview.previewExpanded}
            setPreviewExpanded={preview.setPreviewExpanded}
            setDynamic={preview.setDynamic}
            canUndo={undoHistory.canUndo}
          />
          <SettingsList
            s={s}
            set={change}
            load={(settings, group) => {
              beginEdit();
              undoHistory.push(s, group, group !== undefined);
              setSettings(settings);
            }}
            endGroup={undoHistory.endGroup}
            draftSaved={draftSaved}
            exportCfg={exportCfg}
          />
          <SaveFavorite f={favorites} manage={() => setView('library')} />
        </main>
      )}
      {view === 'library' && (
        <LibraryView
          onCompare={compare}
          library={library}
          setLibrary={setLibrary}
          onLoad={favorites.editSaved}
          onCopy={(text, label) => void copy(text, label)}
          onCopyLink={(item) => void copy(shareLinkFor(item.settings), 'Share link')}
          onDownload={(item) => exportNamed(item.name, item.settings)}
          onBackup={() => download(backupFile(library), 'delli-crosshair-library.json', 'application/json')}
          onRestore={() => backupInput.current?.click()}
          notify={notify}
          user={sync.user}
          status={sync.status}
          syncing={sync.syncing}
          error={sync.error ?? ''}
          available={sync.available}
          hasGuestFavorites={sync.hasGuestFavorites}
          onMerge={sync.mergeGuest}
          damaged={sync.damagedQueue}
          onRecoverQueue={sync.recoverQueue}
          onReplaceGuest={sync.replaceGuest}
          conflictCopies={sync.conflictCopies}
          onDismissConflicts={sync.dismissConflicts}
          onRetry={() => {
            void sync.retry().then((ok) => {
              if (ok) notify('Library is up to date.', 'success');
            });
          }}
          onSignOut={() => void sync.signOut()}
          signIn={sync.signIn}
        />
      )}
      {view === 'pros' && (
        // The chunk can be missing offline, or in a tab left open across a deployment.
        <ErrorBoundary
          fallback={(error) => (
            <main className="collection-page">
              <p role="alert">
                {error instanceof DownloadError
                  ? 'Pro crosshairs could not be loaded. Check your connection, then reload the page.'
                  : 'Pro crosshairs could not be shown because of an error in the page. Reload to try again.'}
              </p>
              <button className="quiet-button" onClick={() => location.reload()}>
                Reload page
              </button>
            </main>
          )}
        >
          <Suspense
            fallback={
              <main className="collection-page" aria-busy="true">
                <p className="section-note">Loading pro crosshairs…</p>
              </main>
            }
          >
            <ProsView
              onCompare={compare}
              onCopy={(text, label) => void copy(text, label)}
              onCopyLink={(settings) => void copy(shareLinkFor(settings), 'Share link')}
              onDownload={exportNamed}
              onEdit={editNamed}
              onSave={favorites.saveNamed}
              savedKeys={savedKeys}
            />
          </Suspense>
        </ErrorBoundary>
      )}
      <footer className="site-footer">
        <p className="privacy-note">
          <span className="live-dot" />
          {sync.user
            ? 'Drafts and other preferences stay on this device. Saved crosshairs and your in-game size setting sync to your Steam account.'
            : 'Drafts and preferences stay on this device. Sign in with Steam to sync saved crosshairs.'}
        </p>
        <div className="footer-meta">
          <span>delli.cc</span>
          <span>Independent tool. Not affiliated with Valve.</span>
        </div>
      </footer>
      {view === 'editor' && (
        <div className="mobile-actions">
          <button onClick={() => void copy(code, 'Share code')}>
            <Copy size={15} />
            Copy code
          </button>
          <button onClick={exportCfg}>
            <Download size={15} />
            .cfg
          </button>
          <button
            aria-haspopup="dialog"
            aria-expanded={sheet.open}
            aria-controls="transfer-panel"
            onClick={(event) => sheet.show(event.currentTarget)}
          >
            <ArrowUpDown size={15} />
            Import &amp; share
          </button>
        </div>
      )}
      <Toast text={toast} tone={toastTone} action={toastAction} onDismiss={() => setToast('')} />
      <Dialogs
        dialogRef={dialogRef}
        modal={modal}
        setModal={setModal}
        rating={rating}
        setRating={setRating}
        note={note}
        setNote={setNote}
      />
      <input
        ref={backupInput}
        className="sr-only"
        type="file"
        // Opened by its button; never a Tab stop of its own.
        tabIndex={-1}
        accept=".json,application/json"
        aria-label="Library backup file"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void restoreBackup(file);
        }}
      />
      <input
        ref={cfgInput}
        className="sr-only"
        type="file"
        // Opened by its button; never a Tab stop of its own.
        tabIndex={-1}
        accept=".cfg,.txt,.vcfg,.json"
        aria-label="Crosshair config file"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void imports.importFile(file);
        }}
      />
    </>
  );
}
createRoot(document.getElementById('root')!).render(
  <ErrorBoundary
    fallback={() => (
      <main className="not-found">
        <Crosshair size={52} />
        <h1>Something went wrong</h1>
        <p role="alert">
          The studio stopped because of an error in the page. Your draft and library are still saved in this
          browser.
        </p>
        <button className="quiet-button" onClick={() => location.reload()}>
          Reload page
        </button>
        <button
          className="quiet-button"
          onClick={() => download(downloadConfig(savedDraft(), ''), 'crosshair.cfg')}
        >
          Download saved draft
        </button>
      </main>
    )}
  >
    <App />
  </ErrorBoundary>,
);
