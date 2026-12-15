export class AccessibilityTestError extends Error {
  constructor(
    message: string,
    public statusCode: number = 500,
    public details?: string,
  ) {
    super(message)
    this.name = 'AccessibilityTestError'
  }
}
