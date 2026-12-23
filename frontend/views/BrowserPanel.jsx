import { useEffect, useState } from 'react';
import { IconButton } from '@enact/moonstone/IconButton';
import Spottable from '@enact/spotlight/Spottable';
import { Marquee, MarqueeController } from '@enact/moonstone/Marquee';
import { VirtualGridList } from '@enact/moonstone/VirtualList';
import { scale } from '@enact/ui/resolution';
import { getRepositories } from '../configutils';
import { loadRepositories } from '../repository';
import { Loading, Message, Page } from './common.jsx';

const Tile = MarqueeController({ marqueeOnFocus: true }, Spottable('div'));

// Keep the request alive across Moonstone's temporary panel mounts during transitions.
export function useCatalog(active) {
  const [revision, refresh] = useState(0);
  const [{ apps, loading, errors }, setResult] = useState({ apps: [], loading: true, errors: [] });
  useEffect(() => {
    if (active) return loadRepositories(getRepositories(), setResult);
  }, [active, revision]);

  return {
    apps,
    loading,
    errors,
    refresh: () => refresh(revision + 1),
    dismiss: () => setResult((result) => ({ ...result, errors: [] })),
  };
}

export default function BrowserPanel({ catalog, onSettings, onSelect, ...props }) {
  const { apps, loading, errors, refresh, dismiss } = catalog;
  const controls = (
    <>
      <IconButton className="refresh" aria-label="Refresh" size="small" css={{ bg: 'round' }} onClick={refresh}>
        rollbackward
      </IconButton>
      <IconButton aria-label="Settings" size="small" css={{ bg: 'round' }} onClick={onSettings}>
        gear
      </IconButton>
    </>
  );

  function renderApp({ index, key, ...rest }) {
    const app = apps[index];
    return (
      <Tile key={key} data-index={index} {...rest} className="app" onClick={() => onSelect(app)}>
        <div className="app-icon" style={{ backgroundImage: app.iconUri && `url("${app.iconUri}")` }} />
        <Marquee className="caption">{app.title}</Marquee>
        <Marquee className="app-id">{app.id}</Marquee>
      </Tile>
    );
  }

  return (
    <Page {...props} autoFocus=".refresh" title="Homebrew Channel" subtitle="webosbrew.org" controls={controls}>
      <VirtualGridList
        className="apps viewport"
        dataSize={apps.length}
        itemRenderer={renderApp}
        itemSize={{ minWidth: scale(500), minHeight: scale(120) }}
        spacing={scale(20)}
        focusableScrollbar
        verticalScrollbar="visible"
      />
      {loading && <Loading />}
      <Message onClose={dismiss}>
        {errors.length > 0 && 'An error occured while downloading some repositories:\n' + errors.join(', ')}
      </Message>
    </Page>
  );
}
