export function createApi(integration) {
  return async (action, payload, signal) => {
    const response = await fetch('/api/integrations/' + encodeURIComponent(integration) + '/actions/' + action, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload ? { payload } : {}),
      signal
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.ok !== true) throw new Error(result.message || result.error || 'Unable to complete the chain request.');
    return result;
  };
}
