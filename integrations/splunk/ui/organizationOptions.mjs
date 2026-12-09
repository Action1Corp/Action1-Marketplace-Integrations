export function selectedOrganizationIds(value) {
  return [...new Set(String(value || '').split(',').map(id => id.trim()).filter(Boolean))];
}

export function organizationOptions(available, selected) {
  const byId = new Map(available.map(org => [org.id, org]));
  for (const id of selected) if (!byId.has(id)) byId.set(id, { id, name: 'Saved selection' });
  return [...byId.values()];
}
