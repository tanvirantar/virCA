export function validateCEOSender(sender: unknown): void {
  if (sender !== 'ceo') {
    throw new Error('Invalid COO sender');
  }
}