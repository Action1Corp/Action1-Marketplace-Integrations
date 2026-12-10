import Sync from './Sync.jsx';
import History from './History.jsx';
import Mapping from './Mapping.jsx';
import Connection from './Connection.jsx';
import Settings from './Settings.jsx';

export const views = {
  dashboard: Sync,
  history: History,
  mapping: Mapping,
  connection: Connection,
  settings: Settings
};
