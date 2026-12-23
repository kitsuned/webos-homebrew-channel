import { memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Resizable } from '@enact/ui/Resizable';
import { Scroller } from '@enact/moonstone/Scroller';
import Spotlight from '@enact/spotlight';
import Spottable from '@enact/spotlight/Spottable';
import DOMPurify from 'dompurify';

import appInfo from '../../appinfo.json';
import { resolveURL } from '../baseurl';
import { download } from '../repository';
import { install, launch, openBrowser, request } from '../service';
import { ActivePanel, Info, Button, Loading, Message, Page } from './common.jsx';

const Body = Spottable('div');
const noDescription = '<p>No description provided for this package</p>';

const descriptionPolicy = { FORBID_TAGS: ['style', 'form', 'input', 'button'] };

function supportsHTMLParser() {
  try {
    return Boolean(new DOMParser().parseFromString('', 'text/html'));
  } catch {
    return false;
  }
}
const canParseHTML = supportsHTMLParser();

function sanitizeDescription(text) {
  // WebKit 537.41 returns null for DOMParser's text/html mode. Sanitize
  // a detached node there, before inserting anything in the live document.
  if (!DOMPurify.isSupported) return '';
  if (canParseHTML) return DOMPurify.sanitize(text, descriptionPolicy);
  const doc = document.implementation.createHTMLDocument('');
  const container = doc.createElement('div');
  container.innerHTML = text;
  DOMPurify.sanitize(container, { ...descriptionPolicy, IN_PLACE: true });
  return container.innerHTML;
}

// Start the request with the manifest, while Moonstone animates the panel header.
function useDescription(app, active) {
  const [text, setText] = useState(app.fullDescriptionUrl ? noDescription : app.shortDescription || noDescription);
  useEffect(() => {
    if (active && app.fullDescriptionUrl) {
      return download(
        resolveURL(app.fullDescriptionUrl, app.repository),
        (html) => setText(html || noDescription),
        () => setText(noDescription),
        true,
      );
    }
  }, [active, app]);
  return text;
}

const Description = Resizable({ resize: 'onResize' }, function DescriptionContent({ onResize, text }) {
  const html = useMemo(() => ({ __html: sanitizeDescription(text) }), [text]);

  function followLink(event) {
    const link = event.target.closest('a[href]');
    if (link) {
      event.preventDefault();
      openBrowser(link.href);
    }
  }

  return (
    <Body className="description" onClick={followLink}>
      <div className="rich-description" onLoadCapture={onResize} dangerouslySetInnerHTML={html} />
    </Body>
  );
});

const Project = memo(function Project({ text, sourceUrl }) {
  return (
    <div className="content">
      <h2>Description</h2>
      <Scroller direction="vertical" verticalScrollbar="visible" focusableScrollbar className="description-scroll viewport">
        <Description text={text} />
        <Info title="Project page" onClick={sourceUrl ? () => openBrowser(sourceUrl) : undefined}>
          {sourceUrl || 'unknown'}
        </Info>
      </Scroller>
    </div>
  );
});

function InstallProgress({ value }) {
  // Enyo's ProgressButton moves the bar in four steps and reports the exact percentage.
  const step = Math.floor(value / 25) * 25;
  const fill = value < 5 ? 0 : Math.min(100, 10 + Math.max(10, step));
  return (
    <div className="action progress" role="progressbar" aria-valuenow={value}>
      <span className="bar" style={{ width: fill + '%' }} />
      <span>{Math.round(value)}%</span>
    </div>
  );
}

function operationError(operation, message) {
  let text = 'An error occured during ' + operation + ': ' + message;
  if (message.includes('luna-send-pub') && message.includes('ECONNREFUSED')) {
    text += '\n\nIf you just updated Homebrew Channel app you may need to perform a reboot.';
  }
  return text;
}

function rootRequired(value) {
  if (value === true) return 'yes';
  if (value === false) return 'no';
  return value === 'optional' ? value : 'unknown';
}

