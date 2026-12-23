import { useEffect, useState } from 'react';
import { Resizable } from '@enact/ui/Resizable';
import { Button } from '@enact/moonstone/Button';
import { Icon } from '@enact/moonstone/Icon';
import { Input } from '@enact/moonstone/Input';
import { Item } from '@enact/moonstone/Item';
import { Popup } from '@enact/moonstone/Popup';
import { ScrollerNative } from '@enact/moonstone/Scroller';
import { SwitchItem } from '@enact/moonstone/SwitchItem';
import { TooltipDecorator } from '@enact/moonstone/TooltipDecorator';

import appInfo from '../../appinfo.json';
import { getConfig, setConfig } from '../configutils';
import { request } from '../service';
import { Info, Message, Page } from './common.jsx';

const Failsafe = TooltipDecorator(SwitchItem);
const explanation =
  'This disables all early system modifications and leaves recovery telnet running. ' +
  'Gets automatically tripped in case of a reboot/crash during early system startup.';
let taps = 0;
let lastTap = 0;

const Repositories = Resizable({ resize: 'onResize' }, function RepositoriesContent({ onResize, template }) {
  const [config, update] = useState(getConfig);
  const [open, show] = useState(template != null);
  const [url, edit] = useState(template || '');
  const { repositories, disableDefault, enableNonfree } = config;

  useEffect(() => {
    onResize();
  }, [repositories, onResize]);

  function save(changes) {
    const next = { ...config, ...changes };
    setConfig(next);
    update(next);
  }

  function submit() {
    save({ repositories: [...repositories, { url }] });
    edit('');
    show(false);
  }

  return (
    <div className="repositories">
      <h2>Repositories</h2>
      <SwitchItem className="row" selected={!disableDefault} onToggle={({ selected }) => save({ disableDefault: !selected })}>
        https://repo.webosbrew.org - Default repository
      </SwitchItem>
      <SwitchItem className="row" selected={enableNonfree} onToggle={({ selected }) => save({ enableNonfree: selected })}>
        https://repo.webosbrew.org - Extra non-free software
      </SwitchItem>
      {repositories.map((repo, i) => (
        <Item key={i} className="row repository" onClick={() => save({ repositories: repositories.filter((_, n) => n !== i) })}>
          <Icon size="small">trash</Icon>
          {repo.url}
        </Item>
      ))}
      <Item className="row add" onClick={() => show(true)}>
        Add repository
      </Item>
      <Popup className="notice" open={open} skin="light" onClose={() => show(false)}>
        <div className="add-dialog">
          <div className="dialog-title">Add repository</div>
          <div>Enter repository URL:</div>
          <Input size="large" className="url" type="url" placeholder="https://..." value={url} onChange={({ value }) => edit(value)} />
          <div className="submit">
            <Button minWidth={false} size="large" className="action" css={{ bg: 'round' }} onClick={submit}>
              Add repository
            </Button>
          </div>
        </div>
      </Popup>
    </div>
  );
});

export default function SettingsPanel({ template, ...props }) {
  const [status, setStatus] = useState('pending...');
  const [root, setRoot] = useState(false);
  const [flags, setFlags] = useState({ telnetDisabled: true, sshdEnabled: false, blockUpdates: false, failsafe: false });
  const [message, setMessage] = useState('');
  const [rebooting, setRebooting] = useState(false);

  useEffect(() => {
    request('getConfiguration').then((response) => {
      if (response.errorText) {
        setStatus(response.errorText);
        return;
      }
      const { root: elevated, telnetDisabled, sshdEnabled, blockUpdates, failsafe } = response;
      setRoot(elevated);
      setStatus(elevated ? 'ok' : 'unelevated');
      setFlags({ telnetDisabled, sshdEnabled, blockUpdates, failsafe });
    });
  }, []);

  function toggle(key) {
    const next = { ...flags, [key]: !flags[key] };
    setFlags(next);
    request('setConfiguration', next).then((response) => {
      if (response.errorText) setMessage('An error occurred during configuration change: ' + response.errorText);
    });
  }

  function versionTap() {
    const now = Date.now();
    if (now - lastTap > 5000) taps = 0;
    lastTap = now;
    if (++taps === 7) {
      taps = 0;
      setMessage('hello world!');
    }
  }

  function reboot() {
    request('reboot', { reason: 'SwDownload' });
    setRebooting(true);
  }

  return (
    <Page {...props} title="Settings">
      <ScrollerNative className="settings-scroll viewport" direction="vertical">
        <div className="columns">
          <div className="sidebar">
            <h2>Root Configuration</h2>
            <SwitchItem
              className="row"
              disabled={!root}
              spotlightDisabled={!root}
              selected={!flags.telnetDisabled}
              onToggle={() => toggle('telnetDisabled')}
            >
              Telnet
            </SwitchItem>
            <SwitchItem
              className="row"
              disabled={!root}
              spotlightDisabled={!root}
              selected={flags.sshdEnabled}
              onToggle={() => toggle('sshdEnabled')}
            >
              SSH Server
            </SwitchItem>
            <SwitchItem
              className="row"
              disabled={!root}
              spotlightDisabled={!root}
              selected={flags.blockUpdates}
              onToggle={() => toggle('blockUpdates')}
            >
              Block system updates
            </SwitchItem>
            <Failsafe
              className="row"
              disabled={!root}
              spotlightDisabled={!root}
              selected={flags.failsafe}
              onToggle={() => toggle('failsafe')}
              tooltipPosition="right bottom"
              tooltipText={<div className="explanation">{explanation}</div>}
            >
              Failsafe mode
            </Failsafe>
            <h2>System Information</h2>
            <Info title="webosbrew version" onClick={versionTap}>
              {appInfo.version}
            </Info>
            <Info title="Root status">{status}</Info>
            <Info title="System reboot" onClick={root ? reboot : undefined}>
              Configuration changes require a system reboot to apply.
            </Info>
          </div>
          <Repositories template={template} />
        </div>
      </ScrollerNative>
      <Message modal onClose={() => setMessage('')}>
        {rebooting ? 'Rebooting...' : message}
      </Message>
    </Page>
  );
}
