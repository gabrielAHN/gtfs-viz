import assert from 'node:assert/strict';
import test from 'node:test';
import { importGtfs } from '../dist/index.js';

const allFiles = { stopsPath: 'stops.txt', pathwaysPath: 'pathways.txt', routesPath: 'routes.txt', tripsPath: 'trips.txt', stopTimesPath: 'stop_times.txt', shapesPath: 'shapes.txt', calendarPath: 'calendar.txt', calendarDatesPath: 'calendar_dates.txt' };

const importQueries = (directory) => ['INSTALL gtfs FROM \'https://example.test/ext\'', 'LOAD gtfs', `PRAGMA gtfs_import('${directory}')`];

// PRAGMA gtfs_import runs the empty-table section of every file that is absent from the directory and
// throws only without stops.txt (gtfs-duckdb ImportDataset), so a feed with files left out is imported.
test('a downloaded import with only stops.txt issues the import', async () => {
  const queries = [];
  await importGtfs(async sql => queries.push(sql), { stopsPath: 'stops.txt', extensionRepository: 'https://example.test/ext' });
  assert.deepEqual(queries, importQueries(''));
});

for (const absent of ['pathwaysPath', 'routesPath', 'tripsPath', 'stopTimesPath', 'shapesPath', 'calendarPath', 'calendarDatesPath']) {
  test(`a downloaded import without ${absent} issues the import`, async () => {
    const queries = [];
    const { [absent]: _left, ...files } = allFiles;
    await importGtfs(async sql => queries.push(sql), { ...files, extensionRepository: 'https://example.test/ext' });
    assert.deepEqual(queries, importQueries(''));
  });
}

test('an import without stops.txt is rejected before any query', async () => {
  const queries = [];
  const { stopsPath: _stops, ...files } = allFiles;
  await assert.rejects(importGtfs(async sql => queries.push(sql), { ...files, extensionRepository: 'https://example.test/ext' }), /stops\.txt is required/);
  assert.deepEqual(queries, []);
});

test('download failure never falls back to embedded SQL', async () => {
  const queries = [];
  const cause = new Error('signature rejected');
  await assert.rejects(importGtfs(async sql => { queries.push(sql); throw cause; }, { ...allFiles, extensionRepository: 'https://example.test/ext' }), error => error.cause === cause);
  assert.equal(queries.length, 1);
});

test('downloaded ingestion installs and loads before the extension import without embedded macros', async () => {
  const queries = [];
  await importGtfs(async sql => queries.push(sql), { ...allFiles, directory: "it's here", extensionRepository: 'https://example.test/ext' });
  assert.deepEqual(queries, ["INSTALL gtfs FROM 'https://example.test/ext'", 'LOAD gtfs', "PRAGMA gtfs_import('it''s here')"]);
  assert.equal(queries.some(sql => /CREATE\s+(OR REPLACE\s+)?MACRO/i.test(sql)), false);
});
