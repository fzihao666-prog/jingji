export function isOfficialBodyMeasurement(row: {
  isDemo: number;
  quality: string;
  source: string;
}) {
  return (
    !row.isDemo &&
    (row.quality === 'valid' || row.quality === 'partial') &&
    Boolean(row.source.trim()) &&
    !/demo|seed|estimated|synthetic|simulation/i.test(row.source)
  );
}
