import { setupItemDefinition, type SetupItemRecord } from '@konjir/kaldero-core';
import type { TableDefinition } from '@konjir/storage-sqlite';

/**
 * How setup items are laid out in their table. The sync engine writes the table through this,
 * and the repository reads it through this.
 */
export const setupItemTable: TableDefinition<SetupItemRecord> = {
  entity: 'setup-item',
  table: 'setup_item',
  key: 'id',
  columns: { id: 'id', kind: 'kind', name: 'name', content: 'content', off: 'off' },
  toRow: (record) => ({ id: record.id, kind: record.kind, name: record.name, content: record.content, off: record.off }),
  fromRow: (row) => setupItemDefinition.parse(row),
};
