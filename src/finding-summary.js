export function summarizeFindings(findings) {
  const summary = { version: 1, pass: 0, fail: 0, 'not-applicable': 0 };
  for (const { status } of findings) {
    switch (status) {
      case 'pass':
      case 'fail':
      case 'not-applicable':
        summary[status]++;
        break;
      default:
        throw new Error('Unsupported finding status');
    }
  }
  return summary;
}
