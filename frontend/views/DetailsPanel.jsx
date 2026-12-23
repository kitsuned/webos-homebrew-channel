import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Resizable } from '@enact/ui/Resizable';
import { Button } from '@enact/moonstone/Button';
import { Scroller } from '@enact/moonstone/Scroller';
import Spottable from '@enact/spotlight/Spottable';
import DOMPurify from 'dompurify';

import appInfo from '../../appinfo.json';
import { resolveURL } from '../baseurl';
import { download } from '../repository';
import { install, launch, openBrowser, request } from '../service';
import { ActivePanel, Info, Loading, Message, Page } from './common.jsx';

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

const Description = Resizable({ resize: 'onResize' }, function DescriptionContent({ onResize, app }) {
  const [text, setText] = useState(app.fullDescriptionUrl ? noDescription : app.shortDescription || noDescription);
  useEffect(() => {
    if (app.fullDescriptionUrl) {
      return download(
        resolveURL(app.fullDescriptionUrl, app.repository),
        (html) => setText(html || noDescription),
        () => setText(noDescription),
        true,
      );
    }
  }, [app]);

  const html = useMemo(() => ({ __html: sanitizeDescription(text) }), [text]);

  // Moonstone measures its scroll range before the asynchronous content arrives.
  useEffect(() => {
    onResize();
  }, [html, onResize]);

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

function InstallProgress({ value }) {
  // Enyo's ProgressButton moves the bar in four steps and reports the exact percentage.
  const step = Math.floor(value / 25) * 25;
  const fill = value < 5 ? 0 : Math.min(100, 10 + Math.max(10, step));
  return (
    <div className="action progress" role="progressbar" aria-valuenow={value}>
      <span className="bar" style={{ transform: 'translateX(' + (fill - 100) + '%)' }} />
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

export default function DetailsPanel({ app, ...props }) {
  const active = useContext(ActivePanel) === props.position;
  const [manifest, setManifest] = useState(app.manifest);
  const [local, setLocal] = useState();
  const [progress, setProgress] = useState(null);
  const [completed, setCompleted] = useState(false);
  const [reinstall, setReinstall] = useState(false);
  const [error, setError] = useState('');
  const cancel = useRef(null);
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

  useEffect(() => {
    function keyUp(event) {
      if (event.keyCode === 53 && progress === null) setReinstall(true);
    }
    if (active) document.addEventListener('keyup', keyUp);
    return () => document.removeEventListener('keyup', keyUp);
  }, [active, progress]);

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

  const version = manifest?.version || 'unknown';
  const installed = local?.version && local.version !== version ? ` (installed: ${local.version})` : '';
  const locked = !local || id === appInfo.id;
  const disabled = !manifest || progress !== null || (!reinstall && (local === undefined || local?.version === manifest.version));
  const subtitle = (manifest?.id || id) + (app.official ? '' : ` (from ${repository})`);
  const icon = <div className="app-icon" style={{ backgroundImage: app.iconUri && `url("${app.iconUri}")` }} />;
  const label = reinstall ? 'Reinstall' : completed ? 'Completed' : local ? 'Update' : 'Install';

  return (
    <Page {...props} title={manifest?.title || app.title} subtitle={subtitle} controls={icon}>
      <div className="columns details">
        <div className="sidebar">
          <h2>App Information</h2>
          <Info title="Version">
            {version}
            {installed}
          </Info>
          <Info title="Root required">{rootRequired(manifest?.rootRequired)}</Info>
          {progress > 0 ? (
            <InstallProgress value={progress} />
          ) : (
            <Button
              size="large"
              className="action"
              css={{ bg: 'round' }}
              disabled={disabled}
              spotlightDisabled={disabled}
              onClick={installApp}
            >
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
        </div>
        <div className="content">
          <h2>Description</h2>
          <Scroller direction="vertical" verticalScrollbar="visible" focusableScrollbar className="description-scroll viewport">
            <Description app={app} />
            <Info title="Project page" onClick={manifest?.sourceUrl ? () => openBrowser(manifest.sourceUrl) : undefined}>
              {manifest?.sourceUrl || 'unknown'}
            </Info>
          </Scroller>
        </div>
      </div>
      {manifest === undefined && <Loading />}
      <Message onClose={() => setError('')}>{error}</Message>
    </Page>
  );
}
