import { createContext, useContext, useLayoutEffect } from 'react';
import { Panel } from '@enact/moonstone/Panels/Panel';
import { Marquee } from '@enact/moonstone/Marquee';
import { Item } from '@enact/moonstone/Item';
import { Popup } from '@enact/moonstone/Popup';

// An outgoing panel may remount with its old props during the transition.
export const ActivePanel = createContext(0);

export function Page({ position = 0, title, subtitle, controls, children, ...props }) {
  const active = useContext(ActivePanel) === position;
  useLayoutEffect(() => {
    if (active) document.title = title;
  }, [active, title]);
  const header = (
    <header className="page-header">
      <Marquee className="title" marqueeOn="render">
        {title}
      </Marquee>
      {subtitle && (
        <Marquee className="subtitle" marqueeOn="render">
          {subtitle}
        </Marquee>
      )}
      <div className="tools">{controls}</div>
    </header>
  );
  return (
    <Panel {...props} className="page" header={header}>
      {children}
    </Panel>
  );
}

export function Info({ title, children, onClick }) {
  return (
    <Item className="row info" disabled={!onClick} spotlightDisabled={!onClick} onClick={onClick}>
      <div>{title}</div>
      <div className="value">{children}</div>
    </Item>
  );
}

export function Loading() {
  return (
    <div role="status" className="loading">
      <i />
      <i />
      <i />
      Loading...
    </div>
  );
}

export function Message({ children, onClose, modal = false }) {
  return (
    <Popup
      className="notice"
      open={Boolean(children)}
      skin="light"
      onClose={onClose}
      spotlightRestrict={modal ? 'self-only' : 'self-first'}
      scrimType={modal ? 'translucent' : 'none'}
      showCloseButton={false}
    >
      <div className="message">{children}</div>
    </Popup>
  );
}
