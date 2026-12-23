import { memo, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import Spottable from '@enact/spotlight/Spottable';
import { Marquee } from '@enact/moonstone/Marquee';
import { VirtualGridList } from '@enact/moonstone/VirtualList';
import { scale } from '@enact/ui/resolution';
import { getCatalog, subscribe, refresh, dismissErrors } from '../catalog';
import { IconButton, Loading, Message, Page } from './common.jsx';

const Tile = Spottable('div');

// Split Moonstone's one-second delay so moving through the grid never mounts
// marquees for tiles the user just passes over.
const marqueeDelay = 500;

function AppTile({ app, onSelect, ...props }) {
  const [active, setActive] = useState(false);
  const timer = useRef();
  useEffect(() => () => clearTimeout(timer.current), []);

  function focus() {
    timer.current = setTimeout(() => setActive(true), marqueeDelay);
  }

  function blur() {
    clearTimeout(timer.current);
    setActive(false);
  }

  const Label = active ? Marquee : 'div';
  const labelProps = active ? { marqueeOn: 'render', marqueeOnRenderDelay: marqueeDelay } : { dir: 'auto' };
  return (
    <Tile {...props} onClick={() => onSelect(app)} onFocus={focus} onBlur={blur}>
      <div className="app-icon" style={{ backgroundImage: app.iconUri && `url("${app.iconUri}")` }} />
      <Label className="caption" {...labelProps}>
        {app.title}
      </Label>
      <Label className="app-id" {...labelProps}>
        {app.id}
      </Label>
    </Tile>
  );
}

const BrowserControls = memo(function BrowserControls({ selected, scrollTo, onSettings }) {
  // Back focuses Refresh. Down should re-enter the grid at the last selection,
  // even when a repository reload reordered the apps or the tile was recycled.
  function restoreSelection(event) {
    if (!selected.current || !scrollTo.current) return;
    const index = getCatalog().apps.findIndex((app) => app.uid === selected.current);
    if (index >= 0) {
      event.preventDefault();
      event.stopPropagation();
      scrollTo.current({ index, stickTo: 'end', focus: true, animate: false });
    }
  }

  return (
    <>
      <IconButton
        className="refresh"
        aria-label="Refresh"
        size="small"
        css={{ bg: 'round' }}
        onClick={refresh}
        onSpotlightDown={restoreSelection}
      >
        rollbackward
      </IconButton>
      <IconButton className="settings" aria-label="Settings" size="small" css={{ bg: 'round' }} onClick={onSettings}>
        gear
      </IconButton>
    </>
  );
});

function Catalog({ selected, scrollTo, onSelect }) {
  const { apps, loading, errors } = useSyncExternalStore(subscribe, getCatalog);

  function select(app) {
    selected.current = app.uid;
    onSelect(app);
  }

  function renderApp({ index, key, ...rest }) {
    return <AppTile key={key} data-index={index} {...rest} className="app" app={apps[index]} onSelect={select} />;
  }

  return (
    <>
      {(!loading || apps.length > 0) && (
        <VirtualGridList
          className="apps viewport"
          cbScrollTo={(fn) => {
            scrollTo.current = fn;
          }}
          onFocusCapture={() => {
            selected.current = null;
          }}
          dataSize={apps.length}
          itemRenderer={renderApp}
          itemSize={{ minWidth: scale(500), minHeight: scale(120) }}
          spacing={scale(20)}
          focusableScrollbar
          verticalScrollbar="visible"
        />
      )}
      {loading && <Loading />}
      <Message onClose={dismissErrors}>
        {errors.length > 0 && 'An error occured while downloading some repositories:\n' + errors.join(', ')}
      </Message>
    </>
  );
}

export default function BrowserPanel({ selected, onSettings, onSelect, ...props }) {
  const scrollTo = useRef();
  const controls = <BrowserControls selected={selected} scrollTo={scrollTo} onSettings={onSettings} />;

  return (
    <Page
      {...props}
      title="Homebrew Channel"
      subtitle={__HBC_PREVIEW__ ? 'webosbrew.org • Enact frontend preview' : 'webosbrew.org'}
      controls={controls}
    >
      <Catalog selected={selected} scrollTo={scrollTo} onSelect={onSelect} />
    </Page>
  );
}
