export const continuationLabels = Object.freeze({
  success: 'Success',
  failure: 'Failure',
  either: 'Success or failure'
});

export const endpointStatuses = {
  pending: 'Pending',
  awaiting_signature: 'Awaiting Signature',
  running: 'Running',
  waiting: 'Waiting for Delay',
  success: 'Success',
  warning: 'Warning',
  error: 'Error',
  stopped: 'Stopped',
  timed_out: 'Timed Out'
};

export const runStatuses = {
  queued: 'Queued',
  awaiting_signature: 'Awaiting Signature',
  running: 'Running',
  completed: 'Completed',
  completed_with_errors: 'Completed with Errors',
  stopped: 'Stopped'
};

export const runPageSize = 10;
export const endpointPageSize = 25;

export const endpointColumns = {
  name: 'Endpoint',
  stepNumber: 'Step',
  status: 'Status',
  updatedAt: 'Last Updated'
};

export function normalizeEndpointSort(sort) {
  const column = typeof sort?.column === 'string' && Object.hasOwn(endpointColumns, sort.column) ? sort.column : 'name';
  return { column, direction: sort?.direction === 'desc' ? 'desc' : 'asc' };
}
