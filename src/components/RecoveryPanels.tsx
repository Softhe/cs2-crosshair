import { useState } from 'react';
import { discardOriginals, GUEST_KEY, guestBlocked, originals } from '../library-recovery';
import { queueKey, type DamagedQueue } from '../library-sync';
import { download } from '../startup';
import type { Notify } from '../useToast';

type Props = {
  user: { steamId: string } | null;
  /** This account's unsynced changes, when they cannot be read. */
  damaged: DamagedQueue | null;
  /** Continue with the account library, adding the readable changes when `recover`. */
  onRecoverQueue: (recover: boolean) => boolean;
  onReplaceGuest: () => boolean;
  notify: Notify;
};

/** What to do about stored library data that cannot be read. Nothing is thrown away without a choice here. */
export function RecoveryPanels(p: Props) {
  /** The original text downloaded so far; a changed original has to be downloaded again. */
  const [downloaded, setDownloaded] = useState<string[]>([]);
  const [, refresh] = useState(0);
  const has = (raws: string[]) => raws.every((raw) => downloaded.includes(raw));
  const DownloadButton = (raws: string[], name: string) => (
    <button
      className="quiet-button"
      onClick={() => {
        raws.forEach((raw, i) => download(raw, `${name}${i ? '-' + (i + 1) : ''}.json`, 'application/json'));
        setDownloaded((items) => [...items, ...raws]);
      }}
    >
      Download original
    </button>
  );
  const failed = () =>
    p.notify('The change could not be saved. Free browser storage and try again.', 'error');

  const blocked = guestBlocked();
  const setAside = [
    { key: GUEST_KEY, label: 'saved on this device', name: 'delli-library-original' },
    ...(p.user
      ? [{ key: queueKey(p.user.steamId), label: 'waiting to sync', name: 'delli-steam-changes-original' }]
      : []),
  ];
  const damaged = p.damaged;
  const mayReplaceQueue = !!damaged && (damaged.kept || has([damaged.raw]));
  return (
    <>
      {damaged && (
        <section className="guest-merge recovery-panel" aria-label="Unreadable unsynced changes">
          <p>
            Some changes waiting to sync cannot be read. Nothing was sent or deleted, and sync is paused until
            you choose. Your Steam library stays as it is: readable changes are only added to it, and removals
            that had not synced yet are not repeated.
            {!damaged.kept && ' Browser storage has no room for a copy, so download the original first.'}
          </p>
          {DownloadButton([damaged.raw], 'delli-steam-changes-original')}
          {damaged.readable > 0 && (
            <button
              className="primary-button"
              disabled={!mayReplaceQueue}
              onClick={() => p.onRecoverQueue(true) || failed()}
            >
              Add {damaged.readable} readable {damaged.readable === 1 ? 'change' : 'changes'}
            </button>
          )}
          <button
            className="quiet-button"
            disabled={!mayReplaceQueue}
            onClick={() => p.onRecoverQueue(false) || failed()}
          >
            Use my Steam library only
          </button>
        </section>
      )}
      {blocked !== null && (
        <section className="guest-merge recovery-panel" aria-label="Unreadable saved crosshairs">
          <p>
            Some crosshairs saved on this device cannot be read, and browser storage has no room for a copy.
            Saving is paused so nothing is lost. Download the original, then continue with the readable ones.
          </p>
          {DownloadButton([blocked], 'delli-library-original')}
          <button
            className="primary-button"
            disabled={!has([blocked])}
            onClick={() => p.onReplaceGuest() || failed()}
          >
            Continue with readable crosshairs
          </button>
        </section>
      )}
      {setAside.map(({ key, label, name }) => {
        const raws = originals(key);
        // The copy of unresolved changes is offered by their own panel above.
        if (!raws.length || (damaged && key !== GUEST_KEY)) return null;
        return (
          <section key={key} className="guest-merge recovery-panel" aria-label={`Original ${label}`}>
            <p>
              Some data {label} could not be read. The readable part is in use and the original is kept in
              this browser.
            </p>
            {DownloadButton(raws, name)}
            <button
              className="quiet-button"
              disabled={!has(raws)}
              title={has(raws) ? undefined : 'Download the original first'}
              onClick={() => {
                discardOriginals(key);
                refresh((n) => n + 1);
              }}
            >
              Delete original
            </button>
          </section>
        );
      })}
    </>
  );
}
