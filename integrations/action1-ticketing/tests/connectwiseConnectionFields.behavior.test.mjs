import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import react from '@vitejs/plugin-react';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  plugins: [react()],
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'error'
});

try {
  const { default: ConnectionFields } = await server.ssrLoadModule('/integrations/action1-ticketing/ui/providers/ConnectWiseConnectionFields.jsx');
  const props = (region, editing = false, replacePrivateKey = false, handlers = {}) => ({
    settings: {
      TicketingProvider_connectwise_psa_ApiRegion: region,
      TicketingProvider_connectwise_psa_CompanyId: 'tenant',
      TicketingProvider_connectwise_psa_PublicApiKey: 'public',
      TicketingProvider_connectwise_psa_PrivateApiKey: '***'
    },
    setSettings() {},
    editing,
    replacePrivateKey,
    ...handlers,
    storedSecrets: { TicketingProvider_connectwise_psa_PrivateApiKey: true }
  });
  const fields = (region, editing = false, replacePrivateKey = false, handlers = {}) => renderToStaticMarkup(createElement(ConnectionFields, props(region, editing, replacePrivateKey, handlers)));
  const reactElements = (node, predicate, matches = []) => {
    if (Array.isArray(node)) node.forEach((child) => reactElements(child, predicate, matches));
    else if (node && typeof node === 'object' && node.type) {
      if (predicate(node)) matches.push(node);
      reactElements(node.props?.children, predicate, matches);
    }
    return matches;
  };

  const standard = fields('NA');
  for (const label of ['API Region / Server', 'PSA Company ID', 'Public API Key', 'Private API Key']) {
    assert.match(standard, new RegExp(label));
  }
  assert.match(standard, /type="password"/);
  assert.match(standard, /North America/);
  assert.doesNotMatch(standard, /Client ID|synthetic-action1-client-id/);
  assert.doesNotMatch(standard, /Custom server URL/);

  const saved = fields('NA', true);
  assert.match(saved, /Saved and hidden/);
  assert.match(saved, /Replace key/);
  assert.doesNotMatch(saved, /<label/, 'saved-key display must not be inside an implicit label that forwards clicks to Replace key');
  assert.doesNotMatch(saved, /aria-label="Private API Key"/);
  assert.doesNotMatch(saved, />Cancel</);
  assert.doesNotMatch(saved, /\*\*\*/);

  let replaceClicked = 0;
  const savedTree = ConnectionFields(props('NA', true, false, { onReplaceKey: () => { replaceClicked += 1; } }));
  const savedButtons = reactElements(savedTree, (element) => element.type === 'button');
  assert.equal(savedButtons.length, 1, 'saved secret state exposes only the explicit Replace key action');
  savedButtons[0].props.onClick();
  assert.equal(replaceClicked, 1, 'Replace key invokes the replacement callback');

  let cancelClicked = 0;
  const replacing = fields('NA', true, true, { onCancelReplace: () => { cancelClicked += 1; } });
  assert.match(replacing, /aria-label="Private API Key"[^>]*type="password"/);
  assert.match(replacing, />Cancel</);
  const replacingTree = ConnectionFields(props('NA', true, true, { onCancelReplace: () => { cancelClicked += 1; } }));
  const cancelButton = reactElements(replacingTree, (element) => element.type === 'button' && element.props.children === 'Cancel')[0];
  assert.ok(cancelButton, 'replacement input has a Cancel action');
  cancelButton.props.onClick();
  assert.equal(cancelClicked, 1, 'Cancel invokes the parent restoration callback');

  const custom = fields('CUSTOM');
  assert.match(custom, /Custom HTTPS Server/);
  assert.match(custom, /type="text"/);
  console.log('ConnectWise ConnectionFields behavior tests passed.');
} finally {
  await server.close();
}
