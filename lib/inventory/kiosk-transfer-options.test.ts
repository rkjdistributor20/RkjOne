import { describe, expect, it } from 'vitest';
import { countIncomingTransfers, kioskDestinationsForSource } from './kiosk-transfer-options';
import type { TransferKioskOption } from './types';

const source: TransferKioskOption = {
 id: 'kiosk-one', name: 'Juru Selatan', location_type: 'BRANCH_KIOSK', branch_id: 'BR001',
};
const local: TransferKioskOption = {
 id: 'kiosk-three', name: 'Gunung Semanggul Utara', location_type: 'BRANCH_KIOSK', branch_id: 'BR003',
};
const otherArea: TransferKioskOption = {
 id: 'kiosk-other-area', name: 'Kiosk AM penerima', location_type: 'BRANCH_KIOSK', branch_id: 'BR031',
};

describe('kioskDestinationsForSource', () => {
 it('populates scoped destinations even though the detail view has just one source', () => {
  expect(kioskDestinationsForSource(source, {
   origins: [source, local], destinations: [source, local, otherArea],
  })).toEqual([local, otherArea]);
 });

 it('never turns a destination in the directory into a source grant', () => {
  expect(kioskDestinationsForSource(otherArea, {
   origins: [source, local], destinations: [source, local, otherArea],
  })).toEqual([]);
 });

 it('omits same-branch, duplicate, branchless and non-kiosk choices', () => {
  expect(kioskDestinationsForSource(source, {
   origins: [source],
   destinations: [source, { ...source, id: 'second-source-location' },
    local, local, { ...otherArea, branch_id: null },
    { ...otherArea, location_type: 'HQ_WAREHOUSE' }],
  })).toEqual([local]);
 });

 it('keeps an empty server directory empty', () => {
  expect(kioskDestinationsForSource(source, { origins: [source], destinations: [] })).toEqual([]);
 });
});

describe('countIncomingTransfers', () => {
 it('does not count an outgoing or closed transfer as stock to receive', () => {
  expect(countIncomingTransfers([
   { status: 'IN_TRANSIT', to_location: source },
   { status: 'IN_TRANSIT', to_location: local },
   { status: 'DELIVERED', to_location: source },
  ], source.id)).toBe(1);
 });
});
