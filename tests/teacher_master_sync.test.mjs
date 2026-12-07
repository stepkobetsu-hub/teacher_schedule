import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

test('teacher master sync updates email independently and preserves it on name conflicts', () => {
  const context = vm.createContext({});
  vm.runInContext(readFileSync(new URL('../teacher_master_sync.gs', import.meta.url), 'utf8'), context);
  const existing = ['9001', '9002', '9003', '9004'].map(code => ({
    code, name: '講師', school: '神領', active: true, email: 'old@example.test'
  }));
  const master = [
    {...existing[0], email: 'new@example.test'},
    {...existing[1], email: null},
    {...existing[2], name: '別の講師', email: 'other@example.test'},
    {...existing[3]}
  ];
  const plan = JSON.parse(JSON.stringify(context.scheduleSyncPlan_(master, existing)));
  assert.deepEqual(plan.changes, [master[0], master[1], {...existing[2], active: false}]);
  assert.deepEqual(plan.conflicts, ['9003']);
});
