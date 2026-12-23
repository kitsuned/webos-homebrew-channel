import { createContext, useContext, useLayoutEffect } from 'react';
import { ButtonDecorator } from '@enact/ui/Button';
import Spottable from '@enact/spotlight/Spottable';
import Skinnable from '@enact/moonstone/Skinnable';
import { IconButtonBase } from '@enact/moonstone/IconButton';
import { ButtonBase } from '@enact/moonstone/Button';
import { Panel } from '@enact/moonstone/Panels/Panel';
import { Marquee } from '@enact/moonstone/Marquee';
import { Item } from '@enact/moonstone/Item';
import { Popup } from '@enact/moonstone/Popup';

// Fixed channel labels need the standard press, focus and skin behaviors only.
export const IconButton = ButtonDecorator(Spottable(Skinnable(IconButtonBase)));
export const Button = ButtonDecorator(Spottable(Skinnable(ButtonBase)));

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
  const Row = onClick ? Item : 'div';
  return (
    <Row className="row info" disabled={!onClick} onClick={onClick}>
      <div>{title}</div>
      <div className="value">{children}</div>
    </Row>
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
