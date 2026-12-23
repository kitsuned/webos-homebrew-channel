import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MoonstoneDecorator } from '@enact/moonstone/MoonstoneDecorator';
import { ActivityPanels } from '@enact/moonstone/Panels/ActivityPanels';

import { request } from './service';
import BrowserPanel, { useCatalog } from './views/BrowserPanel.jsx';
import { ActivePanel } from './views/common.jsx';
import DetailsPanel from './views/DetailsPanel.jsx';
import SettingsPanel from './views/SettingsPanel.jsx';
import './style.css';

function App({ className }) {
  const [stack, setStack] = useState([]);
  const index = stack.length;
  const catalog = useCatalog(!index);

  function push(view, props) {
    setStack((current) => [...current, { view, props }]);
  }

  useEffect(() => {
    request('updateStartupScript');
    request('autostart');

    function onLaunch({ detail }) {
      if (detail?.launchMode === 'addRepository') push(SettingsPanel, { template: detail.url ?? '' });
    }
    document.addEventListener('webOSRelaunch', onLaunch);
    try {
      const params = window.PalmSystem ? window.PalmSystem.launchParams : decodeURIComponent(location.hash.slice(1));
      if (params) onLaunch({ detail: JSON.parse(params) });
    } catch (error) {
      console.warn('Process launch params failed:', error);
    }
    return () => document.removeEventListener('webOSRelaunch', onLaunch);
  }, []);

  function back({ index: target }) {
    setStack((current) => current.slice(0, target ?? -1));
  }

  function cancel() {
    if (!index) (window.webOSSystem ?? window.PalmSystem)?.platformBack?.();
  }

  return (
    <ActivePanel.Provider value={index}>
      <ActivityPanels id="panels" className={className} noCloseButton index={index} onCancel={cancel} onSelectBreadcrumb={back}>
        <BrowserPanel catalog={catalog} onSelect={(app) => push(DetailsPanel, { app })} onSettings={() => push(SettingsPanel)} />
        {stack.map(({ view: View, props }, i) => (
          <View key={i} position={i + 1} {...props} />
        ))}
      </ActivityPanels>
    </ActivePanel.Provider>
  );
}

const HomebrewChannel = MoonstoneDecorator({ i18n: false }, App);
createRoot(document.getElementById('root')).render(<HomebrewChannel />);
