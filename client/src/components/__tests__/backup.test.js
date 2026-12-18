import { expect, test } from 'vitest';
import { describeRestore } from '../BackupCard.jsx';

test('the restore summary says what will change', () => {
  const none = { countersAdded: 0, daysAdded: 0, daysRaised: 0 };
  expect(describeRestore(none)).toBeNull();
  expect(describeRestore({ ...none, countersAdded: 1, daysAdded: 31 })).toBe('add back 1 counter and 31 days');
  expect(describeRestore({ ...none, daysRaised: 1 })).toBe('raise 1 day to the higher count in the file');
  expect(describeRestore({ ...none, daysAdded: 1, daysRaised: 2 })).toBe('add back 1 day, and raise 2 days to the higher count in the file');
});
