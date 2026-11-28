#!/usr/bin/env bash
# Create node:test stubs for native modules, WITHOUT touching real installs.
# Only modules that cannot load under plain node get a stub. Re-run anytime.
set -e
cd "$(dirname "$0")/.."
mk() { # mk <pkg> <main-file>
  if [ -e "node_modules/$1" ]; then echo "skip $1 (real package present)"; return; fi
  mkdir -p "node_modules/$1"
}
mk @react-native-async-storage/async-storage
if [ ! -e node_modules/@react-native-async-storage/async-storage/index.js ]; then
  cat > node_modules/@react-native-async-storage/async-storage/package.json <<'J'
{"name":"@react-native-async-storage/async-storage","version":"0.0.0-test","main":"index.js"}
J
  cat > node_modules/@react-native-async-storage/async-storage/index.js <<'J'
const data = new Map();
const api = {
  getItem: async (k) => (data.has(k) ? data.get(k) : null),
  setItem: async (k, v) => { data.set(k, String(v)); },
  removeItem: async (k) => { data.delete(k); },
  __data: data,
};
module.exports = api;
module.exports.default = api;
J
fi
mk expo-location
if [ ! -e node_modules/expo-location/index.js ]; then
  cat > node_modules/expo-location/package.json <<'J'
{"name":"expo-location","version":"0.0.0-test","main":"index.js"}
J
  cat > node_modules/expo-location/index.js <<'J'
let started = false;
const M = {
  Accuracy: { High: 5, Balanced: 3 },
  getForegroundPermissionsAsync: async () => ({ granted: true }),
  getBackgroundPermissionsAsync: async () => ({ granted: true }),
  requestForegroundPermissionsAsync: async () => ({ granted: true }),
  requestBackgroundPermissionsAsync: async () => ({ granted: true }),
  hasStartedLocationUpdatesAsync: async () => started,
  startLocationUpdatesAsync: async () => { started = true; },
  stopLocationUpdatesAsync: async () => { started = false; },
  getProviderStatusAsync: async () => ({ locationServicesEnabled: true }),
  getCurrentPositionAsync: async () => { throw new Error('stub: no position in node'); },
  __setStarted: (v) => { started = v; },
};
module.exports = M;
J
fi
mk expo-task-manager
if [ ! -e node_modules/expo-task-manager/index.js ]; then
  cat > node_modules/expo-task-manager/package.json <<'J'
{"name":"expo-task-manager","version":"0.0.0-test","main":"index.js"}
J
  cat > node_modules/expo-task-manager/index.js <<'J'
const tasks = new Map();
module.exports = {
  defineTask: (name, fn) => { tasks.set(name, fn); },
  __getTask: (name) => tasks.get(name),
  __registered: new Set(),
  isTaskRegisteredAsync: async (name) => module.exports.__registered.has(name),
};
J
fi
mk expo-notifications
if [ ! -e node_modules/expo-notifications/index.js ]; then
  cat > node_modules/expo-notifications/package.json <<'J'
{"name":"expo-notifications","version":"0.0.0-test","main":"index.js"}
J
  cat > node_modules/expo-notifications/index.js <<'J'
const M = {
  AndroidImportance: { LOW: 2 },
  AndroidNotificationVisibility: { PUBLIC: 1 },
  setNotificationChannelAsync: async () => {},
  setNotificationCategoryAsync: async () => {},
  dismissNotificationAsync: async () => {},
  scheduleNotificationAsync: async (req) => { M.__scheduled.push(req); return 'id'; },
  addNotificationResponseReceivedListener: () => ({ remove: () => {} }),
  requestPermissionsAsync: async () => ({ granted: true }),
  __scheduled: [],
};
module.exports = M;
J
fi
mk react-native
if [ ! -e node_modules/react-native/index.js ]; then
  cat > node_modules/react-native/package.json <<'J'
{"name":"react-native","version":"0.0.0-test","main":"index.js"}
J
  cat > node_modules/react-native/index.js <<'J'
module.exports = {
  Platform: { OS: 'android' },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
};
J
fi
mk expo-background-task
if [ ! -e node_modules/expo-background-task/index.js ]; then
  cat > node_modules/expo-background-task/package.json <<'J'
{"name":"expo-background-task","version":"0.0.0-test","main":"index.js"}
J
  cat > node_modules/expo-background-task/index.js <<'J'
const TM = require('expo-task-manager');
module.exports = {
  BackgroundTaskResult: { Success: 1, Failed: 2 },
  __failRegister: null,
  registerTaskAsync: async (name) => { if (module.exports.__failRegister) throw new Error(module.exports.__failRegister); TM.__registered.add(name); },
  unregisterTaskAsync: async (name) => { TM.__registered.delete(name); },
};
J
fi
mk expo-background-fetch
if [ ! -e node_modules/expo-background-fetch/index.js ]; then
  cat > node_modules/expo-background-fetch/package.json <<'J'
{"name":"expo-background-fetch","version":"0.0.0-test","main":"index.js"}
J
  cat > node_modules/expo-background-fetch/index.js <<'J'
module.exports = {
  BackgroundFetchResult: { NewData: 1, NoData: 2, Failed: 3 },
  registerTaskAsync: async () => {},
  unregisterTaskAsync: async () => {},
};
J
fi
mk expo-media-library
if [ ! -e node_modules/expo-media-library/legacy.js ]; then
  cat > node_modules/expo-media-library/package.json <<'J'
{"name":"expo-media-library","version":"0.0.0-test","main":"legacy.js","exports":{".":"./legacy.js","./legacy":"./legacy.js"}}
J
  cat > node_modules/expo-media-library/legacy.js <<'J'
// Controllable stub: getAssetsAsync mimics MediaLibrary paging with an
// EXCLUSIVE createdAfter and INCLUSIVE createdBefore (worst-case boundary).
const M = {
  SortBy: { creationTime: 'creationTime' },
  MediaType: { photo: 'photo' },
  __assets: [],
  __albums: {},
  __setAssets: (a) => { M.__assets = a; },
  getPermissionsAsync: async () => ({ granted: true }),
  requestPermissionsAsync: async () => ({ granted: true }),
  getAlbumsAsync: async () => Object.entries(M.__albums).map(([id, title]) => ({ id, title })),
  getAssetInfoAsync: async () => ({}),
  getAssetsAsync: async (o) => {
    let a = M.__assets.filter((x) =>
      (o.createdAfter == null || x.creationTime > o.createdAfter) &&
      (o.createdBefore == null || x.creationTime <= o.createdBefore));
    const asc = o.sortBy && o.sortBy[0] && o.sortBy[0][1] === true;
    a = a.sort((x, y) => (asc ? x.creationTime - y.creationTime : y.creationTime - x.creationTime));
    const start = o.after ? Number(o.after) : 0;
    const slice = a.slice(start, start + (o.first ?? 20));
    return { assets: slice, endCursor: String(start + slice.length), hasNextPage: start + slice.length < a.length, totalCount: a.length };
  },
};
module.exports = M;
J
fi
echo "test stubs ready"
