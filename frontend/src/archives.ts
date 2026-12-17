// Validate the provenance of saved results without exposing technical IDs in the UI.
const era = 'era5-msk-v1'
export const archives = new Map([
  ['potato', { model: 'C5-P', product: era }],
  ['apple', { model: 'O4', product: 'power-ag-utc-v1' }],
  ['cucumber', { model: 'Neufeld', product: era }],
  ['onion', { model: 'DOWNCAST', product: era }],
  ['strawberry', { model: 'Bulger', product: era }],
  ['tomato', { model: 'Hutton', product: era }],
])