const Actions = memo(function Actions({ active, id, manifest, manifestUrl, local, reinstall, setReinstall, refreshInstalled, setError }) {
  const [progress, setProgress] = useState(null);
  const [completed, setCompleted] = useState(false);
  const cancel = useRef(null);

  useEffect(() => () => cancel.current?.(), []);

  useEffect(() => {
    if (progress === 100) {
      const timer = setTimeout(() => {
        setCompleted(true);
        setProgress(null);
      }, 1000);
      return () => clearTimeout(timer);
    }
  }, [progress]);

  const installing = progress !== null;
  useEffect(() => {
    if (!active || installing) return;
    function keyUp(event) {
      if (event.keyCode === 53 && !Spotlight.isPaused()) setReinstall(true);
    }
    document.addEventListener('keyup', keyUp);
    return () => document.removeEventListener('keyup', keyUp);
  }, [active, installing, setReinstall]);

  function installApp() {
    if (cancel.current) return;
    setCompleted(false);
    setProgress(0);
    function onResponse(response) {
      if (response.returnValue === false || response.errorText) {
        setError(operationError('installation', response.errorText || 'unknown error'));
        setProgress(null);
      } else if (response.finished) {
        setProgress(100);
        refreshInstalled();
      } else {
        if (response.progress < 99) setProgress(response.progress);
        return;
      }
      cancel.current?.();
      cancel.current = null;
    }
    try {
      cancel.current = install(
        {
          id,
          ipkUrl: resolveURL(manifest.ipkUrl, manifestUrl),
          ipkHash: manifest.ipkHash.sha256,
        },
        onResponse,
      );
    } catch (reason) {
      onResponse({ returnValue: false, errorText: reason.message });
    }
  }

  async function uninstallApp() {
    setCompleted(false);
    const response = await request('uninstall', { id });
    if (response.returnValue === false || response.errorText) {
      setError(operationError('removal', response.errorText || 'unknown error'));
    }
    refreshInstalled();
  }

  const locked = !local || id === appInfo.id;
  const disabled =
    (__HBC_PREVIEW__ && id === appInfo.id) ||
    !manifest ||
    installing ||
    (!reinstall && (local === undefined || local?.version === manifest.version));
  const label = reinstall ? 'Reinstall' : completed ? 'Completed' : local ? 'Update' : 'Install';

  return (
    <>
      {progress > 0 ? (
        <InstallProgress value={progress} />
      ) : (
        <Button size="large" className="action" css={{ bg: 'round' }} disabled={disabled} spotlightDisabled={disabled} onClick={installApp}>
          {label}
        </Button>
      )}
      <Button
        size="large"
        className="action"
        css={{ bg: 'round' }}
        disabled={locked}
        spotlightDisabled={locked}
        onClick={() => launch({ id })}
      >
        Launch
      </Button>
      <Button
        size="small"
        className="action remove"
        css={{ bg: 'round' }}
        disabled={locked}
        spotlightDisabled={locked}
        onClick={uninstallApp}
      >
        Uninstall
      </Button>
    </>
  );
});

export default function DetailsPanel({ app, ...props }) {
  const active = useContext(ActivePanel) === props.position;
  const description = useDescription(app, active);
  const [manifest, setManifest] = useState(app.manifest);
  const [local, setLocal] = useState();
  const [reinstall, setReinstall] = useState(false);
  const [error, setError] = useState('');
  const { id, repository } = app;
  const manifestUrl = app.manifestUrl ? resolveURL(app.manifestUrl, repository) : repository;

  const refreshInstalled = useCallback(() => {
    return request('getAppInfo', { id }).then((result) => {
      setLocal(result.appInfo || null);
      setReinstall(false);
    });
  }, [id]);

  useEffect(() => {
    if (!active) return;
    refreshInstalled();
    if (!app.manifest) {
      return download(manifestUrl, setManifest, () => {
        setManifest(null);
        setError('An error occured while loading app info.');
      });
    }
  }, [active, app, manifestUrl, refreshInstalled]);

  const version = manifest?.version || 'unknown';
  const installed = local?.version && local.version !== version ? ` (installed: ${local.version})` : '';
  const subtitle = (manifest?.id || id) + (app.official ? '' : ` (from ${repository})`);
  const icon = <div className="app-icon" style={{ backgroundImage: app.iconUri && `url("${app.iconUri}")` }} />;

  // Build the controls during the slide as soon as we know which actions are
  // available. Moonstone still decides when the panel can take focus.
  const entering = props.hideChildren;
  return (
    <Page
      {...props}
      title={manifest?.title || app.title}
      subtitle={subtitle}
      controls={icon}
      hideChildren={entering && local === undefined}
      autoFocus={entering ? 'none' : props.autoFocus}
      aria-busy={entering}
    >
      <div className="columns details">
        <div className="sidebar">
          <h2>App Information</h2>
          <Info title="Version">
            {version}
            {installed}
          </Info>
          <Info title="Root required">{rootRequired(manifest?.rootRequired)}</Info>
          <Actions
            active={active}
            id={id}
            manifest={manifest}
            manifestUrl={manifestUrl}
            local={local}
            reinstall={reinstall}
            setReinstall={setReinstall}
            refreshInstalled={refreshInstalled}
            setError={setError}
          />
        </div>
        <Project text={description} sourceUrl={manifest?.sourceUrl} />
      </div>
      {manifest === undefined && <Loading />}
      {!entering && <Message onClose={() => setError('')}>{error}</Message>}
    </Page>
  );
}
